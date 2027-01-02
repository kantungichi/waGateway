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

/** Keterangan lampiran dan ringkasan; dari setting `prompt.media_notes`. */
export interface MediaNotes {
  too_large: string;
  unreadable: string;
  unsupported: string;
  download_failed: string;
  not_included: string;
  summary_header: string;
}

/** Isi pesan untuk model, netral terhadap penyedia. `data` = base64. */
export type ContentBlock = { type: 'text'; text: string } | { type: 'image'; mime: 'image/jpeg'; data: string } | { type: 'pdf'; data: string }
  | { type: 'tool_result'; id: string; text: string; isError: boolean };

export interface HistoryItem {
  senderType: SenderType;
  text: string | null;
  mediaKind?: string | null;
  /** Nama/nomor pengirim di grup. */
  senderLabel?: string | null;
  fileName?: string | null;
  /** Keterangan bila lampiran tidak disertakan (terlalu besar, rusak, …). */
  mediaNote?: string | null;
  /** Gambar/PDF yang disertakan; ditaruh sebelum teksnya. */
  attachment?: ContentBlock | null;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  /** Teks biasa, atau blok bila ada gambar/PDF. */
  content: string | ContentBlock[];
  /** Giliran model yang berisi panggilan tool, dalam format asli penyedia. */
  raw?: unknown;
}

/** Gabungkan dua isi giliran; tetap teks biasa selama tidak ada lampiran. */
export function joinContent(a: ChatTurn['content'], b: ChatTurn['content']): ChatTurn['content'] {
  if (typeof a === 'string' && typeof b === 'string') return `${a}\n\n${b}`;
  const blocks = (c: ChatTurn['content']): ContentBlock[] => (typeof c === 'string' ? [{ type: 'text', text: c }] : c);
  return [...blocks(a), ...blocks(b)];
}

/** Perkiraan kasar token teks (Bahasa Indonesia ±3 karakter per token); cukup untuk membatasi konteks. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3);

/** FR-H2: buang pesan terlama sampai muat, tetapi `keepLast` pesan terakhir selalu ikut. */
export function trimHistory<T extends { text: string | null }>(items: T[], maxTokens: number, keepLast: number): T[] {
  let total = items.reduce((n, i) => n + estimateTokens(i.text ?? ''), 0);
  let start = 0;
  while (total > maxTokens && items.length - start > Math.max(keepLast, 1)) total -= estimateTokens(items[start++].text ?? '');
  return items.slice(start);
}

/** Ringkasan masuk sebagai data di giliran user pertama, bukan di system prompt, karena isinya berasal dari kontak. */
export function prependSummary(turns: ChatTurn[], header: string, summary: string | null | undefined): ChatTurn[] {
  if (!summary?.trim() || !turns.length) return turns;
  const [first, ...rest] = turns;
  return [{ ...first, content: joinContent(`${header}\n${summary.trim()}`, first.content) }, ...rest];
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
 * Penanda serah ke admin yang ditulis model (setting `handoff.marker`) dibuang
 * dari teks sebelum dikirim; keberadaannya berarti chat harus ditandai "butuh manusia".
 */
export function takeHandoff(text: string, marker: string): { text: string; handoff: boolean } {
  const m = marker.trim();
  if (!m || !text.includes(m)) return { text, handoff: false };
  return { text: text.replaceAll(m, '').replace(/\n{3,}/g, '\n\n').trim(), handoff: true };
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
 * dan percakapan selalu dimulai dari user. Gambar/PDF hanya boleh di giliran user,
 * jadi lampiran admin dititipkan ke giliran user berikutnya dengan label `staffAttachment`.
 */
export function buildTurns(history: HistoryItem[], opts: { labels: PromptLabels; signature: string; isGroup: boolean; staffAttachment?: string }): ChatTurn[] {
  const L = opts.labels;
  const turns: ChatTurn[] = [];
  let carried: ContentBlock[] = [];
  for (const h of history) {
    const media = h.mediaKind ? (L.media[h.mediaKind] ?? L.media.other ?? `[${h.mediaKind}]`) : '';
    // Nama file adalah data dari kontak: satu baris, dipendekkan.
    const file = h.fileName?.replace(/\s+/g, ' ').trim().slice(0, 120);
    let text = [media, file, h.mediaNote, h.text?.trim() ?? ''].filter(Boolean).join(' ');
    if (!text) continue;
    let role: ChatTurn['role'];
    if (h.senderType === 'contact') {
      role = 'user';
      if (opts.isGroup && h.senderLabel) text = L.group_sender.replace('{sender}', h.senderLabel).replace('{text}', text);
    } else {
      role = 'assistant';
      if (h.senderType === 'ai') text = stripSignature(text, opts.signature);
      else text = `${L.staff_prefix} ${text}`;
      if (h.attachment) {
        const label = (opts.staffAttachment ?? '').replaceAll('{file}', () => file || media).trim();
        carried.push(h.attachment, ...(label ? [{ type: 'text' as const, text: label }] : []));
      }
    }
    const last = turns[turns.length - 1];
    let content: ChatTurn['content'] = h.attachment && role === 'user' ? [h.attachment, { type: 'text', text }] : text;
    if (role === 'user' && carried.length) {
      content = joinContent(carried, content);
      carried = [];
    }
    if (last?.role === role) last.content = joinContent(last.content, content);
    else turns.push({ role, content });
  }
  while (turns.length && turns[0].role !== 'user') turns.shift();
  // Giliran terakhir harus dari user agar model menjawab.
  while (turns.length && turns[turns.length - 1].role !== 'user') turns.pop();
  return turns;
}
