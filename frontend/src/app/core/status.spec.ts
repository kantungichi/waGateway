import { sessionStatus, statusDetailText } from './status';

describe('status sesi', () => {
  it('label dan kelas', () => {
    expect(sessionStatus('connected')).toEqual({ label: 'Terhubung', cls: 'st-ok' });
    expect(sessionStatus('aneh').label).toBe('aneh');
  });
  it('kode 408 dijelaskan sebagai timeout yang pulih sendiri', () => {
    expect(statusDetailText('kode 408')).toContain('menyambung ulang sendiri');
  });
  it('kode tak dikenal dan teks biasa', () => {
    expect(statusDetailText('kode 999')).toBe('Terputus (kode 999).');
    expect(statusDetailText('belum ditautkan')).toBe('belum ditautkan');
    expect(statusDetailText(null)).toBe('');
  });
});
