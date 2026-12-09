/**
 * Antarmuka pustaka WhatsApp (PRD keputusan teknis 8) agar Baileys bisa
 * diganti (WAHA, API resmi) tanpa mengubah logika lain.
 */
export type SessionStatus = 'idle' | 'waiting_qr' | 'connecting' | 'connected' | 'disconnected' | 'logged_out' | 'failed';

export type MediaKind = 'image' | 'document' | 'audio' | 'video' | 'sticker';

export interface IncomingMessage {
  sessionId: string;
  waMessageId: string;
  chatJid: string;
  chatJidAlt?: string;
  participant?: string;
  participantAlt?: string;
  fromMe: boolean;
  senderType: 'contact' | 'backend' | 'human_phone';
  messageType?: string;
  text?: string;
  mentionsBot: boolean;
  receiverJid?: string;
  timestamp?: Date;
  media?: { kind: MediaKind; mime?: string; fileName?: string };
  raw: unknown;
}

export interface OutgoingContent {
  text?: string;
  image?: { buffer: Buffer; caption?: string };
  document?: { buffer: Buffer; mimetype: string; fileName: string; caption?: string };
}

export interface GatewayEvents {
  onStatus?(sessionId: string, status: SessionStatus, detail?: string): void;
  onQr?(sessionId: string, qr: string): void;
  onPairingCode?(sessionId: string, code: string): void;
  onMessage?(msg: IncomingMessage): Promise<void> | void;
  onAck?(sessionId: string, waMessageId: string, ack: number): Promise<void> | void;
}

export interface WhatsAppGateway {
  start(sessionId: string, opts?: { pairingPhone?: string }): Promise<void>;
  stop(sessionId: string): Promise<void>;
  /** Putus dari WhatsApp dan hapus kredensial; data pesan tetap (FR-A6). */
  logout(sessionId: string): Promise<void>;
  status(sessionId: string): SessionStatus;
  send(sessionId: string, jid: string, content: OutgoingContent): Promise<string>;
  downloadMedia(sessionId: string, raw: unknown): Promise<Buffer>;
  markRead(sessionId: string, raw: unknown): Promise<void>;
  setTyping(sessionId: string, jid: string, typing: boolean): Promise<void>;
  listGroups(sessionId: string): Promise<{ id: string; subject: string }[]>;
  resolveLidForPhone(sessionId: string, phoneJid: string): Promise<string | null>;
  resolvePhoneForLid(sessionId: string, lid: string): Promise<string | null>;
}
