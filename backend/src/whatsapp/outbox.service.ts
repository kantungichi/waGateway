import { Injectable, Logger } from '@nestjs/common';
import { BufferJSON } from '@whiskeysockets/baileys';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { SessionManager } from './session-manager.service';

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

  async sendText(opts: { chatId: number; text: string; senderType: 'ai' | 'human_web'; personaName?: string }) {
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
        messageType: 'conversation',
        text: opts.text,
        ack: 0,
        personaName: opts.personaName,
      },
    });
    await this.db.chat.update({ where: { id: chat.id }, data: { lastMessageAt: row.waTimestamp } });
    this.events.emit({ type: 'message.new', chatId: chat.id, sessionId: chat.sessionId, message: serializeMessage(row) });
    try {
      await gw.send(chat.sessionId, chat.remoteJid, { text: opts.text }, { messageId: waMessageId });
      // Simpan bentuk pesan untuk getMessage (pengiriman ulang, keputusan teknis 4).
      await this.db.message.update({
        where: { id: row.id },
        data: { raw: JSON.parse(JSON.stringify({ key: { id: waMessageId, fromMe: true, remoteJid: chat.remoteJid }, message: { conversation: opts.text } }, BufferJSON.replacer)) },
      });
      return row;
    } catch (e) {
      this.log.error(`gagal kirim ke chat ${chat.id}: ${(e as Error).message}`);
      await this.db.message.update({ where: { id: row.id }, data: { ack: -1 } });
      this.events.emit({ type: 'message.ack', chatId: chat.id, waMessageId, ack: -1 });
      throw e;
    }
  }
}

/** BigInt tidak bisa di-JSON-kan; ubah jadi string untuk API dan SSE. */
export function serializeMessage<T extends { id: bigint; raw?: unknown }>(m: T) {
  const { raw: _raw, ...rest } = m;
  return JSON.parse(JSON.stringify(rest, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) as Omit<T, 'raw'>;
}
