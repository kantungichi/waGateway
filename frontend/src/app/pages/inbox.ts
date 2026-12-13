import { Component, computed, DestroyRef, effect, ElementRef, inject, input, type OnInit, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api, errorText } from '../core/api';
import { Events } from '../core/events';
import { ackMark, chatTitle, messagePreview, needsHumanText, pauseLabel, pauseState, phoneFromJid, senderBadge, timeLabel, usd } from '../core/format';
import type { Chat, ChatListItem, Message, WaSession } from '../core/types';

type Filter = 'all' | 'unread' | 'needsHuman' | 'paused' | 'group' | 'private';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Semua' },
  { id: 'unread', label: 'Belum dibaca' },
  { id: 'needsHuman', label: 'Butuh manusia' },
  { id: 'paused', label: 'AI dijeda' },
  { id: 'group', label: 'Grup' },
  { id: 'private', label: 'Kontak' },
];

/** Inbox bergaya WhatsApp (PRD § C, § D, § E): daftar chat, percakapan, detail kontak. */
@Component({
  selector: 'app-inbox',
  imports: [FormsModule],
  template: `
    <div class="inbox" [class.has-chat]="!!chat()" [class.show-detail]="showDetail()">
      <!-- Panel 1: daftar chat -->
      <aside class="pane list-pane">
        <div class="list-head">
          <select [(ngModel)]="sessionId" (ngModelChange)="reloadChats()">
            <option value="">Semua sesi</option>
            @for (s of sessions(); track s.id) {
              <option [value]="s.id">{{ s.name }}</option>
            }
          </select>
          <input placeholder="Cari nama atau pesan…" [ngModel]="search()" (ngModelChange)="search.set($event)" />
          <div class="chips">
            @for (f of filters; track f.id) {
              <button type="button" class="chip" [class.on]="filter() === f.id" (click)="filter.set(f.id)">{{ f.label }}</button>
            }
          </div>
        </div>
        <ul class="chat-list">
          @for (c of visibleChats(); track c.id) {
            <li [class.active]="c.id === chat()?.id" (click)="open(c.id)">
              <div class="row between">
                <strong class="ellipsis">{{ c.type === 'group' ? '👥 ' : '' }}{{ title(c) }}</strong>
                <span class="small muted">{{ time(c.lastMessageAt) }}</span>
              </div>
              <div class="row between">
                <span class="ellipsis small muted">
                  @if (c.lastMessage; as m) {
                    @if (m.senderType !== 'contact') {
                      <span class="tag" [class]="badge(m.senderType).cls">{{ badge(m.senderType).label }}</span>
                    }
                    {{ preview(m) }}
                  }
                </span>
                @if (c.unreadCount) {
                  <span class="unread">{{ c.unreadCount }}</span>
                }
              </div>
              <div class="row gap small">
                @if (c.needsHuman) {
                  <span class="flag bad">Butuh manusia</span>
                }
                @if (pauseOf(c).paused) {
                  <span class="flag warn">{{ pauseText(c) }}</span>
                }
                @if (!isAllowed(c)) {
                  <span class="flag muted">Tidak dibalas AI</span>
                }
              </div>
            </li>
          } @empty {
            <li class="muted">Belum ada chat.</li>
          }
        </ul>
        @if (moreChats()) {
          <button type="button" class="link" (click)="loadMoreChats()">Muat lebih banyak</button>
        }
      </aside>

      <!-- Panel 2: percakapan -->
      <section class="pane conv-pane">
        @if (chat(); as c) {
          <header class="conv-head row between">
            <div class="row gap conv-title">
              <button type="button" class="back" aria-label="Kembali ke daftar chat" (click)="close()">←</button>
              <button type="button" class="title-btn" title="Detail kontak" (click)="showDetail.set(true)">
                <strong class="ellipsis">{{ title(c) }}</strong>
                <span class="small muted ellipsis">{{ c.session?.name ?? c.sessionId }} · {{ c.type === 'group' ? 'Grup' : phone(c.contact?.phoneJid ?? c.remoteJid) }}</span>
              </button>
            </div>
            <div class="row gap conv-actions">
              @if (pauseOf(c).paused || c.needsHuman) {
                <span class="small" [class.bad]="c.needsHuman">{{ c.needsHuman ? 'Butuh manusia' : pauseText(c) }}</span>
                <button type="button" class="primary" (click)="resume()">Aktifkan AI</button>
              } @else {
                <span class="small ok">AI aktif</span>
                <button type="button" (click)="pause(60)">Jeda 60 mnt</button>
              }
              <button type="button" class="detail-btn" aria-label="Detail kontak" (click)="showDetail.set(true)">ⓘ</button>
            </div>
          </header>

          <div class="messages" #scroller>
            @if (moreMessages()) {
              <button type="button" class="link center" (click)="loadOlder()">Muat pesan sebelumnya</button>
            }
            @for (m of messages(); track m.id) {
              <div class="bubble-row" [class.out]="m.direction === 'out'">
                <div class="bubble" [class]="badge(m.senderType).cls">
                  <div class="bubble-top">
                    <button type="button" class="tag" [class]="badge(m.senderType).cls" [disabled]="m.senderType !== 'ai'" (click)="toggleInfo(m.id)">
                      {{ badge(m.senderType, m.personaName).label }}
                    </button>
                    @if (c.type === 'group' && m.direction === 'in') {
                      <span class="small muted">{{ phone(m.participantAlt ?? m.participant) }}</span>
                    }
                  </div>
                  @if (m.media || isMedia(m)) {
                    <div class="media-ph">
                      {{ mediaLabel(m) }}
                      @if (m.media?.pathHd) {
                        <span class="tag">HD</span>
                      }
                      @if (m.media?.error) {
                        <span class="bad small">(gagal diunduh)</span>
                      }
                    </div>
                  }
                  @if (m.text) {
                    <div class="text">{{ m.text }}</div>
                  }
                  <div class="meta">
                    {{ time(m.waTimestamp) }}
                    @if (m.direction === 'out') {
                      <span [class.read]="ack(m.ack).read" [title]="ack(m.ack).title">{{ ack(m.ack).icon }}</span>
                    }
                  </div>
                  @if (infoOpen() === m.id && m.llmCall; as l) {
                    <div class="llm-info small">
                      {{ l.model }} · {{ l.inputTokens }} token masuk, {{ l.outputTokens }} keluar · {{ money(l.costUsd, 6) }}
                      @if (l.latencyMs) {
                        · {{ (l.latencyMs / 1000).toFixed(1) }} dtk
                      }
                    </div>
                  }
                </div>
              </div>
            } @empty {
              <p class="muted center">Belum ada pesan.</p>
            }
          </div>

          <form class="composer" (ngSubmit)="send()">
            <textarea name="text" rows="1" placeholder="Ketik pesan…" title="Mengirim dari web akan menjeda AI di chat ini" [(ngModel)]="draft" (keydown.enter)="enter($event)"></textarea>
            <button class="primary" type="submit" [disabled]="sending() || !draft.trim()">Kirim</button>
          </form>
          @if (error()) {
            <p class="error small">{{ error() }}</p>
          }
        } @else {
          <div class="empty muted">Pilih chat di sebelah kiri.</div>
        }
      </section>

      <!-- Panel 3: detail kontak dan kontrol AI -->
      @if (chat(); as c) {
        <aside class="pane detail-pane">
          <div class="row between">
            <h3>Detail</h3>
            <button type="button" class="link detail-close" (click)="showDetail.set(false)">Tutup</button>
          </div>
          <dl class="kv">
            <dt>Nama</dt>
            <dd>{{ title(c) }}</dd>
            @if (c.type === 'private') {
              <dt>Nomor</dt>
              <dd>{{ phone(c.contact?.phoneJid) || '-' }}</dd>
            } @else {
              <dt>ID grup</dt>
              <dd class="small">{{ c.remoteJid }}</dd>
            }
            @if (c.needsHuman) {
              <dt>Butuh manusia</dt>
              <dd class="bad">{{ reason(c.needsHumanReason) }}</dd>
            }
          </dl>

          <h4>Aturan</h4>
          <label class="check">
            <input type="checkbox" [checked]="isAllowed(c)" (change)="setAllowed($any($event.target).checked)" />
            {{ c.type === 'group' ? 'Grup diizinkan (AI balas saat di-mention)' : 'Di daftar izin (AI membalas)' }}
          </label>
          <label class="check">
            <input type="checkbox" [checked]="isBlocked(c)" (change)="setBlocked($any($event.target).checked)" />
            Blokir (mengalahkan daftar izin)
          </label>

          <h4>Jeda AI</h4>
          <p class="small">{{ pauseOf(c).paused ? pauseText(c) : 'AI tidak dijeda' }}</p>
          <div class="row wrap gap">
            <input class="narrow" type="number" min="1" [(ngModel)]="pauseInput" />
            <button type="button" (click)="pause(pauseInput)">Jeda (mnt)</button>
            <button type="button" (click)="pauseIndefinite()">Jeda tanpa batas</button>
            @if (pauseOf(c).paused || c.needsHuman) {
              <button type="button" class="primary" (click)="resume()">Aktifkan AI</button>
            }
          </div>
          <label>Jeda otomatis chat ini (menit; 0 = tidak dijeda otomatis)
            <span class="row gap">
              <input class="narrow" type="number" min="0" [ngModel]="c.pauseMinutes" (ngModelChange)="chatPauseMinutes = $event" />
              <button type="button" (click)="savePauseMinutes()">Simpan</button>
            </span>
          </label>
        </aside>
      }
    </div>
  `,
})
export class InboxPage implements OnInit {
  private readonly api = inject(Api);
  private readonly events = inject(Events);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly scroller = viewChild<ElementRef<HTMLDivElement>>('scroller');

