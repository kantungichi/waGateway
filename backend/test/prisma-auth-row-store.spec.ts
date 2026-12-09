/**
 * Tes integrasi ke Postgres sungguhan (DATABASE_URL dari .env).
 * Memakai sessionId acak dan membersihkannya sendiri.
 */
import { config } from 'dotenv';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { EncryptionService } from '../src/crypto/encryption.service';
import { usePostgresAuthState } from '../src/whatsapp/postgres-auth-state';
import { PrismaAuthRowStore } from '../src/whatsapp/prisma-auth-row-store';

config({ path: `${__dirname}/../../.env` });
const run = process.env.DATABASE_URL ? describe : describe.skip;

run('PrismaAuthRowStore (Postgres)', () => {
  const db = new PrismaClient();
  const store = new PrismaAuthRowStore(db);
  const enc = new EncryptionService(randomBytes(32).toString('base64'));
  const sid = `TEST-${randomBytes(4).toString('hex')}`;

  afterAll(async () => {
    await store.clear(sid);
    await db.$disconnect();
  });

  it('creds dan keys bertahan setelah "restart" (instance baru)', async () => {
    const a = await usePostgresAuthState(sid, store, enc);
    a.state.creds.me = { id: '628111@s.whatsapp.net' };
    await a.saveCreds();
    await a.state.keys.set({ session: { 'x.0': new Uint8Array([9, 9]) }, 'device-list': { u: ['1', '2'] } });

    const b = await usePostgresAuthState(sid, new PrismaAuthRowStore(db), enc);
    expect(b.state.creds.me?.id).toBe('628111@s.whatsapp.net');
    expect(Buffer.from((await b.state.keys.get('session', ['x.0']))['x.0'])).toEqual(Buffer.from([9, 9]));
    expect(await b.state.keys.get('device-list', ['u'])).toEqual({ u: ['1', '2'] });

    const row = await db.waAuthCreds.findUnique({ where: { sessionId: sid } });
    expect(row?.value.startsWith('v1:')).toBe(true);
  });

  it('list berhalaman melewati lebih dari satu halaman', async () => {
    const { state } = await usePostgresAuthState(sid, store, enc);
    const many: Record<string, string> = {};
    for (let i = 0; i < 1203; i++) many[`pn${String(i).padStart(5, '0')}`] = `${i}`;
    await state.keys.set({ 'lid-mapping': many });
    let n = 0;
    for await (const _ of state.keys.list!('lid-mapping')) n++;
    expect(n).toBe(1203);
  });

  it('upsert lalu hapus dengan null', async () => {
    const { state } = await usePostgresAuthState(sid, store, enc);
    await state.keys.set({ 'lid-mapping': { k: 'a' } });
    await state.keys.set({ 'lid-mapping': { k: 'b' } });
    expect(await state.keys.get('lid-mapping', ['k'])).toEqual({ k: 'b' });
    await state.keys.set({ 'lid-mapping': { k: null } });
    expect(await state.keys.get('lid-mapping', ['k'])).toEqual({});
  });
});
