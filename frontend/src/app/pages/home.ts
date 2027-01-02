import { Component, computed, DestroyRef, inject, type OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Api, errorText } from '../core/api';
import { Events } from '../core/events';
import { actionStatus, chatTitle, needsHumanText, phoneFromJid, timeLabel, usd } from '../core/format';
import { sessionStatus } from '../core/status';
import type { ChatListItem, CostSummary, HealthDetail, PendingAction } from '../core/types';

/** Beranda (PRD § Desain Antarmuka, FR-I2, FR-I4): status sesi, biaya, chat butuh manusia, kesehatan. */
@Component({
  selector: 'app-home',
  imports: [RouterLink],
  template: `
    <h2>Beranda</h2>
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }
    <div class="grid">
      <section class="card">
        <h3>Sesi WhatsApp</h3>
        @for (s of health()?.sessions ?? []; track s.id) {
          <div class="row between">
            <span>{{ s.id }} <span class="small muted">{{ s.linkedNumber ? phone(s.linkedNumber) : '' }}</span></span>
            <span class="status" [class]="st(s.live).cls">{{ st(s.live).label }}</span>
          </div>
        }
        <p class="small muted">Antrian balasan: {{ health()?.queuePending ?? 0 }} · Error model 24 jam: {{ health()?.llmErrors24h ?? 0 }}</p>
        <a routerLink="/sesi">Kelola sesi →</a>
      </section>

      <section class="card">
        <h3>Biaya AI</h3>
        @if (costs(); as c) {
          <div class="meter">
            <div class="row between"><span>Hari ini</span><strong>{{ money(c.budget.today) }} / {{ money(c.budget.dailyLimit, 2) }}</strong></div>
            <progress [value]="c.budget.today" [max]="c.budget.dailyLimit || 1"></progress>
          </div>
          <div class="meter">
            <div class="row between"><span>Bulan ini</span><strong>{{ money(c.budget.month) }} / {{ money(c.budget.monthlyLimit, 2) }}</strong></div>
            <progress [value]="c.budget.month" [max]="c.budget.monthlyLimit || 1"></progress>
          </div>
          @if (c.budget.exceeded) {
            <p class="error">Anggaran tercapai: AI berhenti membalas. Naikkan batas di Pengaturan.</p>
          }
          <table class="table small">
            <thead><tr><th>Sesi</th><th>Hari ini</th><th>Bulan ini</th><th>Panggilan (bulan)</th></tr></thead>
            <tbody>
              @for (r of c.perSession.month; track r.sessionId) {
                <tr>
                  <td>{{ r.sessionId }}</td>
                  <td>{{ money(todayFor(r.sessionId)) }}</td>
                  <td>{{ money(r.usd) }}</td>
                  <td>{{ r.calls }}</td>
                </tr>
              } @empty {
                <tr><td colspan="4" class="muted">Belum ada pemakaian bulan ini.</td></tr>
              }
            </tbody>
          </table>
          @if (topChats().length) {
            <p class="small muted">Chat termahal bulan ini:</p>
            <ul class="small">
              @for (r of topChats(); track r.chatId) {
                <li><a [routerLink]="['/inbox', r.chatId]">{{ chatName(r.chatId!) }}</a> — {{ money(r.usd) }} ({{ r.calls }} panggilan)</li>
              }
            </ul>
          }
        }
      </section>

      <section class="card">
        <h3>Persetujuan menunggu</h3>
        <ul class="plain">
          @for (a of actions(); track a.id) {
            <li>
              <a routerLink="/persetujuan">{{ title(a.chat) }}</a>
              <span class="small muted"> · {{ act(a.status).label }} · {{ time(a.createdAt) }}</span>
            </li>
          } @empty {
            <li class="muted">Tidak ada.</li>
          }
        </ul>
      </section>

      <section class="card">
        <h3>Butuh manusia</h3>
        <ul class="plain">
          @for (c of needsHuman(); track c.id) {
            <li>
              <a [routerLink]="['/inbox', c.id]">{{ title(c) }}</a>
              <span class="small muted"> · {{ reason(c.needsHumanReason) }} · {{ time(c.lastMessageAt) }}</span>
            </li>
          } @empty {
            <li class="muted">Tidak ada.</li>
          }
        </ul>
      </section>
    </div>
  `,
})
export class HomePage implements OnInit {
  private readonly api = inject(Api);
  private readonly events = inject(Events);
  private readonly destroyRef = inject(DestroyRef);

  readonly health = signal<HealthDetail | null>(null);
  readonly costs = signal<CostSummary | null>(null);
  readonly chats = signal<ChatListItem[]>([]);
  readonly actions = signal<PendingAction[]>([]);
  readonly error = signal('');
  readonly needsHuman = computed(() => this.chats().filter((c) => c.needsHuman));
  readonly topChats = computed(() => [...(this.costs()?.perChat.month ?? [])].sort((a, b) => b.usd - a.usd).slice(0, 5));

  readonly st = sessionStatus;
  readonly phone = phoneFromJid;
  readonly money = usd;
  readonly title = chatTitle;
  readonly time = timeLabel;
  readonly reason = needsHumanText;
  readonly act = actionStatus;

  async ngOnInit() {
    this.events.stream.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((e) => {
      if (e.type === 'session.status' || e.type === 'chat.updated' || e.type === 'action.updated' || e.type === 'alert') void this.load();
    });
    this.events.resync.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => void this.load());
    await this.load();
  }

  private async load() {
    try {
      const [h, c, chats, actions] = await Promise.all([this.api.health(), this.api.costs(), this.api.chats({ limit: 200 }), this.api.actions(true)]);
      this.health.set(h);
      this.costs.set(c);
      this.chats.set(chats);
      this.actions.set(actions);
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  todayFor(sessionId: string | undefined) {
    return this.costs()?.perSession.today.find((r) => r.sessionId === sessionId)?.usd ?? 0;
  }

  chatName(chatId: number) {
    const c = this.chats().find((x) => x.id === chatId);
    return c ? chatTitle(c) : `Chat #${chatId}`;
  }
}
