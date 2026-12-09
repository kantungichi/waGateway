import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { BufferJSON } from '@whiskeysockets/baileys';
import { parseActiveHours } from '../common/active-hours';
import { AuditService } from '../common/audit.service';
import { CostsService } from '../costs/costs.service';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReplyQueue } from '../queue/reply-queue';
import { evaluateReply, isPaused, type ReplyDecision } from '../rules/reply-rules';
import { SettingsService } from '../settings/settings.service';
import { OutboxService } from '../whatsapp/outbox.service';
import { SessionManager } from '../whatsapp/session-manager.service';
import { LLM_PROVIDER, type LlmProvider } from './llm-provider';
import { appendSignature, buildSystemPrompt, buildTurns, type PersonaContent, type PromptLabels, renderSignature } from './prompt-builder';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const randBetween = (a: number, b: number) => a + Math.random() * Math.max(0, b - a);

/**
 * Langkah 2–5 alur pesan: aturan balas, susun konteks, panggil Claude,
 * kirim dengan indikator mengetik, catat biaya. Satu chat diproses satu
 * per satu lewat ReplyQueue; pesan beruntun digabung.
 */
@Injectable()
export class AgentService implements OnModuleDestroy {
  private readonly log = new Logger(AgentService.name);
  private readonly queue: ReplyQueue<number>;

  constructor(
    private readonly db: PrismaService,
    private readonly settings: SettingsService,
    private readonly sessions: SessionManager,
    private readonly outbox: OutboxService,
    private readonly costs: CostsService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
  ) {
    this.queue = new ReplyQueue<number>({
      window: () => ({ minMs: this.settings.num('merge.window_min_ms'), maxMs: this.settings.num('merge.window_max_ms') }),
      handler: (chatId) => this.process(chatId),
      onError: (chatId, err) => this.log.error(`chat ${chatId}: ${(err as Error).message}`, (err as Error).stack),
    });
  }

  onModuleDestroy() {
    this.queue.stop();
  }

  enqueue(chatId: number) {
    this.queue.enqueue(chatId);
  }

  pendingJobs() {
    return this.queue.pending();
  }

  /**
   * FR-E3: "Aktifkan AI". Menghapus jeda dan tanda "butuh manusia". Pesan
   * sebelum titik ini tidak dibalas ulang (mencegah eskalasi berulang dari
   * pesan yang sama), tetapi tetap terbaca sebagai riwayat.
   */
  async resume(chatId: number) {
    const chat = await this.db.chat.update({
      where: { id: chatId },
      data: { aiPausedUntil: null, aiPausedIndefinitely: false, needsHuman: false, needsHumanReason: null, aiResumedAt: new Date() },
    });
    this.events.emit({ type: 'chat.updated', chatId, sessionId: chat.sessionId });
    return chat;
  }

  private async flagNeedsHuman(chatId: number, sessionId: string, reason: string) {
    await this.db.chat.update({ where: { id: chatId }, data: { needsHuman: true, needsHumanReason: reason } });
    this.events.emit({ type: 'chat.updated', chatId, sessionId });
  }

