import { type ActiveHours, isWithinActiveHours } from '../common/active-hours';

/**
 * Aturan balas (PRD § Alur pesan langkah 2). Dicek berurutan; satu gagal, AI diam.
 * Fungsi murni: semua data sudah dibaca pemanggil.
 */
export interface ReplyContext {
  now: Date;
  timeZone: string;
  sessionAiEnabled: boolean;
  sessionConnected: boolean;
  chatType: 'private' | 'group';
  /** Kontak (pribadi) atau pengirim di grup ada di daftar blokir, atau chat diblokir. */
  blocked: boolean;
  /** Pribadi: nomor kontak di daftar izin. Grup: grup di daftar izin. */
  allowlisted: boolean;
  mentionsBot: boolean;
  /** Grup: pesan membalas (mengutip) pesan AI; berlaku sama dengan mention. */
  repliesToAi: boolean;
  activeHours: ActiveHours;
  pausedUntil: Date | null;
  pausedIndefinitely: boolean;
  needsHuman: boolean;
  /** Teks gabungan pesan yang akan dibalas, untuk cek kata kunci eskalasi. */
  text: string;
  escalationKeywords: string[];
  aiRepliesLastHour: number;
  limitPerHour: number;
  budgetExceeded: boolean;
}

export type ReplyReason =
  | 'ok'
  | 'session_ai_off'
  | 'session_disconnected'
  | 'blocked'
  | 'not_allowlisted'
  | 'group_no_mention'
  | 'off_hours'
  | 'paused'
  | 'needs_human'
  | 'escalation'
  | 'rate_limited'
  | 'budget_exceeded';

export interface ReplyDecision {
  reply: boolean;
  reason: ReplyReason;
  /** Kata kunci eskalasi yang cocok: tandai chat "butuh manusia". */
  escalationKeyword?: string;
}

export function isPaused(pausedUntil: Date | null, pausedIndefinitely: boolean, now: Date): boolean {
  return pausedIndefinitely || (!!pausedUntil && pausedUntil.getTime() > now.getTime());
}

export function matchEscalation(text: string, keywords: string[]): string | undefined {
  const t = text.toLocaleLowerCase('id-ID');
  return keywords.map((k) => k.trim()).find((k) => k && t.includes(k.toLocaleLowerCase('id-ID')));
}

export function evaluateReply(c: ReplyContext): ReplyDecision {
  const no = (reason: ReplyReason): ReplyDecision => ({ reply: false, reason });
  if (!c.sessionAiEnabled) return no('session_ai_off');
  if (!c.sessionConnected) return no('session_disconnected');
  if (c.blocked) return no('blocked'); // FR-B4: blokir mengalahkan izin
  if (!c.allowlisted) return no('not_allowlisted');
  if (c.chatType === 'group' && !c.mentionsBot && !c.repliesToAi) return no('group_no_mention');
  if (!isWithinActiveHours(c.activeHours, c.now, c.timeZone)) return no('off_hours');
  if (isPaused(c.pausedUntil, c.pausedIndefinitely, c.now)) return no('paused');
  if (c.needsHuman) return no('needs_human');
  const kw = matchEscalation(c.text, c.escalationKeywords);
  if (kw) return { reply: false, reason: 'escalation', escalationKeyword: kw };
  if (c.aiRepliesLastHour >= c.limitPerHour) return no('rate_limited');
  if (c.budgetExceeded) return no('budget_exceeded');
  return { reply: true, reason: 'ok' };
}
