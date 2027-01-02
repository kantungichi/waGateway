import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { PendingAction, Prisma, SchoolConnection } from '@prisma/client';
import { randomBytes, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { appendSignature, renderSignature } from '../agent/prompt-builder';
import { AuditService } from '../common/audit.service';
import { EventsService } from '../events/events.service';
import { resolveSources } from '../inbox/media-access';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { OutboxService } from '../whatsapp/outbox.service';
import { type Allocation, allocate, fill, isSamePayment, parseApproval, parsePayment, type PaymentInput, rupiah, today, ToolError } from './school-tools';
import { SchoolError, SchoolService } from './school.service';

/** Isi `pending_action.params` untuk `catat_pembayaran`. */
export interface PaymentParams extends PaymentInput {
  siswaNama: string;
  kelas: string | null;
  items: Allocation[];
}
export interface ActionOrigin { sessionId: string; chatId: number; connection: SchoolConnection }

/** Status yang membuat bukti yang sama ditolak. */
const ACTIVE = ['pending', 'executing', 'done', 'unknown'];
/** Kunci advisory Postgres agar dua usulan bersamaan tidak lolos cek duplikat. */
const PROPOSE_LOCK = 730_031;

const params = (a: Pick<PendingAction, 'params'>) => a.params as unknown as PaymentParams;

/**
 * Antrian persetujuan (FR-K6, FR-K7). Satu-satunya tempat yang menulis ke
 * aplikasi sekolah, dan hanya setelah baris `pending` berhasil diambil oleh persetujuan.
 */
@Injectable()
export class ActionsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(ActionsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: PrismaService,
    private readonly settings: SettingsService,
    private readonly school: SchoolService,
    private readonly outbox: OutboxService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  async onApplicationBootstrap() {
    // Terputus di tengah kirim: cari hasilnya, jangan kirim ulang.
    const stuck = await this.db.pendingAction.findMany({ where: { status: 'executing' } });
    for (const a of stuck) void this.reconcile(a).catch((e: Error) => this.log.error(`aksi ${a.id}: ${e.message}`));
    this.timer = setInterval(() => void this.expire().catch((e: Error) => this.log.error(e.message)), 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private changed(a: Pick<PendingAction, 'id' | 'status' | 'sessionId'>) {
    this.events.emit({ type: 'action.updated', actionId: a.id, sessionId: a.sessionId, status: a.status });
  }

  async expire() {
    const rows = await this.db.pendingAction.updateManyAndReturn({ where: { status: 'pending', expiresAt: { lte: new Date() } }, data: { status: 'expired' } });
    for (const a of rows) {
      await this.audit.record('system', 'action.expired', { actionId: a.id, chatId: a.chatId });
      this.changed(a);
    }
  }

  // ---------- Usulan ----------

  private render(p: PaymentParams) {
    const dash = (v?: string | null) => v || '-';
    return fill(this.settings.str('approval.summary'), {
      siswa: p.siswaNama,
      kelas: dash(p.kelas),
      nominal: rupiah(p.nominal),
      tanggal: p.tanggal,
      bank: dash(p.bankPengirim),
      penyetor: dash(p.namaPenyetor),
      rekening: dash(p.nomorRekening),
      referensi: dash(p.nomorReferensi),
      alokasi: p.items.map((i) => `${i.nama} ${rupiah(i.nominal)}${i.sisa > 0 ? ` (sisa ${rupiah(i.sisa)})` : ' (lunas)'}`).join(', '),
    });
  }

  private async prepare(connection: SchoolConnection, input: PaymentInput): Promise<PaymentParams> {
    const bills = await this.school.bills(connection, input.siswaId);
    return { ...input, siswaNama: bills.siswa.nama, kelas: bills.siswa.nama_rombel ?? null, items: allocate(bills, input.nominal, input.tagihanId) };
  }

  /** Transaksi serupa yang sudah ada di aplikasi sekolah, termasuk yang dicatat manual. */
  private async assertNotRecorded(connection: SchoolConnection, p: PaymentInput) {
    const same = (await this.school.transactionsOn(connection, p.tanggal)).find((t) =>
      isSamePayment(p, {
        nominal: Number(t.total_nominal),
        nomorRekening: t.nomor_rekening,
        note: t.catatan,
        siswaIds: (t.items ?? []).map((i) => i.tagihan?.siswa?.peserta_didik_id).filter((x): x is string => !!x),
      }),
    );
    if (same) throw new ToolError(`Duplikat: pembayaran yang sama sudah tercatat sebagai ${same.nomor_transaksi}`);
  }

  private async assertNotQueued(tx: Prisma.TransactionClient, sessionId: string, p: PaymentInput, hashes: string[], exceptId?: number) {
    const not = exceptId ? { id: { not: exceptId } } : {};
    // Varian HD bisa tiba setelah usulan dibuat, jadi hash juga dicari lewat media usulan lama (FR-G5).
    const media = hashes.length ? await tx.media.findMany({ where: { OR: [{ sha256: { in: hashes } }, { sha256Hd: { in: hashes } }] }, select: { id: true } }) : [];
    const byFile = await tx.pendingAction.findFirst({
      where: { ...not, sessionId, status: { in: ACTIVE }, OR: [{ mediaSha256: { hasSome: hashes } }, { mediaId: { in: media.map((m) => m.id) } }] },
      orderBy: { id: 'desc' },
    });
    const similar = byFile
      ? [byFile]
      : (await tx.pendingAction.findMany({ where: { ...not, sessionId, status: { in: ACTIVE }, params: { path: ['tanggal'], equals: p.tanggal } } })).filter((a) => {
          const q = params(a);
          return isSamePayment(p, { nominal: q.nominal, nomorRekening: q.nomorRekening, siswaIds: [q.siswaId], note: q.nomorReferensi });
        });
    const a = similar[0];
    if (!a) return;
    const no = (a.result as { nomor?: string } | null)?.nomor;
    throw new ToolError(a.status === 'done' ? `Duplikat: bukti ini sudah dicatat${no ? ` sebagai ${no}` : ''}` : `Duplikat: bukti ini sudah ada di antrian persetujuan (kode ${a.code})`);
  }

  private async newCode(tx: Prisma.TransactionClient, sessionId: string) {
    const digits = Math.min(Math.max(Math.trunc(this.settings.num('approval.code_digits')), 4), 8);
    for (let i = 0; i < 50; i++) {
      const code = String(randomInt(10 ** (digits - 1), 10 ** digits));
      if (!(await tx.pendingAction.count({ where: { sessionId, code } }))) return code;
    }
    throw new Error('Kode persetujuan habis; naikkan approval.code_digits');
  }

  private expiry = () => new Date(Date.now() + this.settings.num('approval.expire_hours') * 3_600_000);

  private async locked<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PROPOSE_LOCK}::bigint)`;
      return fn(tx);
    });
  }

  /** Buat usulan pembayaran. Tidak menulis apa pun ke aplikasi sekolah. Mengembalikan teks untuk WhatsApp. */
  async proposePayment(o: ActionOrigin, raw: unknown, mediaId: bigint): Promise<{ action: PendingAction; text: string }> {
    await this.expire();
    const input = parsePayment(raw, today(this.settings.str('hours.timezone')));
    const media = await this.db.media.findUniqueOrThrow({ where: { id: mediaId } });
    const hashes = [media.sha256, media.sha256Hd].filter((h): h is string => !!h);
    if (!hashes.length) throw new ToolError('File bukti belum terunduh; minta dikirim ulang');
    const p = await this.prepare(o.connection, input);
    await this.assertNotRecorded(o.connection, p);
    const action = await this.locked(async (tx) => {
      await this.assertNotQueued(tx, o.sessionId, p, hashes);
      return tx.pendingAction.create({
        data: {
          ref: `WAGW-${randomBytes(8).toString('hex')}`,
          sessionId: o.sessionId,
          chatId: o.chatId,
          connectionId: o.connection.id,
          tool: 'catat_pembayaran',
          params: p as unknown as Prisma.InputJsonValue,
          summary: this.render(p),
          code: await this.newCode(tx, o.sessionId),
          mediaId,
          mediaSha256: hashes,
          expiresAt: this.expiry(),
        },
      });
    });
    await this.audit.record('ai', 'action.proposed', { actionId: action.id, chatId: o.chatId, tool: action.tool, params: action.params });
    this.changed(action);
    return { action, text: this.requestText(action) };
  }

  private requestText(a: PendingAction) {
    return fill(this.settings.str('approval.request'), {
      ringkasan: a.summary,
      ya: this.settings.str('approval.yes_word'),
      tidak: this.settings.str('approval.no_word'),
      kode: a.code,
      kedaluwarsa: a.expiresAt.toLocaleString('id-ID', { timeZone: this.settings.str('hours.timezone'), dateStyle: 'medium', timeStyle: 'short' }),
    });
  }

  /** Ubah parameter dari dashboard. Kode diganti, jadi `YA <kode lama>` tidak bisa menyetujui isi yang baru. */
  async edit(id: number, patch: Record<string, unknown>, admin: string) {
    await this.expire();
    const a = await this.get(id);
    if (a.status !== 'pending' || !a.connection) throw new BadRequestException('Aksi ini sudah tidak menunggu persetujuan');
    const old = params(a);
    try {
      const input = parsePayment(
        {
          siswa_id: old.siswaId, tagihan_id: old.tagihanId, nominal: old.nominal, tanggal: old.tanggal,
          bank_pengirim: old.bankPengirim, nama_penyetor: old.namaPenyetor, nomor_rekening: old.nomorRekening, nomor_referensi: old.nomorReferensi,
          ...patch,
        },
        today(this.settings.str('hours.timezone')),
      );
      const p = await this.prepare(a.connection, input);
      await this.assertNotRecorded(a.connection, p);
      await this.locked(async (tx) => {
        await this.assertNotQueued(tx, a.sessionId, p, a.mediaSha256, a.id);
        const r = await tx.pendingAction.updateMany({
          where: { id, status: 'pending', code: a.code },
          data: { params: p as unknown as Prisma.InputJsonValue, summary: this.render(p), code: await this.newCode(tx, a.sessionId), expiresAt: this.expiry() },
        });
        if (!r.count) throw new ToolError('Aksi ini baru saja berubah; muat ulang');
      });
      await this.audit.record(admin, 'action.edited', { actionId: id, before: a.params, after: p });
    } catch (e) {
      throw e instanceof ToolError || e instanceof SchoolError ? new BadRequestException(e.message) : e;
    }
    const fresh = await this.get(id);
    this.changed(fresh);
    return fresh;
  }

  // ---------- Keputusan ----------

  private async get(id: number) {
    const a = await this.db.pendingAction.findUnique({ where: { id }, include: { connection: true } });
    if (!a) throw new NotFoundException('Aksi tidak ada');
    return a;
  }

  /**
   * Balasan `YA <kode>` atau `TIDAK <kode>` dari chat pribadi nomor tepercaya.
   * `true` = sudah ditangani di sini dan tidak diteruskan ke model.
   */
  async handleReply(o: { sessionId: string; chatId: number; contact: { id: number; trusted: boolean; blocked: boolean }; text?: string | null }): Promise<boolean> {
    const reply = parseApproval(o.text, this.settings.str('approval.yes_word'), this.settings.str('approval.no_word'));
    if (!reply || !o.contact.trusted || o.contact.blocked) return false;
    await this.expire();
    const a = await this.db.pendingAction.findFirst({ where: { sessionId: o.sessionId, code: reply.code }, orderBy: { id: 'desc' } });
    if (!a || a.status !== 'pending') {
      const key = !a ? 'not_found' : a.status === 'expired' ? 'expired' : 'closed';
      await this.say(o.chatId, key, { kode: reply.code });
      return true;
    }
    const by = `contact:${o.contact.id}`;
    // Tidak ditunggu: pemanggilan aplikasi sekolah tidak boleh menahan pesan masuk lain.
    void (reply.approve ? this.approve(a.id, a.code, by, 'wa') : this.reject(a.id, by, 'wa')).catch((e: Error) => this.log.error(`aksi ${a.id}: ${e.message}`));
    return true;
  }

  async reject(id: number, by: string, channel: 'wa' | 'web') {
    // `unknown` boleh ditutup admin setelah memeriksa sendiri; setelah itu bukti bisa diusulkan lagi.
    const r = await this.db.pendingAction.updateManyAndReturn({
      where: { id, status: channel === 'web' ? { in: ['pending', 'unknown'] } : 'pending' },
      data: { status: 'rejected', approver: by, channel, decidedAt: new Date() },
    });
    if (!r.length) throw new BadRequestException('Aksi ini sudah tidak menunggu persetujuan');
    await this.audit.record(by, 'action.rejected', { actionId: id, channel });
    this.changed(r[0]);
    await this.say(r[0].chatId, 'rejected', { kode: r[0].code });
    return this.get(id);
  }

  /** `code` = kode yang dilihat penyetuju; bila isi aksi sudah diubah, kodenya berbeda dan persetujuan batal. */
  async approve(id: number, code: string, by: string, channel: 'wa' | 'web') {
    await this.expire();
    // Pengambilan atomik: dua persetujuan bersamaan hanya menghasilkan satu transaksi.
    const claimed = await this.db.pendingAction.updateMany({
      where: { id, code, status: 'pending', expiresAt: { gt: new Date() } },
      data: { status: 'executing', approver: by, channel, decidedAt: new Date() },
    });
    if (!claimed.count) throw new BadRequestException('Aksi ini sudah berubah, diputuskan, atau kedaluwarsa');
    const a = await this.get(id);
    await this.audit.record(by, 'action.approved', { actionId: id, channel, params: a.params });
    this.changed(a);
    await this.execute(a);
    return this.get(id);
  }

  private async execute(a: PendingAction) {
    const p = params(a);
    let conn: SchoolConnection | null = null;
    let nomor: string;
    try {
      conn = await this.school.forSession(a.sessionId);
      if (!conn || conn.id !== a.connectionId) throw new ToolError('Koneksi aplikasi sekolah untuk sesi ini sudah berubah atau dimatikan');
      await this.assertNotRecorded(conn, p);
      const media = a.mediaId ? await this.db.media.findUnique({ where: { id: a.mediaId } }) : null;
      const [path] = media ? resolveSources(media, this.settings.str('media.dir')) : [];
      if (!path) throw new ToolError('File bukti sudah tidak ada di server');
      // Gagal unggah belum mencatat transaksi apa pun, jadi selalu aman dianggap gagal.
      const url = await this.school
        .uploadProof(conn, { buffer: await readFile(path), mime: media!.mime?.split(';')[0] ?? 'application/octet-stream', fileName: path.split('/').pop()! })
        .catch((e: Error) => {
          throw new ToolError(`Bukti gagal diunggah: ${e.message}`);
        });
      const note = fill(this.settings.str('approval.note'), { referensi: p.nomorReferensi ?? '-', ref: a.ref });
      const trx = await this.school.createTransaction(conn, {
        tanggal_bayar: `${p.tanggal}T12:00:00.000+07:00`,
        total_nominal: p.nominal,
        metode_bayar: 'TRANSFER_MANUAL',
        nama_penyetor: p.namaPenyetor,
        bank_pengirim: p.bankPengirim,
        nomor_rekening: p.nomorRekening,
        bukti_transfer_url: url,
        // Penanda wajib ada walaupun templatenya diubah; dipakai `reconcile`.
        catatan: note.includes(a.ref) ? note : `${note} ${a.ref}`.trim(),
        items: p.items.map((i) => ({ tagihan_id: i.tagihanId, nominal_alokasi: i.nominal })),
      });
      nomor = trx.nomor_transaksi;
    } catch (e) {
      if (conn && e instanceof SchoolError && e.uncertain) return this.reconcile(a, e.message);
      return this.settle(a, 'failed', { error: (e as Error).message }, 'failed', { error: (e as Error).message });
    }
    // Di luar try: setelah tercatat, kesalahan lokal tidak boleh mengubahnya menjadi "gagal".
    await this.finish(a, conn, nomor);
  }

  private async finish(a: PendingAction, conn: SchoolConnection, nomor: string) {
    const p = params(a);
    // Transaksi sudah tercatat; gagal membaca sisa tidak mengubah hasilnya.
    const sisa = await this.school.bills(conn, p.siswaId).then((b) => rupiah(Number(b.ringkasan.total_sisa))).catch(() => '-');
    await this.settle(a, 'done', { result: { nomor }, error: null }, 'done', { nomor, siswa: p.siswaNama, nominal: rupiah(p.nominal), sisa });
  }

  private async settle(a: PendingAction, status: string, data: Prisma.PendingActionUpdateInput, template: string, vars: Record<string, string>) {
    const row = await this.db.pendingAction.update({ where: { id: a.id }, data: { ...data, status } });
    await this.audit.record('system', `action.${status}`, { actionId: a.id, chatId: a.chatId, approver: row.approver, ...vars });
    this.changed(row);
    if (status === 'failed' || status === 'unknown') this.events.emit({ type: 'alert', level: 'error', code: `action.${status}`, sessionId: a.sessionId, detail: { actionId: a.id } });
    await this.say(a.chatId, template, { kode: a.code, ...vars });
  }

  /** Jawaban server hilang: cari transaksi lewat penandanya. Tidak pernah mengirim ulang. */
  async reconcile(a: PendingAction, reason = 'Proses terputus'): Promise<void> {
    const conn = a.connectionId ? await this.db.schoolConnection.findUnique({ where: { id: a.connectionId } }) : null;
    for (let i = 0; conn && i < 3; i++) {
      const found = await this.school.findByRef(conn, a.ref).catch(() => null);
      if (found) return this.finish(a, conn, found.nomor_transaksi);
      await new Promise((r) => setTimeout(r, this.settings.num('approval.recheck_ms')));
    }
    if (a.status === 'unknown') return;
    await this.settle(a, 'unknown', { error: reason }, 'unknown', { error: reason });
  }

  async recheck(id: number, by: string) {
    const a = await this.get(id);
    if (a.status !== 'unknown') throw new BadRequestException('Hanya untuk aksi yang hasilnya belum pasti');
    await this.audit.record(by, 'action.rechecked', { actionId: id });
    await this.reconcile(a);
    return this.get(id);
  }

  /** Pesan sistem ke chat asal; kegagalan kirim tidak mengubah status aksi. */
  private async say(chatId: number, template: string, vars: Record<string, string>) {
    try {
      const chat = await this.db.chat.findUniqueOrThrow({ where: { id: chatId }, include: { session: { include: { persona: true } } } });
      const persona = chat.session.persona ?? (await this.db.persona.findFirst({ where: { isDefault: true } }));
      const name = persona?.name ?? '';
      const text = fill(this.settings.get<Record<string, string>>('approval.messages')[template] ?? '', vars);
      if (!text) return;
      await this.outbox.sendText({ chatId, text: appendSignature(text, renderSignature(this.settings.str('signature.template'), name), this.settings.bool('signature.enabled')), senderType: 'ai', personaName: name });
    } catch (e) {
      this.log.error(`pesan persetujuan ke chat ${chatId} gagal: ${(e as Error).message}`);
    }
  }
}
