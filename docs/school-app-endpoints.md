# Endpoint Aplikasi Sekolah yang Dipakai Gateway

Sumber: kode `appManSekolah`, dan dicoba terhadap image dev-nya dengan database kosong berisi data palsu (2 Jan 2027). Semua jalur diawali `/api`. Tool tidak memakai endpoint lain.

## Pengguna bot
- Buat pengguna khusus (misalnya `bot-wa`) dengan peran **bukan** `Admin`; `Admin` melewati semua pemeriksaan hak.
- `hak_akses`: `{"siswa":{"read":true},"keuangan":{"read":true,"write":true}}`
- Halaman Koneksi Sekolah → **Uji koneksi** memberi tahu bila hak kurang atau terlalu luas.

## Login
| Endpoint | Kirim | Terima |
| --- | --- | --- |
| `POST /auth/login` | `username`, `password`, `rememberMe` | `access_token` (JWT; masa berlaku dibaca dari `exp`) |
| `GET /auth/me` | Bearer token | `nama`, `peran_id_str`, `hak_akses`, `sekolah.nama` |

Token disimpan terenkripsi. Jawaban 401 → login ulang satu kali.

## Baca
| Tool | Endpoint | Yang sampai ke model |
| --- | --- | --- |
| `cari_siswa` | `GET /siswa?search=` | id, nama, NIPD, kelas, status; maksimal 10. Jawaban aslinya berisi NIK, orang tua, dan alamat, dan itu dibuang |
| `cek_tagihan_siswa` | `GET /keuangan/tagihan/siswa/:id` | ringkasan, IPP yang belum lunas, tagihan lain |
| `laporan_keuangan` | `GET /keuangan/laporan/kpi`, `GET /keuangan/laporan/rekap-rombel` | capaian, kepatuhan, piutang, angka per kelas; tanpa nama siswa |
| (cek duplikat) | `GET /keuangan/transaksi?tanggal_mulai&tanggal_selesai&search&take&skip` | tidak dikirim ke model, kecuali nomor transaksi yang sama |

Transaksi berstatus `BATAL` tidak ikut kecuali diminta. `search` juga mencari di `catatan`.

## Tulis
Hanya dipanggil dari `ActionsService` setelah disetujui.

1. `POST /keuangan/upload-bukti` (multipart, field `file`) → `{ url }`
2. `POST /keuangan/transaksi`:

| Field | Isi |
| --- | --- |
| `tanggal_bayar` | tanggal transfer, jam 12.00 WIB |
| `total_nominal` | rupiah bulat |
| `metode_bayar` | `TRANSFER_MANUAL` |
| `nama_penyetor`, `bank_pengirim`, `nomor_rekening` | dari bukti, boleh kosong |
| `bukti_transfer_url` | dari langkah 1 |
| `catatan` | template `approval.note` + penanda `WAGW-…` |
| `items[]` | `{ tagihan_id, nominal_alokasi }` |

Jawaban: `{ transaksi_id, nomor_transaksi }`.

## Hal yang perlu diingat
- `POST /keuangan/transaksi` **tidak idempoten**: dua kiriman = dua transaksi. Gateway tidak pernah mengulangnya; bila jawaban hilang, hasilnya dicari lewat penanda `WAGW-…`.
- Aplikasi sekolah menolak bulan IPP yang dilompati dan alokasi yang melebihi sisa.
- Kolom Decimal bisa datang sebagai teks atau angka; selalu lewat `Number()`.
- Membatalkan transaksi salah: `DELETE /keuangan/transaksi/:id/void?alasan=`. Gateway tidak memakainya; lakukan di aplikasi sekolah.
