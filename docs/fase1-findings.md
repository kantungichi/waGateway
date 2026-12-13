# Catatan Fase 1 — Inti

Fase 1 dipecah dua sesi: **1a backend** (selesai 10 Des 2026, kecuali uji manual di HP) lalu **1b dashboard Angular**. Kriteria selesai Fase 1 dicek di akhir 1b.

## Sesi 1a — Backend

### Yang dibangun
- Skema Fase 1 (migrasi `fase1_inti`, `chat_ai_resumed_at`): admin, sesi login, sesi WA, kontak, chat, pesan (`sender_type` contact/ai/human_web/human_phone), media + varian HD, yatim HD, persona + versi, setting, log panggilan model, audit.
- Seed (`npm run seed`): 35 setting, persona Akira, sesi SMA dan SMP. Tidak ada nilai bawaan di logika aplikasi; kunci yang hilang = error.
- API di `/api` (semua wajib login kecuali `health`, `setup/status`, `setup`, `auth/login`):
  - `setup` (admin pertama + API key), `auth/login|logout|me`
  - `sessions` (daftar, `link` QR/pairing, `restart`, `logout`, `disable`, `PATCH` AI/persona/jam aktif, `groups`)
  - `chats` (daftar, detail, `messages`, kirim manual, `read`, `pause`, `resume`, `PATCH` izin/blokir/durasi jeda)
  - `rules/contacts`, `rules/groups`, `personas`, `settings`, `costs/summary`, `health/detail`
  - SSE `events`: pesan baru, ack, perubahan chat, status sesi, QR, kode pairing, peringatan
- Antrian in-process: gabung pesan beruntun (3–5 detik), satu job per chat, SDK Claude mengulang error sementara.

### Keputusan selama implementasi
- **Effort model `low`** untuk chat (docs Haiku 5.5: `low` untuk chat dan permintaan sederhana). Bisa diubah di setting `llm.effort`.
- **Harga Haiku 5.5** dicek di docs Claude: $0,10 input / $0,50 output per juta token (prompt ≤100k), cache read $0,01, cache write 5 menit $0,125. Disimpan di setting `llm.prices`.
- **Anggaran awal**: $1/hari, $5/bulan.
- **Pesan lama tidak dibalas**: pesan yang lebih tua dari `reply.max_age_min` (10 menit), misalnya yang datang ulang saat sambung kembali, disimpan tetapi tidak dibalas dan tidak memicu jeda.
- **"Aktifkan AI" mencatat `ai_resumed_at`**. Pesan sebelum titik itu tetap terbaca sebagai riwayat (FR-E4), tetapi tidak dibalas ulang. Ini memperbaiki bug yang ditemukan tes integrasi: tanpa ini, pesan berisi kata kunci eskalasi membuat chat tereskalasi lagi setiap kali admin mengaktifkan AI.
- **Batas balasan per jam dihitung per chat** (untuk chat pribadi sama dengan per kontak).
- **"Hapus sesi" di Fase 1 = logout + nonaktifkan**; riwayat tidak dihapus. Hapus data permanen ikut fitur retensi di Fase 4.
- **Pesan dari web**: baris pesan dibuat dengan `sender_type` sebelum dikirim, jadi gema `messages.upsert` dikenali dari DB, juga setelah restart.
- **Foto HD memakai pola yang sama dengan video HD** (`HD_IMAGE_DUAL_UPLOAD`), terlihat di data Fase 0. Nilai enum datang sebagai angka pada pesan live (video 5, foto 10).
- Skrip `spike` dan tabel `spike_message` dihapus. 51 baris uji Fase 0 dicadangkan di `media/_backup/spike_message_fase0.sql` (tidak di-commit).

