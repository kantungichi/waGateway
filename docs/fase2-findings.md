# Catatan Fase 2

Status: kode selesai dan teruji otomatis (26 Des 2026). Kriteria "foto dan PDF dibalas sesuai isinya" **belum** dibuktikan dengan Claude dan WhatsApp sungguhan; lihat uji manual di bawah.

## Yang dibuat
- **Gambar (FR-G1, G5):** HD diutamakan, turun ke SD bila HD rusak. Diluruskan, diperkecil ke `media.image_max_px` (1568), lalu JPEG. Format dilihat dari isi file; SVG ditolak.
- **PDF (FR-G2):** dikirim utuh bila di bawah `media.pdf_max_pages` dan `media.pdf_max_mb`. Bila hanya berisi dokumen terlalu besar, dibalas `text.document_too_large` tanpa memanggil model. Bila ada teks, model tetap menjawab dan diberi tahu dokumennya tidak terbaca. PDF terkunci dan jenis lain (Word, Excel) hanya diberi keterangan.
- **Pertanyaan lanjutan:** gambar/PDF dikirim lagi selama `media.followup_min` (30 menit), maksimal `media.max_per_call` per panggilan. Ini menambah biaya; isi 0 untuk mematikan. Sejak Fase 3, lampiran yang dikutip selalu ikut, berapa pun umurnya.
- **Kiriman admin:** gambar/PDF dari web atau HP bot ikut dibaca AI selama `media.followup_min`, dengan label `prompt.staff_attachment`. Excel dan Word tetap tidak terbaca.
- **Grup:** membalas (reply) pesan AI sama dengan mention; membalas pesan orang lain tetap diam.
- **Voice note dan video (FR-G3):** `media.voice_video_mode` = `message` atau `silent`; tanpa memanggil model.
- **Ringkasan (FR-H2):** setelah balasan terkirim, pesan yang keluar dari `context.history_n` diringkas setiap `context.summary_every` pesan. Ringkasan berasal dari isi kontak, jadi masuk sebagai data di giliran user, bukan system prompt. Chat lama yang sangat panjang: hanya 100 pesan terakhir sebelum jendela yang ikut ringkasan pertama.
- **Batas konteks:** `context.max_tokens` memakai perkiraan 3 karakter per token dan **tidak** menghitung gambar/PDF. PDF 20 halaman bisa mencapai puluhan ribu token, di atas target 8.000 di PRD.
- **Inbox:** pencarian nama, nomor, isi pesan, dan nama file di server (indeks `pg_trgm`), lompat ke pesan, filter, hanya balasan AI, kutipan, reaksi, pemutar, lampiran, catatan kontak.
- **Persona:** per grup, riwayat versi, kembalikan (dicatat sebagai versi baru), ruang uji dengan foto/PDF. Biaya ruang uji tercatat sebagai sesi `ruang-uji` dan memakai anggaran yang sama.

## Keputusan teknis
- File media hanya lewat `GET /api/media/:id` (wajib login). Path dicek harus di dalam `media.dir`; mime dari pengirim hanya dipakai bila ada di daftar aman, selain itu diunduh sebagai biner. API tidak lagi mengirim path server.
- Reaksi disimpan di `message.reactions`, bukan sebagai pesan; tidak memicu AI atau jeda.
- `chat.summary_until_id` bertipe BigInt: jangan kembalikan baris `chat` mentah dari controller (JSON gagal). Pakai `omit` atau `plain()`.
- Penolakan model (`stop_reason: refusal`) diperlakukan sebagai tanpa jawaban: chat ditandai butuh manusia.
- `.gitignore` mengabaikan semua folder bernama `media/`; jangan menaruh kode di folder dengan nama itu.

## Uji manual yang tersisa (nomor uji saja)
Daftar lengkap beserta hasil yang diharapkan: `docs/fase2-uji.md`. Ringkasnya:

1. Isi API key Claude, lalu di Ruang uji kirim satu foto dan satu PDF contoh; jawabannya harus sesuai isi.
2. Dari HP uji: foto biasa, foto HD, PDF kecil, PDF lebih dari 20 halaman, voice note, video, reaksi, dan balasan berkutip.
3. Dari dashboard: kirim foto dan PDF; pastikan sampai di HP uji dan AI terjeda.

Pakai gambar contoh, bukan bukti transfer sungguhan.

## Belum dikerjakan (fase lain)
Tool sekolah dan persetujuan (Fase 3); batas total dan retensi media, ekspor CSV, 2FA, cadangan (Fase 4).
