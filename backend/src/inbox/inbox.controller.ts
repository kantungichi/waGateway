import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import { BufferJSON } from '@whiskeysockets/baileys';
import { AgentService } from '../agent/agent.service';
import type { AuthedRequest } from '../auth/auth.guard';
import { AuditService } from '../common/audit.service';
import { resolveFromRoot } from '../common/paths';
import { body, optBool, optInt, optString, parseId, reqString } from '../common/validate';
import { EventsService } from '../events/events.service';
import { IngestService } from '../ingest/ingest.service';
import { storeMedia } from '../ingest/media-storage';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { OutboxService, serializeMessage } from '../whatsapp/outbox.service';
import { SessionManager } from '../whatsapp/session-manager.service';
import { chatWhere, like } from './chat-query';
import { quotedPreviews } from './quoted';
import { checkUpload, detectImageMime, UPLOAD_HARD_LIMIT, type UploadedFileLike } from './upload';

const takeOf = (limit?: string) => Math.min(Math.max(Math.trunc(Number(limit)) || 50, 1), 200);

function messageId(v: string): bigint {
  if (!/^\d{1,18}$/.test(v)) throw new BadRequestException('ID pesan tidak valid');
  return BigInt(v);
}

/** `summaryUntilId` (BigInt) hanya untuk server. */
function plain<T extends { summaryUntilId: bigint | null }>(c: T) {
  const { summaryUntilId: _id, ...rest } = c;
  return rest;
}