### Sudah terverifikasi
- `npm test`: 112 tes lulus, termasuk tes integrasi `test/reply-flow.spec.ts` ke Postgres dengan gateway dan model palsu:
  - kontak di daftar izin (LID dicocokkan lewat `remoteJidAlt`) dibalas dengan `-Akira`, tercatat `ai` beserta biaya
  - duplikat dan gema kiriman backend tidak membuat baris baru dan tidak menjeda
  - balasan dari HP menjeda AI; setelah jeda dibuka, AI membaca balasan manusia sebagai riwayat
  - nomor di luar daftar izin hanya masuk inbox
  - grup terdaftar: tanpa mention diam, dengan mention dibalas
  - foto HD (anak tiba dulu): satu gelembung, AI dipicu sekali, varian HD tertempel
  - eskalasi, model gagal, anggaran habis: tanpa balasan, chat ditandai butuh manusia
  - balasan dari web tercatat `human_web` dan menjeda AI
- `npm run lint` bersih.
- Server dijalankan: sesi SMA tersambung tanpa QR setelah restart (dua kali); setup, login, cookie `httpOnly`, guard, validasi nomor dan ID grup, secret tersamar, aturan dasar tidak bisa dikosongkan, daftar grup bot terbaca dari WhatsApp.

### Uji manual di HP (13 Des 2026, sesi SMA, hanya nomor uji)
| # | Uji | Hasil |
|---|---|---|
| 1 | Nomor uji di daftar izin kirim teks | Lolos: dibalas Haiku dalam ~8 detik, diakhiri `-Akira`, `sender_type=ai`, tercatat di `llm_call_log` |
| 2 | Nomor di luar daftar izin | Belum diuji (tidak ada nomor kedua) |
| 3 | Balas dari HP bot | Lolos: tercatat `human_phone`, chat dijeda 60 menit, AI diam |
| 4 | Grup uji | Lolos: sebelum grup diizinkan diam; setelah diizinkan, dengan mention dibalas, tanpa mention diam |
| 5 | Tiga pesan beruntun dalam 4 detik | Lolos: satu panggilan model, satu balasan yang menjawab ketiganya |
| 6 | `budget.daily_usd` = 0,0001 | Lolos: tidak ada panggilan model, chat `needs_human` (`budget_exceeded`), `audit_log` `budget.exceeded`; anggaran dikembalikan ke $1 |
| 7 | Foto HD | Lolos: satu pesan, SD 111 KB + HD 1,7 MB di `path_hd`, tanpa yatim |

Biaya seluruh uji: 7 panggilan, kurang dari $0,001.

Catatan dari uji:
- Gambar disimpan tapi belum dibaca model (sesuai rencana, Fase 2). AI menjawab jujur bahwa gambar tidak terbaca. Untuk uji Fase 2, pakai gambar contoh, bukan bukti transfer sungguhan.
- Setelah "Aktifkan AI", gambar sebelumnya ikut terbaca sebagai konteks riwayat, tapi pesan lamanya tidak dibalas ulang (`aiResumedAt` bekerja).
- Grup harus didaftarkan dulu (`POST /api/rules/groups`); mention saja tidak cukup.
- Postgres lokal (mise) tidak menyala sendiri setelah reboot: jalankan `~/Projects/appManSekolah/scripts/ensure-db.sh` sebelum `npm start`.

Setup dan login lewat skrip (dari `backend/`, server berjalan; jangan isi nilai di dalam file skrip):
```bash
./scripts/setup-admin.sh   # sekali, saat tabel admin kosong: email, password (min 12), API key Claude
./scripts/login.sh         # cookie sesi ke ./jar (di-ignore git)
curl -sS -b jar -H content-type:application/json -d '{"sessionId":"SMA","phone":"08xx","trusted":true}' http://127.0.0.1:3100/api/rules/contacts
curl -sS -b jar -H content-type:application/json -d '{"sessionId":"SMA","groupJid":"...@g.us"}' http://127.0.0.1:3100/api/rules/groups
```

## Sesi 1b — Dashboard Angular
Belum dimulai.
