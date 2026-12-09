import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { BufferJSON } from '@whiskeysockets/baileys';
import { AgentService } from '../agent/agent.service';
import type { AuthedRequest } from '../auth/auth.guard';
import { AuditService } from '../common/audit.service';
import { body, optBool, optInt, parseId, reqString } from '../common/validate';
import { EventsService } from '../events/events.service';
import { IngestService } from '../ingest/ingest.service';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService, serializeMessage } from '../whatsapp/outbox.service';
import { SessionManager } from '../whatsapp/session-manager.service';

/** Inbox (PRD § C dan § E). Pencarian dan filter lanjutan menyusul di Fase 2. */
@Controller('chats')
export class InboxController {
  constructor(
    private readonly db: PrismaService,
    private readonly outbox: OutboxService,
    private readonly ingest: IngestService,
    private readonly sessions: SessionManager,
    private readonly events: EventsService,
    private readonly audit: AuditService,
    private readonly agent: AgentService,
  ) {}

  @Get()
  async list(@Query('sessionId') sessionId?: string, @Query('before') before?: string, @Query('limit') limit?: string) {
    const take = Math.min(Number(limit) || 50, 200);
    const chats = await this.db.chat.findMany({
      where: { ...(sessionId ? { sessionId } : {}), ...(before ? { lastMessageAt: { lt: new Date(before) } } : {}) },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take,
      include: {
        contact: true,
        messages: { orderBy: { waTimestamp: 'desc' }, take: 1, select: { text: true, senderType: true, messageType: true, waTimestamp: true } },
      },
    });
    return chats.map(({ messages, ...c }) => ({ ...c, lastMessage: messages[0] ?? null }));
  }

  private async getChat(id: string) {
    const chat = await this.db.chat.findUnique({ where: { id: parseId(id) }, include: { contact: true, session: { select: { id: true, name: true } } } });
    if (!chat) throw new NotFoundException('Chat tidak ada');
    return chat;
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.getChat(id);
  }

  @Get(':id/messages')
  async messages(@Param('id') id: string, @Query('before') before?: string, @Query('limit') limit?: string) {
    const chat = await this.getChat(id);
    const take = Math.min(Number(limit) || 50, 200);
    const rows = await this.db.message.findMany({
      where: { chatId: chat.id, ...(before ? { id: { lt: BigInt(before) } } : {}) },
      orderBy: { id: 'desc' },
      take,
      include: { media: true, llmCall: { select: { model: true, inputTokens: true, outputTokens: true, costUsd: true, latencyMs: true } } },
    });
    return rows.reverse().map((m) =>
      serializeMessage({ ...m, media: m.media ? serializeMessage(m.media) : null, llmCall: m.llmCall ? { ...m.llmCall, costUsd: Number(m.llmCall.costUsd) } : null }),
    );
  }

  /** FR-C7: tanda dibaca dikirim ke WhatsApp hanya saat admin membuka chat. */
  @Post(':id/read')
  @HttpCode(200)
  async read(@Param('id') id: string) {
    const chat = await this.getChat(id);
    const unread = await this.db.message.findMany({
      where: { chatId: chat.id, senderType: 'contact' },
      orderBy: { waTimestamp: 'desc' },
      take: Math.max(chat.unreadCount, 1),
      select: { raw: true },
    });
    const raws = unread.map((m) => JSON.parse(JSON.stringify(m.raw), BufferJSON.reviver));
    await this.sessions.gateway.markRead(chat.sessionId, raws).catch(() => undefined);
    await this.db.chat.update({ where: { id: chat.id }, data: { unreadCount: 0 } });
    this.events.emit({ type: 'chat.updated', chatId: chat.id, sessionId: chat.sessionId });
    return { ok: true };
  }

  /** FR-C6: balasan manual (teks) dari web; menjeda AI (FR-E1). */
  @Post(':id/messages')
  async send(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const chat = await this.getChat(id);
    const text = reqString(body(raw), 'text', { max: 4096 });
    const row = await this.outbox.sendText({ chatId: chat.id, text, senderType: 'human_web' });
    await this.ingest.applyHumanPause(chat.id, 'human_web');
    await this.audit.record(`admin:${req.admin!.id}`, 'message.sent_web', { chatId: chat.id, waMessageId: row.waMessageId });
    return serializeMessage(row);
  }

  /** FR-E3: jeda manual, termasuk tanpa batas. */
  @Post(':id/pause')
  @HttpCode(200)
  async pause(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const chat = await this.getChat(id);
    const b = body(raw ?? {});
    const indefinite = optBool(b, 'indefinite') ?? false;
    const minutes = optInt(b, 'minutes', 1, 525_600);
    if (!indefinite && !minutes) throw new BadRequestException('Isi minutes atau indefinite: true');
    await this.db.chat.update({
      where: { id: chat.id },
      data: indefinite ? { aiPausedIndefinitely: true } : { aiPausedUntil: new Date(Date.now() + minutes! * 60_000) },
    });
    await this.audit.record(`admin:${req.admin!.id}`, 'chat.paused', { chatId: chat.id, minutes, indefinite });
    this.events.emit({ type: 'chat.updated', chatId: chat.id, sessionId: chat.sessionId });
    return this.getChat(id);
  }

  /** FR-E3: aktifkan AI lagi; juga menghapus tanda "butuh manusia". */
  @Post(':id/resume')
  @HttpCode(200)
  async resume(@Param('id') id: string, @Req() req: AuthedRequest) {
    const chat = await this.getChat(id);
    await this.agent.resume(chat.id);
    await this.audit.record(`admin:${req.admin!.id}`, 'chat.resumed', { chatId: chat.id });
    return this.getChat(id);
  }

  /** FR-B8: tambah/hapus dari daftar izin dengan satu klik; juga blokir. */
  @Patch(':id')
  async update(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const chat = await this.getChat(id);
    const b = body(raw);
    const allowlisted = optBool(b, 'allowlisted');
    const blocked = optBool(b, 'blocked');
    const pauseMinutes = optInt(b, 'pauseMinutes', 0, 525_600);
    if (chat.type === 'private' && chat.contactId && (allowlisted !== undefined || blocked !== undefined)) {
      await this.db.contact.update({ where: { id: chat.contactId }, data: { allowlisted, blocked } });
    } else {
      await this.db.chat.update({ where: { id: chat.id }, data: { allowlisted, blocked } });
    }
    if (pauseMinutes !== undefined) await this.db.chat.update({ where: { id: chat.id }, data: { pauseMinutes } });
    await this.audit.record(`admin:${req.admin!.id}`, 'chat.updated', { chatId: chat.id, allowlisted, blocked, pauseMinutes });
    this.events.emit({ type: 'chat.updated', chatId: chat.id, sessionId: chat.sessionId });
    return this.getChat(id);
  }
}
