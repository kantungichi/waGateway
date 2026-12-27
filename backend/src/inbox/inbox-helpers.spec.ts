import { chatWhere, like, phoneQuery } from './chat-query';
import { contentDisposition, insideMediaDir, mediaResponseType, resolveSources } from './media-access';
import { checkUpload } from './upload';

describe('akses media', () => {
  it('hanya file di dalam folder media', () => {
    expect(insideMediaDir('/m/SMA/a.jpg', '/m')).toBe('/m/SMA/a.jpg');
    for (const p of ['/etc/passwd', '/m/../etc/passwd', '/media-lain/a.jpg', '/m', null]) expect(insideMediaDir(p, '/m')).toBeNull();
    expect(resolveSources({ path: '/m/sd.jpg', pathHd: '/m/hd.jpg' }, '/m')).toEqual(['/m/hd.jpg', '/m/sd.jpg']);
  });
  it('mime berbahaya dari pengirim selalu diunduh sebagai biner', () => {
    for (const t of ['text/html', 'image/svg+xml', 'application/xhtml+xml', null]) expect(mediaResponseType(t)).toEqual({ type: 'application/octet-stream', inline: false });
    expect(mediaResponseType('audio/ogg; codecs=opus')).toEqual({ type: 'audio/ogg', inline: true });
  });
  it('nama file tidak bisa menyuntik header', () => {
    const h = contentDisposition(false, 'a"\r\nSet-Cookie: x=1 é.pdf');
    expect(h).not.toMatch(/[\r\n]/);
    expect(h.startsWith('attachment; filename="a___Set-Cookie: x=1 _.pdf"')).toBe(true);
  });
});

describe('pencarian chat', () => {
  it('wildcard dari pengguna dicari harfiah', () => expect(like('100%_a')).toMatchObject({ contains: '100\\%\\_a' }));
  it('nomor 08xx dan +62 dinormalkan; teks biasa bukan nomor', () => {
    expect(phoneQuery('0812-3456')).toBe('628123456');
    expect(phoneQuery('+62 812 3456')).toBe('628123456');
    expect(phoneQuery('kelas 10')).toBeNull();
    expect(phoneQuery('12')).toBeNull();
  });
  it('filter tidak dikenal ditolak', () => expect(() => chatWhere({ filter: 'x', now: new Date() })).toThrow('filter harus'));
});

describe('unggahan', () => {
  const f = (o = {}) => ({ buffer: Buffer.from('abc'), mimetype: 'text/plain', originalname: 'a.txt', size: 3, ...o });
  it('kosong dan terlalu besar ditolak; nama UTF-8 dipulihkan dan dibersihkan', () => {
    expect(() => checkUpload(undefined, 1)).toThrow('wajib');
    expect(() => checkUpload(f({ buffer: Buffer.alloc(2 * 1024 * 1024) }), 1)).toThrow('terlalu besar');
    expect(checkUpload(f({ originalname: Buffer.from('../é.txt', 'utf8').toString('latin1') }), 1).originalname).toBe('.._é.txt');
  });
});
