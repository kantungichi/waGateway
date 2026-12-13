/** Label status sesi WhatsApp (FR-A1). */
export const SESSION_STATUS: Record<string, { label: string; cls: string }> = {
  idle: { label: 'Belum aktif', cls: 'st-idle' },
  waiting_qr: { label: 'Menunggu QR', cls: 'st-wait' },
  connecting: { label: 'Menyambung…', cls: 'st-wait' },
  connected: { label: 'Terhubung', cls: 'st-ok' },
  disconnected: { label: 'Terputus', cls: 'st-bad' },
  logged_out: { label: 'Logout', cls: 'st-bad' },
  failed: { label: 'Gagal', cls: 'st-bad' },
};

export function sessionStatus(s: string | null | undefined) {
  return SESSION_STATUS[s ?? ''] ?? { label: s ?? '-', cls: 'st-idle' };
}

/** Kode putus Baileys (`DisconnectReason`) → penjelasan untuk admin. */
const DISCONNECT_CODES: Record<number, string> = {
  401: 'Perangkat dilepas dari HP (logout). Tautkan ulang lewat QR.',
  403: 'Akses ditolak WhatsApp. Cek nomor bot di HP.',
  408: 'Koneksi habis waktu, biasanya karena laptop tidur atau internet putus. Sesi menyambung ulang sendiri saat internet kembali.',
  411: 'Versi perangkat tidak cocok. Coba mulai ulang sesi.',
  428: 'Koneksi ditutup server WhatsApp. Sesi menyambung ulang sendiri.',
  440: 'Sesi dibuka di tempat lain (server lain memakai kredensial yang sama).',
  500: 'Data sesi rusak. Logout lalu tautkan ulang.',
  503: 'Layanan WhatsApp sedang tidak tersedia. Sesi mencoba lagi.',
  515: 'WhatsApp meminta sambung ulang (normal setelah memindai QR).',
};

export function statusDetailText(detail: string | null | undefined): string {
  if (!detail) return '';
  const m = /kode (\d+)/.exec(detail);
  if (m) return DISCONNECT_CODES[Number(m[1])] ?? `Terputus (kode ${m[1]}).`;
  return detail;
}
