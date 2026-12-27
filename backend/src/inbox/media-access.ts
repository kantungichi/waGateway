import { resolve, sep } from 'node:path';
import { resolveFromRoot } from '../common/paths';

/** Hanya file di dalam folder media yang boleh dibaca, apa pun isi kolom path di database. */
export function insideMediaDir(path: string | null | undefined, mediaDir: string): string | null {
  if (!path) return null;
  const root = resolve(resolveFromRoot(mediaDir));
  const full = resolve(path);
  return full.startsWith(root + sep) ? full : null;
}

/** Varian media, terbaik lebih dulu: HD bila sudah tiba, lalu SD (FR-G5). */
export function resolveSources(m: { path: string | null; pathHd: string | null }, mediaDir: string): string[] {
  return [m.pathHd, m.path].map((p) => insideMediaDir(p, mediaDir)).filter((p): p is string => !!p);
}

/**
 * Jenis yang aman ditampilkan langsung di browser. Mime berasal dari pengirim,
 * jadi selain daftar ini (HTML, SVG, dsb.) selalu diunduh sebagai biner.
 */
const INLINE = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr', 'audio/wav',
  'video/mp4', 'video/3gpp', 'video/webm', 'video/quicktime',
  'application/pdf',
]);

export function mediaResponseType(mime: string | null | undefined): { type: string; inline: boolean } {
  const base = (mime ?? '').split(';')[0].trim().toLowerCase();
  return INLINE.has(base) ? { type: base, inline: true } : { type: 'application/octet-stream', inline: false };
}

/** Header unduhan dengan nama asli (RFC 5987); nama ASCII sebagai cadangan. */
export function contentDisposition(inline: boolean, fileName: string): string {
  const clean = fileName.replace(/[\r\n\0/\\]/g, '_').slice(0, 200) || 'media';
  const ascii = clean.replace(/[^\x20-\x7e]|["%]/g, '_');
  const utf8 = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
