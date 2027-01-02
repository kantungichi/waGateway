import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { BufferJSON, jidNormalizedUser, normalizeMessageContent, type proto } from '@whiskeysockets/baileys';
import { Prisma } from '@prisma/client';
import { resolveFromRoot } from '../common/paths';
import { isGroupJid, isLidJid, toPhoneJid } from '../common/phone';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { ActionsService } from '../school/actions.service';
import { AgentService } from '../agent/agent.service';
import { computeHumanPause } from '../rules/pause';
import { SettingsService } from '../settings/settings.service';
import { serializeMessage } from '../whatsapp/outbox.service';
import { resolveSenderType } from '../whatsapp/sender-type';
import { SessionManager } from '../whatsapp/session-manager.service';
import type { IncomingMessage } from '../whatsapp/whatsapp-gateway.interface';
import { quotedPreviews } from '../inbox/quoted';
import { detectHdChild } from './hd-pairing';
import { HdPairer } from './hd-pairer';
import { storeMedia } from './media-storage';
import { PrismaHdStore } from './prisma-hd-store';

/**
 * Langkah 1 alur pesan: buang duplikat, simpan pesan dan medianya
 * (termasuk yang dikirim dari HP), lalu serahkan ke antrian balasan.
 */
@Injectable()
export class IngestService implements OnModuleInit {
  private readonly log = new Logger(IngestService.name);
  private readonly hd: HdPairer;
  /** Satu rantai per chat agar induk/anak HD dan duplikat tidak balapan. */
  private readonly chains = new Map<string, Promise<void>>();

  constructor(
    private readonly db: PrismaService,
    private readonly sessions: SessionManager,
    private readonly settings: SettingsService,
    private readonly events: EventsService,
    private readonly agent: AgentService,
    private readonly actions: ActionsService,
  ) {
    this.hd = new HdPairer(new PrismaHdStore(db));
  }

  onModuleInit() {
    this.sessions.setHandlers({
      onMessage: (m) => this.serial(`${m.sessionId}/${m.chatJid}`, () => this.handle(m)),
      onAck: (s, id, ack) => this.handleAck(s, id, ack),
    });
  }

