// Bentuk data dari backend (`/api`). Mengikuti respons controller NestJS di backend/src.

export type SenderType = 'contact' | 'ai' | 'human_web' | 'human_phone';

/** FR-B8: akses tool aplikasi sekolah per kontak. */
export type AccessLevel = 'none' | 'read' | 'read_write';

export interface Contact {
  id: number;
  sessionId: string;
  phoneJid: string;
  lid: string | null;
  name: string | null;
  pushName: string | null;
  role: string | null;
  notes: string | null;
  accessLevel: AccessLevel;
  trusted: boolean;
  allowlisted: boolean;
  blocked: boolean;
}

export interface Chat {
  id: number;
  sessionId: string;
  remoteJid: string;
  type: 'private' | 'group';
  contactId: number | null;
  title: string | null;
  allowlisted: boolean;
  blocked: boolean;
  aiPausedUntil: string | null;
  aiPausedIndefinitely: boolean;
  pauseMinutes: number | null;
  personaId: number | null;
  /** Ringkasan pesan lama yang dibaca AI (FR-H2). */
  summary: string | null;
  summaryAt: string | null;
  needsHuman: boolean;
  needsHumanReason: string | null;
  aiResumedAt: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  contact: Contact | null;
  session?: { id: string; name: string };
}

export interface ChatListItem extends Chat {
  lastMessage: { text: string | null; senderType: SenderType; messageType: string | null; waTimestamp: string } | null;
}

export interface Media {
  id: string;
  kind: string;
  mime: string | null;
  fileName: string | null;
  size: number | null;
  sizeHd: number | null;
  /** File ada di server. */
  available: boolean;
  hd: boolean;
  error: string | null;
}

export interface Quoted {
  id: string;
  text: string | null;
  senderType: SenderType;
  personaName: string | null;
  messageType: string | null;
}

export interface LlmCallInfo {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number | null;
}

export interface Message {
  id: string;
  chatId: number;
  waMessageId: string;
  direction: 'in' | 'out';
  senderType: SenderType;
  participant: string | null;
  participantAlt: string | null;
  receiverNumber: string | null;
  messageType: string | null;
  text: string | null;
  mentionsBot: boolean;
  replyToWaId: string | null;
  ack: number | null;
  personaName: string | null;
  waTimestamp: string;
  media?: Media | null;
  llmCall?: LlmCallInfo | null;
  quoted?: Quoted | null;
  reactions?: Record<string, string> | null;
}

/** Hasil pencarian teks di seluruh riwayat. */
export interface SearchHit extends Message {
  chat: Pick<Chat, 'id' | 'sessionId' | 'type' | 'title' | 'remoteJid' | 'contact'>;
}

export type ChatFilter = 'all' | 'unread' | 'needsHuman' | 'paused' | 'group' | 'private';

export interface ActiveHours {
  mode: '24h' | 'range';
  start?: string;
  end?: string;
}

export interface WaSession {
  id: string;
  name: string;
  linkedNumber: string | null;
  status: string;
  statusDetail: string | null;
  lastSeenAt: string | null;
  enabled: boolean;
  aiEnabled: boolean;
  personaId: number | null;
  activeHours: ActiveHours | null;
  persona: { id: number; name: string } | null;
  liveStatus: string;
  qr: { qr: string; at: string } | null;
}

export interface GroupInfo {
  id: string;
  subject: string;
  allowlisted: boolean;
  blocked: boolean;
  chatId: number | null;
}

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

export interface Persona {
  id: number;
  name: string;
  content: PersonaContent;
  isDefault: boolean;
}

export interface PersonaVersion {
  id: number;
  version: number;
  name: string;
  content: PersonaContent;
  createdAt: string;
}

/** Hasil ruang uji (FR-F4); `model` null bila dibalas teks tetap tanpa memanggil model. */
export interface TestResult {
  text: string;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  tools: string[];
}

export interface Setting {
  key: string;
  value: unknown;
  type: 'number' | 'boolean' | 'string' | 'text' | 'json' | 'secret';
  group: string;
  description: string | null;
  isSet?: boolean;
}

export interface CostRow {
  sessionId?: string;
  chatId?: number;
  usd: number;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export interface CostSummary {
  budget: { today: number; month: number; dailyLimit: number; monthlyLimit: number; exceeded: boolean };
  perSession: { today: CostRow[]; month: CostRow[] };
  perChat: { today: CostRow[]; month: CostRow[] };
}

export interface HealthDetail {
  sessions: { id: string; status: string; statusDetail: string | null; lastSeenAt: string | null; linkedNumber: string | null; live: string; lastInboundAt: string | null }[];
  queuePending: number;
  llmErrors24h: number;
}

export type AppEvent =
  | { type: 'message.new'; chatId: number; sessionId: string; message: Message }
  | { type: 'message.ack'; chatId: number; waMessageId: string; ack: number }
  | { type: 'message.reaction'; chatId: number; waMessageId: string; reactions: Record<string, string> }
  | { type: 'chat.updated'; chatId: number; sessionId: string }
  | { type: 'session.status'; sessionId: string; status: string; detail?: string }
  | { type: 'session.qr'; sessionId: string; qr: string }
  | { type: 'session.pairing_code'; sessionId: string; code: string }
  | { type: 'action.updated'; actionId: number; sessionId: string; status: string }
  | { type: 'alert'; level: 'warning' | 'error'; code: string; sessionId?: string; detail?: unknown };

export interface SchoolConnection {
  id: number;
  name: string;
  baseUrl: string;
  username: string;
  guide: string;
  enabled: boolean;
  session: { id: string; name: string } | null;
}

export type SchoolTest =
  | { ok: true; school: string | null; user: string | null; canRead: boolean; canWrite: boolean; tooBroad: boolean }
  | { ok: false; error: string };

/** Aksi tulis yang menunggu atau sudah diputuskan (FR-K6). */
export interface PendingAction {
  id: number;
  sessionId: string;
  chatId: number;
  tool: string;
  params: { nominal: number; tanggal: string; namaPenyetor?: string; bankPengirim?: string; nomorRekening?: string; nomorReferensi?: string };
  summary: string;
  code: string;
  mediaId: string | null;
  status: string;
  approver: string | null;
  channel: 'wa' | 'web' | null;
  error: string | null;
  expiresAt: string;
  decidedAt: string | null;
  createdAt: string;
  chat: Pick<Chat, 'type' | 'title' | 'remoteJid' | 'contact'>;
}

export interface PaymentEdit {
  nominal: number;
  tanggal: string;
  nama_penyetor: string;
  bank_pengirim: string;
  nomor_rekening: string;
  nomor_referensi: string;
}

export interface ActionLog {
  id: string;
  actor: string;
  action: string;
  detail: unknown;
  createdAt: string;
}
