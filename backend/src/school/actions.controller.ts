import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { PendingAction } from '@prisma/client';
import type { AuthedRequest } from '../auth/auth.guard';
import { body, parseId, reqString } from '../common/validate';
import { PrismaService } from '../prisma/prisma.service';
import { ActionsService } from './actions.service';

/** `connection` (berisi kredensial terenkripsi) tidak pernah ikut ke dashboard. */
const view = ({ ref: _ref, mediaSha256: _h, connection: _c, mediaId, ...a }: PendingAction & { connection?: unknown }) => ({ ...a, mediaId: mediaId?.toString() ?? null });
const EDITABLE = ['nominal', 'tanggal', 'bank_pengirim', 'nama_penyetor', 'nomor_rekening', 'nomor_referensi'];

/** Halaman Persetujuan Aksi (FR-K6) dan log tool (FR-K8). */
@Controller('actions')
export class ActionsController {
  constructor(
    private readonly db: PrismaService,
    private readonly actions: ActionsService,
  ) {}

  @Get()
  async list(@Query('open') open?: string) {
    await this.actions.expire();
    const rows = await this.db.pendingAction.findMany({
      where: open ? { status: { in: ['pending', 'executing', 'unknown'] } } : {},
      orderBy: { id: 'desc' },
      take: 100,
      include: { chat: { select: { id: true, sessionId: true, type: true, title: true, remoteJid: true, contact: { select: { name: true, pushName: true, phoneJid: true } } } } },
    });
    return rows.map(view);
  }

  @Get('log')
  async log() {
    const rows = await this.db.auditLog.findMany({ where: { OR: [{ action: { startsWith: 'tool.' } }, { action: { startsWith: 'action.' } }] }, orderBy: { id: 'desc' }, take: 100 });
    return rows.map((r) => ({ ...r, id: r.id.toString() }));
  }

  @Patch(':id')
  async edit(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const b = body(raw);
    return view(await this.actions.edit(parseId(id), Object.fromEntries(Object.entries(b).filter(([k]) => EDITABLE.includes(k))), `admin:${req.admin!.id}`));
  }

  @Post(':id/approve')
  @HttpCode(200)
  async approve(@Param('id') id: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    return view(await this.actions.approve(parseId(id), reqString(body(raw), 'code', { max: 10 }), `admin:${req.admin!.id}`, 'web'));
  }

  @Post(':id/reject')
  @HttpCode(200)
  async reject(@Param('id') id: string, @Req() req: AuthedRequest) {
    return view(await this.actions.reject(parseId(id), `admin:${req.admin!.id}`, 'web'));
  }

  @Post(':id/recheck')
  @HttpCode(200)
  async recheck(@Param('id') id: string, @Req() req: AuthedRequest) {
    return view(await this.actions.recheck(parseId(id), `admin:${req.admin!.id}`));
  }
}