  /** Dari rute `/inbox/:chatId`. */
  readonly chatId = input<string>();

  readonly filters = FILTERS;
  readonly sessions = signal<WaSession[]>([]);
  readonly chats = signal<ChatListItem[]>([]);
  readonly moreChats = signal(false);
  readonly chat = signal<Chat | null>(null);
  readonly messages = signal<Message[]>([]);
  readonly moreMessages = signal(false);
  readonly filter = signal<Filter>('all');
  readonly search = signal('');
  readonly infoOpen = signal<string | null>(null);
  /** Panel detail sebagai lapisan di layar sempit (di layar lebar selalu tampil). */
  readonly showDetail = signal(false);
  readonly sending = signal(false);
  readonly error = signal('');
  /** Detak untuk hitung mundur jeda (FR-E2). */
  readonly now = signal(Date.now());
  sessionId = '';
  draft = '';
  pauseInput = 60;
  chatPauseMinutes: number | null | '' = null;

  readonly visibleChats = computed(() => {
    const q = this.search().trim().toLowerCase();
    const f = this.filter();
    const now = this.now();
    return this.chats().filter((c) => {
      if (f === 'unread' && !c.unreadCount) return false;
      if (f === 'needsHuman' && !c.needsHuman) return false;
      if (f === 'paused' && !pauseState(c, now).paused) return false;
      if (f === 'group' && c.type !== 'group') return false;
      if (f === 'private' && c.type !== 'private') return false;
      if (!q) return true;
      return chatTitle(c).toLowerCase().includes(q) || (c.lastMessage?.text ?? '').toLowerCase().includes(q);
    });
  });

