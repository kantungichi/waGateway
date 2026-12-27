import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';

/** Bentuk file dari multer (memori); cukup kolom yang dipakai. */
export interface UploadedFileLike {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

/** Batas keras parser; batas sebenarnya dari setting `media.upload_max_mb`. nginx membatasi 20 MB. */
export const UPLOAD_HARD_LIMIT = 19 * 1024 * 1024;

export function checkUpload(f: UploadedFileLike | undefined, maxMb: number): UploadedFileLike {
  if (!f?.buffer?.length) throw new BadRequestException('File wajib dipilih');
  if (f.buffer.length > maxMb * 1024 * 1024) throw new BadRequestException(`File terlalu besar (maksimal ${maxMb} MB)`);
  // Multer membaca nama file sebagai latin1.
  const name = Buffer.from(f.originalname, 'latin1').toString('utf8').replace(/[\r\n\0/\\]/g, '_').slice(0, 200);
  return { ...f, originalname: name || 'file' };
}

/** JPEG/PNG asli dikirim sebagai foto; lainnya sebagai dokumen. Dilihat dari isi, bukan dari mime browser. */
export async function detectImageMime(buf: Buffer): Promise<string | null> {
  const format = await sharp(buf)
    .metadata()
    .then((m) => m.format)
    .catch(() => null);
  return format === 'jpeg' || format === 'png' ? `image/${format}` : null;
}
