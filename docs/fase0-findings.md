# Temuan Fase 0 — Uji Kelayakan Baileys

Status: **kerangka dan tes otomatis selesai; uji manual dengan nomor uji belum dijalankan.**

## Keputusan

| Topik | Keputusan | Status |
|---|---|---|
| Versi Baileys | `@whiskeysockets/baileys` **7.2.0**, dikunci persis | Sementara, dikonfirmasi setelah matriks manual lulus |
| Penyimpanan auth state | **PostgreSQL terenkripsi** (AES-256-GCM), tabel `wa_auth_creds` dan `wa_auth_key`, lewat `usePostgresAuthState` | Lulus tes otomatis; uji restart nyata menunggu |
| Format modul | Backend dikompilasi ke CommonJS (`module: nodenext`); paket ESM (Baileys, NestJS 12) dimuat lewat `require(esm)` di Node 26 | Terverifikasi |
| Sambung ulang | `autoConnect: false` dan `defaultReconnectPolicy` bawaan 7.x, bukan loop buatan sendiri | Terverifikasi untuk QR; uji putus nyata menunggu |

Penyimpangan dari rencana:
- Tahap `useMultiFileAuthState` dilewati. Store Postgres langsung dibuat dan diuji, dan Baileys sendiri sekarang menandai multi-file sebagai deprecated.
- Docker belum bisa dipakai karena pengguna belum masuk grup `docker`. Untuk sementara DB dev memakai Postgres lokal (mise) dengan database terpisah `wa_gateway`. File `docker-compose.dev.yml` tetap tersedia.

## Sudah terverifikasi (otomatis)
- 17 tes Jest lulus (`npm test`):
  - enkripsi: bolak-balik berhasil; gagal bila ciphertext, tag, atau kunci salah
  - auth state: creds dan keys tetap sama setelah "restart", termasuk Buffer dan proto `app-state-sync-key`
  - auth state: `null` menghapus, `list` berhalaman (lebih dari 1.000 baris), sesi SMA dan SMP terisolasi, `clear` hanya menghapus satu sesi
  - deteksi pengirim: kontak, kiriman backend, atau HP
- Smoke run `npm run spike`:
  - versi WA Web berhasil diambil
  - QR muncul sekitar 2 detik setelah start, tanpa 428 sebelum QR
  - berhenti dengan bersih saat Ctrl+C

## Matriks uji manual (isi saat dijalankan)

| Uji | Cara | Hasil |
|---|---|---|
| Teks masuk dan keluar | Kirim `!echo halo` dari nomor yang diizinkan | ☐ |
| Gambar, PDF, voice note, video masuk | Kirim tiap jenis; cek `media/SMA/` dan `spike_message.media_sha256` | ☐ |
| Kirim gambar dan PDF | `!img`, `!pdf` | ☐ |
| Pesan dari HP bot | Ketik balasan dari HP nomor bot; log harus `[human_phone]` | ☐ |
| Bentuk identitas pengirim | Lihat `chat=` dan `alt=` di log; `!info`, `!lid 08xx`, `!pn <lid>` | ☐ |
| Grup | Masukkan bot ke grup uji; `@bot !groups` dari anggota yang diizinkan | ☐ |
| Restart | Ctrl+C lalu `npm run spike`: tersambung tanpa QR | ☐ |
| Ganti nomor | `npm run spike -- --logout`, lalu `npm run spike` dan pindai dengan nomor kedua; pesan lama tetap ada, `receiver_number` baru | ☐ |
| Logout dari HP | Hapus perangkat tertaut di HP: status `logged_out`, tidak ada loop | ☐ |
| Sesi sunyi | `SPIKE_SILENCE_WARN_MIN=2`, diamkan: muncul peringatan | ☐ |

## Temuan identitas (JID/LID)
_(diisi dari log uji nyata)_
