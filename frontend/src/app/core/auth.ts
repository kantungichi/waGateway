import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { Api } from './api';

@Injectable({ providedIn: 'root' })
export class Auth {
  private readonly api = inject(Api);
  readonly user = signal<{ id: number; email: string } | null>(null);
  private checked = false;

  async check(): Promise<boolean> {
    if (this.checked) return !!this.user();
    try {
      this.user.set(await this.api.me());
    } catch {
      this.user.set(null);
    }
    this.checked = true;
    return !!this.user();
  }

  async login(email: string, password: string) {
    await this.api.login(email, password);
    this.checked = false;
    return this.check();
  }

  async logout() {
    await this.api.logout().catch(() => undefined);
    this.user.set(null);
    this.checked = true;
  }

  /** Dipanggil interceptor saat backend menjawab 401 (sesi kedaluwarsa). */
  expire() {
    this.user.set(null);
    this.checked = true;
  }
}

export const authGuard: CanActivateFn = async () => {
  const auth = inject(Auth);
  const router = inject(Router);
  return (await auth.check()) ? true : router.parseUrl('/masuk');
};

/** 401 di luar halaman masuk → kembali ke halaman masuk. */
export const unauthorizedInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(Auth);
  const router = inject(Router);
  return next(req).pipe(
    catchError((e: unknown) => {
      if (e instanceof HttpErrorResponse && e.status === 401 && !req.url.endsWith('/auth/me') && !req.url.endsWith('/auth/login')) {
        auth.expire();
        void router.navigateByUrl('/masuk');
      }
      return throwError(() => e);
    }),
  );
};
