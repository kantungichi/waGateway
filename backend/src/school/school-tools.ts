import type { ToolDef } from '../agent/llm-provider';

/** Nama tool (PRD § Tool). Deskripsinya dibaca dari setting `tools.descriptions`. */
export const READ_TOOLS = ['cari_siswa', 'cek_tagihan_siswa', 'rekap_keuangan'] as const;
export const WRITE_TOOLS = ['catat_pembayaran'] as const;
export type ToolName = (typeof READ_TOOLS)[number] | (typeof WRITE_TOOLS)[number];

/** Kesalahan yang boleh dibaca model (bukan kegagalan sistem). */
export class ToolError extends Error {}

const str = (description: string) => ({ type: 'string', description });
const SCHEMAS: Record<ToolName, ToolDef['inputSchema']> = {
  cari_siswa: { type: 'object', properties: { kata_kunci: str('Nama, NISN, atau NIPD; minimal 3 huruf') }, required: ['kata_kunci'] },
  cek_tagihan_siswa: {
    type: 'object',
    properties: { siswa_id: str('id dari cari_siswa'), tahun_ajaran: str('Opsional, contoh 2026/2027') },
    required: ['siswa_id'],
  },
  rekap_keuangan: {
    type: 'object',
    properties: { tahun_ajaran: str('Opsional, contoh 2026/2027'), bulan: { type: 'integer', description: 'Opsional, 1 sampai 12' } },
  },
  catat_pembayaran: {
    type: 'object',
    properties: {
      siswa_id: str('id dari cari_siswa'),
      lampiran_id: str('Nomor lampiran bukti transfer, seperti tertulis di pesan'),
      nominal: { type: 'integer', description: 'Nominal transfer dalam rupiah, tanpa biaya admin' },
      tanggal: str('Tanggal transfer pada bukti, YYYY-MM-DD'),
      bank_pengirim: str('Bank pengirim; kosongkan bila tidak terbaca'),
      nama_penyetor: str('Nama pengirim pada bukti; kosongkan bila tidak terbaca'),
      nomor_rekening: str('Nomor rekening pengirim seperti tertulis; kosongkan bila tidak terbaca'),
      nomor_referensi: str('Nomor referensi bank; kosongkan bila tidak terbaca'),
      tagihan_id: str('Hanya untuk tagihan selain IPP, dari tagihan_lainnya. Kosong = IPP bulan tertua'),
    },
    required: ['siswa_id', 'lampiran_id', 'nominal', 'tanggal'],
  },
};

export function toolDefs(names: readonly ToolName[], descriptions: Record<string, string>): ToolDef[] {
  return names.map((name) => ({ name, description: descriptions[name] ?? '', inputSchema: SCHEMAS[name] }));
}

// ---------- Bentuk data aplikasi sekolah (docs/school-app-endpoints.md) ----------

type Num = number | string;
export interface RawStudent { peserta_didik_id: string; nama: string; nipd?: string | null; nama_rombel?: string | null; status?: string | null }
export interface RawIpp { tagihan_id: string; nama_pos: string; tahun_ajaran: string; urutan_bulan?: number | null; jatuh_tempo?: string | null; total_tagihan: Num; terbayar: Num; sisa: Num; status: string }
export interface RawOther { tagihan_id: string; kategori: string; pos_nama: string; tahun_ajaran: string; total_tagihan: Num; terbayar: Num; sisa: Num; status: string }
export interface RawBills {
  siswa: RawStudent & { kesanggupan_aktif?: { nominal_ortu: Num; total_disepakati: Num; tahun_ajaran: string } | null };
  ringkasan: { total_tagihan: Num; total_terbayar: Num; total_sisa: Num };
  kartu_ipp_bulanan: RawIpp[];
  tagihan_lainnya: RawOther[];
}
export interface RawTransaction {
  nomor_transaksi: string;
  total_nominal: Num;
  nomor_rekening?: string | null;
  catatan?: string | null;
  items?: { tagihan?: { siswa?: { peserta_didik_id?: string } | null } | null }[];
}

const MAX_STUDENTS = 10;
const MAX_IPP = 24;
const MAX_OTHER = 20;
const MAX_CLASSES = 40;

// FR-K5: hanya field di bawah ini yang sampai ke model. NIK, orang tua, dan alamat tidak pernah ikut.
export function trimStudents(rows: RawStudent[]) {
  return {
    jumlah_cocok: rows.length,
    siswa: rows.slice(0, MAX_STUDENTS).map((s) => ({ id: s.peserta_didik_id, nama: s.nama, nipd: s.nipd ?? null, kelas: s.nama_rombel ?? null, status: s.status ?? null })),
    ...(rows.length > MAX_STUDENTS ? { catatan: `Hanya ${MAX_STUDENTS} pertama; minta kata kunci yang lebih lengkap` } : {}),
  };
}

