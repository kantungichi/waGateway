import { Component, DestroyRef, inject, type OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, errorText } from '../core/api';
import { Events } from '../core/events';
import { actionStatus, chatTitle, mediaUrl, timeLabel } from '../core/format';
import type { ActionLog, PaymentEdit, PendingAction } from '../core/types';

/** Halaman Persetujuan Aksi (FR-K6, K7) dan log tool (FR-K8). */
@Component({
  selector: 'app-actions',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="row between wrap">
      <h2>Persetujuan</h2>
      <label class="check"><input type="checkbox" [ngModel]="openOnly()" (ngModelChange)="openOnly.set($event); load()" /> Hanya yang belum selesai</label>
    </div>
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }
    <div class="grid">
      @for (a of actions(); track a.id) {
        <section class="card">
          <div class="row between gap">
            <a class="ellipsis" [routerLink]="['/inbox', a.chatId]">{{ title(a.chat) }} ({{ a.sessionId }})</a>
            <span class="status" [class]="st(a.status).cls">{{ st(a.status).label }}</span>
          </div>
          <p class="text">{{ a.summary }}</p>
          @if (a.error) {
            <p class="error">{{ a.error }}</p>
          }
          @if (a.mediaId; as m) {
            <p><a [href]="media(m)" target="_blank" rel="noopener">Lihat bukti</a></p>
          }
          <p class="small muted">
            #{{ a.id }} · kode {{ a.code }} · dibuat {{ time(a.createdAt) }}
            @if (a.status === 'pending') { · kedaluwarsa {{ time(a.expiresAt) }} }
            @if (a.decidedAt) { · diputuskan {{ time(a.decidedAt) }} lewat {{ a.channel === 'wa' ? 'WhatsApp' : 'dashboard' }} }
          </p>

          @if (editing() === a.id) {
            <form (ngSubmit)="saveEdit(a)">
              <label>Nominal (Rp) <input name="nominal" type="number" min="1" step="1" required [(ngModel)]="draft.nominal" /></label>
              <label>Tanggal bayar <input name="tanggal" type="date" required [(ngModel)]="draft.tanggal" /></label>
              <label>Nama penyetor <input name="nama_penyetor" [(ngModel)]="draft.nama_penyetor" /></label>
              <label>Bank pengirim <input name="bank_pengirim" [(ngModel)]="draft.bank_pengirim" /></label>
              <label>Nomor rekening <input name="nomor_rekening" [(ngModel)]="draft.nomor_rekening" /></label>
              <label>Nomor referensi <input name="nomor_referensi" [(ngModel)]="draft.nomor_referensi" /></label>
              <p class="small muted">Setelah disimpan, kode berganti; kode lama tidak berlaku lagi.</p>
              <div class="row gap">
                <button class="primary" type="submit" [disabled]="busy()">Simpan perubahan</button>
                <button type="button" (click)="editing.set(null)">Batal</button>
              </div>
            </form>
          } @else if (a.status === 'pending') {
            <div class="row gap wrap actions">
              <button type="button" class="primary" [disabled]="busy()" (click)="approve(a)">Setujui</button>
              <button type="button" [disabled]="busy()" (click)="startEdit(a)">Ubah</button>
              <button type="button" class="danger" [disabled]="busy()" (click)="reject(a)">Tolak</button>
            </div>
          } @else if (a.status === 'unknown') {
            <p class="small">Jawaban aplikasi sekolah tidak diterima. Transaksi ini mungkin sudah tercatat; periksa dulu sebelum mencatat ulang.</p>
            <div class="row gap wrap actions">
              <button type="button" class="primary" [disabled]="busy()" (click)="recheck(a)">Periksa lagi</button>
              <button type="button" class="danger" [disabled]="busy()" (click)="reject(a)">Tutup sebagai tidak tercatat</button>
            </div>
          }
        </section>
      } @empty {
        <p class="muted">Tidak ada persetujuan{{ openOnly() ? ' yang menunggu' : '' }}.</p>
      }
    </div>

    <section class="card log">
      <h3>Log tool dan aksi</h3>
      <table class="table small">
        <thead><tr><th>Waktu</th><th>Pelaku</th><th>Kejadian</th><th>Rincian</th></tr></thead>
        <tbody>
          @for (l of log(); track l.id) {
            <tr>
              <td>{{ time(l.createdAt) }}</td>
              <td>{{ l.actor }}</td>
              <td>{{ l.action }}</td>
              <td class="text">{{ detail(l) }}</td>
            </tr>
          } @empty {
            <tr><td colspan="4" class="muted">Belum ada.</td></tr>
          }
        </tbody>
      </table>
    </section>
  `,
})
export class ActionsPage implements OnInit {
  private readonly api = inject(Api);
  private readonly events = inject(Events);
  private readonly destroyRef = inject(DestroyRef);

  readonly actions = signal<PendingAction[]>([]);
  readonly log = signal<ActionLog[]>([]);
  readonly openOnly = signal(true);
  readonly editing = signal<number | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  draft: PaymentEdit = { nominal: 0, tanggal: '', nama_penyetor: '', bank_pengirim: '', nomor_rekening: '', nomor_referensi: '' };

  readonly st = actionStatus;
  readonly title = chatTitle;
  readonly time = timeLabel;
  readonly media = mediaUrl;

  async ngOnInit() {
    this.events.stream.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((e) => {
      if (e.type === 'action.updated') void this.load();
    });
    this.events.resync.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => void this.load());
    await this.load();
  }

  async load() {
    try {
      const [a, l] = await Promise.all([this.api.actions(this.openOnly()), this.api.actionLog()]);
      this.actions.set(a);
      this.log.set(l);
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  detail(l: ActionLog) {
    return l.detail ? JSON.stringify(l.detail) : '';
  }

  /** Kode yang dikirim = kode dari ringkasan yang sedang dilihat, jadi perubahan dari tab lain tidak ikut disetujui. */
  approve(a: PendingAction) {
    if (!confirm(`Catat transaksi ini di aplikasi sekolah?\n\n${a.summary}`)) return;
    return this.run(() => this.api.approveAction(a.id, a.code));
  }

  reject(a: PendingAction) {
    const q = a.status === 'unknown' ? 'Pastikan transaksi ini memang TIDAK ada di aplikasi sekolah. Tutup?' : 'Tolak usulan ini? Tidak ada yang dicatat.';
    if (!confirm(q)) return;
    return this.run(() => this.api.rejectAction(a.id));
  }

  recheck(a: PendingAction) {
    return this.run(() => this.api.recheckAction(a.id));
  }

  startEdit(a: PendingAction) {
    const p = a.params;
    this.draft = {
      nominal: p.nominal,
      tanggal: p.tanggal,
      nama_penyetor: p.namaPenyetor ?? '',
      bank_pengirim: p.bankPengirim ?? '',
      nomor_rekening: p.nomorRekening ?? '',
      nomor_referensi: p.nomorReferensi ?? '',
    };
    this.editing.set(a.id);
  }

  saveEdit(a: PendingAction) {
    return this.run(async () => {
      await this.api.editAction(a.id, this.draft);
      this.editing.set(null);
    });
  }

  private async run(fn: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
      await this.load();
    }
  }
}
