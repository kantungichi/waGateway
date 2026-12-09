import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const extFromMime = (mime?: string | null) =>
  (mime?.split('/')[1]?.split(';')[0] ?? 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 10) || 'bin';

/** Simpan isi media dengan nama sha256 (tidak bisa dipilih pengirim; tidak pernah dieksekusi). */
export async function storeMedia(dir: string, sessionId: string, buf: Buffer, mime?: string | null) {
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const folder = join(dir, sessionId.replace(/[^A-Za-z0-9_-]/g, '_'));
  await mkdir(folder, { recursive: true });
  const path = join(folder, `${sha256}.${extFromMime(mime)}`);
  await writeFile(path, buf);
  return { sha256, path, size: buf.length };
}