/** Inbox (PRD § C dan § E). */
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
    private readonly settings: SettingsService,
  ) {}

  /** FR-C5: daftar chat dengan filter dan pencarian nama/nomor di server. */
  @Get()
  async list(
    @Query('sessionId') sessionId?: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
    @Query('filter') filter?: string,
    @Query('q') q?: string,
  ) {
    const beforeDate = before ? new Date(before) : null;
    if (beforeDate && Number.isNaN(beforeDate.getTime())) throw new BadRequestException('before tidak valid');
    const chats = await this.db.chat.findMany({
      where: { AND: [chatWhere({ sessionId, filter, q, now: new Date() }), beforeDate ? { lastMessageAt: { lt: beforeDate } } : {}] },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: takeOf(limit),
      include: {
        contact: true,
        messages: { orderBy: { waTimestamp: 'desc' }, take: 1, select: { text: true, senderType: true, messageType: true, waTimestamp: true } },
      },
    });
    return chats.map(({ messages, ...c }) => ({ ...plain(c), lastMessage: messages[0] ?? null }));
  }

  /** FR-C5: cari teks di seluruh riwayat; `ai=1` hanya balasan AI (FR-D2). */
  @Get('search')
  async search(
    @Query('q') q?: string,
    @Query('sessionId') sessionId?: string,
    @Query('chatId') chatId?: string,
    @Query('ai') ai?: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ) {
    const query = q?.trim() ?? '';
    if (query.length < 2) throw new BadRequestException('Kata pencarian minimal 2 huruf');
    const rows = await this.db.message.findMany({
      where: {
        // Nama file dokumen ikut dicari.
        OR: [{ text: like(query) }, { media: { fileName: like(query) } }],
        ...(before ? { id: { lt: messageId(before) } } : {}),
        ...(ai ? { senderType: 'ai' } : {}),
        chat: { ...(sessionId ? { sessionId } : {}), ...(chatId ? { id: parseId(chatId, 'chatId') } : {}) },
      },
      orderBy: { id: 'desc' },
      take: takeOf(limit),
      include: { media: true, chat: { select: { id: true, sessionId: true, type: true, title: true, remoteJid: true, contact: { select: { name: true, pushName: true, phoneJid: true } } } } },
    });
    return rows.map((m) => serializeMessage(m));
  }

  private async getChat(id: string) {
    const chat = await this.db.chat.findUnique({ where: { id: parseId(id) }, include: { contact: true, session: { select: { id: true, name: true } } } });
    if (!chat) throw new NotFoundException('Chat tidak ada');
    return plain(chat);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.getChat(id);
  }

  /**
   * Riwayat bertahap: `before`/`after` = lebih lama/baru dari ID itu,
   * `around` = di sekitar satu pesan (hasil pencarian). `ai=1` hanya balasan AI (FR-D2).
   */
  @Get(':id/messages')
  async messages(
    @Param('id') id: string,
    @Query('before') before?: string,
    @Query('after') after?: string,
    @Query('around') around?: string,
    @Query('ai') ai?: string,
    @Query('limit') limit?: string,
  ) {
    const chat = await this.getChat(id);
    const take = takeOf(limit);
    const page = (id: Prisma.BigIntFilter | undefined, order: 'asc' | 'desc', n: number) => this.db.message.findMany({
      where: { chatId: chat.id, ...(id ? { id } : {}), ...(ai ? { senderType: 'ai' } : {}) },
      orderBy: { id: order },
      take: n,
      include: { media: true, llmCall: { select: { model: true, inputTokens: true, outputTokens: true, costUsd: true, latencyMs: true } } },
    });
    let rows: Awaited<ReturnType<typeof page>>;
    if (around) {
      const pivot = messageId(around);
      const [older, newer] = await Promise.all([page({ lte: pivot }, 'desc', take), page({ gt: pivot }, 'asc', take)]);
      rows = [...older.reverse(), ...newer];
    } else if (after) {
      rows = await page({ gt: messageId(after) }, 'asc', take);
    } else {
      rows = (await page(before ? { lt: messageId(before) } : undefined, 'desc', take)).reverse();
    }
    const quoted = await quotedPreviews(this.db, chat.id, rows);
    return rows.map((m) =>
      serializeMessage({ ...m, quoted: quoted.get(m.replyToWaId ?? '') ?? null, llmCall: m.llmCall ? { ...m.llmCall, costUsd: Number(m.llmCall.costUsd) } : null }),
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

  /** FR-C6: kirim lampiran (foto atau dokumen) dari web; juga menjeda AI. */
  @Post(':id/attachments')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: UPLOAD_HARD_LIMIT, files: 1 } }))
  async attach(@Param('id') id: string, @UploadedFile() upload: UploadedFileLike | undefined, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const chat = await this.getChat(id);
    const file = checkUpload(upload, this.settings.num('media.upload_max_mb'));
    const caption = optString(body(raw ?? {}), 'caption', 1024)?.trim() || undefined;
    if (this.sessions.status(chat.sessionId) !== 'connected') throw new BadRequestException('Sesi WhatsApp tidak tersambung');
    const imageMime = await detectImageMime(file.buffer);
    const mime = imageMime ?? file.mimetype;
    const stored = await storeMedia(resolveFromRoot(this.settings.str('media.dir')), chat.sessionId, file.buffer, mime);
    const row = await this.outbox.sendMedia({
      chatId: chat.id,
      senderType: 'human_web',
      kind: imageMime ? 'image' : 'document',
      buffer: file.buffer,
      mime,
      fileName: file.originalname,
      caption,
      stored,
    });
    await this.ingest.applyHumanPause(chat.id, 'human_web');
    await this.audit.record(`admin:${req.admin!.id}`, 'message.sent_web', { chatId: chat.id, waMessageId: row.waMessageId, sha256: stored.sha256 });
    return serializeMessage(row);
  }

  /** FR-H3: catatan kontak (nama, peran, catatan bebas) yang ikut dibaca AI. */
  @Patch(':id/contact')
  async updateContact(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const chat = await this.getChat(id);
    if (chat.type !== 'private' || !chat.contactId) throw new BadRequestException('Catatan hanya untuk chat pribadi');
    const b = body(raw);
    const field = (k: string, max: number) => {
      const v = optString(b, k, max);
      return v === undefined ? undefined : v.trim() || null;
    };
    await this.db.contact.update({ where: { id: chat.contactId }, data: { name: field('name', 100), role: field('role', 100), notes: field('notes', 2000) } });
    // Isi catatan tidak disalin ke log audit.
    await this.audit.record(`admin:${req.admin!.id}`, 'contact.notes_updated', { chatId: chat.id, contactId: chat.contactId });
    this.events.emit({ type: 'chat.updated', chatId: chat.id, sessionId: chat.sessionId });
    return this.getChat(id);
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
    const personaId = optInt(b, 'personaId', 1);
    if (personaId !== undefined) {
      // FR-F2: persona khusus hanya per grup; null = kembali ke persona sesi.
      if (chat.type !== 'group') throw new BadRequestException('Persona khusus hanya untuk grup');
      if (personaId !== null && !(await this.db.persona.count({ where: { id: personaId } }))) throw new BadRequestException('Persona tidak ada');
      await this.db.chat.update({ where: { id: chat.id }, data: { personaId } });
    }
    if (chat.type === 'private' && chat.contactId && (allowlisted !== undefined || blocked !== undefined)) {
      await this.db.contact.update({ where: { id: chat.contactId }, data: { allowlisted, blocked } });
    } else {
      await this.db.chat.update({ where: { id: chat.id }, data: { allowlisted, blocked } });
    }
    if (pauseMinutes !== undefined) await this.db.chat.update({ where: { id: chat.id }, data: { pauseMinutes } });
    await this.audit.record(`admin:${req.admin!.id}`, 'chat.updated', { chatId: chat.id, allowlisted, blocked, pauseMinutes, personaId });
    this.events.emit({ type: 'chat.updated', chatId: chat.id, sessionId: chat.sessionId });
    return this.getChat(id);
  }
}
