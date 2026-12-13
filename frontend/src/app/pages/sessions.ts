import { Component, DestroyRef, inject, type OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { toDataURL } from 'qrcode';
import { Api, errorText } from '../core/api';
import { Events } from '../core/events';
import { phoneFromJid, timeLabel } from '../core/format';
import { sessionStatus, statusDetailText } from '../core/status';
import type { Persona, WaSession } from '../core/types';

/**
 * Halaman Sesi WhatsApp (PRD § A): tambah, ubah nama, hapus (dua langkah + ketik nama),
 * QR/kode pairing langsung dari SSE, mulai ulang, logout, ganti nomor, nonaktifkan.
 */
@Component({
  selector: 'app-sessions',
  imports: [FormsModule],
  template: `
    <div class="row between wrap gap">
      <h2>Sesi WhatsApp</h2>
      <button type="button" class="primary" (click)="adding.set(!adding())">{{ adding() ? 'Batal' : '+ Tambah sesi' }}</button>
    </div>
    @if (adding()) {
      <form class="card add-session" (ngSubmit)="create()">
        <div class="row wrap gap">
          <label>ID sesi
            <input name="id" placeholder="mis. SMK" required maxlength="20" [(ngModel)]="newId" />
            <small class="muted">Huruf besar/angka, tidak bisa diubah nanti.</small>
          </label>
          <label class="grow">Nama
            <input name="name" placeholder="mis. SMK BIBS" required maxlength="100" [(ngModel)]="newName" />
          </label>
        </div>
        <button class="primary" type="submit" [disabled]="busy() || !newId.trim() || !newName.trim()">Simpan sesi</button>
      </form>
    }
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }
    <div class="grid">
      @for (s of sessions(); track s.id) {
        <section class="card">
          <header class="row between gap">
            @if (editing() === s.id) {
              <form class="row gap grow" (ngSubmit)="saveName(s)">
                <input name="nm" maxlength="100" [(ngModel)]="editName" />
                <button type="submit" class="primary" [disabled]="!editName.trim()">Simpan</button>
                <button type="button" (click)="editing.set(null)">Batal</button>
              </form>
            } @else {
              <h3 class="row gap">
                {{ s.name }} <span class="muted small">({{ s.id }})</span>
                <button type="button" class="link small" (click)="startEdit(s)">Ubah nama</button>
              </h3>
            }
            <span class="status" [class]="st(s.liveStatus).cls">{{ st(s.liveStatus).label }}</span>
          </header>
          <dl class="kv">
            <dt>Nomor</dt>
            <dd>{{ s.linkedNumber ? phone(s.linkedNumber) : 'Belum ditautkan' }}</dd>
            <dt>Terakhir aktif</dt>
            <dd>{{ s.lastSeenAt ? time(s.lastSeenAt) : '-' }}</dd>
            @if (s.statusDetail && s.liveStatus !== 'connected') {
              <dt>Keterangan</dt>
              <dd>{{ detail(s.statusDetail) }}</dd>
            }
          </dl>

          <div class="row wrap gap">
            <label class="check"><input type="checkbox" [checked]="s.aiEnabled" (change)="toggleAi(s, $any($event.target).checked)" /> AI aktif</label>
            <label class="row gap">Persona
              <select [ngModel]="s.personaId" (ngModelChange)="setPersona(s, $event)">
                @for (p of personas(); track p.id) {
                  <option [ngValue]="p.id">{{ p.name }}</option>
                }
              </select>
            </label>
          </div>

          @if (qr()[s.id]; as img) {
            <div class="qr">
              <img [src]="img" alt="QR WhatsApp" width="240" height="240" />
              <p class="small">Buka WhatsApp di HP nomor bot → Perangkat tertaut → Tautkan perangkat, lalu pindai.</p>
            </div>
          }
          @if (pairing()[s.id]; as code) {
            <p class="pairing">Kode pairing: <strong>{{ code }}</strong></p>
          }

          <div class="row wrap gap actions">
            @if (s.liveStatus !== 'connected') {
              <button type="button" class="primary" [disabled]="busy()" (click)="link(s)">Tautkan (QR)</button>
              <span class="row gap">
                <input class="narrow" placeholder="08xx (kode pairing)" [(ngModel)]="pairPhone[s.id]" />
                <button type="button" [disabled]="busy() || !pairPhone[s.id]" (click)="link(s, pairPhone[s.id])">Kode pairing</button>
              </span>
              @if (s.linkedNumber) {
                <button type="button" [disabled]="busy()" (click)="restart(s)">Sambung ulang</button>
              }
            } @else {
              <button type="button" [disabled]="busy()" (click)="restart(s)">Mulai ulang</button>
              <button type="button" [disabled]="busy()" (click)="changeNumber(s)">Ganti nomor</button>
              <button type="button" class="danger" [disabled]="busy()" (click)="logout(s)">Logout</button>
            }
            <span class="spacer"></span>
            @if (s.enabled) {
              <button type="button" class="ghost" [disabled]="busy()" (click)="disable(s)">Nonaktifkan</button>
            }
            <button type="button" class="danger" [disabled]="busy()" (click)="askDelete(s)">Hapus sesi</button>
          </div>
        </section>
      }
    </div>

    @if (deleting(); as d) {
      <div class="modal-backdrop" (click)="cancelDelete()">
        <div class="modal card" role="dialog" aria-modal="true" (click)="$event.stopPropagation()">
          @if (deleteStep() === 1) {
            <h3>Hapus sesi {{ d.name }}?</h3>
            <p>Nomor bot akan dilepas, dan <strong>semua kontak, chat, serta pesan</strong> sesi ini dihapus permanen dari database. Tindakan ini tidak bisa dibatalkan.</p>
            <p class="small muted">Kalau hanya ingin berhenti sementara, pilih "Nonaktifkan".</p>
            <div class="row gap end">
              <button type="button" (click)="cancelDelete()">Batal</button>
              <button type="button" class="danger" (click)="deleteStep.set(2)">Ya, lanjutkan</button>
            </div>
          } @else {
            <h3>Konfirmasi hapus</h3>
            <p>Ketik nama sesi <strong>{{ d.name }}</strong> untuk melanjutkan:</p>
            <input name="confirm" autocomplete="off" aria-label="Nama sesi" [(ngModel)]="confirmText" />
            <p></p>
            <div class="row gap end">
              <button type="button" (click)="cancelDelete()">Batal</button>
              <button type="button" class="danger solid" [disabled]="confirmText !== d.name || busy()" (click)="confirmDelete(d)">Hapus</button>
            </div>
          }
        </div>
      </div>
    }
  `,
})
export class SessionsPage implements OnInit {
  private readonly api = inject(Api);
  private readonly events = inject(Events);
  private readonly destroyRef = inject(DestroyRef);

  readonly sessions = signal<WaSession[]>([]);
  readonly personas = signal<Persona[]>([]);
  readonly qr = signal<Record<string, string>>({});
  readonly pairing = signal<Record<string, string>>({});
  readonly busy = signal(false);
  readonly error = signal('');
  readonly adding = signal(false);
  readonly editing = signal<string | null>(null);
  readonly deleting = signal<WaSession | null>(null);
  readonly deleteStep = signal<1 | 2>(1);
  pairPhone: Record<string, string> = {};
  newId = '';
  newName = '';
  editName = '';
  confirmText = '';

  readonly st = sessionStatus;
  readonly detail = statusDetailText;
  readonly phone = phoneFromJid;
  readonly time = timeLabel;

  async ngOnInit() {
    this.events.stream.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((e) => {
      if (e.type === 'session.qr') void this.showQr(e.sessionId, e.qr);
      if (e.type === 'session.pairing_code') this.pairing.update((p) => ({ ...p, [e.sessionId]: e.code }));
      if (e.type === 'session.status') {
        if (e.status === 'connected') this.clearCodes(e.sessionId);
        void this.load();
      }
    });
    this.events.resync.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => void this.load());
    this.personas.set(await this.api.personas().catch(() => []));
    await this.load();
  }

  private async load() {
    try {
      const list = await this.api.sessions();
      this.sessions.set(list);
      for (const s of list) if (s.qr && s.liveStatus !== 'connected') await this.showQr(s.id, s.qr.qr);
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  private async showQr(sessionId: string, data: string) {
    const img = await toDataURL(data, { width: 240, margin: 1 });
    this.qr.update((q) => ({ ...q, [sessionId]: img }));
  }

  private clearCodes(sessionId: string) {
    this.qr.update(({ [sessionId]: _, ...rest }) => rest);
    this.pairing.update(({ [sessionId]: _, ...rest }) => rest);
  }

  private async run(fn: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
      await this.load();
      return true;
    } catch (e) {
      this.error.set(errorText(e));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async create() {
    const ok = await this.run(() => this.api.createSession(this.newId.trim(), this.newName.trim()));
    if (ok) {
      this.newId = this.newName = '';
      this.adding.set(false);
    }
  }

  startEdit(s: WaSession) {
    this.editName = s.name;
    this.editing.set(s.id);
  }
  async saveName(s: WaSession) {
    if (await this.run(() => this.api.updateSession(s.id, { name: this.editName.trim() }))) this.editing.set(null);
  }

  askDelete(s: WaSession) {
    this.confirmText = '';
    this.deleteStep.set(1);
    this.deleting.set(s);
  }
  cancelDelete() {
    this.deleting.set(null);
    this.confirmText = '';
  }
  async confirmDelete(s: WaSession) {
    if (this.confirmText !== s.name) return;
    if (await this.run(() => this.api.deleteSession(s.id, this.confirmText))) {
      this.clearCodes(s.id);
      this.cancelDelete();
    }
  }

  link(s: WaSession, pairingPhone?: string) {
    this.clearCodes(s.id);
    return this.run(() => this.api.link(s.id, pairingPhone));
  }
  restart(s: WaSession) {
    return this.run(() => this.api.restart(s.id));
  }
  logout(s: WaSession) {
    if (!confirm(`Logout sesi ${s.name}? Nomor bot harus ditautkan ulang lewat QR. Riwayat chat dan pengaturan tetap.`)) return;
    return this.run(() => this.api.logoutSession(s.id));
  }
  /** FR-A6: putus nomor lama lalu tautkan nomor baru; data sesi tetap. */
  changeNumber(s: WaSession) {
    if (!confirm(`Ganti nomor sesi ${s.name}? Nomor lama dilepas, lalu QR untuk nomor baru muncul. Riwayat, daftar izin, dan persona tetap.`)) return;
    return this.run(async () => {
      await this.api.logoutSession(s.id);
      await this.api.link(s.id);
    });
  }
  disable(s: WaSession) {
    if (!confirm(`Nonaktifkan sesi ${s.name}? Sesi logout dan tidak disambungkan saat server restart. Data tetap.`)) return;
    return this.run(() => this.api.disable(s.id));
  }
  toggleAi(s: WaSession, aiEnabled: boolean) {
    return this.run(() => this.api.updateSession(s.id, { aiEnabled }));
  }
  setPersona(s: WaSession, personaId: number) {
    return this.run(() => this.api.updateSession(s.id, { personaId }));
  }
}
