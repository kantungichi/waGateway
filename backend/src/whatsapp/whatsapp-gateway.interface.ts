import type { GatewaySender } from './sender-type';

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
  senderType: GatewaySender;
  messageType?: string;
  text?: string;
  mentionsBot: boolean;
  /** Nomor bot, dinormalkan tanpa sufiks perangkat. */
  receiverJid?: string;
  pushName?: string;
  replyToWaId?: string;
  timestamp?: Date;
  media?: { kind: MediaKind; mime?: string; fileName?: string };
  raw: unknown;
}

export interface OutgoingContent {
  text?: string;
  image?: { buffer: Buffer; caption?: string };
  document?: { buffer: Buffer; mimetype: string; fileName: string; caption?: string };
}

export interface SendOptions {
  messageId?: string;
  /** Bentuk pesan yang benar-benar terkirim (berisi kunci media), untuk pengiriman ulang. */
  onSent?: (raw: unknown) => void;
}

export interface GatewayEvents {
  onStatus?(sessionId: string, status: SessionStatus, detail?: string): void | Promise<void>;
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
  /** Nomor yang sedang tertaut (`62…@s.whatsapp.net`), bila tersambung. */
  linkedJid(sessionId: string): string | undefined;
  lastInboundAt(sessionId: string): Date | undefined;
  /** ID untuk pesan keluar; pemanggil mencatatnya ke DB SEBELUM `send`. */
  newMessageId(sessionId: string): string;
  send(sessionId: string, jid: string, content: OutgoingContent, opts?: SendOptions): Promise<string>;
  downloadMedia(sessionId: string, raw: unknown): Promise<Buffer>;
  markRead(sessionId: string, raw: unknown[]): Promise<void>;
  setTyping(sessionId: string, jid: string, typing: boolean): Promise<void>;
  listGroups(sessionId: string): Promise<{ id: string; subject: string }[]>;
  resolveLidForPhone(sessionId: string, phoneJid: string): Promise<string | null>;
  resolvePhoneForLid(sessionId: string, lid: string): Promise<string | null>;
}
