import {
  type AuthenticationCreds,
  type AuthenticationState,
  BufferJSON,
  initAuthCreds,
  proto,
  type SignalDataSet,
  type SignalDataTypeMap,
  type SignalKeyStore,
} from '@whiskeysockets/baileys';
import type { EncryptionService } from '../crypto/encryption.service';

/**
 * Penyimpanan mentah (nilai sudah terenkripsi). Dipisah dari Prisma supaya
 * logika serialisasi bisa diuji tanpa database.
 */
export interface AuthRowStore {
  readCreds(sessionId: string): Promise<string | null>;
  writeCreds(sessionId: string, value: string): Promise<void>;
  readKeys(sessionId: string, type: string, ids: string[]): Promise<{ id: string; value: string }[]>;
  /** value null berarti hapus. Dijalankan atomik (satu transaksi). */
  writeKeys(sessionId: string, rows: { type: string; id: string; value: string | null }[]): Promise<void>;
  listKeys(sessionId: string, type: string): AsyncIterable<{ id: string; value: string }>;
  clear(sessionId: string): Promise<void>;
}

const serialize = (enc: EncryptionService, value: unknown) =>
  enc.encrypt(JSON.stringify(value, BufferJSON.replacer));

const deserialize = <T>(enc: EncryptionService, payload: string): T =>
  JSON.parse(enc.decrypt(payload), BufferJSON.reviver) as T;

function reviveKey<T extends keyof SignalDataTypeMap>(type: T, value: unknown): SignalDataTypeMap[T] {
  // Sama seperti useMultiFileAuthState: tipe ini harus dibangun ulang sebagai objek proto.
  if (type === 'app-state-sync-key' && value) {
    return proto.Message.AppStateSyncKeyData.fromObject(value as object) as unknown as SignalDataTypeMap[T];
  }
  return value as SignalDataTypeMap[T];
}

/**
 * Auth state Baileys di PostgreSQL, terenkripsi (PRD keputusan teknis 3, FR-A5).
 * Satu `sessionId` = satu kanal logis (misalnya "SMA"), bukan nomor (FR-A6).
 */
export async function usePostgresAuthState(
  sessionId: string,
  store: AuthRowStore,
  enc: EncryptionService,
): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void>; clear: () => Promise<void> }> {
  const credsRow = await store.readCreds(sessionId);
  const creds: AuthenticationCreds = credsRow ? deserialize(enc, credsRow) : initAuthCreds();

  const keys: SignalKeyStore = {
    async get(type, ids) {
      const rows = await store.readKeys(sessionId, type, ids);
      const out: { [id: string]: SignalDataTypeMap[typeof type] } = {};
      for (const row of rows) out[row.id] = reviveKey(type, deserialize(enc, row.value));
      return out;
    },
    async set(data: SignalDataSet) {
      const rows: { type: string; id: string; value: string | null }[] = [];
      for (const type of Object.keys(data) as (keyof SignalDataTypeMap)[]) {
        for (const [id, value] of Object.entries(data[type] ?? {})) {
          rows.push({ type, id, value: value == null ? null : serialize(enc, value) });
        }
      }
      if (rows.length) await store.writeKeys(sessionId, rows);
    },
    async clear() {
      await store.clear(sessionId);
    },
    async *list(type) {
      for await (const row of store.listKeys(sessionId, type)) {
        yield [row.id, reviveKey(type, deserialize(enc, row.value))] as const;
      }
    },
    async *listIds(type) {
      for await (const row of store.listKeys(sessionId, type)) yield row.id;
    },
  };

  return {
    state: { creds, keys },
    saveCreds: () => store.writeCreds(sessionId, serialize(enc, creds)),
    clear: () => store.clear(sessionId),
  };
}
