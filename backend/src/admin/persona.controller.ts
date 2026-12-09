import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, Req } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthedRequest } from '../auth/auth.guard';
import { AuditService } from '../common/audit.service';
import { body, parseId, reqString } from '../common/validate';
import { PrismaService } from '../prisma/prisma.service';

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

/** Halaman Persona (PRD § F). Riwayat versi ditulis sejak sekarang; UI-nya Fase 2. */
@Controller('personas')
export class PersonaController {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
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
    const last = await this.db.personaVersion.findFirst({ where: { personaId: p.id }, orderBy: { version: 'desc' } });
    const updated = await this.db.$transaction(async (tx) => {
      await tx.personaVersion.create({ data: { personaId: p.id, version: (last?.version ?? 0) + 1, name, content } });
      return tx.persona.update({ where: { id: p.id }, data: { name, content } });
    });
    await this.audit.record(`admin:${req.admin!.id}`, 'persona.updated', { personaId: p.id, version: (last?.version ?? 0) + 1 });
    return updated;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: AuthedRequest) {
    const p = await this.get(id);
    if (p.isDefault) throw new BadRequestException('Persona bawaan tidak bisa dihapus');
    if (await this.db.waSession.count({ where: { personaId: p.id } })) throw new BadRequestException('Persona masih dipakai sesi');
    await this.db.persona.delete({ where: { id: p.id } });
    await this.audit.record(`admin:${req.admin!.id}`, 'persona.deleted', { personaId: p.id });
    return { ok: true };
  }
}
