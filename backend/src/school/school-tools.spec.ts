import { resolveAccess } from '../admin/rules.controller';
import { toAnthropicMessages } from '../agent/anthropic.provider';
import { allocate, isSamePayment, parseApproval, parsePayment, type RawBills, sameAccount, trimBills, trimStudents } from './school-tools';
import { normalizeBaseUrl, tokenExpiry } from './school.service';
import { allowedTools } from './tools.service';

const ipp = (id: string, bulan: number, sisa: number, over = {}) => ({
  tagihan_id: id, nama_pos: `IPP ${bulan}`, tahun_ajaran: '2026/2027', urutan_bulan: bulan, jatuh_tempo: null, total_tagihan: 900000, terbayar: 900000 - sisa, sisa, status: sisa ? 'BELUM_BAYAR' : 'LUNAS', ...over,
});
const bills = (cards = [ipp('c', 3, 900000), ipp('a', 1, 0), ipp('b', 2, 400000)]): RawBills => ({
  siswa: { peserta_didik_id: 's1', nama: 'Budi Contoh', nama_rombel: 'XI-A', ...{ nik: '320', daerah: 'X' } },
  ringkasan: { total_tagihan: '2700000', total_terbayar: 1400000, total_sisa: 1300000 },
  kartu_ipp_bulanan: cards,
  tagihan_lainnya: [{ tagihan_id: 'x', kategori: 'Seragam', pos_nama: 'Seragam', tahun_ajaran: '2026/2027', total_tagihan: 500000, terbayar: 0, sisa: 500000, status: 'BELUM_BAYAR' }],
});

describe('alokasi pembayaran', () => {
  it('mengisi bulan tertua dulu, sisanya mengalir', () => {
    expect(allocate(bills(), 900000).map((i) => [i.tagihanId, i.nominal, i.sisa])).toEqual([['b', 400000, 0], ['c', 500000, 400000]]);
  });
  it('tahun ajaran lama lebih dulu; tagihan batal dilewati', () => {
    const b = bills([ipp('new', 1, 900000), ipp('void', 1, 900000, { status: 'BATAL', tahun_ajaran: '2024/2025' }), ipp('old', 12, 900000, { tahun_ajaran: '2025/2026' })]);
    expect(allocate(b, 900000).map((i) => i.tagihanId)).toEqual(['old']);
  });
  it('kelebihan, lunas, dan tagihan milik orang lain ditolak', () => {
    expect(() => allocate(bills(), 1300001)).toThrow('melebihi');
    expect(() => allocate(bills([ipp('a', 1, 0)]), 1)).toThrow('tidak punya');
    expect(() => allocate(bills(), 1000, 'lain')).toThrow('bukan tagihan');
    expect(() => allocate(bills(), 500001, 'x')).toThrow('melebihi');
    expect(allocate(bills(), 500000, 'x')).toMatchObject([{ tagihanId: 'x', sisa: 0 }]);
  });
});

describe('parameter pembayaran', () => {
  const ok = { siswa_id: 's1', nominal: 900000, tanggal: '2026-12-03' };
  it.each([
    [{ nominal: 0 }], [{ nominal: 1.5 }], [{ nominal: '900000' }], [{ tanggal: '03-12-2026' }], [{ tanggal: '2026-02-30' }], [{ tanggal: '2027-01-03' }], [{ tanggal: '2025-01-01' }], [{ siswa_id: '' }],
  ])('%j ditolak', (over) => {
    expect(() => parsePayment({ ...ok, ...over }, '2027-01-02')).toThrow();
  });
  it('teks dirapikan', () => {
    expect(parsePayment({ ...ok, nama_penyetor: ' Budi\n Contoh ', bank_pengirim: '' }, '2027-01-02')).toMatchObject({ namaPenyetor: 'Budi Contoh', bankPengirim: undefined });
  });
});

