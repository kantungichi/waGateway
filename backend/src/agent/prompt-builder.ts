import type { SenderType } from '../whatsapp/sender-type';

/** Isi formulir persona (FR-F1). Semua opsional kecuali nama. */
export interface PersonaContent {
  role?: string;
  language?: string;
  style?: string;
  length?: string;
  greeting?: string;
  dos?: string;
  donts?: string;
  escalation?: string;
  instructions?: string;
}

/** Label bagian persona dan penanda konteks; semuanya dari setting `prompt.labels`. */
export interface PromptLabels {
  persona_header: string;
  name: string;
  role: string;
  language: string;
  style: string;
  length: string;
  greeting: string;
  dos: string;
  donts: string;
  escalation: string;
  instructions: string;
  contact_header: string;
  staff_prefix: string;
  group_sender: string;
  media: Record<string, string>;
}

export interface HistoryItem {
  senderType: SenderType;
  text: string | null;
  mediaKind?: string | null;
  /** Nama/nomor pengirim di grup. */
  senderLabel?: string | null;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export function renderSignature(template: string, personaName: string): string {
  return template.replaceAll('{persona}', personaName);
}

/** Tanda tangan di akhir balasan AI (FR-F7); tidak digandakan bila model sudah menulisnya. */
export function appendSignature(text: string, signature: string, enabled: boolean): string {
  const body = stripSignature(text, signature).trimEnd();
  return enabled && signature ? `${body}\n\n${signature}` : body;
}

export function stripSignature(text: string, signature: string): string {
  if (!signature) return text;
  const t = text.trimEnd();
  return t.endsWith(signature) ? t.slice(0, -signature.length).trimEnd() : text;
}

/**
 * System prompt = aturan keamanan dasar (FR-F5, tidak bisa dihapus lewat persona)
 * + persona + catatan kontak (bila ada).
 */
export function buildSystemPrompt(opts: {
  baseRules: string;
  personaName: string;
  persona: PersonaContent;
  labels: PromptLabels;
  contactNote?: string | null;
}): string {
  const { labels: L, persona: p } = opts;
  const lines: string[] = [opts.baseRules.trim(), '', L.persona_header, `${L.name}: ${opts.personaName}`];
  const add = (label: string, v?: string) => {
    if (v?.trim()) lines.push(`${label}: ${v.trim()}`);
  };
  add(L.role, p.role);
  add(L.language, p.language);
  add(L.style, p.style);
  add(L.length, p.length);
  add(L.greeting, p.greeting);
  add(L.dos, p.dos);
  add(L.donts, p.donts);
  add(L.escalation, p.escalation);
  add(L.instructions, p.instructions);
  if (opts.contactNote?.trim()) lines.push('', L.contact_header, opts.contactNote.trim());
  return lines.join('\n');
}

/**
 * Riwayat chat -> giliran user/assistant. Pesan kontak = user; AI dan manusia
 * dari pihak sekolah = assistant (balasan manusia diberi awalan agar AI tahu
 * siapa yang menulis, FR-E4). Giliran berurutan dengan peran sama digabung,
 * dan percakapan selalu dimulai dari user.
 */
export function buildTurns(history: HistoryItem[], opts: { labels: PromptLabels; signature: string; isGroup: boolean }): ChatTurn[] {
  const L = opts.labels;
  const turns: ChatTurn[] = [];
  for (const h of history) {
    const media = h.mediaKind ? (L.media[h.mediaKind] ?? L.media.other ?? `[${h.mediaKind}]`) : '';
    let text = [media, h.text?.trim() ?? ''].filter(Boolean).join(' ');
    if (!text) continue;
    let role: ChatTurn['role'];
    if (h.senderType === 'contact') {
      role = 'user';
      if (opts.isGroup && h.senderLabel) text = L.group_sender.replace('{sender}', h.senderLabel).replace('{text}', text);
    } else {
      role = 'assistant';
      if (h.senderType === 'ai') text = stripSignature(text, opts.signature);
      else text = `${L.staff_prefix} ${text}`;
    }
    const last = turns[turns.length - 1];
    if (last?.role === role) last.content += `\n\n${text}`;
    else turns.push({ role, content: text });
  }
  while (turns.length && turns[0].role !== 'user') turns.shift();
  // Giliran terakhir harus dari user agar model menjawab.
  while (turns.length && turns[turns.length - 1].role !== 'user') turns.pop();
  return turns;
}