  async process(chatId: number) {
    const chat = await this.db.chat.findUnique({ where: { id: chatId }, include: { session: { include: { persona: true } }, contact: true } });
    if (!chat) return;

    // Pesan kontak yang belum dijawab: sejak balasan terakhir dari pihak sekolah (AI atau manusia)
    // dan sejak admin mengaktifkan AI lagi. Pesan sebelumnya tetap masuk riwayat sebagai konteks (FR-E4).
    const lastOurs = await this.db.message.findFirst({
      where: { chatId, senderType: { in: ['ai', 'human_web', 'human_phone'] } },
      orderBy: { waTimestamp: 'desc' },
      select: { waTimestamp: true },
    });
    const since = [lastOurs?.waTimestamp, chat.aiResumedAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
    const pending = await this.db.message.findMany({
      where: { chatId, senderType: 'contact', ...(since ? { waTimestamp: { gt: since } } : {}) },
      orderBy: { waTimestamp: 'asc' },
    });
    if (!pending.length) return;

    const now = new Date();
    const last = pending[pending.length - 1];
    const isGroup = chat.type === 'group';
    // Grup: blokir berlaku per pengirim; izin berlaku per grup (FR-B3, FR-B4).
    let senderBlocked = false;
    if (isGroup && last.participantAlt) {
      const sender = await this.db.contact.findFirst({
        where: { sessionId: chat.sessionId, OR: [{ phoneJid: last.participantAlt }, { lid: last.participant ?? '' }] },
        select: { blocked: true },
      });
      senderBlocked = !!sender?.blocked;
    }
    const aiLastHour = await this.db.message.count({
      where: { chatId, senderType: 'ai', waTimestamp: { gt: new Date(now.getTime() - 3_600_000) } },
    });

    const decision: ReplyDecision = evaluateReply({
      now,
      timeZone: this.settings.str('hours.timezone'),
      sessionAiEnabled: chat.session.aiEnabled,
      sessionConnected: this.sessions.status(chat.sessionId) === 'connected',
      chatType: isGroup ? 'group' : 'private',
      blocked: chat.blocked || (isGroup ? senderBlocked : !!chat.contact?.blocked),
      allowlisted: isGroup ? chat.allowlisted : !!chat.contact?.allowlisted,
      mentionsBot: pending.some((m) => m.mentionsBot),
      activeHours: parseActiveHours(chat.session.activeHours ?? this.settings.get('hours.default')),
      pausedUntil: chat.aiPausedUntil,
      pausedIndefinitely: chat.aiPausedIndefinitely,
      needsHuman: chat.needsHuman,
      text: pending.map((m) => m.text ?? '').join('\n'),
      escalationKeywords: this.settings.get<string[]>('escalation.keywords'),
      aiRepliesLastHour: aiLastHour,
      limitPerHour: this.settings.num('reply.limit_per_hour'),
      budgetExceeded: await this.costs.isBudgetExceeded(),
    });

    if (!decision.reply) {
      this.log.debug(`chat ${chatId}: diam (${decision.reason})`);
      if (decision.reason === 'escalation') {
        await this.flagNeedsHuman(chatId, chat.sessionId, `escalation:${decision.escalationKeyword}`);
        await this.audit.record('ai', 'chat.escalated', { chatId, keyword: decision.escalationKeyword });
      } else if (decision.reason === 'budget_exceeded') {
        await this.flagNeedsHuman(chatId, chat.sessionId, 'budget_exceeded');
      } else if (decision.reason === 'off_hours') {
        await this.maybeSendOffHours(chatId);
      }
      return;
    }

    await this.reply(chatId, pending.map((m) => m.raw));
  }

  /** FR-B5: di luar jam aktif, diam atau kirim satu pesan tetap (dibatasi jeda ulang). */
  private async maybeSendOffHours(chatId: number) {
    if (this.settings.str('off_hours.mode') !== 'message') return;
    const text = this.settings.str('text.off_hours').trim();
    if (!text) return;
    const cooldownMs = this.settings.num('off_hours.cooldown_hours') * 3_600_000;
    const recent = await this.db.message.findFirst({
      where: { chatId, senderType: 'ai', waTimestamp: { gt: new Date(Date.now() - cooldownMs) } },
      select: { id: true },
    });
    if (recent) return;
    const chat = await this.db.chat.findUniqueOrThrow({ where: { id: chatId }, include: { session: { include: { persona: true } } } });
    const persona = chat.session.persona ?? (await this.db.persona.findFirst({ where: { isDefault: true } }));
    const name = persona?.name ?? '';
    const sig = renderSignature(this.settings.str('signature.template'), name);
    await this.outbox.sendText({ chatId, text: appendSignature(text, sig, this.settings.bool('signature.enabled')), senderType: 'ai', personaName: name });
  }

  private async reply(chatId: number, pendingRaws: unknown[]) {
    const chat = await this.db.chat.findUniqueOrThrow({ where: { id: chatId }, include: { session: { include: { persona: true } }, contact: true } });
    const persona = chat.session.persona ?? (await this.db.persona.findFirst({ where: { isDefault: true } }));
    if (!persona) throw new Error('Persona bawaan belum ada; jalankan seed');
    const labels = this.settings.get<PromptLabels>('prompt.labels');
    const signature = renderSignature(this.settings.str('signature.template'), persona.name);
    const isGroup = chat.type === 'group';

    const historyRows = await this.db.message.findMany({
      where: { chatId },
      orderBy: { waTimestamp: 'desc' },
      take: this.settings.num('context.history_n'),
      include: { media: { select: { kind: true } } },
    });
    historyRows.reverse();
    const senderNames = new Map<string, string>();
    if (isGroup) {
      const ids = [...new Set(historyRows.map((m) => m.participantAlt).filter((x): x is string => !!x))];
      const contacts = await this.db.contact.findMany({ where: { sessionId: chat.sessionId, phoneJid: { in: ids } } });
      for (const c of contacts) senderNames.set(c.phoneJid, c.name ?? c.pushName ?? c.phoneJid.split('@')[0]);
    }
    const turns = buildTurns(
      historyRows.map((m) => ({
        senderType: m.senderType,
        text: m.text,
        mediaKind: m.media?.kind,
        senderLabel: m.participantAlt ? (senderNames.get(m.participantAlt) ?? m.participantAlt.split('@')[0]) : null,
      })),
      { labels, signature, isGroup },
    );
    if (!turns.length) return;

    const system = buildSystemPrompt({
      baseRules: this.settings.str('persona.base_rules'),
      personaName: persona.name,
      persona: persona.content as PersonaContent,
      labels,
      contactNote: isGroup ? null : [chat.contact?.name, chat.contact?.role, chat.contact?.notes].filter(Boolean).join(' · '),
    });

    // FR-C7: tanda dibaca dikirim saat AI akan membalas.
    const raws = pendingRaws.map((r) => JSON.parse(JSON.stringify(r), BufferJSON.reviver));
    await this.sessions.gateway.markRead(chat.sessionId, raws).catch(() => undefined);
    await this.sessions.gateway.setTyping(chat.sessionId, chat.remoteJid, true).catch(() => undefined);

    const model = this.settings.str('llm.model');
    const t0 = Date.now();
    let result;
    try {
      result = await this.llm.complete({
        model,
        system,
        messages: turns,
        maxTokens: this.settings.num('llm.max_tokens'),
        effort: this.settings.str('llm.effort') || undefined,
      });
    } catch (e) {
      const msg = (e as Error).message;
      await this.db.llmCallLog.create({
        data: { sessionId: chat.sessionId, chatId, model, latencyMs: Date.now() - t0, status: 'error', error: msg.slice(0, 1000) },
      });
      await this.sessions.gateway.setTyping(chat.sessionId, chat.remoteJid, false).catch(() => undefined);
      // Tanpa balasan pengganti; chat ditandai butuh manusia (PRD § Kinerja).
      await this.flagNeedsHuman(chatId, chat.sessionId, 'llm_error');
      this.events.emit({ type: 'alert', level: 'error', code: 'llm.error', sessionId: chat.sessionId, detail: { chatId, error: msg } });
      return;
    }
    const latencyMs = Date.now() - t0;
    const log = await this.db.llmCallLog.create({
      data: {
        sessionId: chat.sessionId,
        chatId,
        model: result.model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        cacheReadTokens: result.usage.cacheReadTokens,
        cacheWriteTokens: result.usage.cacheWriteTokens,
        costUsd: this.costs.cost(model, result.usage),
        latencyMs,
        status: result.text ? 'ok' : 'error',
        error: result.text ? null : `respons kosong (${result.stopReason})`,
      },
    });
    if (!result.text) {
      await this.sessions.gateway.setTyping(chat.sessionId, chat.remoteJid, false).catch(() => undefined);
      await this.flagNeedsHuman(chatId, chat.sessionId, 'llm_empty');
      return;
    }

    // Mitigasi blokir: jeda acak sebelum kirim (PRD § Risiko).
    await sleep(randBetween(this.settings.num('send.delay_min_ms'), this.settings.num('send.delay_max_ms')));
    await this.sessions.gateway.setTyping(chat.sessionId, chat.remoteJid, false).catch(() => undefined);

    // Manusia bisa saja membalas selama model berpikir: jangan menimpa.
    const fresh = await this.db.chat.findUniqueOrThrow({ where: { id: chatId } });
    if (isPaused(fresh.aiPausedUntil, fresh.aiPausedIndefinitely, new Date()) || fresh.needsHuman) {
      this.log.log(`chat ${chatId}: dijeda saat model berjalan; balasan dibatalkan`);
      return;
    }

    const text = appendSignature(result.text, signature, this.settings.bool('signature.enabled'));
    const sent = await this.outbox.sendText({ chatId, text, senderType: 'ai', personaName: persona.name });
    await this.db.llmCallLog.update({ where: { id: log.id }, data: { messageId: sent.id } });
  }
}
