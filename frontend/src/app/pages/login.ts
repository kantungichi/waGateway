import { Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api, errorText } from '../core/api';
import { Auth } from '../core/auth';

/** Halaman Masuk, sekaligus setup awal (admin pertama + API key) bila belum ada admin (FR-J6). */
@Component({
  selector: 'app-login',
  imports: [FormsModule],
  template: `
    <div class="login-wrap">
      <form class="card login-card" (ngSubmit)="submit()">
        <h1>WA AI Gateway</h1>
        @if (needsSetup() === null) {
          <p class="muted">Memeriksa server…</p>
        } @else {
          @if (needsSetup()) {
            <p class="muted">Setup awal: buat akun admin pertama dan isi API key Claude.</p>
          }
          <label>Email
            <input name="email" type="email" autocomplete="username" required [(ngModel)]="email" />
          </label>
          <label>Password
            <input name="password" type="password" [attr.autocomplete]="needsSetup() ? 'new-password' : 'current-password'" required [(ngModel)]="password" />
          </label>
          @if (needsSetup()) {
            <label>Ulangi password
              <input name="password2" type="password" autocomplete="new-password" required [(ngModel)]="password2" />
            </label>
            <label>API key Claude
              <input name="apiKey" type="password" autocomplete="off" placeholder="sk-ant-api03-…" [(ngModel)]="apiKey" />
              <small class="muted">Disimpan terenkripsi di database, bukan di .env. Bisa diisi nanti di Pengaturan.</small>
            </label>
          }
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
          <button class="primary" type="submit" [disabled]="busy()">
            {{ busy() ? 'Memproses…' : needsSetup() ? 'Buat admin' : 'Masuk' }}
          </button>
        }
      </form>
    </div>
  `,
})
export class LoginPage implements OnInit {
  private readonly api = inject(Api);
  private readonly auth = inject(Auth);
  private readonly router = inject(Router);

  readonly needsSetup = signal<boolean | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  email = '';
  password = '';
  password2 = '';
  apiKey = '';

  async ngOnInit() {
    if (await this.auth.check()) {
      await this.router.navigateByUrl('/');
      return;
    }
    try {
      this.needsSetup.set((await this.api.setupStatus()).needsSetup);
    } catch (e) {
      this.needsSetup.set(false);
      this.error.set(errorText(e));
    }
  }

  async submit() {
    this.error.set('');
    if (this.needsSetup() && this.password !== this.password2) {
      this.error.set('Password tidak sama');
      return;
    }
    this.busy.set(true);
    try {
      if (this.needsSetup()) await this.api.setup(this.email, this.password, this.apiKey);
      await this.auth.login(this.email, this.password);
      this.password = this.password2 = this.apiKey = '';
      await this.router.navigateByUrl('/');
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
