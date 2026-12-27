import { Controller, Get, NotFoundException, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { contentDisposition, insideMediaDir, mediaResponseType } from './media-access';

/** File media untuk dashboard (FR-C3). Wajib login (AuthGuard global); mendukung Range untuk pemutar video. */
@Controller('media')
export class MediaController {
  constructor(
    private readonly db: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  @Get(':id')
  async file(@Param('id') id: string, @Res() res: Response, @Query('variant') variant?: string, @Query('download') download?: string) {
    const m = /^\d{1,18}$/.test(id) ? await this.db.media.findUnique({ where: { id: BigInt(id) } }) : null;
    if (!m) throw new NotFoundException('Media tidak ada');
    const dir = this.settings.str('media.dir');
    const path = (variant === 'hd' ? insideMediaDir(m.pathHd, dir) : null) ?? insideMediaDir(m.path, dir) ?? insideMediaDir(m.pathHd, dir);
    if (!path || !(await stat(path).catch(() => null))) throw new NotFoundException('File media tidak ada di server');

    const { type, inline } = mediaResponseType(m.mime);
    const name = m.fileName ?? basename(path);
    res.set({
      'Content-Type': type,
      'Content-Disposition': contentDisposition(inline && !download, name),
      'X-Content-Type-Options': 'nosniff',
      // Isi dari pengirim tidak boleh menjalankan skrip. PDF tanpa `sandbox` karena penampil bawaan Chrome menolaknya.
      'Content-Security-Policy': type === 'application/pdf' ? "default-src 'none'; style-src 'unsafe-inline'" : "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=3600',
    });
    await new Promise<void>((done, fail) =>
      res.sendFile(basename(path), { root: dirname(path), dotfiles: 'allow', cacheControl: false }, (err?: Error) => {
        // Pemutar video sering memutus koneksi saat menggeser; bukan kesalahan.
        if (err && !res.headersSent) fail(new NotFoundException('File media tidak bisa dibaca'));
        else done();
      }),
    );
  }
}
