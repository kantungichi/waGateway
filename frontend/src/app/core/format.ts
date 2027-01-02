import type { Chat, Message, SenderType } from './types';

/** Lencana pengirim (PRD § D): selalu terlihat, tidak hanya saat kursor diarahkan. */
export function senderBadge(type: SenderType, personaName?: string | null): { label: string; cls: string } {
  switch (type) {
    case 'ai':
      return { label: personaName ? `AI ${personaName}` : 'AI', cls: 'badge-ai' };
    case 'human_web':
      return { label: 'Anda (web)', cls: 'badge-web' };
    case 'human_phone':
      return { label: 'Anda (HP)', cls: 'badge-phone' };
    default:
      return { label: 'Kontak', cls: 'badge-contact' };
  }
}

/** Centang WhatsApp dari nilai `ack` Baileys (-1 gagal … 4 dibaca). */
export function ackMark(ack: number | null | undefined): { icon: string; title: string; read: boolean } {
  if (ack === -1) return { icon: '!', title: 'Gagal terkirim', read: false };
  if (ack == null || ack === 0) return { icon: '🕓', title: 'Menunggu', read: false };
  if (ack === 1) return { icon: '✓', title: 'Terkirim ke server', read: false };
  if (ack === 2) return { icon: '✓✓', title: 'Diterima', read: false };
  return { icon: '✓✓', title: 'Dibaca', read: true };
}

/** `628123…@s.whatsapp.net` → `+62 812-3…`; LID dan ID grup dikembalikan apa adanya tanpa sufiks. */
export function phoneFromJid(jid: string | null | undefined): string {
  if (!jid) return '';
  const user = jid.split('@')[0].split(':')[0];
  if (!jid.endsWith('@s.whatsapp.net')) return user;
  return user.startsWith('62') ? `+62 ${user.slice(2, 5)}-${user.slice(5, 9)}-${user.slice(9)}`.replace(/-$/, '') : `+${user}`;
}

export function chatTitle(c: Pick<Chat, 'type' | 'title' | 'remoteJid' | 'contact'>): string {
  if (c.type === 'group') return c.title || 'Grup tanpa nama';
  return c.contact?.name || c.contact?.pushName || phoneFromJid(c.contact?.phoneJid) || phoneFromJid(c.remoteJid);
}

export type PauseState = { paused: false } | { paused: true; indefinite: true } | { paused: true; indefinite: false; minutesLeft: number };

/** Status jeda AI untuk hitung mundur (FR-E2). */
export function pauseState(c: Pick<Chat, 'aiPausedUntil' | 'aiPausedIndefinitely'>, now = Date.now()): PauseState {
  if (c.aiPausedIndefinitely) return { paused: true, indefinite: true };
  if (!c.aiPausedUntil) return { paused: false };
  const ms = new Date(c.aiPausedUntil).getTime() - now;
  if (ms <= 0) return { paused: false };
  return { paused: true, indefinite: false, minutesLeft: Math.ceil(ms / 60_000) };
}

export function pauseLabel(s: PauseState): string {
  if (!s.paused) return '';
  if (s.indefinite) return 'AI dijeda (tanpa batas)';
  return s.minutesLeft >= 60 ? `AI dijeda ${Math.floor(s.minutesLeft / 60)} j ${s.minutesLeft % 60} mnt` : `AI dijeda ${s.minutesLeft} mnt`;
}

const TZ = 'Asia/Jakarta';

/** Jam untuk gelembung; tanggal ikut bila bukan hari ini (WIB). */
export function timeLabel(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  const day = (x: Date) => x.toLocaleDateString('id-ID', { timeZone: TZ });
  const time = d.toLocaleTimeString('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return day(d) === day(now) ? time : `${d.toLocaleDateString('id-ID', { timeZone: TZ, day: 'numeric', month: 'short' })} ${time}`;
}

export function usd(n: number | null | undefined, digits = 4): string {
  return `$${(n ?? 0).toFixed(digits)}`;
}

/** Teks ringkas pesan untuk daftar chat; media tanpa teks diberi label jenisnya. */
export function messagePreview(m: Pick<Message, 'text' | 'messageType'> | null | undefined): string {
  if (!m) return '';
  if (m.text) return m.text;
  const t = m.messageType ?? '';
  if (t.includes('image')) return '📷 Foto';
  if (t.includes('video')) return '🎬 Video';
  if (t.includes('audio')) return '🎤 Pesan suara';
  if (t.includes('document')) return '📄 Dokumen';
  if (t.includes('sticker')) return 'Stiker';
  return t ? `[${t}]` : '';
}

/** Alasan "butuh manusia" dari backend (`escalation:<kata>`, `budget_exceeded`, `llm_error`, `llm_empty`, `payment_proof`). */
export function needsHumanText(reason: string | null | undefined): string {
  if (!reason) return '-';
  if (reason.startsWith('escalation:')) return `kata kunci eskalasi "${reason.slice('escalation:'.length)}"`;
  const map: Record<string, string> = { budget_exceeded: 'anggaran habis', llm_error: 'model gagal', llm_empty: 'model tidak memberi jawaban', payment_proof: 'bukti pembayaran perlu diperiksa' };
  return map[reason] ?? reason;
}

/** Nomor untuk input: buang semua selain angka (backend yang menormalkan 08xx/628xx). */
export function cleanPhoneInput(s: string): string {
  return s.replace(/[^\d+]/g, '');
}

/** Alamat file media di backend; browser mengirim cookie login sendiri. */
export function mediaUrl(id: string, opts: { hd?: boolean; download?: boolean } = {}): string {
  const q = [opts.hd ? 'variant=hd' : '', opts.download ? 'download=1' : ''].filter(Boolean).join('&');
  return `/api/media/${id}${q ? `?${q}` : ''}`;
}

export function fileSize(n: number | null | undefined): string {
  if (!n) return '';
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** Reaksi per pengirim → ringkas per emoji: `{a:'👍',b:'👍'}` → `👍 2`. */
export function reactionSummary(r: Record<string, string> | null | undefined): string {
  const count = new Map<string, number>();
  for (const e of Object.values(r ?? {})) count.set(e, (count.get(e) ?? 0) + 1);
  return [...count].map(([e, n]) => (n > 1 ? `${e} ${n}` : e)).join(' ');
}

/** Potongan teks di sekitar kata yang dicari, supaya hasilnya terlihat di pesan panjang. */
export function searchSnippet(text: string | null | undefined, q: string, around = 40): string {
  if (!text) return '';
  const at = text.toLowerCase().indexOf(q.trim().toLowerCase());
  if (at <= around) return text.slice(0, around * 3);
  return `…${text.slice(at - around, at + around * 2)}`;
}

const ACTION_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Menunggu', cls: 'st-wait' },
  executing: { label: 'Diproses', cls: 'st-wait' },
  done: { label: 'Tercatat', cls: 'st-ok' },
  rejected: { label: 'Ditolak', cls: '' },
  expired: { label: 'Kedaluwarsa', cls: '' },
  failed: { label: 'Gagal', cls: 'st-bad' },
  unknown: { label: 'Belum pasti', cls: 'st-bad' },
};

/** Status aksi tulis ke aplikasi sekolah (tabel `pending_action`). */
export function actionStatus(status: string): { label: string; cls: string } {
  return ACTION_STATUS[status] ?? { label: status, cls: '' };
}
