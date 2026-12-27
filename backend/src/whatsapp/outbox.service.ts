import { Injectable, Logger } from '@nestjs/common';
import { BufferJSON } from '@whiskeysockets/baileys';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { SessionManager } from './session-manager.service';
import type { OutgoingContent } from './whatsapp-gateway.interface';

/**
 * Kirim pesan keluar. Baris pesan dibuat dengan `sender_type` SEBELUM
 * `sendMessage` (PRD § D), sehingga event upsert untuk pesan kita sendiri
 * dikenali dari DB, juga setelah restart.
 */
@Injectable()
export class OutboxService {
  private readonly log = new Logger(OutboxService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly sessions: SessionManager,
    private readonly events: EventsService,
  ) {}

  sendText(opts: { chatId: number; text: string; senderType: 'ai' | 'human_web'; personaName?: string }) {
    return this.dispatch({ ...opts, messageType: 'conversation', content: { text: opts.text } });
  }

  /** FR-C6: lampiran dari web. File sudah tersimpan di folder media sebelum dikirim. */
  sendMedia(opts: {
    chatId: number;
    senderType: 'human_web';
    kind: 'image' | 'document';
    buffer: Buffer;
    mime: string;
    fileName: string;
    caption?: string;
    stored: { sha256: string; path: string; size: number };
  }) {
    const { buffer, mime, fileName, caption } = opts;
    return this.dispatch({
      chatId: opts.chatId,
      senderType: opts.senderType,
      text: caption,
      messageType: opts.kind === 'image' ? 'imageMessage' : 'documentMessage',
      content: opts.kind === 'image' ? { image: { buffer, caption } } : { document: { buffer, mimetype: mime, fileName, caption } },
      media: { kind: opts.kind, mime, fileName, ...opts.stored },
    });
  }

  private async dispatch(opts: {
    chatId: number;
    senderType: 'ai' | 'human_web';
    personaName?: string;
    text?: string;
    messageType: string;
    content: OutgoingContent;
    media?: { kind: string; mime: string; fileName: string; sha256: string; path: string; size: number };
  }) {
    const chat = await this.db.chat.findUniqueOrThrow({ where: { id: opts.chatId } });
    const gw = this.sessions.gateway;
    const waMessageId = gw.newMessageId(chat.sessionId);
    const row = await this.db.message.create({
      data: {
        chatId: chat.id,
        waMessageId,
        direction: 'out',
        senderType: opts.senderType,
        receiverNumber: gw.linkedJid(chat.sessionId),
        messageType: opts.messageType,
        text: opts.text,
        ack: 0,
        personaName: opts.personaName,
        ...(opts.media ? { media: { create: opts.media } } : {}),
      },
      include: { media: true },
    });
    await this.db.chat.update({ where: { id: chat.id }, data: { lastMessageAt: row.waTimestamp } });
    this.events.emit({ type: 'message.new', chatId: chat.id, sessionId: chat.sessionId, message: serializeMessage(row) });
    try {
      let raw: unknown = { key: { id: waMessageId, fromMe: true, remoteJid: chat.remoteJid }, message: { conversation: opts.text } };
      let known = !opts.media;
      await gw.send(chat.sessionId, chat.remoteJid, opts.content, {
        messageId: waMessageId,
        onSent: (sent) => {
          if (opts.media) [raw, known] = [sent, true];
        },
      });
      // Simpan bentuk pesan untuk getMessage (pengiriman ulang, keputusan teknis 4).
      if (known) await this.db.message.update({ where: { id: row.id }, data: { raw: JSON.parse(JSON.stringify(raw, BufferJSON.replacer)) } });
      return row;
    } catch (e) {
      this.log.error(`gagal kirim ke chat ${chat.id}: ${(e as Error).message}`);
      await this.db.message.update({ where: { id: row.id }, data: { ack: -1 } });
      this.events.emit({ type: 'message.ack', chatId: chat.id, waMessageId, ack: -1 });
      throw e;
    }
  }
}

type MediaRow = { id: bigint; kind: string; mime: string | null; fileName: string | null; size: number | null; path: string | null; sizeHd: number | null; pathHd: string | null; error: string | null };

/** Media untuk dashboard: tanpa path server, cukup tanda file tersedia dan ada HD. */
export function serializeMedia(m: MediaRow) {
  return {
    id: m.id.toString(),
    kind: m.kind,
    mime: m.mime,
    fileName: m.fileName,
    size: m.size,
    sizeHd: m.sizeHd,
    available: !!(m.path || m.pathHd),
    hd: !!m.pathHd,
    error: m.error,
  };
}

/** BigInt tidak bisa di-JSON-kan; ubah jadi string untuk API dan SSE. */
export function serializeMessage<T extends { id: bigint; raw?: unknown; media?: MediaRow | null }>(m: T) {
  const { raw: _raw, media, ...rest } = m;
  const plain = JSON.parse(JSON.stringify(rest, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  return { ...plain, media: media ? serializeMedia(media) : null } as Omit<T, 'raw' | 'media'> & { media: ReturnType<typeof serializeMedia> | null };
}
