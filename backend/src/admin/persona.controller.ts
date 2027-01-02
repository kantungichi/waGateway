import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Put, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import { AgentService } from '../agent/agent.service';
import type { AuthedRequest } from '../auth/auth.guard';
import { AuditService } from '../common/audit.service';
import { body, optInt, optString, parseId, reqString } from '../common/validate';
import { checkUpload, UPLOAD_HARD_LIMIT, type UploadedFileLike } from '../inbox/upload';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

const FIELDS = ['role', 'language', 'style', 'length', 'greeting', 'dos', 'donts', 'escalation', 'instructions'] as const;

function parseContent(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('content harus objek');
  const out: Record<string, string> = {};
  for (const k of FIELDS) {
    const x = (v as Record<string, unknown>)[k];
    if (x === undefined || x === null) continue;
    if (typeof x !== 'string' || x.length > 10_000) throw new BadRequestException(`content.${k} harus teks (maks 10.000)`);
    out[k] = x;
  }
  return out;
}

/** Percakapan ruang uji: giliran bergantian, terakhir dari penguji. */
function parseTestMessages(v: unknown): { role: 'user' | 'assistant'; text: string }[] {
  if (!Array.isArray(v) || !v.length || v.length > 40) throw new BadRequestException('messages harus berisi 1 sampai 40 pesan');
  const out = v.map((m) => {
    const o = body(m);
    if (o.role !== 'user' && o.role !== 'assistant') throw new BadRequestException('role harus user atau assistant');
    return { role: o.role as 'user' | 'assistant', text: optString(o, 'text', 4096) ?? '' };
  });
  if (out[out.length - 1].role !== 'user') throw new BadRequestException('Pesan terakhir harus dari user');
  return out;
}

/** Halaman Persona (PRD § F): formulir, riwayat versi, dan ruang uji. */
@Controller('personas')
export class PersonaController {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly agent: AgentService,
    private readonly settings: SettingsService,
  ) {}

  @Get()
  list() {
    return this.db.persona.findMany({ orderBy: { id: 'asc' } });
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const p = await this.db.persona.findUnique({ where: { id: parseId(id) } });
    if (!p) throw new NotFoundException('Persona tidak ada');
    return p;
  }

  /** FR-F3: riwayat versi, terbaru dulu. */
  @Get(':id/versions')
  async versions(@Param('id') id: string) {
    const p = await this.get(id);
    return this.db.personaVersion.findMany({ where: { personaId: p.id }, orderBy: { version: 'desc' }, take: 100 });
  }

  /** FR-F3: kembalikan versi lama. Dicatat sebagai versi baru, jadi riwayat tidak pernah hilang. */
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const p = await this.get(id);
    const version = optInt(body(raw), 'version', 1);
    if (!version) throw new BadRequestException('version wajib diisi');
    const old = await this.db.personaVersion.findUnique({ where: { personaId_version: { personaId: p.id, version } } });
    if (!old) throw new NotFoundException('Versi tidak ada');
    const updated = await this.saveVersion(p.id, old.name, old.content as Prisma.InputJsonValue);
    await this.audit.record(`admin:${req.admin!.id}`, 'persona.restored', { personaId: p.id, from: version });
    return updated;
  }

  /**
   * FR-F4: ruang uji. Multipart: `payload` (JSON: name, content, messages) dan
   * `file` opsional (foto/PDF). Isi formulir yang belum disimpan pun bisa diuji.
   */
  @Post('test')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: UPLOAD_HARD_LIMIT, files: 1 } }))
  async test(@Body() raw: unknown, @UploadedFile() upload?: UploadedFileLike) {
    let payload: unknown;
    try {
      payload = JSON.parse(reqString(body(raw), 'payload', { max: 400_000 }));
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException('payload bukan JSON yang valid');
    }
    const b = body(payload);
    const file = upload ? checkUpload(upload, this.settings.num('media.upload_max_mb')) : undefined;
    return this.agent.testReply({
      personaName: reqString(b, 'name', { max: 100 }).trim(),
      persona: parseContent(b.content ?? {}),
      messages: parseTestMessages(b.messages),
      toolSessionId: optString(b, 'toolSessionId', 50),
      file: file && { buffer: file.buffer, mime: file.mimetype, fileName: file.originalname },
    });
  }

  /** Simpan isi persona sekaligus barisnya di riwayat; versi dihitung di dalam transaksi. */
  private saveVersion(personaId: number, name: string, content: Prisma.InputJsonValue) {
    return this.db.$transaction(async (tx) => {
      const last = await tx.personaVersion.findFirst({ where: { personaId }, orderBy: { version: 'desc' } });
      await tx.personaVersion.create({ data: { personaId, version: (last?.version ?? 0) + 1, name, content } });
      return tx.persona.update({ where: { id: personaId }, data: { name, content } });
    });
  }

  @Post()
  async create(@Body() raw: unknown, @Req() req: AuthedRequest) {
    const b = body(raw);
    const name = reqString(b, 'name', { max: 100 }).trim();
    const content = parseContent(b.content ?? {}) as Prisma.InputJsonValue;
    const p = await this.db.persona.create({ data: { name, content, versions: { create: { version: 1, name, content } } } });
    await this.audit.record(`admin:${req.admin!.id}`, 'persona.created', { personaId: p.id });
    return p;
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const p = await this.get(id);
    const b = body(raw);
    const name = reqString(b, 'name', { max: 100 }).trim();
    const content = parseContent(b.content) as Prisma.InputJsonValue;
    const updated = await this.saveVersion(p.id, name, content);
    await this.audit.record(`admin:${req.admin!.id}`, 'persona.updated', { personaId: p.id });
    return updated;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: AuthedRequest) {
    const p = await this.get(id);
    if (p.isDefault) throw new BadRequestException('Persona bawaan tidak bisa dihapus');
    if (await this.db.waSession.count({ where: { personaId: p.id } })) throw new BadRequestException('Persona masih dipakai sesi');
    if (await this.db.chat.count({ where: { personaId: p.id } })) throw new BadRequestException('Persona masih dipakai grup');
    await this.db.persona.delete({ where: { id: p.id } });
    await this.audit.record(`admin:${req.admin!.id}`, 'persona.deleted', { personaId: p.id });
    return { ok: true };
  }
}
