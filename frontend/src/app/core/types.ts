// Bentuk data dari backend (`/api`). Mengikuti respons controller NestJS di backend/src.

export type SenderType = 'contact' | 'ai' | 'human_web' | 'human_phone';

export interface Contact {
  id: number;
  sessionId: string;
  phoneJid: string;
  lid: string | null;
  name: string | null;
  pushName: string | null;
  role: string | null;
  notes: string | null;
  accessLevel: string;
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
  pathHd: string | null;
  sizeHd: number | null;
  error: string | null;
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
}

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
  | { type: 'chat.updated'; chatId: number; sessionId: string }
  | { type: 'session.status'; sessionId: string; status: string; detail?: string }
  | { type: 'session.qr'; sessionId: string; qr: string }
  | { type: 'session.pairing_code'; sessionId: string; code: string }
  | { type: 'alert'; level: 'warning' | 'error'; code: string; sessionId?: string; detail?: unknown };