describe('duplikat', () => {
  it('rekening tersamar dibandingkan dari digit terakhir', () => {
    expect(sameAccount('****0425', '7123 4560425')).toBe(true);
    expect(sameAccount('****0425', '71234560426')).toBe(false);
    expect(sameAccount(undefined, '7123')).toBeNull();
  });
  const p = { siswaId: 's1', nominal: 900000, tanggal: '2026-12-03', nomorRekening: '****0425', nomorReferensi: 'FT123456' };
  it.each([
    ['nominal dan rekening sama', { nominal: 900000, nomorRekening: '1230425', siswaIds: ['lain'] }, true],
    ['rekening berbeda', { nominal: 900000, nomorRekening: '1239999', siswaIds: ['s1'] }, false],
    ['rekening kosong, siswa sama', { nominal: 900000, siswaIds: ['s1'] }, true],
    ['rekening kosong, siswa lain', { nominal: 900000, siswaIds: ['s2'] }, false],
    ['referensi sama walau nominal beda', { nominal: 1, siswaIds: [], note: 'Ref bank: FT123456' }, true],
  ])('%s', (_n, t, want) => {
    expect(isSamePayment(p, t)).toBe(want);
  });
});

describe('persetujuan dan akses', () => {
  it.each([
    ['YA 4821', { approve: true, code: '4821' }], [' ya 4821. ', { approve: true, code: '4821' }], ['Tidak 4821', { approve: false, code: '4821' }],
    ['YA', null], ['YA 4821 tapi ubah', null], ['iya 4821', null], ['tolong YA 4821', null], [null, null],
  ])('%j', (t, want) => {
    expect(parseApproval(t, 'YA', 'TIDAK')).toEqual(want);
  });

  const c = { accessLevel: 'read_write', trusted: true, blocked: false };
  it('tool hanya di chat pribadi; tulis hanya untuk nomor tepercaya', () => {
    expect(allowedTools('private', c)).toContain('catat_pembayaran');
    expect(allowedTools('group', c)).toEqual([]);
    expect(allowedTools('private', { ...c, trusted: false })).not.toContain('catat_pembayaran');
    expect(allowedTools('private', { ...c, accessLevel: 'read' })).toHaveLength(3);
    expect(allowedTools('private', { ...c, accessLevel: 'none' })).toEqual([]);
    expect(allowedTools('private', { ...c, blocked: true })).toEqual([]);
  });
  it('mencabut kepercayaan menurunkan akses', () => {
    expect(resolveAccess(c, { trusted: false })).toBe('read');
    expect(() => resolveAccess({ trusted: false, accessLevel: 'none' }, { accessLevel: 'read_write' })).toThrow('tepercaya');
    expect(resolveAccess({ trusted: false, accessLevel: 'none' }, { trusted: true, accessLevel: 'read_write' })).toBe('read_write');
    expect(() => resolveAccess(c, { accessLevel: 'admin' })).toThrow();
  });
});

describe('data yang sampai ke model', () => {
  it('siswa dipangkas ke 10 dan hanya field yang diizinkan', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ peserta_didik_id: String(i), nama: 'A', nik: '320', nama_ayah: 'B', alamat_jalan: 'C' }));
    const r = trimStudents(rows);
    expect(r.siswa).toHaveLength(10);
    expect(Object.keys(r.siswa[0])).toEqual(['id', 'nama', 'nipd', 'kelas', 'status']);
  });
  it('tagihan tanpa NIK atau wilayah; bulan lunas hanya dihitung', () => {
    const r = trimBills(bills());
    expect(JSON.stringify(r)).not.toMatch(/320|daerah/);
    expect(r.ipp_lunas).toBe(1);
    expect(r.ipp_belum_lunas).toHaveLength(2);
  });
});

describe('koneksi', () => {
  it('URL dirapikan; selain http(s) ditolak', () => {
    expect(normalizeBaseUrl(' http://10.0.0.1:3000/api/ ')).toBe('http://10.0.0.1:3000');
    expect(() => normalizeBaseUrl('file:///etc/passwd')).toThrow();
    expect(() => normalizeBaseUrl('http://a:b@x')).toThrow();
  });
  it('masa berlaku token dari JWT', () => {
    expect(tokenExpiry(`x.${Buffer.from('{"exp":1000}').toString('base64url')}.y`).getTime()).toBe(1_000_000);
  });
  it('hasil tool dan giliran asli model dikirim dalam format Claude', () => {
    const raw = [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 't1', name: 'cari_siswa', input: {} }];
    expect(toAnthropicMessages([{ role: 'assistant', content: '', raw }, { role: 'user', content: [{ type: 'tool_result', id: 't1', text: '{}', isError: false }] }])).toEqual([
      { role: 'assistant', content: raw },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{}', is_error: false }] },
    ]);
  });
});
