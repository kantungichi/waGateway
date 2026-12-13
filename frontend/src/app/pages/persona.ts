import { Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import type { Persona, PersonaContent } from '../core/types';
import { SettingsForm } from '../shared/settings-form';

const FIELDS: (keyof PersonaContent)[] = ['role', 'language', 'style', 'length', 'greeting', 'dos', 'donts', 'escalation', 'instructions'];
const LONG: (keyof PersonaContent)[] = ['style', 'dos', 'donts', 'escalation', 'instructions'];

/**
 * Halaman Persona (PRD § F): formulir FR-F1 dan tanda tangan (FR-F7).
 * Label kolom memakai setting `prompt.labels`, sama dengan yang dibaca model.
 * Riwayat versi dan ruang uji menyusul di Fase 2.
 */
@Component({
  selector: 'app-persona',
  imports: [FormsModule, SettingsForm],
  template: `
    <div class="row between wrap">
      <h2>Persona</h2>
      @if (personas().length > 1) {
        <select [ngModel]="selectedId()" (ngModelChange)="select($event)">
          @for (p of personas(); track p.id) {
            <option [ngValue]="p.id">{{ p.name }}</option>
          }
        </select>
      }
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
        <p class="small muted">Setiap simpan dicatat sebagai versi baru; riwayat dan tombol kembalikan tersedia di Fase 2.</p>
      </form>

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
  name = '';
  content: PersonaContent = {};

  async ngOnInit() {
    const [list, settings] = await Promise.all([this.api.personas(), this.api.settings()]);
    const l = settings.find((s) => s.key === 'prompt.labels')?.value;
    if (l && typeof l === 'object') this.labels.set(l as Record<string, string>);
    this.personas.set(list);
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
  }

  async save() {
    const id = this.selectedId();
    if (!id) return;
    this.busy.set(true);
    try {
      const p = await this.api.updatePersona(id, this.name.trim(), this.content);
      this.personas.update((l) => l.map((x) => (x.id === p.id ? p : x)));
      this.isErr.set(false);
      this.msg.set('Tersimpan');
    } catch (e) {
      this.isErr.set(true);
      this.msg.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
