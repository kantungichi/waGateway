import { Component, computed, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import { phoneFromJid } from '../core/format';
import type { ActiveHours, Chat, Contact, GroupInfo, WaSession } from '../core/types';
import { SettingsForm } from '../shared/settings-form';

/** Halaman Aturan Balas (PRD § B). */
@Component({
  selector: 'app-rules',
  imports: [FormsModule, SettingsForm],
  template: `
    <div class="row between wrap">
      <h2>Aturan Balas</h2>
      <label>Sesi
        <select [(ngModel)]="sessionId" (ngModelChange)="load()">
          @for (s of sessions(); track s.id) {
            <option [value]="s.id">{{ s.name }}</option>
          }
        </select>
      </label>
    </div>
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }

    <div class="grid">
      <section class="card">
        <h3>Daftar izin kontak</h3>
        <p class="small muted">Chat pribadi dari nomor ini dibalas AI tanpa perlu mention. Ketik 08xx atau 628xx.</p>
        <p class="small muted">"Data sekolah" membuka data siswa dan keuangan untuk nomor itu. "Usul catat" hanya untuk nomor tepercaya dan tetap menunggu persetujuan.</p>
        <form class="row wrap gap" (ngSubmit)="addContact()">
          <input name="phone" placeholder="08xxxxxxxxxx" [(ngModel)]="newPhone" required />
          <input name="name" placeholder="Nama (opsional)" [(ngModel)]="newName" />
          <label class="check"><input name="trusted" type="checkbox" [(ngModel)]="newTrusted" /> Tepercaya</label>
          <button class="primary" type="submit" [disabled]="!newPhone.trim()">Tambah</button>
        </form>
        <table class="table">
          <thead>
            <tr><th>Nomor</th><th>Nama</th><th>Izin</th><th>Tepercaya</th><th>Data sekolah</th><th>Blokir</th><th></th></tr>
          </thead>
          <tbody>
            @for (c of contacts(); track c.id) {
              <tr>
                <td>{{ phone(c.phoneJid) }}</td>
                <td>{{ c.name || c.pushName || '-' }}</td>
                <td><input type="checkbox" [checked]="c.allowlisted" (change)="patchContact(c, { allowlisted: $any($event.target).checked })" /></td>
                <td><input type="checkbox" [checked]="c.trusted" (change)="patchContact(c, { trusted: $any($event.target).checked })" /></td>
                <td>
                  <select aria-label="Akses data sekolah" [ngModel]="c.accessLevel" (ngModelChange)="patchContact(c, { accessLevel: $event })">
                    <option value="none">Tidak ada</option>
                    <option value="read">Baca</option>
                    <option value="read_write" [disabled]="!c.trusted">Baca dan usul catat</option>
                  </select>
                </td>
                <td><input type="checkbox" [checked]="c.blocked" (change)="patchContact(c, { blocked: $any($event.target).checked })" /></td>
                <td><button type="button" class="link danger" (click)="removeContact(c)">Hapus</button></td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="muted">Belum ada nomor.</td></tr>
            }
          </tbody>
        </table>
      </section>

      <section class="card">
        <div class="row between">
          <h3>Daftar izin grup</h3>
          <button type="button" class="link" (click)="loadGroups(true)">Muat ulang daftar grup</button>
        </div>
        <p class="small muted">Di grup yang diizinkan, AI hanya menjawab saat di-mention atau saat pesannya dibalas. Pastikan anggota grup boleh menerima balasan AI.</p>
        <form class="row wrap gap" (ngSubmit)="addGroup()">
          <select name="pick" class="grow" [(ngModel)]="pickJid">
            <option value="">Pilih grup yang diikuti bot…</option>
            @for (g of pickable(); track g.id) {
              <option [value]="g.id">{{ g.subject }}</option>
            }
          </select>
          <label class="check"><input name="manual" type="checkbox" [(ngModel)]="manualMode" /> ID manual</label>
          @if (manualMode) {
            <input name="jid" class="grow" placeholder="…@g.us" [(ngModel)]="manualJid" />
          }
          <button class="primary" type="submit" [disabled]="!(manualMode ? manualJid.trim() : pickJid)">Izinkan</button>
        </form>
        @if (groupsMsg()) {
          <p class="small muted">{{ groupsMsg() }}</p>
        }
        <table class="table">
          <thead>
            <tr><th>Grup</th><th>Izin</th><th>Blokir</th><th></th></tr>
          </thead>
          <tbody>
            @for (g of registered(); track g.id) {
              <tr>
                <td>{{ g.title || '-' }}<div class="small muted">{{ g.remoteJid }}</div></td>
                <td><input type="checkbox" [checked]="g.allowlisted" (change)="setGroup(g.remoteJid, g.title, { allowlisted: $any($event.target).checked, blocked: g.blocked })" /></td>
                <td><input type="checkbox" [checked]="g.blocked" (change)="setGroup(g.remoteJid, g.title, { allowlisted: g.allowlisted, blocked: $any($event.target).checked })" /></td>
                <td><button type="button" class="link danger" (click)="removeGroup(g)">Hapus</button></td>
              </tr>
            } @empty {
              <tr><td colspan="4" class="muted">Belum ada grup.</td></tr>
            }
          </tbody>
        </table>
      </section>

      <section class="card">
        <h3>Jam aktif sesi</h3>
        <p class="small muted">Di luar jam aktif, AI diam atau mengirim pesan di luar jam (lihat bawah).</p>
        <label class="check"><input type="radio" name="hm" value="default" [(ngModel)]="hoursMode" /> Ikut bawaan</label>
        <label class="check"><input type="radio" name="hm" value="24h" [(ngModel)]="hoursMode" /> 24 jam</label>
        <label class="check"><input type="radio" name="hm" value="range" [(ngModel)]="hoursMode" /> Rentang jam (WIB)</label>
        @if (hoursMode === 'range') {
          <div class="row gap">
            <input type="time" [(ngModel)]="hoursStart" /> sampai <input type="time" [(ngModel)]="hoursEnd" />
          </div>
        }
        <button type="button" (click)="saveHours()">Simpan jam aktif</button>
        @if (hoursMsg()) {
          <span class="small ok">{{ hoursMsg() }}</span>
        }
      </section>

      <section class="card">
        <h3>Batas, eskalasi, dan di luar jam</h3>
        <app-settings-form [keys]="ruleKeys" />
      </section>
    </div>
  `,
})
export class RulesPage implements OnInit {
  private readonly api = inject(Api);

  readonly ruleKeys = [
    'reply.limit_per_hour',
    'escalation.keywords',
    'handoff.enabled',
    'handoff.marker',
    'off_hours.mode',
    'text.off_hours',
    'off_hours.cooldown_hours',
    'hours.default',
    'hours.timezone',
    'reply.max_age_min',
  ];

  readonly sessions = signal<WaSession[]>([]);
  readonly contacts = signal<Contact[]>([]);
  readonly groups = signal<GroupInfo[]>([]);
  /** Grup yang terdaftar di daftar izin/blokir (tabel `chat`). */
  readonly registered = signal<Chat[]>([]);
  /** Grup yang diikuti bot tapi belum terdaftar, untuk dipilih. */
  readonly pickable = computed(() => {
    const ids = new Set(this.registered().map((g) => g.remoteJid));
    return this.groups().filter((g) => !ids.has(g.id));
  });
  pickJid = '';
  manualMode = false;
  readonly groupsMsg = signal('');
  readonly error = signal('');
  readonly hoursMsg = signal('');
  sessionId = '';
  newPhone = '';
  newName = '';
  newTrusted = false;
  manualJid = '';
  hoursMode: 'default' | '24h' | 'range' = 'default';
  hoursStart = '07:00';
  hoursEnd = '21:00';

  readonly phone = phoneFromJid;

  async ngOnInit() {
    const list = await this.api.sessions();
    this.sessions.set(list);
    this.sessionId = list.find((s) => s.liveStatus === 'connected')?.id ?? list[0]?.id ?? '';
    await this.load();
  }

  async load() {
    if (!this.sessionId) return;
    this.error.set('');
    const s = this.sessions().find((x) => x.id === this.sessionId);
    this.readHours(s?.activeHours ?? null);
    await Promise.all([this.loadContacts(), this.loadGroups(false)]);
  }

  private readHours(h: ActiveHours | null) {
    this.hoursMode = h ? h.mode : 'default';
    if (h?.mode === 'range') {
      this.hoursStart = (h.start ?? '07:00').replace('.', ':').padStart(5, '0');
      this.hoursEnd = (h.end ?? '21:00').replace('.', ':').padStart(5, '0');
    }
  }

  private async loadContacts() {
    this.contacts.set(await this.api.ruleContacts(this.sessionId));
  }

  async loadGroups(refresh: boolean) {
    this.groupsMsg.set('');
    this.registered.set(await this.api.ruleGroups(this.sessionId).catch(() => []));
    try {
      this.groups.set(await this.api.groups(this.sessionId, refresh));
    } catch (e) {
      this.groups.set([]);
      this.groupsMsg.set(`Daftar grup bot tidak terbaca (sesi belum tersambung?): ${errorText(e)}`);
    }
  }

  private async run(fn: () => Promise<unknown>) {
    this.error.set('');
    try {
      await fn();
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  addContact() {
    return this.run(async () => {
      await this.api.addRuleContact({ sessionId: this.sessionId, phone: this.newPhone, name: this.newName || undefined, trusted: this.newTrusted });
      this.newPhone = this.newName = '';
      this.newTrusted = false;
      await this.loadContacts();
    });
  }

  patchContact(c: Contact, body: Partial<Pick<Contact, 'allowlisted' | 'blocked' | 'trusted' | 'accessLevel'>>) {
    if (body.blocked && !confirm('Blokir nomor ini? AI tidak akan membalasnya walaupun ada di daftar izin.')) {
      void this.loadContacts();
      return;
    }
    return this.run(async () => {
      await this.api.updateRuleContact(c.id, body);
      await this.loadContacts();
    });
  }

  removeContact(c: Contact) {
    if (!confirm(`Hapus ${phoneFromJid(c.phoneJid)} dari daftar? Riwayat chat tetap tersimpan.`)) return;
    return this.run(async () => {
      await this.api.clearRuleContact(c.id);
      await this.loadContacts();
    });
  }

  setGroup(groupJid: string, title: string | null, flags: { allowlisted: boolean; blocked: boolean }) {
    if (flags.blocked && !confirm('Blokir grup ini? AI tidak akan membalas di sana walaupun di-mention.')) {
      void this.loadGroups(false);
      return;
    }
    return this.run(async () => {
      await this.api.setRuleGroup({ sessionId: this.sessionId, groupJid, title: title ?? undefined, ...flags });
      await this.loadGroups(false);
    });
  }

  addGroup() {
    const jid = this.manualMode ? this.manualJid.trim() : this.pickJid;
    if (!jid) return;
    const g = this.groups().find((x) => x.id === jid);
    if (!confirm(`Izinkan AI membalas di grup "${g?.subject ?? jid}" saat di-mention atau saat pesannya dibalas?`)) return;
    return this.run(async () => {
      await this.api.setRuleGroup({ sessionId: this.sessionId, groupJid: jid, title: g?.subject, allowlisted: true, blocked: false });
      this.pickJid = this.manualJid = '';
      await this.loadGroups(false);
    });
  }

  /** Keluarkan dari daftar (izin dan blokir dicabut); riwayat chat grup tetap. */
  removeGroup(g: Chat) {
    if (!confirm(`Hapus "${g.title ?? g.remoteJid}" dari daftar? AI berhenti membalas di grup ini. Riwayat chat tetap.`)) return;
    return this.run(async () => {
      await this.api.setRuleGroup({ sessionId: this.sessionId, groupJid: g.remoteJid, allowlisted: false, blocked: false });
      await this.loadGroups(false);
    });
  }

  saveHours() {
    // null = ikut setting `hours.default` di bawah.
    const activeHours: ActiveHours | null =
      this.hoursMode === 'default' ? null : this.hoursMode === '24h' ? { mode: '24h' } : { mode: 'range', start: this.hoursStart, end: this.hoursEnd };
    return this.run(async () => {
      const s = await this.api.updateSession(this.sessionId, { activeHours });
      this.sessions.update((l) => l.map((x) => (x.id === s.id ? { ...x, activeHours: s.activeHours } : x)));
      this.hoursMsg.set('Tersimpan');
      setTimeout(() => this.hoursMsg.set(''), 3000);
    });
  }
}
