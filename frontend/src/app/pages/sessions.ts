import { Component, DestroyRef, inject, type OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { toDataURL } from 'qrcode';
import { Api, errorText } from '../core/api';
import { Events } from '../core/events';
import { phoneFromJid, timeLabel } from '../core/format';
import { sessionStatus } from '../core/status';
import type { Persona, WaSession } from '../core/types';

/** Halaman Sesi WhatsApp (PRD § A): QR/kode pairing langsung dari SSE, mulai ulang, logout, nonaktifkan, ganti nomor. */
@Component({
  selector: 'app-sessions',
  imports: [FormsModule],
  template: `
    <h2>Sesi WhatsApp</h2>
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }
    <div class="grid">
      @for (s of sessions(); track s.id) {
        <section class="card">
          <header class="row between">
            <h3>{{ s.name }} <span class="muted small">({{ s.id }})</span></h3>
            <span class="status" [class]="st(s.liveStatus).cls">{{ st(s.liveStatus).label }}</span>
          </header>
          <dl class="kv">
            <dt>Nomor</dt>
            <dd>{{ s.linkedNumber ? phone(s.linkedNumber) : 'Belum ditautkan' }}</dd>
            <dt>Terakhir aktif</dt>
            <dd>{{ s.lastSeenAt ? time(s.lastSeenAt) : '-' }}</dd>
            @if (s.statusDetail && s.liveStatus !== 'connected') {
              <dt>Keterangan</dt>
              <dd>{{ s.statusDetail }}</dd>
            }
          </dl>

          <div class="row wrap gap">
            <label class="check"><input type="checkbox" [checked]="s.aiEnabled" (change)="toggleAi(s, $any($event.target).checked)" /> AI aktif</label>
            <label>Persona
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
                <input class="narrow" placeholder="08xx untuk kode pairing" [(ngModel)]="pairPhone[s.id]" />
                <button type="button" [disabled]="busy() || !pairPhone[s.id]" (click)="link(s, pairPhone[s.id])">Kode pairing</button>
              </span>
            } @else {
              <button type="button" [disabled]="busy()" (click)="restart(s)">Mulai ulang</button>
              <button type="button" [disabled]="busy()" (click)="changeNumber(s)">Ganti nomor</button>
              <button type="button" class="danger" [disabled]="busy()" (click)="logout(s)">Logout</button>
            }
            @if (s.enabled) {
              <button type="button" class="danger ghost" [disabled]="busy()" (click)="disable(s)">Nonaktifkan</button>
            }
          </div>
        </section>
      }
    </div>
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
  pairPhone: Record<string, string> = {};

  readonly st = sessionStatus;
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
    this.personas.set(await this.api.personas().catch(() => []));
    await this.load();
  }

  private async load() {
    try {
      const list = await this.api.sessions();
      this.sessions.set(list);
      for (const s of list) if (s.qr && s.liveStatus !== 'connected') await this.showQr(s.id, s.qr);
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
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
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
    if (!confirm(`Nonaktifkan sesi ${s.name}? Sesi logout dan tidak disambungkan saat server restart.`)) return;
    return this.run(() => this.api.disable(s.id));
  }
  toggleAi(s: WaSession, aiEnabled: boolean) {
    return this.run(() => this.api.updateSession(s.id, { aiEnabled }));
  }
  setPersona(s: WaSession, personaId: number) {
    return this.run(() => this.api.updateSession(s.id, { personaId }));
  }
}