const isOpen = (t: { status: string; sisa: Num }) => t.status !== 'BATAL' && Number(t.sisa) > 0;

export function trimBills(b: RawBills) {
  const ipp = b.kartu_ipp_bulanan.filter((t) => t.status !== 'BATAL');
  const money = (t: RawIpp | RawOther) => ({ tagihan: Number(t.total_tagihan), terbayar: Number(t.terbayar), sisa: Number(t.sisa), status: t.status });
  const open = ipp.filter(isOpen);
  const k = b.siswa.kesanggupan_aktif;
  return {
    siswa: { id: b.siswa.peserta_didik_id, nama: b.siswa.nama, kelas: b.siswa.nama_rombel ?? null },
    ringkasan: { total_tagihan: Number(b.ringkasan.total_tagihan), total_terbayar: Number(b.ringkasan.total_terbayar), total_sisa: Number(b.ringkasan.total_sisa) },
    ipp_lunas: ipp.length - open.length,
    ipp_belum_lunas: open.slice(0, MAX_IPP).map((t) => ({ nama: t.nama_pos, tahun_ajaran: t.tahun_ajaran, jatuh_tempo: t.jatuh_tempo?.slice(0, 10) ?? null, ...money(t) })),
    tagihan_lainnya: b.tagihan_lainnya
      .filter((t) => t.status !== 'BATAL')
      .slice(0, MAX_OTHER)
      .map((t) => ({ tagihan_id: t.tagihan_id, nama: t.pos_nama, kategori: t.kategori, tahun_ajaran: t.tahun_ajaran, ...money(t) })),
    kesanggupan: k ? { tahun_ajaran: k.tahun_ajaran, nominal_ortu: Number(k.nominal_ortu), total_disepakati: Number(k.total_disepakati) } : null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function trimReport(kpi: any, classes: any[]) {
  return {
    periode: kpi?.periode ?? null,
    capaian: {
      persen: kpi?.kpi_collection_rate?.collection_rate_persen ?? null,
      target: kpi?.kpi_collection_rate?.target_nominal ?? null,
      tertagih: kpi?.kpi_collection_rate?.tertagih_nominal ?? null,
      sisa: kpi?.kpi_collection_rate?.sisa_nominal ?? null,
    },
    kepatuhan_siswa: kpi?.kepatuhan_siswa ?? null,
    uang_masuk_bulan_berjalan: kpi?.cash_inflow_mtd ?? null,
    piutang: kpi?.piutang_keseluruhan ?? null,
    per_kelas: (classes ?? []).slice(0, MAX_CLASSES).map((c) => ({
      kelas: c.nama_rombel, siswa: c.total_siswa, lunas: c.siswa_lunas, menunggak: c.siswa_menunggak,
      tagihan: Number(c.total_tagihan), terbayar: Number(c.total_terbayar), sisa: Number(c.total_sisa),
    })),
  };
}

export const rupiah = (n: number) => `Rp${Math.round(n).toLocaleString('id-ID')}`;

// ---------- Usulan pembayaran ----------

export interface PaymentInput {
  siswaId: string;
  nominal: number;
  /** YYYY-MM-DD */
  tanggal: string;
  bankPengirim?: string;
  namaPenyetor?: string;
  nomorRekening?: string;
  nomorReferensi?: string;
  /** Kosong = IPP bulan tertua lebih dulu. */
  tagihanId?: string;
}
export interface Allocation { tagihanId: string; nama: string; nominal: number; sisa: number }

/**
 * Alokasi ke IPP tertua yang belum lunas (aplikasi sekolah menolak bulan yang
 * melompat), atau ke satu tagihan lain. Kelebihan bayar ditolak, tidak ditebak.
 */
export function allocate(b: RawBills, nominal: number, tagihanId?: string): Allocation[] {
  if (tagihanId) {
    const t = b.tagihan_lainnya.find((x) => x.tagihan_id === tagihanId);
    if (!t) throw new ToolError('tagihan_id bukan tagihan non-IPP milik siswa ini');
    if (!isOpen(t)) throw new ToolError(`Tagihan ${t.pos_nama} sudah lunas atau dibatalkan`);
    if (nominal > Number(t.sisa)) throw new ToolError(`Nominal melebihi sisa ${t.pos_nama} (${rupiah(Number(t.sisa))}); catat manual di aplikasi sekolah`);
    return [{ tagihanId: t.tagihan_id, nama: `${t.pos_nama} ${t.tahun_ajaran}`, nominal, sisa: Number(t.sisa) - nominal }];
  }
  const open = b.kartu_ipp_bulanan
    .filter(isOpen)
    .sort((x, y) => x.tahun_ajaran.localeCompare(y.tahun_ajaran) || (x.urutan_bulan ?? 0) - (y.urutan_bulan ?? 0));
  const total = open.reduce((n, t) => n + Number(t.sisa), 0);
  if (!open.length) throw new ToolError('Siswa ini tidak punya tagihan IPP yang belum lunas');
  if (nominal > total) throw new ToolError(`Nominal melebihi seluruh sisa IPP (${rupiah(total)}); catat manual di aplikasi sekolah`);
  const out: Allocation[] = [];
  let left = nominal;
  for (const t of open) {
    if (left <= 0) break;
    const pay = Math.min(left, Number(t.sisa));
    out.push({ tagihanId: t.tagihan_id, nama: `${t.nama_pos} ${t.tahun_ajaran}`, nominal: pay, sisa: Number(t.sisa) - pay });
    left -= pay;
  }
  return out;
}

/** Tanggal hari ini (YYYY-MM-DD) di zona waktu tertentu. */
export const today = (timeZone: string, now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** Argumen dari model atau dashboard; keduanya tidak dipercaya begitu saja. */
export function parsePayment(raw: unknown, todayIso: string): PaymentInput {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (k: string, max = 100) => {
    const v = o[k];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'string' && typeof v !== 'number') throw new ToolError(`${k} harus teks`);
    return String(v).replace(/\s+/g, ' ').trim().slice(0, max) || undefined;
  };
  const siswaId = text('siswa_id');
  if (!siswaId) throw new ToolError('siswa_id wajib diisi');
  const nominal = o.nominal;
  if (typeof nominal !== 'number' || !Number.isSafeInteger(nominal) || nominal < 1 || nominal > 1_000_000_000) throw new ToolError('nominal harus bilangan bulat rupiah');
  const tanggal = text('tanggal') ?? '';
  const d = new Date(`${tanggal}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== tanggal) throw new ToolError('tanggal harus YYYY-MM-DD');
  if (tanggal > todayIso) throw new ToolError('tanggal transfer ada di masa depan; periksa lagi buktinya');
  if (Date.parse(todayIso) - d.getTime() > 366 * 86_400_000) throw new ToolError('tanggal transfer lebih dari setahun lalu; catat manual di aplikasi sekolah');
  return {
    siswaId, nominal, tanggal,
    bankPengirim: text('bank_pengirim'),
    namaPenyetor: text('nama_penyetor'),
    nomorRekening: text('nomor_rekening', 50),
    nomorReferensi: text('nomor_referensi', 60),
    tagihanId: text('tagihan_id'),
  };
}

/** Rekening di bukti sering disamarkan (`****0425`), jadi dibandingkan dari digit terakhir. */
export function sameAccount(a?: string | null, b?: string | null): boolean | null {
  const tail = (v?: string | null) => /(\d{3,})\D*$/.exec((v ?? '').replace(/[\s.-]/g, ''))?.[1].slice(-4);
  const [x, y] = [tail(a), tail(b)];
  if (!x || !y) return null;
  const n = Math.min(x.length, y.length);
  return x.slice(-n) === y.slice(-n);
}

/**
 * Transaksi yang sama (PRD § Alur bukti transfer langkah 4). Kandidat sudah
 * disaring pada tanggal yang sama. Bila rekening tidak terbaca, siswa yang sama sudah cukup.
 */
export function isSamePayment(p: PaymentInput, t: { nominal: number; nomorRekening?: string | null; siswaIds: string[]; note?: string | null }): boolean {
  if (p.nomorReferensi && p.nomorReferensi.length >= 6 && t.note?.includes(p.nomorReferensi)) return true;
  if (t.nominal !== p.nominal) return false;
  const acc = sameAccount(p.nomorRekening, t.nomorRekening);
  return acc === true || (acc === null && t.siswaIds.includes(p.siswaId));
}

/** `YA 4821` / `TIDAK 4821`; kata diambil dari setting. */
export function parseApproval(text: string | null | undefined, yes: string, no: string): { approve: boolean; code: string } | null {
  const m = /^\s*(\S+)\s+(\d{3,10})\s*[.!]*\s*$/.exec(text ?? '');
  if (!m) return null;
  const w = m[1].toLocaleLowerCase('id-ID');
  if (w === yes.trim().toLocaleLowerCase('id-ID')) return { approve: true, code: m[2] };
  if (w === no.trim().toLocaleLowerCase('id-ID')) return { approve: false, code: m[2] };
  return null;
}

export const fill = (template: string, vars: Record<string, string>) => template.replace(/\{(\w+)\}/g, (all, k: string) => vars[k] ?? all);
