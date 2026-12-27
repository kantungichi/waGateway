import { readFile, stat } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import type { ContentBlock } from './prompt-builder';

export interface MediaLimits {
  imageMaxPx: number;
  imageQuality: number;
  pdfMaxPages: number;
  pdfMaxBytes: number;
}

/** Alasan lampiran tidak bisa disertakan; kuncinya sama dengan setting `prompt.media_notes`. */
export type MediaIssue = 'too_large' | 'unreadable' | 'unsupported' | 'download_failed';
export type PreparedMedia = { block: ContentBlock } | { issue: MediaIssue };

export interface MediaSource {
  kind: string;
  mime?: string | null;
  fileName?: string | null;
  /** Varian terbaik lebih dulu (HD, lalu SD; FR-G5). Path di disk atau isi langsung (ruang uji). */
  sources: (string | Buffer)[];
}

/** Format yang boleh dibuka; dideteksi dari isi file, bukan dari mime kiriman kontak (SVG dsb. ditolak). */
const IMAGE_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif']);
const MAX_PIXELS = 100_000_000;

const isPdf = (m: MediaSource) => m.mime?.split(';')[0].trim() === 'application/pdf' || /\.pdf$/i.test(m.fileName ?? '');

/** Jenis media yang isinya bisa dibaca model. Voice note, video, dan stiker hanya diberi label. */
export const isReadableKind = (kind: string) => kind === 'image' || kind === 'document';

/** FR-G1: gambar diluruskan (EXIF), diperkecil ke batas tetap, dan dijadikan JPEG. */
export async function prepareImage(buf: Buffer, limits: MediaLimits): Promise<ContentBlock> {
  const img = sharp(buf, { limitInputPixels: MAX_PIXELS });
  const { format } = await img.metadata();
  if (!format || !IMAGE_FORMATS.has(format)) throw new Error(`format gambar ${format ?? '?'} tidak didukung`);
  const out = await img
    .rotate()
    .resize({ width: limits.imageMaxPx, height: limits.imageMaxPx, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: limits.imageQuality })
    .toBuffer();
  return { type: 'image', mime: 'image/jpeg', data: out.toString('base64') };
}

/** FR-G2: PDF disertakan utuh bila di bawah batas ukuran dan halaman. */
export async function preparePdf(buf: Buffer, limits: MediaLimits): Promise<PreparedMedia> {
  if (buf.length > limits.pdfMaxBytes) return { issue: 'too_large' };
  if (!buf.subarray(0, 1024).includes('%PDF-')) return { issue: 'unreadable' };
  const doc = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false });
  // API menolak PDF terkunci.
  if (doc.isEncrypted) return { issue: 'unreadable' };
  if (doc.getPageCount() > limits.pdfMaxPages) return { issue: 'too_large' };
  return { block: { type: 'pdf', data: buf.toString('base64') } };
}

/** Siapkan satu lampiran untuk model; `null` bila jenisnya memang tidak dibaca (audio, video, stiker). */
export async function prepareMedia(m: MediaSource, limits: MediaLimits): Promise<PreparedMedia | null> {
  if (!isReadableKind(m.kind)) return null;
  if (!m.sources.length) return { issue: 'download_failed' };
  if (m.kind === 'document' && !isPdf(m)) return { issue: 'unsupported' };
  let result: PreparedMedia = { issue: 'unreadable' };
  for (const src of m.sources) {
    try {
      if (m.kind === 'document') {
        const size = typeof src === 'string' ? (await stat(src)).size : src.length;
        if (size > limits.pdfMaxBytes) return { issue: 'too_large' };
        result = await preparePdf(typeof src === 'string' ? await readFile(src) : src, limits);
      } else {
        result = { block: await prepareImage(typeof src === 'string' ? await readFile(src) : src, limits) };
      }
    } catch {
      continue; // varian ini rusak atau hilang; coba berikutnya
    }
    if ('block' in result) return result;
  }
  return result;
}
