import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Req } from '@nestjs/common';
import { Prisma, type SchoolConnection } from '@prisma/client';
import type { AuthedRequest } from '../auth/auth.guard';
import { AuditService } from '../common/audit.service';
import { body, optBool, optString, parseId, reqString } from '../common/validate';
import { EncryptionService } from '../crypto/encryption.service';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeBaseUrl, SchoolError, SchoolService } from './school.service';

const baseUrl = (v: string) => {
  try {
    return normalizeBaseUrl(v);
  } catch {
    throw new BadRequestException('URL tidak valid (contoh http://192.168.1.10:3000)');
  }
};

/** Halaman Koneksi Aplikasi Sekolah (FR-K1, K3, K11). Password dan token tidak pernah dikirim ke dashboard. */
@Controller('school-connections')
export class ConnectionsController {
  constructor(
    private readonly db: PrismaService,
    private readonly enc: EncryptionService,
    private readonly school: SchoolService,
    private readonly audit: AuditService,
  ) {}

  private view(c: SchoolConnection & { session?: { id: string; name: string } | null }) {
    return { id: c.id, name: c.name, baseUrl: c.baseUrl, username: this.enc.decrypt(c.usernameEnc), guide: c.guide, enabled: c.enabled, session: c.session ?? null };
  }

  private async load(id: string) {
    const c = await this.db.schoolConnection.findUnique({ where: { id: parseId(id) }, include: { session: { select: { id: true, name: true } } } });
    if (!c) throw new NotFoundException('Koneksi tidak ada');
    return c;
  }

  /** FR-A7: satu sesi satu koneksi, dan sebaliknya. */
  private async bind(id: number, sessionId: string | null) {
    try {
      await this.db.$transaction(async (tx) => {
        await tx.waSession.updateMany({ where: { schoolConnectionId: id }, data: { schoolConnectionId: null } });
        if (!sessionId) return;
        const r = await tx.waSession.updateMany({ where: { id: sessionId, schoolConnectionId: null }, data: { schoolConnectionId: id } });
        if (!r.count) throw new BadRequestException('Sesi tidak ada atau sudah terikat ke koneksi lain');
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BadRequestException('Koneksi sudah terikat ke sesi lain');
      throw e;
    }
  }

  private async unique<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BadRequestException('Nama koneksi sudah dipakai');
      throw e;
    }
  }

  @Get()
  async list() {
    const rows = await this.db.schoolConnection.findMany({ orderBy: { name: 'asc' }, include: { session: { select: { id: true, name: true } } } });
    return rows.map((c) => this.view(c));
  }

  @Post()
  async create(@Body() raw: unknown, @Req() req: AuthedRequest) {
    const b = body(raw);
    const data = {
      name: reqString(b, 'name', { max: 50 }).trim(),
      baseUrl: baseUrl(reqString(b, 'baseUrl', { max: 300 })),
      usernameEnc: this.enc.encrypt(reqString(b, 'username', { max: 200 }).trim()),
      passwordEnc: this.enc.encrypt(reqString(b, 'password', { max: 200 })),
      guide: optString(b, 'guide', 4000) ?? '',
    };
    const c = await this.unique(() => this.db.schoolConnection.create({ data }));
    await this.audit.record(`admin:${req.admin!.id}`, 'school.created', { connectionId: c.id, name: c.name, baseUrl: c.baseUrl });
    const sessionId = optString(b, 'sessionId', 50);
    if (sessionId) await this.bind(c.id, sessionId);
    return this.view(await this.load(String(c.id)));
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const c = await this.load(id);
    const b = body(raw);
    const data: Prisma.SchoolConnectionUpdateInput = { enabled: optBool(b, 'enabled'), guide: optString(b, 'guide', 4000) };
    if (b.name !== undefined) data.name = reqString(b, 'name', { max: 50 }).trim();
    if (b.baseUrl !== undefined) data.baseUrl = baseUrl(reqString(b, 'baseUrl', { max: 300 }));
    if (b.username !== undefined) data.usernameEnc = this.enc.encrypt(reqString(b, 'username', { max: 200 }).trim());
    const password = optString(b, 'password', 200);
    // Kredensial lama tidak boleh ikut terkirim ke alamat baru tanpa diketik ulang.
    if (data.baseUrl && data.baseUrl !== c.baseUrl && !password) throw new BadRequestException('Ketik ulang password bot saat mengganti URL');
    if (password) data.passwordEnc = this.enc.encrypt(password);
    if (data.baseUrl || data.usernameEnc || data.passwordEnc) Object.assign(data, { tokenEnc: null, tokenExpiresAt: null });
    await this.unique(() => this.db.schoolConnection.update({ where: { id: c.id }, data }));
    if ('sessionId' in b) await this.bind(c.id, b.sessionId === null ? null : reqString(b, 'sessionId', { max: 50 }));
    await this.audit.record(`admin:${req.admin!.id}`, 'school.updated', { connectionId: c.id, fields: Object.keys(b) });
    return this.view(await this.load(id));
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: AuthedRequest) {
    const c = await this.load(id);
    if (await this.db.pendingAction.count({ where: { connectionId: c.id, status: { in: ['pending', 'executing', 'unknown'] } } })) throw new BadRequestException('Masih ada persetujuan yang belum selesai untuk koneksi ini');
    await this.db.schoolConnection.delete({ where: { id: c.id } });
    await this.audit.record(`admin:${req.admin!.id}`, 'school.deleted', { connectionId: c.id, name: c.name });
    return { ok: true };
  }

  @Post(':id/test')
  @HttpCode(200)
  async test(@Param('id') id: string) {
    try {
      return { ok: true, ...(await this.school.test(await this.load(id))) };
    } catch (e) {
      if (e instanceof SchoolError) return { ok: false, error: e.message };
      throw e;
    }
  }
}
