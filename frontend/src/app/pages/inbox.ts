import { Component, computed, DestroyRef, effect, ElementRef, inject, input, type OnInit, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api, errorText } from '../core/api';
import { Events } from '../core/events';
import {
  ackMark,
  chatTitle,
  fileSize,
  mediaUrl,
  messagePreview,
  needsHumanText,
  pauseLabel,
  pauseState,
  phoneFromJid,
  reactionSummary,
  searchSnippet,
  senderBadge,
  timeLabel,
  usd,
} from '../core/format';
import type { Chat, ChatFilter, ChatListItem, Message, Persona, SearchHit, WaSession } from '../core/types';

const FILTERS: { id: ChatFilter; label: string }[] = [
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
  host: { '(document:keydown.escape)': 'zoom.set(null)' },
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
          <input type="search" aria-label="Cari" placeholder="Cari nama, nomor, atau isi pesan…" [ngModel]="search()" (ngModelChange)="onSearch($event)" />
          <div class="chips">
            @for (f of filters; track f.id) {
              <button type="button" class="chip" [class.on]="filter() === f.id" (click)="setFilter(f.id)">{{ f.label }}</button>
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
            <li class="muted">{{ search() || filter() !== 'all' ? 'Tidak ada chat yang cocok.' : 'Belum ada chat.' }}</li>
          }
          @if (moreChats()) {
            <li class="more"><button type="button" class="link" (click)="loadMoreChats()">Muat lebih banyak chat</button></li>
          }
          @if (hits(); as hs) {
            <li class="section row between">
              <strong>Isi pesan</strong>
              <button type="button" class="chip" [class.on]="hitsAi()" (click)="toggleHitsAi()">Hanya balasan AI</button>
            </li>
            @for (h of hs; track h.id) {
              <li (click)="openHit(h)">
                <div class="row between">
                  <strong class="ellipsis">{{ h.chat.type === 'group' ? '👥 ' : '' }}{{ title(h.chat) }}</strong>
                  <span class="small muted">{{ time(h.waTimestamp) }}</span>
                </div>
                <span class="small muted hit">
                  @if (h.senderType !== 'contact') {
                    <span class="tag" [class]="badge(h.senderType).cls">{{ badge(h.senderType).label }}</span>
                  }
                  {{ snippet(h.text, search()) || h.media?.fileName || preview(h) }}
                </span>
              </li>
            } @empty {
              <li class="muted">Tidak ada pesan yang cocok.</li>
            }
            @if (moreHits()) {
              <li class="more"><button type="button" class="link" (click)="loadMoreHits()">Muat hasil lain</button></li>
            }
          }
        </ul>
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

          @if (onlyAi()) {
            <div class="strip small row between">
              <span>Hanya menampilkan balasan AI</span>
              <button type="button" class="link" (click)="toggleOnlyAi()">Tampilkan semua</button>
            </div>
          }
          <div class="messages" #scroller>
            @if (moreMessages()) {
              <button type="button" class="link center" (click)="loadOlder()">Muat pesan sebelumnya</button>
            }
            @for (m of messages(); track m.id) {
              <div class="bubble-row" [class.out]="m.direction === 'out'" [class.hl]="highlight() === m.id" [id]="'msg-' + m.id">
                <div class="bubble" [class]="badge(m.senderType).cls">
                  <div class="bubble-top">
                    <button type="button" class="tag" [class]="badge(m.senderType).cls" [disabled]="m.senderType !== 'ai'" (click)="toggleInfo(m.id)">
                      {{ badge(m.senderType, m.personaName).label }}
                    </button>
                    @if (c.type === 'group' && m.direction === 'in') {
                      <span class="small muted">{{ phone(m.participantAlt ?? m.participant) }}</span>
                    }
                  </div>
                  @if (m.quoted; as q) {
                    <button type="button" class="quote" (click)="jumpTo(q.id)">
                      <strong class="small">{{ badge(q.senderType, q.personaName).label }}</strong>
                      <span class="small ellipsis">{{ preview(q) }}</span>
                    </button>
                  }
                  @if (m.media?.available && m.media; as f) {
                    @switch (f.kind) {
                      @case ('image') {
                        <button type="button" class="thumb" aria-label="Perbesar foto" (click)="zoom.set(m)">
                          <img [src]="url(f.id)" loading="lazy" alt="Foto" (load)="keepAtEnd()" />
                          @if (f.hd) {
                            <span class="tag">HD</span>
                          }
                        </button>
                      }
                      @case ('sticker') {
                        <img class="sticker" [src]="url(f.id)" loading="lazy" alt="Stiker" />
                      }
                      @case ('video') {
                        <video class="player" controls preload="metadata" [src]="url(f.id, { hd: f.hd })"></video>
                      }
                      @case ('audio') {
                        <audio class="player" controls preload="metadata" [src]="url(f.id)"></audio>
                      }
                      @default {
                        <div class="doc">
                          <span class="ellipsis">📄 {{ f.fileName || 'Dokumen' }}</span>
                          <span class="small muted">{{ size(f.size) }}</span>
                          <span class="row gap small">
                            @if (isPdf(m)) {
                              <a [href]="url(f.id)" target="_blank" rel="noopener">Buka</a>
                            }
                            <a [href]="url(f.id, { download: true })" download>Unduh</a>
                          </span>
                        </div>
                      }
                    }
                  } @else if (m.media || isMedia(m)) {
                    <div class="media-ph">
                      {{ mediaLabel(m) }}
                      @if (m.media?.error) {
                        <span class="bad small">(gagal diunduh)</span>
                      }
                    </div>
                  }
                  @if (m.text) {
                    <div class="text">{{ m.text }}</div>
                  }
                  @if (reactions(m.reactions); as rs) {
                    <span class="reactions">{{ rs }}</span>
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
              <p class="muted center">{{ onlyAi() ? 'Belum ada balasan AI.' : 'Belum ada pesan.' }}</p>
            }
            @if (moreNewer()) {
              <div class="row gap center">
                <button type="button" class="link" (click)="loadNewer()">Muat pesan berikutnya</button>
                · <button type="button" class="link" (click)="jumpToLatest()">Ke pesan terbaru</button>
              </div>
            }
          </div>

          @if (file(); as f) {
            <div class="strip small row between">
              <span class="ellipsis">📎 {{ f.name }} · {{ size(f.size) }}</span>
              <button type="button" class="link" (click)="file.set(null)">Batal</button>
            </div>
          }

          <form class="composer" (ngSubmit)="send()">
            <input #picker type="file" hidden (change)="pick(picker)" />
            <button type="button" aria-label="Lampirkan foto atau dokumen" title="Lampirkan foto atau dokumen" (click)="picker.click()">📎</button>
            <textarea name="text" rows="1" [placeholder]="file() ? 'Keterangan (opsional)…' : 'Ketik pesan…'" title="Mengirim dari web akan menjeda AI di chat ini" [(ngModel)]="draft" (keydown.enter)="enter($event)"></textarea>
            <button class="primary" type="submit" [disabled]="sending() || (!draft.trim() && !file())">{{ sending() ? 'Mengirim…' : 'Kirim' }}</button>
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

          @if (c.type === 'private' && c.contact) {
            <h4>Catatan kontak (dibaca AI)</h4>
            <form (ngSubmit)="saveContact()">
              <label>Nama <input name="cname" maxlength="100" [placeholder]="c.contact.pushName ?? ''" [(ngModel)]="contactDraft.name" /></label>
              <label>Peran <input name="crole" maxlength="100" placeholder="Wali murid, guru, siswa…" [(ngModel)]="contactDraft.role" /></label>
              <label>Catatan <textarea name="cnotes" rows="3" maxlength="2000" [(ngModel)]="contactDraft.notes"></textarea></label>
              <button type="submit">Simpan catatan</button>
              @if (contactSaved()) {
                <span class="small ok">Tersimpan</span>
              }
            </form>
          }
          @if (c.type === 'group' && personas().length > 1) {
            <h4>Persona grup</h4>
            <select aria-label="Persona grup" [ngModel]="c.personaId" (ngModelChange)="setGroupPersona($event)">
              <option [ngValue]="null">Ikut persona sesi</option>
              @for (p of personas(); track p.id) {
                <option [ngValue]="p.id">{{ p.name }}</option>
              }
            </select>
          }

          <h4>Aturan</h4>
          <label class="check">
            <input type="checkbox" [checked]="isAllowed(c)" (change)="setAllowed($any($event.target).checked)" />
            {{ c.type === 'group' ? 'Grup diizinkan (AI balas saat di-mention atau pesannya dibalas)' : 'Di daftar izin (AI membalas)' }}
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

          <h4>Riwayat</h4>
          <label class="check">
            <input type="checkbox" [checked]="onlyAi()" (change)="toggleOnlyAi()" />
            Hanya tampilkan balasan AI
          </label>
          @if (c.summary) {
            <details>
              <summary>Ringkasan yang dibaca AI ({{ time(c.summaryAt) }})</summary>
              <p class="small text">{{ c.summary }}</p>
            </details>
          }
        </aside>
      }
    </div>

    @if (zoom(); as m) {
      <div class="modal-backdrop lightbox" role="dialog" aria-label="Foto" (click)="zoom.set(null)">
        <img [src]="url(m.media!.id, { hd: true })" alt="Foto diperbesar" />
        <div class="row gap">
          <a [href]="url(m.media!.id, { hd: true, download: true })" download (click)="$event.stopPropagation()">Unduh</a>
          <button type="button">Tutup</button>
        </div>
      </div>
    }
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
  /** Ada pesan lebih baru yang belum dimuat (setelah melompat ke hasil pencarian). */
  readonly moreNewer = signal(false);
  readonly onlyAi = signal(false);
  readonly highlight = signal<string | null>(null);
  readonly filter = signal<ChatFilter>('all');
  readonly search = signal('');
  /** Hasil pencarian isi pesan; null = tidak sedang mencari. */
  readonly hits = signal<SearchHit[] | null>(null);
  readonly moreHits = signal(false);
  readonly hitsAi = signal(false);
  readonly zoom = signal<Message | null>(null);
  readonly file = signal<File | null>(null);
  readonly personas = signal<Persona[]>([]);
  readonly contactSaved = signal(false);
  contactDraft = { name: '', role: '', notes: '' };
  private searchTimer?: ReturnType<typeof setTimeout>;
  /** Nomor urut permintaan: jawaban yang datang terlambat diabaikan. */
  private listSeq = 0;
  private selectSeq = 0;
  /** Pesan tujuan setelah rute berpindah ke chat lain. */
  private jumpId: string | null = null;
  private endedAt = 0;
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
    // Server sudah menyaring; saringan ini menjaga daftar tetap benar saat status berubah lewat SSE.
    const f = this.filter();
    const now = this.now();
    return this.chats().filter((c) => {
      if (f === 'unread' && !c.unreadCount) return false;
      if (f === 'needsHuman' && !c.needsHuman) return false;
      if (f === 'paused' && !pauseState(c, now).paused) return false;
      if (f === 'group' && c.type !== 'group') return false;
      return f !== 'private' || c.type === 'private';
    });
  });

  readonly title = chatTitle;
  readonly phone = phoneFromJid;
  readonly time = timeLabel;
  readonly badge = senderBadge;
  readonly ack = ackMark;
  readonly preview = messagePreview;
  readonly money = usd;
  readonly url = mediaUrl;
  readonly size = fileSize;
  readonly reactions = reactionSummary;
  readonly snippet = searchSnippet;

  constructor() {
    effect(() => {
      const id = Number(this.chatId());
      // untracked: select() membaca sinyal chat; tanpa ini effect memicu dirinya sendiri.
      if (id) untracked(() => void this.select(id));
      else this.chat.set(null);
    });
    const t = setInterval(() => this.now.set(Date.now()), 30_000);
    this.destroyRef.onDestroy(() => {
      clearInterval(t);
      clearTimeout(this.searchTimer);
    });
  }

  async ngOnInit() {
    this.events.stream.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((e) => {
      if (e.type === 'message.new') this.onNewMessage(e.chatId, e.message);
      else if (e.type === 'message.ack') this.messages.update((ms) => ms.map((m) => (m.waMessageId === e.waMessageId ? { ...m, ack: e.ack } : m)));
      else if (e.type === 'message.reaction') this.messages.update((ms) => ms.map((m) => (m.waMessageId === e.waMessageId ? { ...m, reactions: e.reactions } : m)));
      else if (e.type === 'chat.updated') void this.refreshChat(e.chatId);
    });
    // Setelah SSE putus-sambung (mis. laptop tidur), muat ulang agar pesan yang terlewat muncul.
    this.events.resync.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      void this.reloadChats();
      const id = this.chat()?.id;
      if (id && !this.moreNewer()) void this.select(id);
    });
    this.sessions.set(await this.api.sessions().catch(() => []));
    this.personas.set(await this.api.personas().catch(() => []));
    await this.reloadChats();
  }

  // ---------- daftar chat ----------
  private chatQuery() {
    return { sessionId: this.sessionId || undefined, filter: this.filter(), q: this.search().trim() || undefined, limit: 50 };
  }

  async reloadChats() {
    const seq = ++this.listSeq;
    const q = this.search().trim();
    const [list, hits] = await Promise.all([
      this.api.chats(this.chatQuery()),
      q.length >= 2 ? this.api.searchMessages({ q, sessionId: this.sessionId || undefined, ai: this.hitsAi() ? 1 : undefined, limit: 30 }) : null,
    ]);
    if (seq !== this.listSeq) return;
    this.chats.set(list);
    this.moreChats.set(list.length === 50);
    this.hits.set(hits);
    this.moreHits.set(hits?.length === 30);
  }

  onSearch(q: string) {
    this.search.set(q);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.reloadChats(), 300);
  }

  setFilter(f: ChatFilter) {
    this.filter.set(f);
    void this.reloadChats();
  }

  toggleHitsAi() {
    this.hitsAi.update((x) => !x);
    void this.reloadChats();
  }

  async loadMoreHits() {
    const last = this.hits()?.at(-1);
    if (!last) return;
    const seq = this.listSeq;
    const more = await this.api.searchMessages({ q: this.search().trim(), sessionId: this.sessionId || undefined, ai: this.hitsAi() ? 1 : undefined, before: last.id, limit: 30 });
    if (seq !== this.listSeq) return;
    this.hits.update((h) => [...(h ?? []), ...more]);
    this.moreHits.set(more.length === 30);
  }

  openHit(h: SearchHit) {
    if (this.chat()?.id === h.chat.id) {
      void this.jumpTo(h.id);
    } else {
      this.jumpId = h.id;
      this.open(h.chat.id);
    }
  }

  async loadMoreChats() {
    const last = this.chats().at(-1);
    if (!last?.lastMessageAt) return;
    const seq = this.listSeq;
    const list = await this.api.chats({ ...this.chatQuery(), before: last.lastMessageAt });
    if (seq !== this.listSeq) return;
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
    const seq = ++this.selectSeq;
    const around = this.jumpId;
    this.jumpId = null;
    if (this.chat()?.id !== id) {
      this.file.set(null);
      this.draft = '';
    }
    this.onlyAi.set(false);
    this.zoom.set(null);
    this.error.set('');
    this.infoOpen.set(null);
    this.showDetail.set(false);
    try {
      const [c, ms] = await Promise.all([this.api.chat(id), this.api.messages(id, { around: around ?? undefined })]);
      if (seq !== this.selectSeq) return;
      this.chat.set(c);
      this.contactDraft = { name: c.contact?.name ?? '', role: c.contact?.role ?? '', notes: c.contact?.notes ?? '' };
      this.contactSaved.set(false);
      this.chatPauseMinutes = c.pauseMinutes;
      if (around) this.showAround(ms, around);
      else this.showLatest(ms);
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
    const seq = this.selectSeq;
    const older = await this.api.messages(c.id, { before: first.id, ai: this.onlyAi() ? 1 : undefined });
    if (seq !== this.selectSeq) return;
    this.messages.update((ms) => [...older, ...ms]);
    this.moreMessages.set(older.length === 50);
  }

  private showLatest(ms: Message[]) {
    this.messages.set(ms);
    this.moreMessages.set(ms.length === 50);
    this.moreNewer.set(false);
    this.scrollToEnd();
  }

  /** `around` mengembalikan sampai 50 pesan di tiap sisi (termasuk tujuannya di sisi lama). */
  private showAround(ms: Message[], id: string) {
    const at = ms.findIndex((m) => m.id === id);
    this.messages.set(ms);
    this.moreMessages.set(at + 1 >= 50);
    this.moreNewer.set(ms.length - at - 1 >= 50);
    this.scrollToMessage(id);
  }

  /** Lompat ke satu pesan di chat ini; dimuat dulu bila belum ada di layar. */
  async jumpTo(id: string) {
    const c = this.chat();
    if (!c) return;
    if (this.messages().some((m) => m.id === id)) return this.scrollToMessage(id);
    const seq = ++this.selectSeq;
    try {
      const ms = await this.api.messages(c.id, { around: id });
      if (seq !== this.selectSeq) return;
      this.onlyAi.set(false);
      this.showAround(ms, id);
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  async jumpToLatest() {
    const c = this.chat();
    if (!c) return;
    const seq = ++this.selectSeq;
    const ms = await this.api.messages(c.id, { ai: this.onlyAi() ? 1 : undefined });
    if (seq === this.selectSeq) this.showLatest(ms);
  }

  async loadNewer() {
    const c = this.chat();
    const last = this.messages().at(-1);
    if (!c || !last) return;
    const seq = this.selectSeq;
    const newer = await this.api.messages(c.id, { after: last.id, ai: this.onlyAi() ? 1 : undefined });
    if (seq !== this.selectSeq) return;
    this.messages.update((ms) => [...ms, ...newer.filter((m) => !ms.some((x) => x.id === m.id))]);
    this.moreNewer.set(newer.length === 50);
  }

  toggleOnlyAi() {
    this.onlyAi.update((x) => !x);
    return this.jumpToLatest();
  }

  private scrollToMessage(id: string) {
    this.highlight.set(id);
    setTimeout(() => document.getElementById(`msg-${id}`)?.scrollIntoView({ block: 'center' }));
    setTimeout(() => this.highlight.update((x) => (x === id ? null : x)), 2500);
  }

  private appendMessage(m: Message) {
    // Sedang melihat riwayat lama atau hanya balasan AI: jangan menyisipkan pesan yang tidak bersambung.
    if (this.moreNewer() || (this.onlyAi() && m.senderType !== 'ai')) return;
    this.messages.update((ms) => (ms.some((x) => x.id === m.id || x.waMessageId === m.waMessageId) ? ms : [...ms, m]));
    this.scrollToEnd();
  }

  /** Foto yang selesai dimuat menambah tinggi; tetap di pesan terakhir bila baru saja digulir ke sana. */
  keepAtEnd() {
    if (Date.now() - this.endedAt < 3000 && !this.highlight()) this.scrollToEnd(false);
  }

  private scrollToEnd(mark = true) {
    if (mark) this.endedAt = Date.now();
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
    const file = this.file();
    if (!c || this.sending() || (!text && !file)) return;
    this.sending.set(true);
    this.error.set('');
    try {
      const m = file ? await this.api.sendFile(c.id, file, text) : await this.api.send(c.id, text);
      if (this.chat()?.id === c.id) {
        this.draft = '';
        this.file.set(null);
        if (this.moreNewer() || this.onlyAi()) await this.select(c.id);
        else this.appendMessage(m);
      }
      await this.refreshChat(c.id);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.sending.set(false);
    }
  }

  pick(input: HTMLInputElement) {
    this.file.set(input.files?.[0] ?? null);
    input.value = ''; // supaya file yang sama bisa dipilih lagi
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

  setGroupPersona(personaId: number | null) {
    return this.apply((id) => this.api.updateChat(id, { personaId }));
  }
  async saveContact() {
    this.contactSaved.set(false);
    await this.apply((id) => this.api.updateContact(id, this.contactDraft));
    if (!this.error()) this.contactSaved.set(true);
  }

  // ---------- tampilan ----------
  isPdf(m: Message) {
    return m.media?.mime?.split(';')[0] === 'application/pdf';
  }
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
    const base = messagePreview({ text: null, messageType: m.media?.kind ?? m.messageType });
    return base || '📎 Media';
  }
}
