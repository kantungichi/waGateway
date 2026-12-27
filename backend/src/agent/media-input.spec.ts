import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { type MediaLimits, prepareMedia } from './media-input';

const limits: MediaLimits = { imageMaxPx: 800, imageQuality: 85, pdfMaxPages: 3, pdfMaxBytes: 1024 * 1024 };
const image = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#336699' } }).png().toBuffer();
async function pdf(pages: number) {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage();
  return Buffer.from(await d.save());
}
const decode = (r: unknown) => Buffer.from((r as { block: { data: string } }).block.data, 'base64');

describe('prepareMedia', () => {
  it('gambar besar diperkecil ke batas dan jadi JPEG (FR-G1)', async () => {
    const r = await prepareMedia({ kind: 'image', sources: [await image(2000, 1000)] }, limits);
    expect(r).toMatchObject({ block: { type: 'image', mime: 'image/jpeg' } });
    expect(await sharp(decode(r)).metadata()).toMatchObject({ format: 'jpeg', width: 800, height: 400 });
  });

  it('gambar kecil tidak diperbesar', async () => {
    const r = await prepareMedia({ kind: 'image', sources: [await image(100, 50)] }, limits);
    expect(await sharp(decode(r)).metadata()).toMatchObject({ width: 100, height: 50 });
  });

  it('HD dipakai lebih dulu; bila rusak atau hilang, turun ke SD (FR-G5)', async () => {
    const [hd, sd] = [await image(600, 600), await image(200, 200)];
    const width = async (sources: (string | Buffer)[]) => (await sharp(decode(await prepareMedia({ kind: 'image', sources }, limits))).metadata()).width;
    expect(await width([hd, sd])).toBe(600);
    expect(await width([Buffer.from('rusak'), sd])).toBe(200);
    expect(await width(['/tidak/ada.jpg', sd])).toBe(200);
  });

  it('SVG ditolak walaupun mengaku image/jpeg', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
    expect(await prepareMedia({ kind: 'image', mime: 'image/jpeg', sources: [svg] }, limits)).toEqual({ issue: 'unreadable' });
  });

  it('PDF di bawah batas disertakan utuh; di atas batas halaman atau ukuran = too_large (FR-G2)', async () => {
    const ok = await pdf(3);
    const m = { kind: 'document', mime: 'application/pdf' };
    const r = await prepareMedia({ ...m, sources: [ok] }, limits);
    expect(decode(r).equals(ok)).toBe(true);
    expect(await prepareMedia({ ...m, sources: [await pdf(4)] }, limits)).toEqual({ issue: 'too_large' });
    expect(await prepareMedia({ ...m, sources: [ok] }, { ...limits, pdfMaxBytes: 10 })).toEqual({ issue: 'too_large' });
  });

  it('ukuran file di disk dicek sebelum dibaca', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wagw-pdf-'));
    const path = join(dir, 'a.pdf');
    await writeFile(path, await pdf(1));
    const m = { kind: 'document', mime: 'application/pdf', sources: [path] };
    expect(await prepareMedia(m, limits)).toHaveProperty('block');
    expect(await prepareMedia(m, { ...limits, pdfMaxBytes: 10 })).toEqual({ issue: 'too_large' });
    await rm(dir, { recursive: true });
  });

  it('PDF palsu, dokumen lain, unduhan gagal, dan voice note', async () => {
    expect(await prepareMedia({ kind: 'document', mime: 'application/pdf', sources: [Buffer.from('bukan pdf')] }, limits)).toEqual({ issue: 'unreadable' });
    expect(await prepareMedia({ kind: 'document', mime: 'application/msword', fileName: 'a.doc', sources: [Buffer.from('x')] }, limits)).toEqual({ issue: 'unsupported' });
    expect(await prepareMedia({ kind: 'image', sources: [] }, limits)).toEqual({ issue: 'download_failed' });
    expect(await prepareMedia({ kind: 'audio', sources: [Buffer.from('x')] }, limits)).toBeNull();
  });
});
