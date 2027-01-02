# Catatan Fase 3

Status: kode selesai dan teruji otomatis (2 Jan 2027). Alur dengan Claude dan WhatsApp sungguhan **belum** diuji; daftar langkahnya di `docs/fase3-uji.md`.

## Yang dibuat
- **Koneksi (FR-K1, K3, K11, A7):** satu sesi WA ↔ satu aplikasi sekolah. Username, password, dan token terenkripsi; password tidak pernah dikirim ke dashboard. Mengganti URL wajib mengetik ulang password.
- **Empat tool:** `cari_siswa`, `cek_tagihan_siswa`, `laporan_keuangan`, `catat_pembayaran`. Detail di `docs/school-app-endpoints.md`.
- **Akses per kontak (FR-B8):** `none` (bawaan), `read`, `read_write` (hanya nomor tepercaya). Diatur di Aturan Balas. Mencabut "Tepercaya" menurunkan akses ke `read`.
- **Persetujuan (FR-K6, K7):** model hanya membuat usulan. Ringkasan disusun sistem dari data aplikasi sekolah, bukan oleh model. Disetujui lewat `YA <kode>` dari nomor tepercaya di sesi yang sama, atau tombol di dashboard.
- **Log (FR-K8):** setiap pemanggilan tool dan keputusan ada di halaman Persetujuan.

## Aturan yang dijaga kode, bukan prompt
- Tool tidak pernah ditawarkan di grup; panggilan ke tool yang tidak ditawarkan ditolak.
- `YA <kode>` diproses sebelum sampai ke model dan tidak diteruskan ke sana.
- Koneksi dipilih dari sesi, bukan dari parameter model; model tidak bisa memilih sekolah.
- Lampiran hanya bisa dipilih dari yang ikut di percakapan itu.
- Mengubah usulan di dashboard mengganti kodenya.

## Duplikat
Ditolak bila salah satu cocok:
1. Hash file SD atau HD sama dengan bukti yang menunggu atau sudah tercatat.
2. Nomor referensi bank sama.
3. Tanggal dan nominal sama, serta 4 digit akhir rekening sama (atau siswanya sama bila rekening tidak terbaca). Dicek ke antrian gateway **dan** ke transaksi di aplikasi sekolah.

Pemeriksaan ke aplikasi sekolah diulang tepat sebelum mencatat.

## Bila jawaban aplikasi sekolah hilang
Transaksi tidak pernah dikirim ulang. Gateway mencari penanda `WAGW-…` di catatan transaksi. Bila tidak ketemu, statusnya **Belum pasti**: pakai **Periksa lagi**, atau cek aplikasi sekolah lalu **Tutup sebagai tidak tercatat**.

## Batas yang diketahui
- Nominal yang melebihi seluruh sisa IPP ditolak; catat manual.
- Satu bukti untuk beberapa siswa belum didukung.
- Ruang uji hanya menunjukkan tool yang akan dipanggil; tidak menjalankannya.
- Angka di bukti dibaca model. Cocokkan ringkasan dengan foto sebelum menjawab `YA`.
- Backend aplikasi sekolah versi dev hanya mendengarkan di `127.0.0.1:3001` host, jadi tidak terjangkau dari container gateway tanpa mengubah alamat dengarnya.

## Perbaikan sampingan
- Lampiran yang dikutip selalu ikut dibaca AI, walaupun lebih lama dari `media.followup_min`.
- Reaksi pesan sekarang tampil langsung di inbox tanpa memuat ulang.

## Belum dikerjakan (Fase 4)
2FA, cadangan dan uji pemulihan, retensi, ekspor CSV, peringatan kesehatan, uji beban.
