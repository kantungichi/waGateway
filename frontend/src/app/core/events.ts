import { Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { AppEvent } from './types';

const TYPES: AppEvent['type'][] = ['message.new', 'message.ack', 'message.reaction', 'chat.updated', 'session.status', 'session.qr', 'session.pairing_code', 'action.updated', 'alert'];

/** Event real-time dari `/api/events` (SSE, FR-C4). Satu koneksi untuk seluruh dashboard. */
@Injectable({ providedIn: 'root' })
export class Events {
  private source: EventSource | null = null;
  private readonly subject = new Subject<AppEvent>();
  readonly stream = this.subject.asObservable();
  readonly connected = signal(false);
  /** Berbunyi saat SSE tersambung lagi (mis. setelah laptop tidur): halaman memuat ulang data yang mungkin terlewat. */
  private readonly resyncSubject = new Subject<void>();
  readonly resync = this.resyncSubject.asObservable();
  private openedOnce = false;
  /** Peringatan terakhir (sesi terputus, anggaran habis, error model) untuk spanduk di atas. */
  readonly alerts = signal<Extract<AppEvent, { type: 'alert' }>[]>([]);

  start() {
    if (this.source) return;
    // EventSource menyambung ulang sendiri bila koneksi putus.
    const es = new EventSource('/api/events', { withCredentials: true });
    es.onopen = () => {
      this.connected.set(true);
      if (this.openedOnce) this.resyncSubject.next();
      this.openedOnce = true;
    };
    es.onerror = () => this.connected.set(false);
    for (const t of TYPES) {
      es.addEventListener(t, (ev) => {
        try {
          const e = JSON.parse((ev as MessageEvent<string>).data) as AppEvent;
          if (e.type === 'alert') this.alerts.update((a) => [e, ...a].slice(0, 5));
          this.subject.next(e);
        } catch {
          /* abaikan data rusak */
        }
      });
    }
    this.source = es;
  }

  stop() {
    this.source?.close();
    this.source = null;
    this.connected.set(false);
  }

  dismiss(i: number) {
    this.alerts.update((a) => a.filter((_, j) => j !== i));
  }
}
