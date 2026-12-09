import type { SenderType } from '../whatsapp/sender-type';

/**
 * Jeda otomatis (FR-E1): balasan manusia (web atau HP) menjeda AI di chat itu.
 * Pesan kontak dan AI tidak pernah menjeda. Pesan sistem dan anak HD tidak
 * sampai ke sini (disaring sebelumnya), tapi `isSystem` tetap dijaga.
 */
export interface PauseInput {
  senderType: SenderType;
  isSystem?: boolean;
  pauseEnabled: boolean;
  globalMinutes: number;
  chatMinutes: number | null;
  now: Date;
  currentPausedUntil: Date | null;
}

/** Waktu jeda baru, atau null bila pesan ini tidak mengubah jeda. */
export function computeHumanPause(p: PauseInput): Date | null {
  if (p.isSystem) return null;
  if (p.senderType !== 'human_web' && p.senderType !== 'human_phone') return null;
  if (!p.pauseEnabled) return null;
  const minutes = p.chatMinutes ?? p.globalMinutes;
  if (!(minutes > 0)) return null;
  const until = new Date(p.now.getTime() + minutes * 60_000);
  // Jangan memperpendek jeda yang lebih panjang (misalnya jeda manual).
  if (p.currentPausedUntil && p.currentPausedUntil.getTime() > until.getTime()) return null;
  return until;
}
