import { Component, inject, type OnDestroy, type OnInit, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Auth } from '../core/auth';
import { Events } from '../core/events';

const ALERT_TEXT: Record<string, string> = {
  'budget.exceeded': 'Anggaran biaya AI tercapai; AI berhenti membalas.',
  'session.silent': 'Sesi tidak menerima pesan dalam waktu lama.',
  'session.logged_out': 'Sesi WhatsApp logout; tautkan ulang di halaman Sesi.',
  'session.failed': 'Sesi WhatsApp gagal tersambung.',
  'llm.error': 'Panggilan model gagal.',
  'action.failed': 'Pencatatan ke aplikasi sekolah gagal; lihat halaman Persetujuan.',
  'action.unknown': 'Hasil pencatatan belum pasti; periksa di halaman Persetujuan.',
};

/** Kerangka dashboard: navigasi, status SSE, spanduk peringatan (FR-A4). */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <div class="shell">
      <nav class="nav" [class.open]="menuOpen()">
        <div class="brand">
          WA AI Gateway
          <span class="dot" [class.on]="events.connected()" [title]="events.connected() ? 'Real-time tersambung' : 'Real-time terputus'"></span>
        </div>
        <button class="menu-btn" type="button" (click)="menuOpen.set(!menuOpen())">☰</button>
        <div class="links" (click)="menuOpen.set(false)">
          <a routerLink="/beranda" routerLinkActive="active">Beranda</a>
          <a routerLink="/inbox" routerLinkActive="active">Inbox</a>
          <a routerLink="/persetujuan" routerLinkActive="active">Persetujuan</a>
          <a routerLink="/sesi" routerLinkActive="active">Sesi WhatsApp</a>
          <a routerLink="/aturan" routerLinkActive="active">Aturan Balas</a>
          <a routerLink="/persona" routerLinkActive="active">Persona</a>
          <a routerLink="/sekolah" routerLinkActive="active">Koneksi Sekolah</a>
          <a routerLink="/pengaturan" routerLinkActive="active">Pengaturan</a>
          <span class="spacer"></span>
          <span class="muted small">{{ auth.user()?.email }}</span>
          <button type="button" class="link" (click)="logout()">Keluar</button>
        </div>
      </nav>
      @if (events.alerts().length) {
        <div class="alerts">
          @for (a of events.alerts(); track $index) {
            <div class="alert" [class.error]="a.level === 'error'">
              <span>{{ alertText(a.code) }}@if (a.sessionId) { ({{ a.sessionId }})}</span>
              <button type="button" class="link" (click)="events.dismiss($index)">Tutup</button>
            </div>
          }
        </div>
      }
      <main class="main"><router-outlet /></main>
    </div>
  `,
})
export class Shell implements OnInit, OnDestroy {
  readonly auth = inject(Auth);
  readonly events = inject(Events);
  private readonly router = inject(Router);
  readonly menuOpen = signal(false);

  ngOnInit() {
    this.events.start();
  }
  ngOnDestroy() {
    this.events.stop();
  }

  alertText(code: string) {
    return ALERT_TEXT[code] ?? code;
  }

  async logout() {
    this.events.stop();
    await this.auth.logout();
    await this.router.navigateByUrl('/masuk');
  }
}