  readonly title = chatTitle;
  readonly phone = phoneFromJid;
  readonly time = timeLabel;
  readonly badge = senderBadge;
  readonly ack = ackMark;
  readonly preview = messagePreview;
  readonly money = usd;

  constructor() {
    effect(() => {
      const id = Number(this.chatId());
      if (id) void this.select(id);
      else this.chat.set(null);
    });
    const t = setInterval(() => this.now.set(Date.now()), 30_000);
    this.destroyRef.onDestroy(() => clearInterval(t));
  }

  async ngOnInit() {
    this.events.stream.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((e) => {
      if (e.type === 'message.new') this.onNewMessage(e.chatId, e.message);
      else if (e.type === 'message.ack') this.messages.update((ms) => ms.map((m) => (m.waMessageId === e.waMessageId ? { ...m, ack: e.ack } : m)));
      else if (e.type === 'chat.updated') void this.refreshChat(e.chatId);
    });
    // Setelah SSE putus-sambung (mis. laptop tidur), muat ulang agar pesan yang terlewat muncul.
    this.events.resync.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      void this.reloadChats();
      const id = this.chat()?.id;
      if (id) void this.select(id);
    });
    this.sessions.set(await this.api.sessions().catch(() => []));
    await this.reloadChats();
  }

  // ---------- daftar chat ----------
  async reloadChats() {
    const list = await this.api.chats({ sessionId: this.sessionId || undefined, limit: 50 });
    this.chats.set(list);
    this.moreChats.set(list.length === 50);
  }

  async loadMoreChats() {
    const last = this.chats().at(-1);
    if (!last?.lastMessageAt) return;
    const list = await this.api.chats({ sessionId: this.sessionId || undefined, before: last.lastMessageAt, limit: 50 });
    const seen = new Set(this.chats().map((c) => c.id));
    this.chats.update((cs) => [...cs, ...list.filter((c) => !seen.has(c.id))]);
    this.moreChats.set(list.length === 50);
  }

  private async refreshChat(chatId: number) {
    const known = this.chats().some((c) => c.id === chatId);
    if (!known) return this.reloadChats();
    const fresh = await this.api.chat(chatId).catch(() => null);
    if (!fresh) return;
    this.chats.update((cs) => cs.map((c) => (c.id === chatId ? { ...c, ...fresh } : c)));
    if (this.chat()?.id === chatId) this.chat.set(fresh);
  }

  private onNewMessage(chatId: number, m: Message) {
    const item = this.chats().find((c) => c.id === chatId);
    if (!item) {
      void this.reloadChats();
    } else {
      const open = this.chat()?.id === chatId;
      const updated: ChatListItem = {
        ...item,
        lastMessageAt: m.waTimestamp,
        lastMessage: { text: m.text, senderType: m.senderType, messageType: m.messageType, waTimestamp: m.waTimestamp },
        unreadCount: m.senderType === 'contact' && !open ? item.unreadCount + 1 : item.unreadCount,
      };
      this.chats.update((cs) => [updated, ...cs.filter((c) => c.id !== chatId)]);
    }
    if (this.chat()?.id === chatId) {
      this.appendMessage(m);
      if (m.senderType === 'contact') void this.api.markRead(chatId).catch(() => undefined);
    }
  }

  // ---------- percakapan ----------
  open(id: number) {
    void this.router.navigate(['/inbox', id]);
  }
  close() {
    void this.router.navigate(['/inbox']);
  }

  private async select(id: number) {
    this.error.set('');
    this.infoOpen.set(null);
    this.showDetail.set(false);
    try {
      const [c, ms] = await Promise.all([this.api.chat(id), this.api.messages(id)]);
      this.chat.set(c);
      this.messages.set(ms);
      this.moreMessages.set(ms.length === 50);
      this.chatPauseMinutes = c.pauseMinutes;
      this.scrollToEnd();
      // FR-C7: tanda dibaca hanya dikirim saat admin membuka chat.
      if (c.unreadCount) {
        await this.api.markRead(id);
        this.chats.update((cs) => cs.map((x) => (x.id === id ? { ...x, unreadCount: 0 } : x)));
      }
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  async loadOlder() {
    const c = this.chat();
    const first = this.messages()[0];
    if (!c || !first) return;
    const older = await this.api.messages(c.id, first.id);
    this.messages.update((ms) => [...older, ...ms]);
    this.moreMessages.set(older.length === 50);
  }

  private appendMessage(m: Message) {
    this.messages.update((ms) => (ms.some((x) => x.id === m.id || x.waMessageId === m.waMessageId) ? ms : [...ms, m]));
    this.scrollToEnd();
  }

  private scrollToEnd() {
    setTimeout(() => {
      const el = this.scroller()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  enter(ev: Event) {
    const k = ev as KeyboardEvent;
    if (!k.shiftKey) {
      k.preventDefault();
      void this.send();
    }
  }

  async send() {
    const c = this.chat();
    const text = this.draft.trim();
    if (!c || !text) return;
    this.sending.set(true);
    this.error.set('');
    try {
      const m = await this.api.send(c.id, text);
      this.draft = '';
      this.appendMessage(m);
      await this.refreshChat(c.id);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.sending.set(false);
    }
  }

  toggleInfo(id: string) {
    this.infoOpen.update((x) => (x === id ? null : id));
  }

  // ---------- kontrol AI dan aturan ----------
  private async apply(fn: (id: number) => Promise<Chat>) {
    const c = this.chat();
    if (!c) return;
    this.error.set('');
    try {
      const fresh = await fn(c.id);
      this.chat.set(fresh);
      this.chats.update((cs) => cs.map((x) => (x.id === c.id ? { ...x, ...fresh } : x)));
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  pause(minutes: number) {
    if (!minutes || minutes < 1) return;
    return this.apply((id) => this.api.pause(id, { minutes }));
  }
  pauseIndefinite() {
    return this.apply((id) => this.api.pause(id, { indefinite: true }));
  }
  resume() {
    return this.apply((id) => this.api.resume(id));
  }
  setAllowed(allowlisted: boolean) {
    return this.apply((id) => this.api.updateChat(id, { allowlisted }));
  }
  setBlocked(blocked: boolean) {
    if (blocked && !confirm('Blokir chat ini? AI tidak akan membalas walaupun ada di daftar izin.')) return;
    return this.apply((id) => this.api.updateChat(id, { blocked }));
  }
  savePauseMinutes() {
    const v = this.chatPauseMinutes;
    if (v === '' || v === null) return;
    return this.apply((id) => this.api.updateChat(id, { pauseMinutes: Number(v) }));
  }

  // ---------- tampilan ----------
  pauseOf(c: Chat) {
    return pauseState(c, this.now());
  }
  pauseText(c: Chat) {
    return pauseLabel(this.pauseOf(c));
  }
  isAllowed(c: Chat) {
    return c.type === 'group' ? c.allowlisted : !!c.contact?.allowlisted;
  }
  isBlocked(c: Chat) {
    return c.type === 'group' ? c.blocked : !!c.contact?.blocked;
  }
  reason(r: string | null) {
    return needsHumanText(r);
  }
  isMedia(m: Message) {
    return /image|video|audio|document|sticker/i.test(m.messageType ?? '');
  }
  mediaLabel(m: Message) {
    const kb = (n: number | null | undefined) => (n ? ` · ${Math.round(n / 1024)} KB` : '');
    const base = messagePreview({ text: null, messageType: m.media?.kind ?? m.messageType });
    return `${base || '📎 Media'}${kb(m.media?.sizeHd ?? m.media?.size)}`;
  }
}
