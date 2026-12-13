import { Component, computed, inject, input, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import type { Setting } from '../core/types';

/** Nilai setting → teks di form. Larik teks ditulis satu per baris; JSON lain apa adanya. */
export function toDraft(s: Setting): string {
  if (s.type === 'secret') return '';
  if (s.type === 'json') {
    if (Array.isArray(s.value) && s.value.every((x) => typeof x === 'string')) return s.value.join('\n');
    return JSON.stringify(s.value, null, 2);
  }
  return s.value == null ? '' : String(s.value);
}

/** Teks di form → nilai bertipe untuk `PUT /settings/:key`. Melempar Error bila tidak valid. */
export function fromDraft(s: Setting, draft: string): unknown {
  switch (s.type) {
    case 'number': {
      const n = Number(draft.replace(',', '.'));
      if (draft.trim() === '' || !Number.isFinite(n)) throw new Error('Harus angka');
      return n;
    }
    case 'boolean':
      return draft === 'true';
    case 'json':
      if (Array.isArray(s.value) && s.value.every((x) => typeof x === 'string')) {
        return draft
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean);
      }
      try {
        return JSON.parse(draft);
      } catch {
        throw new Error('JSON tidak valid');
      }
    default:
      return draft;
  }
}

/**
 * Form setting generik: label dan bentuk input diambil dari tabel `setting` (deskripsi + tipe),
 * jadi tidak ada teks pengaturan yang ditulis di kode dashboard (FR-J5).
 */
@Component({
  selector: 'app-settings-form',
  imports: [FormsModule],
  template: `
    @for (s of rows(); track s.key) {
      <div class="setting">
        <label [attr.for]="'s-' + s.key">
          <span>{{ s.description || s.key }}</span>
          <code class="muted small">{{ s.key }}</code>
        </label>
        @switch (s.type) {
          @case ('boolean') {
            <label class="check">
              <input [id]="'s-' + s.key" type="checkbox" [ngModel]="drafts[s.key] === 'true'" (ngModelChange)="drafts[s.key] = $event ? 'true' : 'false'; save(s)" />
              {{ drafts[s.key] === 'true' ? 'Aktif' : 'Mati' }}
            </label>
          }
          @case ('text') {
            <textarea [id]="'s-' + s.key" rows="5" [(ngModel)]="drafts[s.key]"></textarea>
          }
          @case ('json') {
            <textarea [id]="'s-' + s.key" rows="4" [(ngModel)]="drafts[s.key]"></textarea>
            @if (isList(s)) {
              <small class="muted">Satu per baris.</small>
            }
          }
          @case ('secret') {
            <input [id]="'s-' + s.key" type="password" autocomplete="off" [placeholder]="s.isSet ? 'Sudah diisi (ketik untuk mengganti)' : 'Belum diisi'" [(ngModel)]="drafts[s.key]" />
          }
          @case ('number') {
            <input [id]="'s-' + s.key" type="number" step="any" class="narrow" [(ngModel)]="drafts[s.key]" />
          }
          @default {
            <input [id]="'s-' + s.key" type="text" [(ngModel)]="drafts[s.key]" />
          }
        }
        @if (s.type !== 'boolean') {
          <div class="row gap">
            <button type="button" [disabled]="!dirty(s)" (click)="save(s)">Simpan</button>
            @if (msg()[s.key]; as m) {
              <span class="small" [class.error]="m.err" [class.ok]="!m.err">{{ m.text }}</span>
            }
          </div>
        } @else if (msg()[s.key]; as m) {
          <span class="small" [class.error]="m.err" [class.ok]="!m.err">{{ m.text }}</span>
        }
      </div>
    } @empty {
      <p class="muted">Memuat…</p>
    }
  `,
})
export class SettingsForm implements OnInit {
  private readonly api = inject(Api);

  /** Kunci yang ditampilkan, berurutan. */
  readonly keys = input<string[]>();
  /** Atau semua setting dalam grup ini. */
  readonly groups = input<string[]>();

  private readonly all = signal<Setting[]>([]);
  readonly msg = signal<Record<string, { text: string; err: boolean }>>({});
  drafts: Record<string, string> = {};

  readonly rows = computed(() => {
    const keys = this.keys();
    const groups = this.groups();
    const list = this.all();
    if (keys) return keys.map((k) => list.find((s) => s.key === k)).filter((s): s is Setting => !!s);
    return list.filter((s) => !groups || groups.includes(s.group));
  });

  async ngOnInit() {
    const list = await this.api.settings();
    this.all.set(list);
    for (const s of list) this.drafts[s.key] = toDraft(s);
  }

  isList(s: Setting) {
    return Array.isArray(s.value) && s.value.every((x) => typeof x === 'string');
  }

  dirty(s: Setting) {
    return s.type === 'secret' ? !!this.drafts[s.key] : this.drafts[s.key] !== toDraft(s);
  }

  async save(s: Setting) {
    try {
      if (s.type === 'secret' && !this.drafts[s.key]) return;
      const saved = await this.api.setSetting(s.key, fromDraft(s, this.drafts[s.key]));
      this.all.update((l) => l.map((x) => (x.key === s.key ? saved : x)));
      this.drafts[s.key] = toDraft(saved);
      this.flash(s.key, 'Tersimpan', false);
    } catch (e) {
      this.flash(s.key, errorText(e), true);
    }
  }

  private flash(key: string, text: string, err: boolean) {
    this.msg.update((m) => ({ ...m, [key]: { text, err } }));
    if (!err) setTimeout(() => this.msg.update(({ [key]: _, ...rest }) => rest), 3000);
  }
}
