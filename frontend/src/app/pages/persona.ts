import { Component, computed, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import { timeLabel, usd } from '../core/format';
import type { Persona, PersonaContent, PersonaVersion, SchoolConnection } from '../core/types';
import { SettingsForm } from '../shared/settings-form';

const FIELDS: (keyof PersonaContent)[] = ['role', 'language', 'style', 'length', 'greeting', 'dos', 'donts', 'escalation', 'instructions'];
const LONG: (keyof PersonaContent)[] = ['style', 'dos', 'donts', 'escalation', 'instructions'];

/**
 * Halaman Persona (PRD § F): formulir FR-F1 dan tanda tangan (FR-F7).
 * Label kolom memakai setting `prompt.labels`, sama dengan yang dibaca model.
 * Riwayat versi (FR-F3) dan ruang uji (FR-F4) memakai isi formulir yang sama.
 */
@Component({
  selector: 'app-persona',
  imports: [FormsModule, SettingsForm],
  template: `
    <div class="row between wrap">
      <h2>Persona</h2>
      <div class="row gap">
        <select aria-label="Pilih persona" [ngModel]="selectedId()" (ngModelChange)="select($event)">
          @for (p of personas(); track p.id) {
            <option [ngValue]="p.id">{{ p.name }}{{ p.isDefault ? ' (bawaan)' : '' }}</option>
          }
        </select>
        <button type="button" (click)="duplicate()">Persona baru</button>
        @if (canDelete()) {
          <button type="button" class="danger" (click)="remove()">Hapus</button>
        }
      </div>
    </div>
    <div class="grid">
      <form class="card" (ngSubmit)="save()">
        <label>{{ labels()['name'] || 'name' }}
          <input name="name" required [(ngModel)]="name" />
        </label>
        @for (f of fields; track f) {
          <label>{{ labels()[f] || f }}
            @if (isLong(f)) {
              <textarea [name]="f" rows="4" [(ngModel)]="content[f]"></textarea>
            } @else {
              <input [name]="f" [(ngModel)]="content[f]" />
            }
          </label>
        }
        <div class="row gap">
          <button class="primary" type="submit" [disabled]="busy()">Simpan persona</button>
          @if (msg()) {
            <span class="small" [class.error]="isErr()" [class.ok]="!isErr()">{{ msg() }}</span>
          }
        </div>
        <p class="small muted">Setiap simpan dicatat sebagai versi baru.</p>
      </form>

      <section class="card">
        <h3>Ruang uji</h3>
        <p class="small muted">Memakai isi formulir saat ini, juga yang belum disimpan. Tidak ada yang dikirim ke WhatsApp, tetapi biaya model tetap dihitung.</p>
        @if (schools().length) {
          <label>Tool aplikasi sekolah (hanya ditawarkan, tidak dijalankan)
            <select [(ngModel)]="toolSessionId" [ngModelOptions]="{ standalone: true }">
              <option value="">Tanpa tool</option>
              @for (c of schools(); track c.id) {
                <option [value]="c.session!.id">{{ c.name }}</option>
              }
            </select>
          </label>
        }
        <div class="test-chat">
          @for (t of test(); track $index) {
            <div class="bubble-row" [class.out]="t.role === 'assistant'">
              <div class="bubble">
                <div class="text">{{ t.text }}</div>
                @if (t.info) {
                  <div class="meta">{{ t.info }}</div>
                }
              </div>
            </div>
          } @empty {
            <p class="muted small">Ketik pesan seolah-olah dari kontak.</p>
          }
        </div>
        @if (testFile(); as f) {
          <div class="strip small row between">
            <span class="ellipsis">📎 {{ f.name }}</span>
            <button type="button" class="link" (click)="testFile.set(null)">Batal</button>
          </div>
        }
        <form class="composer" (ngSubmit)="runTest()">
          <input #picker type="file" hidden accept="image/*,application/pdf" (change)="pick(picker)" />
          <button type="button" aria-label="Lampirkan foto atau PDF" title="Lampirkan foto atau PDF" (click)="picker.click()">📎</button>
          <input name="testText" autocomplete="off" placeholder="Pesan uji…" [(ngModel)]="testText" />
          <button class="primary" type="submit" [disabled]="testing() || (!testText.trim() && !testFile())">{{ testing() ? 'Menunggu…' : 'Uji' }}</button>
        </form>
        @if (testErr()) {
          <p class="error small">{{ testErr() }}</p>
        }
        @if (test().length) {
          <button type="button" class="link" (click)="test.set([])">Mulai ulang</button>
        }
      </section>

      <section class="card">
        <h3>Riwayat versi</h3>
        <ul class="plain">
          @for (v of versions(); track v.id; let first = $first) {
            <li>
              <div class="row between gap">
                <span>Versi {{ v.version }} · {{ v.name }} <span class="small muted">{{ time(v.createdAt) }}</span></span>
                @if (first) {
                  <span class="small ok">Dipakai</span>
                } @else {
                  <button type="button" [disabled]="busy()" (click)="restore(v)">Kembalikan</button>
                }
              </div>
              <details class="small">
                <summary>Lihat isi</summary>
                @for (f of fields; track f) {
                  @if (v.content[f]) {
                    <p><strong>{{ labels()[f] || f }}:</strong> {{ v.content[f] }}</p>
                  }
                }
              </details>
            </li>
          }
        </ul>
      </section>

      <section class="card">
        <h3>Tanda tangan dan aturan dasar</h3>
        <app-settings-form [keys]="['signature.enabled', 'signature.template', 'persona.base_rules']" />
      </section>
    </div>
  `,
})
export class PersonaPage implements OnInit {
  private readonly api = inject(Api);
  readonly fields = FIELDS;
  readonly personas = signal<Persona[]>([]);
  readonly selectedId = signal<number | null>(null);
  readonly labels = signal<Record<string, string>>({});
  readonly busy = signal(false);
  readonly msg = signal('');
  readonly isErr = signal(false);
  readonly versions = signal<PersonaVersion[]>([]);
  readonly test = signal<{ role: 'user' | 'assistant'; text: string; info?: string }[]>([]);
  readonly schools = signal<SchoolConnection[]>([]);
  readonly testing = signal(false);
  readonly testErr = signal('');
  readonly testFile = signal<File | null>(null);
  readonly canDelete = computed(() => this.personas().some((p) => p.id === this.selectedId() && !p.isDefault));
  readonly time = timeLabel;
  testText = '';
  toolSessionId = '';
  name = '';
  content: PersonaContent = {};

  async ngOnInit() {
    const [list, settings] = await Promise.all([this.api.personas(), this.api.settings()]);
    const l = settings.find((s) => s.key === 'prompt.labels')?.value;
    if (l && typeof l === 'object') this.labels.set(l as Record<string, string>);
    this.personas.set(list);
    void this.api.schools().then((l) => this.schools.set(l.filter((c) => c.enabled && c.session)), () => undefined);
    const first = list.find((p) => p.isDefault) ?? list[0];
    if (first) this.select(first.id);
  }

  isLong(f: keyof PersonaContent) {
    return LONG.includes(f);
  }

  select(id: number) {
    const p = this.personas().find((x) => x.id === id);
    if (!p) return;
    this.selectedId.set(id);
    this.name = p.name;
    this.content = { ...p.content };
    this.msg.set('');
    void this.loadVersions();
  }

  private async loadVersions() {
    const id = this.selectedId();
    if (!id) return;
    const list = await this.api.personaVersions(id).catch(() => []);
    if (id === this.selectedId()) this.versions.set(list);
  }

  /** Persona baru = salinan isi formulir, supaya tidak mulai dari kosong. */
  async duplicate() {
    const name = prompt('Nama persona baru')?.trim();
    if (!name) return;
    await this.run(async () => {
      const p = await this.api.createPersona(name, this.content);
      this.personas.update((l) => [...l, p]);
      this.select(p.id);
    }, 'Persona dibuat; pasang di halaman Sesi atau di detail grup');
  }

  async remove() {
    const id = this.selectedId();
    if (!id || !confirm(`Hapus persona ${this.name} beserta riwayat versinya?`)) return;
    await this.run(async () => {
      await this.api.deletePersona(id);
      this.personas.update((l) => l.filter((x) => x.id !== id));
      this.select(this.personas()[0].id);
    }, 'Persona dihapus');
  }

  async restore(v: PersonaVersion) {
    const id = this.selectedId();
    if (!id || !confirm(`Kembalikan ke versi ${v.version}? Isi formulir yang belum disimpan akan hilang.`)) return;
    await this.run(async () => {
      const p = await this.api.restorePersona(id, v.version);
      this.personas.update((l) => l.map((x) => (x.id === p.id ? p : x)));
      this.select(p.id);
    }, `Dikembalikan ke versi ${v.version}`);
  }

  pick(input: HTMLInputElement) {
    this.testFile.set(input.files?.[0] ?? null);
    input.value = '';
  }

  async runTest() {
    const text = this.testText.trim();
    const file = this.testFile();
    if (this.testing() || (!text && !file)) return;
    this.testing.set(true);
    this.testErr.set('');
    const messages = [...this.test().map(({ role, text: t }) => ({ role, text: t })), { role: 'user' as const, text }].slice(-39);
    try {
      const r = await this.api.testPersona({ name: this.name.trim(), content: this.content, messages, toolSessionId: this.toolSessionId || undefined }, file);
      const tools = r.tools.length ? ` · tool: ${r.tools.join(', ')}` : '';
      const info = r.model ? `${r.inputTokens} token masuk, ${r.outputTokens} keluar · ${usd(r.costUsd, 6)} · ${(r.latencyMs / 1000).toFixed(1)} dtk${tools}` : 'Teks tetap, tanpa model';
      this.test.update((t) => [...t, { role: 'user', text: [file ? `📎 ${file.name}` : '', text].filter(Boolean).join('\n') }, { role: 'assistant', text: r.text, info }]);
      this.testText = '';
      this.testFile.set(null);
    } catch (e) {
      this.testErr.set(errorText(e));
    } finally {
      this.testing.set(false);
    }
  }

  private async run(fn: () => Promise<void>, ok: string) {
    this.busy.set(true);
    try {
      await fn();
      this.isErr.set(false);
      this.msg.set(ok);
    } catch (e) {
      this.isErr.set(true);
      this.msg.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  async save() {
    const id = this.selectedId();
    if (!id) return;
    await this.run(async () => {
      const p = await this.api.updatePersona(id, this.name.trim(), this.content);
      this.personas.update((l) => l.map((x) => (x.id === p.id ? p : x)));
      await this.loadVersions();
    }, 'Tersimpan');
  }
}
