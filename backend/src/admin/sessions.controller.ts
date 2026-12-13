import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { AuthedRequest } from '../auth/auth.guard';
import { parseActiveHours } from '../common/active-hours';
import { AuditService } from '../common/audit.service';
import { body, optBool, optInt, optString, reqString } from '../common/validate';
import { PrismaService } from '../prisma/prisma.service';
import { SessionManager } from '../whatsapp/session-manager.service';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Halaman Sesi WhatsApp (PRD § A). */
@Controller('sessions')
export class SessionsController {
  constructor(
    private readonly db: PrismaService,
    private readonly sessions: SessionManager,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async list() {
    const rows = await this.db.waSession.findMany({ orderBy: { id: 'asc' }, include: { persona: { select: { id: true, name: true } } } });
    return rows.map((s) => ({ ...s, liveStatus: this.sessions.status(s.id), qr: this.sessions.latestQr(s.id) }));
  }

  /** Tambah sesi (kanal logis). ID huruf besar/angka, mis. "SMK". */
  @Post()
  async create(@Body() raw: unknown, @Req() req: AuthedRequest) {
    const b = body(raw);
    const id = reqString(b, 'id', { max: 20 }).trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,20}$/.test(id)) throw new BadRequestException('ID sesi 2–20 karakter: huruf, angka, - atau _');
    const name = reqString(b, 'name', { max: 100 }).trim();
    if (!name) throw new BadRequestException('Nama sesi wajib diisi');
    return this.sessions.create(id, name, `admin:${req.admin!.id}`);
  }

  /** Hapus permanen beserta kontak, chat, dan pesan. Dashboard meminta nama sesi diketik ulang. */
  @Delete(':id')
  async remove(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const s = await this.db.waSession.findUnique({ where: { id } });
    if (!s) throw new NotFoundException(`Sesi ${id} tidak ada`);
    // Lapisan kedua di server: konfirmasi nama harus persis sama.
    if (optString(body(raw ?? {}), 'confirmName', 100) !== s.name) throw new BadRequestException('Nama sesi konfirmasi tidak cocok');
    return { ok: true, ...(await this.sessions.remove(id, `admin:${req.admin!.id}`)) };
  }

  @Get(':id/qr')
  qr(@Param('id') id: string) {
    return this.sessions.latestQr(id);
  }

  /** FR-A1/FR-A6: tautkan nomor (baru) lewat QR, atau kode pairing bila `pairingPhone` diisi. */
  @Post(':id/link')
  @HttpCode(200)
  async link(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const pairingPhone = optString(body(raw ?? {}), 'pairingPhone', 20);
    await this.sessions.link(id, pairingPhone?.replace(/\D/g, '').replace(/^0/, '62') || undefined);
    await this.audit.record(`admin:${req.admin!.id}`, 'session.link', { sessionId: id, pairing: !!pairingPhone });
    return { ok: true };
  }

  @Post(':id/restart')
  @HttpCode(200)
  async restart(@Param('id') id: string, @Req() req: AuthedRequest) {
    await this.sessions.restart(id);
    await this.audit.record(`admin:${req.admin!.id}`, 'session.restart', { sessionId: id });
    return { ok: true };
  }

  @Post(':id/logout')
  @HttpCode(200)
  async logout(@Param('id') id: string, @Req() req: AuthedRequest) {
    await this.sessions.logout(id, `admin:${req.admin!.id}`);
    return { ok: true };
  }

  @Post(':id/disable')
  @HttpCode(200)
  async disable(@Param('id') id: string, @Req() req: AuthedRequest) {
    await this.sessions.disable(id, `admin:${req.admin!.id}`);
    return { ok: true };
  }

  /** FR-B1 (AI per sesi), FR-B5 (jam aktif), persona per sesi. */
  @Patch(':id')
  async update(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const b = body(raw);
    const data: Prisma.WaSessionUpdateInput = {};
    const name = optString(b, 'name', 100);
    if (name !== undefined) data.name = name;
    const aiEnabled = optBool(b, 'aiEnabled');
    if (aiEnabled !== undefined) data.aiEnabled = aiEnabled;
    const personaId = optInt(b, 'personaId', 1);
    if (personaId !== undefined) data.persona = personaId === null ? { disconnect: true } : { connect: { id: personaId } };
    if ('activeHours' in b) {
      try {
        // null = kembali ikut `hours.default`.
        data.activeHours = b.activeHours === null ? Prisma.DbNull : parseActiveHours(b.activeHours);
      } catch (e) {
        throw new BadRequestException((e as Error).message);
      }
    }
    const s = await this.db.waSession.update({ where: { id }, data });
    await this.audit.record(`admin:${req.admin!.id}`, 'session.updated', { sessionId: id, fields: Object.keys(data) });
    return s;
  }

  /** FR-B3: grup yang diikuti nomor bot, untuk dipilih ke daftar izin. */
  @Get(':id/groups')
  async groups(@Param('id') id: string, @Query('refresh') refresh?: string) {
    const live = await this.sessions.listGroups(id, refresh === '1');
    const chats = await this.db.chat.findMany({ where: { sessionId: id, type: 'group' } });
    const byJid = new Map(chats.map((c) => [c.remoteJid, c]));
    return live.map((g) => ({ ...g, allowlisted: !!byJid.get(g.id)?.allowlisted, blocked: !!byJid.get(g.id)?.blocked, chatId: byJid.get(g.id)?.id ?? null }));
  }
}
