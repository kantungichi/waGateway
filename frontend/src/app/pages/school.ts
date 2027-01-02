import { Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import type { SchoolConnection, SchoolTest, WaSession } from '../core/types';

interface Draft {
  id: number | null;
  name: string;
  baseUrl: string;
  username: string;
  password: string;
  sessionId: string;
  guide: string;
  enabled: boolean;
}

/** Halaman Koneksi Aplikasi Sekolah (FR-K1, K3, K11). Password hanya dikirim, tidak pernah dibaca balik. */
@Component({
  selector: 'app-school',
  imports: [FormsModule],
  template: `
    <div class="row between wrap">
      <h2>Koneksi Sekolah</h2>
      <button type="button" (click)="open()">Tambah koneksi</button>
    </div>
    <p class="small muted">Satu sesi WhatsApp terikat ke satu aplikasi sekolah. AI di sesi itu hanya bisa membaca sekolah tersebut.</p>
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }
    <div class="grid">
      @if (draft(); as d) {
        <form class="card" autocomplete="off" (ngSubmit)="save(d)">
          <h3>{{ d.id ? 'Ubah koneksi' : 'Koneksi baru' }}</h3>
          <label>Nama <input name="name" required maxlength="50" placeholder="SMA" [(ngModel)]="d.name" /></label>
          <label>URL aplikasi sekolah <input name="baseUrl" required placeholder="http://192.168.1.10:3000" [(ngModel)]="d.baseUrl" /></label>
          <label>Username bot <input name="botUser" required autocomplete="off" [(ngModel)]="d.username" /></label>
          <label>Password bot
            <input name="botPass" type="password" autocomplete="new-password" [required]="!d.id" [placeholder]="d.id ? 'Kosongkan bila tidak diganti' : ''" [(ngModel)]="d.password" />
          </label>
          <label>Sesi WhatsApp
            <select name="sessionId" [(ngModel)]="d.sessionId">
              <option value="">Belum diikat</option>
              @for (s of sessions(); track s.id) {
                <option [value]="s.id" [disabled]="takenBy(s.id, d.id)">{{ s.name }}{{ takenBy(s.id, d.id) ? ' (dipakai koneksi lain)' : '' }}</option>
              }
            </select>
          </label>
          <label>Panduan untuk AI <textarea name="guide" rows="5" maxlength="4000" placeholder="Istilah dan kebiasaan sekolah ini" [(ngModel)]="d.guide"></textarea></label>
          <label class="check"><input name="enabled" type="checkbox" [(ngModel)]="d.enabled" /> Aktif</label>
          <div class="row gap">
            <button class="primary" type="submit" [disabled]="busy()">Simpan</button>
            <button type="button" (click)="draft.set(null)">Batal</button>
          </div>
        </form>
      }
      @for (c of list(); track c.id) {
        <section class="card">
          <div class="row between">
            <h3>{{ c.name }}</h3>
            <span class="status" [class]="c.enabled ? 'st-ok' : ''">{{ c.enabled ? 'Aktif' : 'Mati' }}</span>
          </div>
          <dl class="kv">
            <dt>URL</dt><dd>{{ c.baseUrl }}</dd>
            <dt>Username</dt><dd>{{ c.username }}</dd>
            <dt>Sesi</dt><dd>{{ c.session?.name ?? 'Belum diikat' }}</dd>
          </dl>
          @if (tests()[c.id]; as t) {
            @if (t.ok) {
              <p class="ok">Tersambung{{ t.school ? ' ke ' + t.school : '' }} sebagai {{ t.user ?? c.username }}.</p>
              <p class="small" [class.error]="!t.canRead">Baca siswa dan keuangan: {{ t.canRead ? 'boleh' : 'belum diberi hak' }}</p>
              <p class="small" [class.error]="!t.canWrite">Catat pembayaran: {{ t.canWrite ? 'boleh' : 'belum diberi hak' }}</p>
              @if (t.tooBroad) {
                <p class="error small">Hak akun ini terlalu luas. Pakai user khusus bot, bukan Admin.</p>
              }
            } @else {
              <p class="error">{{ t.error }}</p>
            }
          }
          <div class="row gap wrap actions">
            <button type="button" [disabled]="busy()" (click)="test(c)">Uji koneksi</button>
            <button type="button" [disabled]="busy()" (click)="open(c)">Ubah</button>
            <button type="button" class="danger" [disabled]="busy()" (click)="remove(c)">Hapus</button>
          </div>
        </section>
      } @empty {
        @if (!draft()) {
          <p class="muted">Belum ada koneksi.</p>
        }
      }
    </div>
  `,
})
export class SchoolPage implements OnInit {
  private readonly api = inject(Api);
  readonly list = signal<SchoolConnection[]>([]);
  readonly sessions = signal<WaSession[]>([]);
  readonly draft = signal<Draft | null>(null);
  readonly tests = signal<Record<number, SchoolTest>>({});
  readonly busy = signal(false);
  readonly error = signal('');

  ngOnInit() {
    return this.run(async () => this.sessions.set(await this.api.sessions()));
  }

  takenBy(sessionId: string, id: number | null) {
    return this.list().some((c) => c.session?.id === sessionId && c.id !== id);
  }

  open(c?: SchoolConnection) {
    this.error.set('');
    this.draft.set({ id: c?.id ?? null, name: c?.name ?? '', baseUrl: c?.baseUrl ?? '', username: c?.username ?? '', password: '', sessionId: c?.session?.id ?? '', guide: c?.guide ?? '', enabled: c?.enabled ?? true });
  }

  save(d: Draft) {
    return this.run(async () => {
      const { id, password, sessionId, enabled, ...rest } = d;
      if (id) await this.api.updateSchool(id, { ...rest, enabled, sessionId: sessionId || null, ...(password ? { password } : {}) });
      else await this.api.createSchool({ ...rest, password, ...(sessionId ? { sessionId } : {}) });
      this.draft.set(null);
      this.tests.set({});
    });
  }

  test(c: SchoolConnection) {
    return this.run(async () => {
      const t = await this.api.testSchool(c.id);
      this.tests.update((m) => ({ ...m, [c.id]: t }));
    });
  }

  remove(c: SchoolConnection) {
    if (!confirm(`Hapus koneksi ${c.name}? AI tidak bisa lagi membaca data sekolah ini.`)) return;
    return this.run(() => this.api.deleteSchool(c.id));
  }

  private async run(fn: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.list.set(await this.api.schools().catch(() => this.list()));
      this.busy.set(false);
    }
  }
}
