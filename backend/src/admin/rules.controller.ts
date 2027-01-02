import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { AuthedRequest } from '../auth/auth.guard';
import { AuditService } from '../common/audit.service';
import { isGroupJid, toPhoneJid } from '../common/phone';
import { body, optBool, optString, parseId, reqString } from '../common/validate';
import { PrismaService } from '../prisma/prisma.service';
import { SessionManager } from '../whatsapp/session-manager.service';

const ACCESS = ['none', 'read', 'read_write'];

/** PRD § Aturan akses tool: "baca dan tulis" hanya untuk nomor tepercaya; mencabut kepercayaan menurunkannya ke "baca". */
export function resolveAccess(current: { trusted: boolean; accessLevel: string }, patch: { trusted?: boolean; accessLevel?: string }): string {
  if (patch.accessLevel !== undefined && !ACCESS.includes(patch.accessLevel)) throw new BadRequestException('Tingkat akses tidak dikenal');
  const trusted = patch.trusted ?? current.trusted;
  const level = patch.accessLevel ?? current.accessLevel;
  if (level !== 'read_write' || trusted) return level;
  if (patch.accessLevel === 'read_write') throw new BadRequestException('Akses baca dan tulis hanya untuk nomor tepercaya');
  return 'read';
}

/** Halaman Aturan Balas (PRD § B): daftar izin kontak dan grup, daftar blokir. */
@Controller('rules')
export class RulesController {
  constructor(
    private readonly db: PrismaService,
    private readonly sessions: SessionManager,
    private readonly audit: AuditService,
  ) {}

  @Get('contacts')
  contacts(@Query('sessionId') sessionId?: string) {
    return this.db.contact.findMany({
      where: { ...(sessionId ? { sessionId } : {}), OR: [{ allowlisted: true }, { blocked: true }, { trusted: true }, { accessLevel: { not: 'none' } }] },
      orderBy: [{ sessionId: 'asc' }, { phoneJid: 'asc' }],
    });
  }

  /** FR-B2: admin cukup mengetik nomor (08xx atau 628xx). */
  @Post('contacts')
  async addContact(@Body() raw: unknown, @Req() req: AuthedRequest) {
    const b = body(raw);
    const sessionId = reqString(b, 'sessionId', { max: 50 });
    const phoneJid = toPhoneJid(reqString(b, 'phone', { max: 30 }));
    if (!phoneJid) throw new BadRequestException('Nomor telepon tidak valid (contoh 0812xxxx atau 62812xxxx)');
    if (!(await this.db.waSession.findUnique({ where: { id: sessionId } }))) throw new NotFoundException('Sesi tidak ada');
    const flags = { allowlisted: optBool(b, 'allowlisted') ?? true, blocked: optBool(b, 'blocked'), trusted: optBool(b, 'trusted') };
    // Coba isi LID sekarang; bila belum diketahui, dicocokkan saat pesan pertama masuk.
    const lid = await this.sessions.gateway.resolveLidForPhone(sessionId, phoneJid).catch(() => null);
    const name = optString(b, 'name', 100);
    const c = await this.db.contact.upsert({
      where: { sessionId_phoneJid: { sessionId, phoneJid } },
      create: { sessionId, phoneJid, name, lid: lid ?? undefined, ...flags },
      update: { ...(name !== undefined ? { name } : {}), ...(lid ? { lid } : {}), ...flags },
    });
    await this.audit.record(`admin:${req.admin!.id}`, 'rules.contact_set', { sessionId, phoneJid, ...flags });
    return c;
  }

  @Patch('contacts/:id')
  async updateContact(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const b = body(raw);
    const current = await this.db.contact.findUnique({ where: { id: parseId(id) } });
    if (!current) throw new NotFoundException('Kontak tidak ada');
    const data = {
      accessLevel: resolveAccess(current, { trusted: optBool(b, 'trusted'), accessLevel: optString(b, 'accessLevel', 20) }),
      allowlisted: optBool(b, 'allowlisted'),
      blocked: optBool(b, 'blocked'),
      trusted: optBool(b, 'trusted'),
      name: optString(b, 'name', 100),
    };
    const c = await this.db.contact.update({ where: { id: parseId(id) }, data });
    await this.audit.record(`admin:${req.admin!.id}`, 'rules.contact_updated', { contactId: c.id, ...data });
    return c;
  }

  /** Hapus dari daftar (izin, blokir, tepercaya); riwayat kontak tetap. */
  @Delete('contacts/:id')
  async removeContact(@Param('id') id: string, @Req() req: AuthedRequest) {
    const c = await this.db.contact.update({ where: { id: parseId(id) }, data: { allowlisted: false, blocked: false, trusted: false, accessLevel: 'none' } });
    await this.audit.record(`admin:${req.admin!.id}`, 'rules.contact_cleared', { contactId: c.id });
    return c;
  }

  @Get('groups')
  groups(@Query('sessionId') sessionId?: string) {
    return this.db.chat.findMany({
      where: { type: 'group', ...(sessionId ? { sessionId } : {}), OR: [{ allowlisted: true }, { blocked: true }] },
      orderBy: { title: 'asc' },
      omit: { summaryUntilId: true }, // BigInt; hanya untuk server
    });
  }

  /** FR-B3: grup didaftarkan dengan ID (`…@g.us`) dan nama. */
  @Post('groups')
  async setGroup(@Body() raw: unknown, @Req() req: AuthedRequest) {
    const b = body(raw);
    const sessionId = reqString(b, 'sessionId', { max: 50 });
    const groupJid = reqString(b, 'groupJid', { max: 100 }).trim();
    if (!isGroupJid(groupJid)) throw new BadRequestException('ID grup harus berakhiran @g.us');
    const title = optString(b, 'title', 200) ?? (await this.sessions.groupSubject(sessionId, groupJid));
    const flags = { allowlisted: optBool(b, 'allowlisted') ?? true, blocked: optBool(b, 'blocked') };
    const chat = await this.db.chat.upsert({
      where: { sessionId_remoteJid: { sessionId, remoteJid: groupJid } },
      create: { sessionId, remoteJid: groupJid, type: 'group', title, ...flags },
      update: { ...(title ? { title } : {}), ...flags },
      omit: { summaryUntilId: true },
    });
    await this.audit.record(`admin:${req.admin!.id}`, 'rules.group_set', { sessionId, groupJid, ...flags });
    return chat;
  }
}
