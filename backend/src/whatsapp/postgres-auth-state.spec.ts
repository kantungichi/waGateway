import { randomBytes } from 'node:crypto';
import { proto } from '@whiskeysockets/baileys';
import { EncryptionService } from '../crypto/encryption.service';
import { type AuthRowStore, usePostgresAuthState } from './postgres-auth-state';

export class MemoryAuthRowStore implements AuthRowStore {
  creds = new Map<string, string>();
  keys = new Map<string, string>();
  private k = (s: string, t: string, i: string) => `${s}\u0000${t}\u0000${i}`;
  async readCreds(s: string) { return this.creds.get(s) ?? null; }
  async writeCreds(s: string, v: string) { this.creds.set(s, v); }
  async readKeys(s: string, t: string, ids: string[]) {
    return ids.filter((id) => this.keys.has(this.k(s, t, id))).map((id) => ({ id, value: this.keys.get(this.k(s, t, id))! }));
  }
  async writeKeys(s: string, rows: { type: string; id: string; value: string | null }[]) {
    for (const r of rows) r.value === null ? this.keys.delete(this.k(s, r.type, r.id)) : this.keys.set(this.k(s, r.type, r.id), r.value);
  }
  async *listKeys(s: string, t: string) {
    for (const [key, value] of this.keys) {
      const [ks, kt, id] = key.split('\u0000');
      if (ks === s && kt === t) yield { id, value };
    }
  }
  async clear(s: string) {
    this.creds.delete(s);
    for (const key of [...this.keys.keys()]) if (key.startsWith(`${s}\u0000`)) this.keys.delete(key);
  }
}

describe('usePostgresAuthState', () => {
  const enc = new EncryptionService(randomBytes(32).toString('base64'));

  it('sesi baru membuat creds awal, lalu creds tersimpan identik setelah "restart"', async () => {
    const store = new MemoryAuthRowStore();
    const a = await usePostgresAuthState('SMA', store, enc);
    expect(a.state.creds.registered).toBe(false);
    a.state.creds.me = { id: '628111@s.whatsapp.net', lid: '123@lid' };
    await a.saveCreds();

    const b = await usePostgresAuthState('SMA', store, enc);
    expect(b.state.creds.me).toEqual(a.state.creds.me);
    expect(Buffer.isBuffer(b.state.creds.noiseKey.private)).toBe(true);
    expect(Buffer.compare(b.state.creds.noiseKey.private as Buffer, a.state.creds.noiseKey.private as Buffer)).toBe(0);
    expect(b.state.creds.signedIdentityKey).toEqual(a.state.creds.signedIdentityKey);
  });

  it('nilai di store terenkripsi, bukan JSON terbuka', async () => {
    const store = new MemoryAuthRowStore();
    const a = await usePostgresAuthState('SMA', store, enc);
    await a.saveCreds();
    expect(store.creds.get('SMA')).toMatch(/^v1:/);
    expect(store.creds.get('SMA')).not.toContain('noiseKey');
  });

  it('keys: set, get (termasuk Buffer), hapus dengan null, list', async () => {
    const store = new MemoryAuthRowStore();
    const { state } = await usePostgresAuthState('SMA', store, enc);
    const pub = randomBytes(32);
    await state.keys.set({
      'pre-key': { '1': { public: pub, private: randomBytes(32) }, '2': { public: randomBytes(32), private: randomBytes(32) } },
      'lid-mapping': { '628111': '123' },
    });
    const got = await state.keys.get('pre-key', ['1', '3']);
    expect(Object.keys(got)).toEqual(['1']);
    expect(Buffer.isBuffer(got['1'].public)).toBe(true);
    expect(Buffer.compare(got['1'].public as Buffer, pub)).toBe(0);
    expect(await state.keys.get('lid-mapping', ['628111'])).toEqual({ '628111': '123' });

    await state.keys.set({ 'pre-key': { '1': null } });
    expect(await state.keys.get('pre-key', ['1'])).toEqual({});

    const ids: string[] = [];
    for await (const id of state.keys.listIds!('pre-key')) ids.push(id);
    expect(ids).toEqual(['2']);
  });

  it('app-state-sync-key dibangun ulang sebagai objek proto', async () => {
    const store = new MemoryAuthRowStore();
    const { state } = await usePostgresAuthState('SMA', store, enc);
    const data = proto.Message.AppStateSyncKeyData.fromObject({ keyData: randomBytes(32), timestamp: 1 });
    await state.keys.set({ 'app-state-sync-key': { AAA: data } });
    const got = (await state.keys.get('app-state-sync-key', ['AAA'])).AAA;
    expect(got).toBeInstanceOf(proto.Message.AppStateSyncKeyData);
  });

  it('sesi terisolasi dan clear hanya menghapus sesi itu (ganti nomor)', async () => {
    const store = new MemoryAuthRowStore();
    const sma = await usePostgresAuthState('SMA', store, enc);
    const smp = await usePostgresAuthState('SMP', store, enc);
    await sma.saveCreds();
    await smp.saveCreds();
    await sma.state.keys.set({ session: { x: new Uint8Array([1]) } });
    await smp.state.keys.set({ session: { x: new Uint8Array([2]) } });

    await sma.clear();
    expect(await store.readCreds('SMA')).toBeNull();
    expect(await sma.state.keys.get('session', ['x'])).toEqual({});
    expect(await store.readCreds('SMP')).not.toBeNull();
    expect(Object.keys(await smp.state.keys.get('session', ['x']))).toEqual(['x']);

    const fresh = await usePostgresAuthState('SMA', store, enc);
    expect(fresh.state.creds.registered).toBe(false);
  });
});
