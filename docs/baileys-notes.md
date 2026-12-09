# Catatan Baileys 7.2.0

Dicek langsung dari paket terpasang (`node_modules/@whiskeysockets/baileys/lib/**/*.d.ts`) pada 10 Des 2026. Sumber kebenarannya adalah tipe di paket, bukan dokumentasi luar. Periksa ulang setiap kali versi naik.

## Format modul
- Paket ini **ESM-only** (`"type": "module"`). NestJS 12 juga ESM-only.
- Backend dikompilasi ke CommonJS (`module: nodenext`), lalu memuat paket ESM lewat `require(esm)` bawaan Node 22.12 ke atas. Ini terverifikasi di Node 26.
- Jest perlu `--experimental-vm-modules` agar bisa `require` paket ESM. Flag ini sudah dipasang di `npm test`.

## Membuat socket
```ts
makeWASocket({
  version,                    // dari fetchLatestWaWebVersion(), cadangan DEFAULT_CONNECTION_CONFIG.version
  auth: { creds, keys },
  syncFullHistory: false,     // isu #2961: tanpa ini sesi baru bisa diputus 428 sebelum QR
  markOnlineOnConnect: false, // notifikasi tetap muncul di HP
  autoConnect: false,         // socket mengelola sambung ulang sendiri
  reconnect: defaultReconnectPolicy,
  getMessage: (key) => ...,   // dari DB, untuk pengiriman ulang
})
await sock.connect() // promise ini baru selesai saat koneksi terbuka; jangan ditunggu sebelum QR
```
- **Jangan** memakai `fetchLatestBaileysVersion()`. Pada 1 Des 2026 fungsi ini menyebabkan 405 (isu #2943).
- `autoConnect: false` dengan `reconnect` adalah fitur baru di 7.x. Socket tetap bisa dipakai setelah putus dan menyambung ulang sendiri. Aturan `defaultReconnectPolicy`:
  - 515 (restart setelah pairing): langsung sambung ulang
  - 401 logout, 403, 440 (sesi diganti klien lain), 411: berhenti
  - belum di-pair (QR habis): berhenti
  - kasus lain: backoff 1 detik, 2, 4, sampai 30 detik ditambah jitter
- `DisconnectReason`: `loggedOut` = 401, `connectionClosed` = 428, `connectionLost` = 408, `connectionReplaced` = 440, `badSession` = 500 (kredensial tetap; sambung ulang), `restartRequired` = 515.
- `sock.disconnect()` memutus dengan sengaja. `sock.logout()` mencabut perangkat tertaut.

## Auth state
- `AuthenticationState = { creds, keys: SignalKeyStore }`.
- `SignalKeyStore` berisi:
  - `get(type, ids)` dan `set(data)`; nilai `null` di `set` berarti hapus
  - `clear?()`
  - `list?(type)` dan `listIds?(type)`; keduanya opsional, tetapi wajib bila ingin memakai `migrateAuthState`
- Tipe kunci di `SignalDataTypeMap`:
  - `pre-key`, `session`, `sender-key`, `sender-key-memory`
  - `app-state-sync-key`: harus dibangun ulang dengan `proto.Message.AppStateSyncKeyData.fromObject`
  - `app-state-sync-version`, `lid-mapping`, `device-list`, `tctoken`, `identity-key`
  - **`message-secret`** (baru di 7.2.0): store buatan sendiri wajib menerimanya. Store kita generik per (type, id), jadi otomatis menerima.
- Serialisasi memakai `JSON.stringify(v, BufferJSON.replacer)` dan `JSON.parse(s, BufferJSON.reviver)` agar Buffer tetap Buffer.
- Socket membungkus store dengan `addTransactionCapability` secara otomatis. Store kita tidak perlu menyediakan transaksi sendiri.
- Bawaan Baileys: `useMultiFileAuthState` sekarang **deprecated** untuk produksi dan disarankan diganti `useSqliteAuthState`. Ada juga `migrateAuthState({ from, to })` untuk memindahkan antar-store. Kita memakai `usePostgresAuthState` sendiri (`src/whatsapp/postgres-auth-state.ts`).

## Identitas: JID, LID, dan nomor telepon
- `WAMessageKey` punya `remoteJid` dan `participant`, ditambah **`remoteJidAlt`** dan **`participantAlt`**. Bila identitas utama berupa LID (`...@lid`), field `Alt` berisi nomor telepon (`...@s.whatsapp.net`), dan sebaliknya.
- Pemetaan nomor dan LID: `sock.signalRepository.lidMapping.getLIDForPN(pnJid)` dan `getPNForLID(lid)`. Pemetaan baru diumumkan lewat event `lid-mapping.update` ({ pn, lid }) dan disimpan di key store dengan tipe `lid-mapping`.
- `sock.user` berisi `{ id, lid }`. `id` bisa memuat sufiks perangkat (`628xx:12@s.whatsapp.net`); normalkan dengan `jidNormalizedUser`.
- Saran untuk FR-B2 (whitelist cukup nomor): simpan nomor ternormalisasi, lalu cocokkan terhadap `remoteJid` **atau** `remoteJidAlt`. Bila hanya ada LID, ubah dulu lewat `getPNForLID`. Hasil uji nyata dicatat di `fase0-findings.md`.

## Event yang dipakai
| Event | Isi |
|---|---|
| `connection.update` | `qr`, `connection` (`open`/`close`), `lastDisconnect.error.output.statusCode` |
| `creds.update` | simpan creds |
| `messages.upsert` | `{ messages, type: 'notify' \| 'append', requestId? }` |
| `messages.update` | `update.status` = ack (centang) |
| `lid-mapping.update` | `{ pn, lid }` |

## Fungsi yang dipakai
- `sendMessage(jid, content, { messageId })`: ID dibuat sendiri dengan `generateMessageIDV2(sock.user.id)` dan dicatat **sebelum** kirim, karena `messages.upsert` untuk pesan kita bisa datang lebih dulu dari selesainya `sendMessage`.
- `downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage })`
- `readMessages([key])`, `sendPresenceUpdate('composing' | 'paused', jid)`
- `groupFetchAllParticipating()` mengembalikan `{ [id]: GroupMetadata }`
- `requestPairingCode(phone)` dipanggil saat event `qr` pertama bila memakai kode pairing.
- `getContentType` dan `normalizeMessageContent` untuk membaca isi pesan. Mention ada di `contextInfo.mentionedJid`.

## Isu yang dipantau
- #2943: `fetchLatestBaileysVersion` gagal dengan 405.
- #2961: tanpa `syncFullHistory: false`, sesi diputus 428 sebelum QR.
- #2962 dan #2954: sesi tetap "terhubung" tetapi tidak menerima pesan. Karena itu pemeriksa kesehatan juga memantau waktu pesan masuk terakhir.