  private serial(key: string, fn: () => Promise<void>): Promise<void> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev
      .then(fn)
      .catch((e: Error) => this.log.error(`gagal memproses pesan (${key}): ${e.message}`, e.stack));
    this.chains.set(key, next);
    void next.finally(() => {
      if (this.chains.get(key) === next) this.chains.delete(key);
    });
    return next;
  }

  private mediaDir() {
    return resolveFromRoot(this.settings.str('media.dir'));
  }

  private isRecent(ts: Date | undefined) {
    if (!ts) return true;
    return Date.now() - ts.getTime() <= this.settings.num('reply.max_age_min') * 60_000;
  }

  async handle(m: IncomingMessage) {
    const raw = m.raw as { message?: proto.IMessage };

    // FR-G5: pesan anak HD = varian HD induknya; bukan gelembung baru, tidak memicu AI atau jeda.
    const child = detectHdChild(raw.message);
    if (child) {
      await this.handleHdChild(m, child.parentWaMessageId);
      return;
    }

    // FR-C2: reaksi menempel pada pesannya; bukan gelembung baru, tidak memicu AI atau jeda.
    if (m.messageType === 'reactionMessage') {
      await this.handleReaction(m, raw.message);
      return;
    }

    if (await this.db.message.findUnique({ where: { waMessageId: m.waMessageId }, select: { id: true } })) return;

    const isGroup = isGroupJid(m.chatJid);
    const contact = await this.upsertContact(m, isGroup);
    const chat = await this.upsertChat(m, isGroup, isGroup ? undefined : contact?.id);
    const senderType = resolveSenderType(m.senderType, undefined);

    const row = await this.db.message.create({
      data: {
        chatId: chat.id,
        waMessageId: m.waMessageId,
        direction: m.fromMe ? 'out' : 'in',
        senderType,
        participant: m.participant,
        participantAlt: m.participantAlt,
        receiverNumber: m.receiverJid,
        messageType: m.messageType,
        text: m.text,
        mentionsBot: m.mentionsBot,
        replyToWaId: m.replyToWaId,
        raw: JSON.parse(JSON.stringify(m.raw, BufferJSON.replacer)) as Prisma.InputJsonValue,
        waTimestamp: m.timestamp ?? new Date(),
      },
    });

    let media = null;
    if (m.media) {
      media = await this.saveMedia(m, row.id);
      if (media?.id) await this.hd.onParentStored(m.sessionId, m.waMessageId, media.id);
    }

    await this.db.chat.update({
      where: { id: chat.id },
      data: {
        lastMessageAt: row.waTimestamp > (chat.lastMessageAt ?? new Date(0)) ? row.waTimestamp : undefined,
        ...(senderType === 'contact' ? { unreadCount: { increment: 1 } } : {}),
      },
    });
    this.events.emit({
      type: 'message.new',
      chatId: chat.id,
      sessionId: m.sessionId,
      message: { ...serializeMessage({ ...row, media }), quoted: (await quotedPreviews(this.db, chat.id, [row])).get(m.replyToWaId ?? '') ?? null },
    });

    const recent = this.isRecent(m.timestamp);
    if (senderType === 'human_phone' && recent) await this.applyHumanPause(chat.id, 'human_phone');
    if (senderType !== 'contact' || !recent) return;
    // FR-K6: `YA <kode>` diputuskan di sini, tanpa model, juga saat AI dijeda.
    if (!isGroup && contact && (await this.actions.handleReply({ sessionId: m.sessionId, chatId: chat.id, contact, text: m.text }))) return;
    this.agent.enqueue(chat.id);
  }

  private async handleReaction(m: IncomingMessage, message: proto.IMessage | undefined) {
    const reaction = normalizeMessageContent(message)?.reactionMessage;
    if (!reaction?.key?.id) return;
    const target = await this.db.message.findFirst({
      where: { waMessageId: reaction.key.id, chat: { sessionId: m.sessionId, remoteJid: m.chatJid } },
      select: { id: true, chatId: true, reactions: true },
    });
    if (!target) return;
    const sender = m.fromMe ? 'me' : (m.participantAlt ?? m.participant ?? m.chatJidAlt ?? m.chatJid);
    const reactions = { ...((target.reactions as Record<string, string> | null) ?? {}) };
    // Teks kosong = reaksi ditarik.
    if (reaction.text) reactions[sender] = reaction.text.slice(0, 16);
    else delete reactions[sender];
    await this.db.message.update({ where: { id: target.id }, data: { reactions } });
    this.events.emit({ type: 'message.reaction', chatId: target.chatId, waMessageId: reaction.key.id, reactions });
  }

  /** FR-E1: balasan manusia menjeda AI. Dipakai juga oleh inbox (human_web). */
  async applyHumanPause(chatId: number, senderType: 'human_phone' | 'human_web') {
    const chat = await this.db.chat.findUniqueOrThrow({ where: { id: chatId } });
    const until = computeHumanPause({
      senderType,
      pauseEnabled: this.settings.bool('pause.enabled'),
      globalMinutes: this.settings.num('pause.minutes'),
      chatMinutes: chat.pauseMinutes,
      now: new Date(),
      currentPausedUntil: chat.aiPausedUntil,
    });
    if (!until) return;
    await this.db.chat.update({ where: { id: chatId }, data: { aiPausedUntil: until } });
    this.events.emit({ type: 'chat.updated', chatId, sessionId: chat.sessionId });
  }

  private async upsertContact(m: IncomingMessage, isGroup: boolean) {
    // Grup: kontak = pengirim (untuk daftar blokir dan label). Pesan dari bot sendiri tidak punya kontak.
    if (m.fromMe && isGroup) return null;
    const lid = isGroup ? m.participant : m.chatJid;
    let phoneJid = toPhoneJid(isGroup ? m.participantAlt : m.chatJidAlt) ?? (lid && !isLidJid(lid) ? toPhoneJid(lid) : null);
    if (!phoneJid && lid && isLidJid(lid)) {
      // Cadangan: pemetaan LID -> nomor dari Baileys (FR-B2).
      phoneJid = toPhoneJid(await this.sessions.gateway.resolvePhoneForLid(m.sessionId, lid).catch(() => null));
    }
    if (!phoneJid && !lid) return null;
    const key = phoneJid ?? lid!;
    const lidValue = lid && isLidJid(lid) ? jidNormalizedUser(lid) : undefined;
    const pushName = !m.fromMe ? m.pushName : undefined;
    return this.db.contact.upsert({
      where: { sessionId_phoneJid: { sessionId: m.sessionId, phoneJid: key } },
      create: { sessionId: m.sessionId, phoneJid: key, lid: lidValue, pushName },
      update: { ...(lidValue ? { lid: lidValue } : {}), ...(pushName ? { pushName } : {}) },
    });
  }

  private async upsertChat(m: IncomingMessage, isGroup: boolean, contactId?: number) {
    const existing = await this.db.chat.findUnique({ where: { sessionId_remoteJid: { sessionId: m.sessionId, remoteJid: m.chatJid } } });
    if (existing) {
      if (!existing.contactId && contactId) return this.db.chat.update({ where: { id: existing.id }, data: { contactId } });
      return existing;
    }
    const title = isGroup ? await this.sessions.groupSubject(m.sessionId, m.chatJid) : undefined;
    return this.db.chat.upsert({
      where: { sessionId_remoteJid: { sessionId: m.sessionId, remoteJid: m.chatJid } },
      create: { sessionId: m.sessionId, remoteJid: m.chatJid, type: isGroup ? 'group' : 'private', contactId, title },
      update: {},
    });
  }

  private async saveMedia(m: IncomingMessage, messageId: bigint) {
    const base = { messageId, kind: m.media!.kind, mime: m.media!.mime, fileName: m.media!.fileName };
    try {
      const buf = await this.sessions.gateway.downloadMedia(m.sessionId, m.raw);
      const f = await storeMedia(this.mediaDir(), m.sessionId, buf, m.media!.mime);
      return this.db.media.create({ data: { ...base, sha256: f.sha256, path: f.path, size: f.size } });
    } catch (e) {
      this.log.warn(`gagal unduh media ${m.waMessageId}: ${(e as Error).message}`);
      return this.db.media.create({ data: { ...base, error: (e as Error).message.slice(0, 500) } });
    }
  }

  private async handleHdChild(m: IncomingMessage, parentWaMessageId: string) {
    let file = { waMessageId: m.waMessageId, sha256: null as string | null, path: null as string | null, size: null as number | null };
    try {
      const buf = await this.sessions.gateway.downloadMedia(m.sessionId, m.raw);
      file = { waMessageId: m.waMessageId, ...(await storeMedia(this.mediaDir(), m.sessionId, buf, m.media?.mime)) };
    } catch (e) {
      this.log.warn(`gagal unduh HD ${m.waMessageId}: ${(e as Error).message}`);
    }
    const result = await this.hd.onChild(m.sessionId, parentWaMessageId, file);
    this.log.debug(`HD ${m.waMessageId} -> induk ${parentWaMessageId}: ${result}`);
  }

  async handleAck(_sessionId: string, waMessageId: string, ack: number) {
    const row = await this.db.message.findUnique({ where: { waMessageId }, select: { id: true, chatId: true, ack: true } });
    if (!row || (row.ack ?? 0) >= ack) return;
    await this.db.message.update({ where: { id: row.id }, data: { ack } });
    this.events.emit({ type: 'message.ack', chatId: row.chatId, waMessageId, ack });
  }
}
