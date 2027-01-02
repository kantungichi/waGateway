import { Component } from '@angular/core';
import { SettingsForm } from '../shared/settings-form';

/** Halaman Pengaturan (PRD § J): kunci API, model, anggaran, jeda otomatis, antrian, sistem. */
@Component({
  selector: 'app-settings',
  imports: [SettingsForm],
  template: `
    <h2>Pengaturan</h2>
    <div class="grid">
      <section class="card">
        <h3>Model dan kunci API</h3>
        <app-settings-form [groups]="['llm']" />
      </section>
      <section class="card">
        <h3>Anggaran</h3>
        <app-settings-form [groups]="['budget']" />
      </section>
      <section class="card">
        <h3>Jeda otomatis</h3>
        <app-settings-form [groups]="['pause']" />
      </section>
      <section class="card">
        <h3>Antrian dan konteks</h3>
        <app-settings-form [groups]="['queue', 'context']" />
      </section>
      <section class="card">
        <h3>Gambar, dokumen, dan video</h3>
        <app-settings-form [groups]="['media']" />
      </section>
      <section class="card">
        <h3>Teks sistem</h3>
        <app-settings-form [groups]="['texts']" />
      </section>
      <section class="card">
        <h3>Label prompt dan ringkasan</h3>
        <app-settings-form [keys]="['prompt.labels', 'prompt.media_notes', 'prompt.staff_attachment', 'prompt.summary', 'prompt.handoff']" />
      </section>
      <section class="card">
        <h3>Tool aplikasi sekolah</h3>
        <app-settings-form [groups]="['tools']" />
      </section>
      <section class="card">
        <h3>Persetujuan aksi</h3>
        <app-settings-form [groups]="['approval']" />
      </section>
      <section class="card">
        <h3>Login dan sistem</h3>
        <app-settings-form [groups]="['auth', 'system']" />
      </section>
    </div>
  `,
})
export class SettingsPage {}
