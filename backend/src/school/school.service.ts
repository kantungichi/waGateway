import { Injectable } from '@nestjs/common';
import type { SchoolConnection } from '@prisma/client';
import { EncryptionService } from '../crypto/encryption.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import type { RawBills, RawStudent, RawTransaction } from './school-tools';

/** `uncertain`: permintaan tulis mungkin sudah diproses server; jangan diulang. */
export class SchoolError extends Error {
  constructor(message: string, readonly status?: number, readonly uncertain = false) {
    super(message);
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  query?: Record<string, string | number | undefined>;
  json?: unknown;
  form?: FormData;
}

const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

/** Alamat dasar tanpa `/api` dan garis miring di akhir; hanya http(s) tanpa kredensial di URL. */
export function normalizeBaseUrl(input: string): string {
  const u = new URL(input.trim());
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('URL harus http:// atau https:// tanpa username');
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '').replace(/\/api$/, '');
}

/** Masa berlaku dari JWT; tanpa `exp` dianggap berlaku satu jam. */
export function tokenExpiry(token: string, now = Date.now()): Date {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { exp?: number };
    if (typeof exp === 'number') return new Date(exp * 1000);
  } catch {
    /* bukan JWT */
  }
  return new Date(now + 3_600_000);
}

/** Klien HTTP aplikasi sekolah (FR-K1, FR-K9). Pemanggil selalu memberi koneksi milik sesinya. */
@Injectable()
export class SchoolService {
  private readonly logins = new Map<number, Promise<string>>();

  constructor(
    private readonly db: PrismaService,
    private readonly enc: EncryptionService,
    private readonly settings: SettingsService,
  ) {}

  /** Satu-satunya jalan memilih koneksi: lewat sesi chat-nya (FR-A7). */
  async forSession(sessionId: string): Promise<SchoolConnection | null> {
    const s = await this.db.waSession.findUnique({ where: { id: sessionId }, select: { schoolConnection: true } });
    return s?.schoolConnection?.enabled ? s.schoolConnection : null;
  }

