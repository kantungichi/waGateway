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
