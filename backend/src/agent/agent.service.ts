import { BadRequestException, Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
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
import { resolveSources } from '../inbox/media-access';
import { type Toolset, ToolsService } from '../school/tools.service';
import { LLM_PROVIDER, type LlmProvider, type LlmResult } from './llm-provider';
import { isReadableKind, type MediaLimits, type PreparedMedia, prepareMedia } from './media-input';
import {
  appendSignature,
  buildSystemPrompt,
  buildTurns,
  type ChatTurn,
  type ContentBlock,
  estimateTokens,
  type HistoryItem,
  type MediaNotes,
  type PersonaContent,
  prependSummary,
  type PromptLabels,
  renderSignature,
  takeHandoff,
  trimHistory,
} from './prompt-builder';

/** `llm_call_log.session_id` untuk panggilan dari ruang uji (tanpa sesi WhatsApp). */
export const TEST_SESSION_ID = 'ruang-uji';
/** Batas bahan sekali ringkas, agar chat lama yang sangat panjang tidak jadi satu panggilan besar. */
const SUMMARY_MAX_ROWS = 100;
const SUMMARY_MAX_CHARS = 1500;

type PendingMessage = { id: bigint; text: string | null; raw: unknown; replyToWaId: string | null; media: { kind: string } | null };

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
    private readonly tools: ToolsService,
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
      include: { media: { select: { kind: true } } },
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
    // Grup: membalas pesan AI dianggap memanggil AI, sama seperti mention (FR-B3).
    const quotedIds = isGroup ? pending.map((m) => m.replyToWaId).filter((x): x is string => !!x) : [];
    const repliesToAi =
      quotedIds.length > 0 &&
      (await this.db.message.count({ where: { chatId, senderType: 'ai', waMessageId: { in: quotedIds } } })) > 0;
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
      repliesToAi,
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

    await this.reply(chatId, pending);
    await this.updateSummary(chatId).catch((e: Error) => this.log.warn(`chat ${chatId}: gagal meringkas: ${e.message}`));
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
    const { persona } = await this.loadChat(chatId);
    const name = persona.name;
    const sig = renderSignature(this.settings.str('signature.template'), name);
    await this.outbox.sendText({ chatId, text: appendSignature(text, sig, this.settings.bool('signature.enabled')), senderType: 'ai', personaName: name });
  }

  /** Chat beserta persona yang berlaku: persona grup, lalu persona sesi, lalu bawaan (FR-F2). */
  private async loadChat(chatId: number) {
    const chat = await this.db.chat.findUniqueOrThrow({
      where: { id: chatId },
      include: { session: { include: { persona: true } }, contact: true, persona: true },
    });
    const persona = chat.persona ?? chat.session.persona ?? (await this.db.persona.findFirst({ where: { isDefault: true } }));
    if (!persona) throw new Error('Persona bawaan belum ada; jalankan seed');
    return { chat, persona };
  }

  private mediaLimits(): MediaLimits {
    return {
      imageMaxPx: this.settings.num('media.image_max_px'),
      imageQuality: this.settings.num('media.image_quality'),
      pdfMaxPages: this.settings.num('media.pdf_max_pages'),
      pdfMaxBytes: this.settings.num('media.pdf_max_mb') * 1024 * 1024,
    };
  }

  private tooLargeText() {
    return this.settings
      .str('text.document_too_large')
      .replaceAll('{pages}', String(this.settings.num('media.pdf_max_pages')))
      .replaceAll('{mb}', String(this.settings.num('media.pdf_max_mb')))
      .trim();
  }

  /** Satu panggilan model beserta pencatatan biaya. Error dicatat lalu dilempar lagi. */
  private async callModel(o: { sessionId: string; chatId?: number; purpose: 'reply' | 'summary' | 'test'; system: string; messages: ChatTurn[]; tools?: Toolset['defs']; noMoreTools?: boolean }) {
    const model = this.settings.str('llm.model');
    const base = { sessionId: o.sessionId, chatId: o.chatId, purpose: o.purpose };
    const t0 = Date.now();
    let result: LlmResult;
    try {
      result = await this.llm.complete({
        model,
        system: o.system,
        messages: o.messages,
        tools: o.tools,
        noMoreTools: o.noMoreTools,
        maxTokens: this.settings.num('llm.max_tokens'),
        effort: this.settings.str('llm.effort') || undefined,
      });
    } catch (e) {
      await this.db.llmCallLog.create({
        data: { ...base, model, latencyMs: Date.now() - t0, status: 'error', error: (e as Error).message.slice(0, 1000) },
      });
      throw e;
    }
    const latencyMs = Date.now() - t0;
    const costUsd = this.costs.cost(model, result.usage);
    const log = await this.db.llmCallLog.create({
      data: {
        ...base,
        model: result.model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        cacheReadTokens: result.usage.cacheReadTokens,
        cacheWriteTokens: result.usage.cacheWriteTokens,
        costUsd,
        latencyMs,
        status: result.text || result.toolCalls?.length ? 'ok' : 'error',
        error: result.text || result.toolCalls?.length ? null : `respons kosong (${result.stopReason})`,
      },
    });
    return { result, logId: log.id, latencyMs, costUsd };
  }

  /** Kirim balasan AI dengan jeda acak; batal bila manusia sudah mengambil alih. */
  private async deliver(chatId: number, personaName: string, body: string) {
    // Mitigasi blokir: jeda acak sebelum kirim (PRD § Risiko).
    await sleep(randBetween(this.settings.num('send.delay_min_ms'), this.settings.num('send.delay_max_ms')));

    // Manusia bisa saja membalas selama model berpikir: jangan menimpa.
    const fresh = await this.db.chat.findUniqueOrThrow({ where: { id: chatId } });
    await this.sessions.gateway.setTyping(fresh.sessionId, fresh.remoteJid, false).catch(() => undefined);
    if (isPaused(fresh.aiPausedUntil, fresh.aiPausedIndefinitely, new Date()) || fresh.needsHuman) {
      this.log.log(`chat ${chatId}: dijeda saat model berjalan; balasan dibatalkan`);
      return null;
    }
    const signature = renderSignature(this.settings.str('signature.template'), personaName);
    const text = appendSignature(body, signature, this.settings.bool('signature.enabled'));
    return this.outbox.sendText({ chatId, text, senderType: 'ai', personaName });
  }

  private async reply(chatId: number, pending: PendingMessage[]) {
    const { chat, persona } = await this.loadChat(chatId);
    const onlyMedia = pending.every((m) => !m.text?.trim());

    // FR-G3: hanya voice note/video tanpa teks -> teks tetap atau diam, tanpa memanggil model.
    if (onlyMedia && pending.every((m) => m.media && ['audio', 'video'].includes(m.media.kind))) {
      const text = this.settings.str('text.voice_video_reply').trim();
      if (this.settings.str('media.voice_video_mode') !== 'message' || !text) return;
      await this.startReply(chat, pending);
      await this.deliver(chatId, persona.name, text);
      return;
    }

    const labels = this.settings.get<PromptLabels>('prompt.labels');
    const notes = this.settings.get<MediaNotes>('prompt.media_notes');
    const signature = renderSignature(this.settings.str('signature.template'), persona.name);
    const isGroup = chat.type === 'group';
    const summarize = this.settings.bool('context.summary_enabled');

    // Dengan ringkasan, pesan yang belum teringkas ikut dikirim supaya tidak ada celah.
    const historyRows = await this.db.message.findMany({
      where: { chatId, ...(summarize && chat.summaryUntilId ? { id: { gt: chat.summaryUntilId } } : {}) },
      orderBy: { waTimestamp: 'desc' },
      take: this.settings.num('context.history_n') + (summarize ? this.settings.num('context.summary_every') : 0),
      include: { media: true },
    });
    historyRows.reverse();

    const toolset = await this.tools.forChat(chat);

    // Gambar/PDF: pesan yang sedang dijawab, ditambah yang masih baru untuk pertanyaan lanjutan,
    // termasuk kiriman admin dari web atau HP, dan yang sedang dikutip. Terbaru didahulukan.
    const quoted = new Set(pending.map((m) => m.replyToWaId).filter((x): x is string => !!x));
    const pendingIds = new Set(pending.map((m) => m.id));
    const followupSince = Date.now() - this.settings.num('media.followup_min') * 60_000;
    const chosen = historyRows
      .filter((m) => m.media && isReadableKind(m.media.kind))
      .filter((m) => pendingIds.has(m.id) || quoted.has(m.waMessageId) || m.waTimestamp.getTime() >= followupSince)
      .reverse()
      .slice(0, this.settings.num('media.max_per_call'));
    const limits = this.mediaLimits();
    const prepared = new Map<bigint, PreparedMedia>();
    for (const m of chosen) {
      const media = m.media!;
      const p = await prepareMedia({ ...media, sources: resolveSources(media, this.settings.str('media.dir')) }, limits);
      if (p) prepared.set(m.id, p);
    }
    const issueOf = (id: bigint) => {
      const p = prepared.get(id);
      return p && 'issue' in p ? p.issue : null;
    };

    // FR-G2: hanya dokumen yang terlalu besar -> teks tetap, tanpa memanggil model.
    if (onlyMedia && pending.every((m) => issueOf(m.id) === 'too_large')) {
      await this.startReply(chat, pending);
      await this.deliver(chatId, persona.name, this.tooLargeText());
      return;
    }

    const senderNames = isGroup ? await this.groupSenderNames(chat.sessionId, historyRows) : new Map<string, string>();
    // Nomor lampiran hanya diberikan bila model boleh mengusulkan pencatatan bukti.
    const attachments = new Map<string, bigint>();
    const attachmentRef = (mediaId: bigint) => {
      attachments.set(String(mediaId), mediaId);
      return this.settings.str('prompt.attachment_ref').replaceAll('{id}', String(mediaId));
    };
    const items: HistoryItem[] = historyRows.map((m) => {
      const p = prepared.get(m.id);
      const issue = issueOf(m.id);
      const readable = !!m.media && isReadableKind(m.media.kind);
      return {
        senderType: m.senderType,
        text: m.text,
        mediaKind: m.media?.kind,
        fileName: m.media?.fileName,
        mediaNote: issue ? notes[issue] : readable && !p ? notes.not_included : p && toolset?.canWrite ? attachmentRef(m.media!.id) : null,
        attachment: p && 'block' in p ? p.block : null,
        senderLabel: m.participantAlt ? (senderNames.get(m.participantAlt) ?? m.participantAlt.split('@')[0]) : null,
      };
    });

    const system = buildSystemPrompt({
      baseRules: this.baseRules(toolset),
      personaName: persona.name,
      persona: persona.content as PersonaContent,
      labels,
      contactNote: isGroup ? null : [chat.contact?.name, chat.contact?.role, chat.contact?.notes].filter(Boolean).join(' · '),
    });
    const summary = summarize ? chat.summary : null;
    const room = this.settings.num('context.max_tokens') - estimateTokens(system) - estimateTokens(summary ?? '');
    const turns = prependSummary(buildTurns(trimHistory(items, room, pending.length), { labels, signature, isGroup, staffAttachment: this.settings.str('prompt.staff_attachment') }), notes.summary_header, summary);
    if (!turns.length) return;

    await this.startReply(chat, pending);
    let call;
    try {
      call = await this.converse({ sessionId: chat.sessionId, chatId, system, messages: turns }, toolset, attachments);
    } catch (e) {
      await this.sessions.gateway.setTyping(chat.sessionId, chat.remoteJid, false).catch(() => undefined);
      // Tanpa balasan pengganti; chat ditandai butuh manusia (PRD § Kinerja).
      await this.flagNeedsHuman(chatId, chat.sessionId, 'llm_error');
      this.events.emit({ type: 'alert', level: 'error', code: 'llm.error', sessionId: chat.sessionId, detail: { chatId, error: (e as Error).message } });
      return;
    }
    if (!call.text && !call.proposals.length) {
      await this.sessions.gateway.setTyping(chat.sessionId, chat.remoteJid, false).catch(() => undefined);
      await this.flagNeedsHuman(chatId, chat.sessionId, 'llm_empty');
      return;
    }
    const answer = toolset?.canWrite ? { text: call.text, handoff: false } : this.readHandoff(call.text);
    const handoff = answer.handoff;
    // Ringkasan dan kode persetujuan selalu dari sistem, bukan tulisan model.
    const text = [answer.text, ...call.proposals].filter(Boolean).join('\n\n');
    if (!text) {
      // Model hanya menulis penanda: tetap serahkan ke admin.
      await this.sessions.gateway.setTyping(chat.sessionId, chat.remoteJid, false).catch(() => undefined);
      await this.flagNeedsHuman(chatId, chat.sessionId, 'payment_proof');
      return;
    }
    const sent = await this.deliver(chatId, persona.name, text);
    if (!sent) return;
    await this.db.llmCallLog.update({ where: { id: call.logId }, data: { messageId: sent.id } });
    // Setelah terkirim, karena `deliver` membatalkan balasan bila chat sudah butuh manusia.
    if (handoff) {
      await this.flagNeedsHuman(chatId, chat.sessionId, 'payment_proof');
      await this.audit.record('ai', 'chat.escalated', { chatId, reason: 'payment_proof' });
    }
  }

  /**
   * Panggil model dan jalankan tool sampai ada jawaban (FR-K9: jumlah panggilan dibatasi).
   * Bila satu giliran hanya berisi usulan yang berhasil, model tidak dipanggil lagi.
   */
  private async converse(
    o: { sessionId: string; chatId: number; system: string; messages: ChatTurn[] },
    toolset: Toolset | null,
    attachments: ReadonlyMap<string, bigint>,
  ) {
    const messages = [...o.messages];
    const proposals: string[] = [];
    let left = toolset ? this.settings.num('tools.max_calls') : 0;
    for (;;) {
      const { result, logId } = await this.callModel({ ...o, messages, purpose: 'reply', tools: toolset?.defs, noMoreTools: left <= 0 });
      const calls = toolset && left > 0 ? (result.toolCalls ?? []) : [];
      if (!toolset || !calls.length) return { text: result.text, logId, proposals };
      const results: ContentBlock[] = [];
      let onlyProposals = true;
      for (const c of calls) {
        const out = left-- > 0 ? await this.tools.run(toolset, c, attachments) : { content: 'Batas panggilan tool tercapai', isError: true };
        if ('proposal' in out && out.proposal) proposals.push(out.proposal);
        else onlyProposals = false;
        results.push({ type: 'tool_result', id: c.id, text: out.content, isError: out.isError });
      }
      if (onlyProposals) return { text: '', logId, proposals };
      messages.push({ role: 'assistant', content: result.text, raw: result.raw }, { role: 'user', content: results });
    }
  }

  /**
   * Aturan dasar, ditambah aturan tool, atau aturan bukti pembayaran bila `handoff.enabled`.
   * Kontak yang boleh mencatat memakai alur persetujuan, jadi tidak diserahkan ke admin.
   */
  private baseRules(toolset: Toolset | null = null) {
    const rules = this.settings.str('persona.base_rules').trim();
    const base = toolset ? `${rules}\n\n${toolset.prompt}` : rules;
    if (toolset?.canWrite) return base;
    if (!this.settings.bool('handoff.enabled')) return base;
    return `${base}\n${this.settings.str('prompt.handoff').replaceAll('{marker}', this.settings.str('handoff.marker')).trim()}`;
  }

  private readHandoff(text: string) {
    if (!this.settings.bool('handoff.enabled')) return { text, handoff: false };
    return takeHandoff(text, this.settings.str('handoff.marker'));
  }

  /** FR-C7: tanda dibaca dikirim saat AI akan membalas, lalu indikator mengetik. */
  private async startReply(chat: { sessionId: string; remoteJid: string }, pending: PendingMessage[]) {
    const raws = pending.map((m) => JSON.parse(JSON.stringify(m.raw), BufferJSON.reviver));
    await this.sessions.gateway.markRead(chat.sessionId, raws).catch(() => undefined);
    await this.sessions.gateway.setTyping(chat.sessionId, chat.remoteJid, true).catch(() => undefined);
  }

  private async groupSenderNames(sessionId: string, rows: { participantAlt: string | null }[]) {
    const ids = [...new Set(rows.map((m) => m.participantAlt).filter((x): x is string => !!x))];
    const contacts = await this.db.contact.findMany({ where: { sessionId, phoneJid: { in: ids } } });
    return new Map(contacts.map((c) => [c.phoneJid, c.name ?? c.pushName ?? c.phoneJid.split('@')[0]]));
  }

  /**
   * FR-H2: ringkas pesan yang sudah keluar dari jendela N pesan terakhir.
   * Berjalan setelah balasan terkirim, jadi tidak memperlambat jawaban.
   */
  async updateSummary(chatId: number) {
    if (!this.settings.bool('context.summary_enabled')) return;
    const { chat, persona } = await this.loadChat(chatId);
    const historyN = this.settings.num('context.history_n');
    const window = await this.db.message.findMany({ where: { chatId }, orderBy: { id: 'desc' }, take: historyN, select: { id: true } });
    if (window.length < historyN || !window.length) return;
    const old = await this.db.message.findMany({
      where: { chatId, id: { lt: window[window.length - 1].id, ...(chat.summaryUntilId ? { gt: chat.summaryUntilId } : {}) } },
      orderBy: { id: 'desc' },
      take: SUMMARY_MAX_ROWS,
      include: { media: { select: { kind: true, fileName: true } } },
    });
    if (old.length < Math.max(1, this.settings.num('context.summary_every'))) return;
    if (await this.costs.isBudgetExceeded()) return;
    old.reverse();

    const labels = this.settings.get<PromptLabels>('prompt.labels');
    const notes = this.settings.get<MediaNotes>('prompt.media_notes');
    const names = await this.groupSenderNames(chat.sessionId, old);
    const contactName = chat.contact?.name ?? chat.contact?.pushName ?? chat.contact?.phoneJid.split('@')[0] ?? '';
    const lines = old.map((m) => {
      const media = m.media ? (labels.media[m.media.kind] ?? labels.media.other) : '';
      const text = [media, m.media?.fileName, m.text].filter(Boolean).join(' ').slice(0, SUMMARY_MAX_CHARS);
      if (m.senderType === 'ai') return `${m.personaName ?? persona.name}: ${text}`;
      if (m.senderType !== 'contact') return `${labels.staff_prefix} ${text}`;
      const sender = m.participantAlt ? (names.get(m.participantAlt) ?? m.participantAlt.split('@')[0]) : contactName;
      return labels.group_sender.replace('{sender}', () => sender).replace('{text}', () => text);
    });
    const content = [chat.summary ? `${notes.summary_header}\n${chat.summary}` : '', lines.join('\n')].filter(Boolean).join('\n\n');
    const { result } = await this.callModel({
      sessionId: chat.sessionId,
      chatId,
      purpose: 'summary',
      system: this.settings.str('prompt.summary'),
      messages: [{ role: 'user', content }],
    });
    if (!result.text) return;
    await this.db.chat.update({ where: { id: chatId }, data: { summary: result.text, summaryUntilId: old[old.length - 1].id, summaryAt: new Date() } });
    this.events.emit({ type: 'chat.updated', chatId, sessionId: chat.sessionId });
  }

  /** FR-F4: ruang uji. Memakai aturan dasar dan batas media yang sama, tetapi tidak menyentuh WhatsApp. */
  async testReply(o: {
    personaName: string;
    persona: PersonaContent;
    messages: { role: 'user' | 'assistant'; text: string }[];
    file?: { buffer: Buffer; mime: string; fileName: string };
    /** Sesi yang koneksinya dipakai untuk menawarkan tool; tool tidak dijalankan. */
    toolSessionId?: string;
  }) {
    if (await this.costs.isBudgetExceeded()) throw new BadRequestException('Anggaran sudah habis; ruang uji juga memakai anggaran');
    const labels = this.settings.get<PromptLabels>('prompt.labels');
    const notes = this.settings.get<MediaNotes>('prompt.media_notes');
    const signature = renderSignature(this.settings.str('signature.template'), o.personaName);
    const sign = (t: string) => appendSignature(t, signature, this.settings.bool('signature.enabled'));
    const items: HistoryItem[] = o.messages.map((m) => ({ senderType: m.role === 'user' ? 'contact' : 'ai', text: m.text }));

    if (o.file) {
      const kind = o.file.mime.startsWith('image/') ? 'image' : 'document';
      const p = await prepareMedia({ kind, mime: o.file.mime, fileName: o.file.fileName, sources: [o.file.buffer] }, this.mediaLimits());
      const last = items[items.length - 1];
      if (p && 'issue' in p && p.issue === 'too_large' && !last.text?.trim()) {
        return { text: sign(this.tooLargeText()), model: null, inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0, tools: [] as string[] };
      }
      last.mediaKind = kind;
      last.fileName = o.file.fileName;
      if (p && 'issue' in p) last.mediaNote = notes[p.issue];
      else if (p) last.attachment = p.block;
    }

    const toolset = o.toolSessionId ? await this.tools.forTest(o.toolSessionId) : null;
    if (o.toolSessionId && !toolset) throw new BadRequestException('Sesi ini belum punya koneksi aplikasi sekolah yang aktif');
    if (toolset && items[items.length - 1].attachment) items[items.length - 1].mediaNote = this.settings.str('prompt.attachment_ref').replaceAll('{id}', '1');

    const system = buildSystemPrompt({ baseRules: this.baseRules(toolset), personaName: o.personaName, persona: o.persona, labels });
    const messages = buildTurns(items, { labels, signature, isGroup: false });
    if (!messages.length) throw new BadRequestException('Pesan uji kosong');
    let call;
    try {
      call = await this.callModel({ sessionId: TEST_SESSION_ID, purpose: 'test', system, messages, tools: toolset?.defs });
    } catch (e) {
      throw new BadRequestException(`Model gagal: ${(e as Error).message}`);
    }
    const tools = (call.result.toolCalls ?? []).map((t) => `${t.name}(${JSON.stringify(t.input)})`);
    if (!call.result.text && !tools.length) throw new BadRequestException(`Model tidak memberi jawaban (${call.result.stopReason ?? '-'})`);
    return {
      text: call.result.text ? sign(this.readHandoff(call.result.text).text) : '',
      model: call.result.model,
      inputTokens: call.result.usage.inputTokens,
      outputTokens: call.result.usage.outputTokens,
      costUsd: call.costUsd,
      latencyMs: call.latencyMs,
      tools,
    };
  }
}