  private async fetch(conn: SchoolConnection, path: string, o: RequestOptions, token?: string) {
    const url = new URL(`${conn.baseUrl}/api${path}`);
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    return fetch(url, {
      method: o.method ?? 'GET',
      // Jangan ikuti pengalihan: token bot tidak boleh terkirim ke alamat lain.
      redirect: 'error',
      signal: AbortSignal.timeout(this.settings.num('tools.timeout_ms')),
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(o.json !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: o.form ?? (o.json !== undefined ? JSON.stringify(o.json) : undefined),
    });
  }

  private async errorText(res: Response) {
    const b = (await res.json().catch(() => null)) as { message?: unknown } | null;
    const m = Array.isArray(b?.message) ? b.message.join(', ') : b?.message;
    return typeof m === 'string' ? m.slice(0, 500) : `Aplikasi sekolah menjawab ${res.status}`;
  }

  private networkError(e: unknown, write: boolean): SchoolError {
    const err = e as Error & { cause?: { code?: string } };
    const code = err.cause?.code ?? err.name;
    const timeout = err.name === 'TimeoutError';
    return new SchoolError(timeout ? 'Aplikasi sekolah tidak menjawab tepat waktu' : `Aplikasi sekolah tidak terjangkau (${code})`, undefined, write && !NOT_SENT.has(code));
  }

  private login(conn: SchoolConnection): Promise<string> {
    const running = this.logins.get(conn.id);
    if (running) return running;
    const p = (async () => {
      let res: Response;
      try {
        res = await this.fetch(conn, '/auth/login', { method: 'POST', json: { username: this.enc.decrypt(conn.usernameEnc), password: this.enc.decrypt(conn.passwordEnc), rememberMe: false } });
      } catch (e) {
        throw this.networkError(e, false);
      }
      if (res.status === 401) throw new SchoolError('Username atau password bot ditolak aplikasi sekolah', 401);
      if (!res.ok) throw new SchoolError(await this.errorText(res), res.status);
      const token = ((await res.json().catch(() => null)) as { access_token?: unknown } | null)?.access_token;
      if (typeof token !== 'string') throw new SchoolError('Jawaban login aplikasi sekolah tidak dikenali');
      // Hanya disimpan bila kredensialnya belum diganti selama login berjalan.
      await this.db.schoolConnection.updateMany({ where: { id: conn.id, passwordEnc: conn.passwordEnc, baseUrl: conn.baseUrl }, data: { tokenEnc: this.enc.encrypt(token), tokenExpiresAt: tokenExpiry(token) } });
      return token;
    })().finally(() => this.logins.delete(conn.id));
    this.logins.set(conn.id, p);
    return p;
  }

  private async token(conn: SchoolConnection): Promise<string> {
    const c = await this.db.schoolConnection.findUnique({ where: { id: conn.id }, select: { tokenEnc: true, tokenExpiresAt: true } });
    return c?.tokenEnc && c.tokenExpiresAt && c.tokenExpiresAt.getTime() > Date.now() + 60_000 ? this.enc.decrypt(c.tokenEnc) : this.login(conn);
  }

  /** Ulang otomatis hanya untuk operasi baca; 401 berarti belum diproses, jadi aman diulang setelah login. */
  async request<T>(conn: SchoolConnection, path: string, o: RequestOptions = {}): Promise<T> {
    const write = (o.method ?? 'GET') !== 'GET';
    let token = await this.token(conn);
    let relogged = false;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetch(conn, path, o, token);
      } catch (e) {
        if (!write && attempt < 2) continue;
        throw this.networkError(e, write);
      }
      if (res.status === 401 && !relogged) {
        relogged = true;
        token = await this.login(conn);
        continue;
      }
      if (res.status >= 500 && !write && attempt < 2) continue;
      if (!res.ok) throw new SchoolError(await this.errorText(res), res.status, write && res.status >= 500);
      try {
        return (await res.json()) as T;
      } catch (e) {
        throw this.networkError(e, write);
      }
    }
  }

  searchStudents = (c: SchoolConnection, search: string) => this.request<RawStudent[]>(c, '/siswa', { query: { search } });

  bills = (c: SchoolConnection, siswaId: string, tahunAjaran?: string) =>
    this.request<RawBills>(c, `/keuangan/tagihan/siswa/${encodeURIComponent(siswaId)}`, { query: { tahun_ajaran: tahunAjaran } });

  kpi = (c: SchoolConnection, q: { tahun_ajaran?: string; bulan?: number }) => this.request<unknown>(c, '/keuangan/laporan/kpi', { query: q });
  classReport = (c: SchoolConnection, tahunAjaran?: string) => this.request<unknown[]>(c, '/keuangan/laporan/rekap-rombel', { query: { tahun_ajaran: tahunAjaran } });

  /** Semua transaksi aktif pada satu tanggal bayar (WIB). */
  async transactionsOn(c: SchoolConnection, tanggal: string): Promise<RawTransaction[]> {
    const out: RawTransaction[] = [];
    for (let skip = 0; ; skip += 200) {
      const r = await this.request<{ total: number; items: RawTransaction[] }>(c, '/keuangan/transaksi', { query: { tanggal_mulai: tanggal, tanggal_selesai: tanggal, take: 200, skip } });
      out.push(...r.items);
      if (!r.items.length || out.length >= r.total) return out;
    }
  }

  async findByRef(c: SchoolConnection, ref: string): Promise<RawTransaction | null> {
    const r = await this.request<{ items: RawTransaction[] }>(c, '/keuangan/transaksi', { query: { search: ref, take: 5 } });
    return r.items.find((t) => t.catatan?.includes(ref)) ?? null;
  }

  async uploadProof(c: SchoolConnection, file: { buffer: Buffer; mime: string; fileName: string }): Promise<string> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mime }), file.fileName);
    return (await this.request<{ url: string }>(c, '/keuangan/upload-bukti', { method: 'POST', form })).url;
  }

  createTransaction = (c: SchoolConnection, json: unknown) => this.request<{ nomor_transaksi: string; transaksi_id: string }>(c, '/keuangan/transaksi', { method: 'POST', json });

  /** FR-K3: login baru, lalu baca profil dan hak akses pengguna bot. */
  async test(c: SchoolConnection) {
    await this.login(c);
    const me = await this.request<{ nama?: string; peran_id_str?: string; hak_akses?: unknown; sekolah?: { nama?: string } | null }>(c, '/auth/me');
    const raw = typeof me.hak_akses === 'string' ? (JSON.parse(me.hak_akses) as unknown) : me.hak_akses;
    const hak = (raw ?? {}) as Record<string, { read?: boolean; write?: boolean } | undefined>;
    const admin = me.peran_id_str === 'Admin';
    const can = (m: string, a: 'read' | 'write') => admin || !!hak[m]?.[a];
    const extra = Object.entries(hak).filter(([m, v]) => (m === 'keuangan' ? false : m === 'siswa' ? v?.write : v?.read || v?.write)).map(([m]) => m);
    return {
      school: me.sekolah?.nama ?? null,
      user: me.nama ?? null,
      canRead: can('siswa', 'read') && can('keuangan', 'read'),
      canWrite: can('keuangan', 'write'),
      /** FR-K2: bot tidak memakai akun Admin atau hak di luar kebutuhannya. */
      tooBroad: admin || extra.length > 0,
    };
  }
}
