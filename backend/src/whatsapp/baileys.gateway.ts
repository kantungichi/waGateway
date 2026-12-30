import {
  DEFAULT_CONNECTION_CONFIG,
  defaultReconnectPolicy,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestWaWebVersion,
  generateMessageIDV2,
  getContentType,
  jidNormalizedUser,
  makeWASocket,
  normalizeMessageContent,
  type proto,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import type { EncryptionService } from '../crypto/encryption.service';
import { type AuthRowStore, usePostgresAuthState } from './postgres-auth-state';
import { classifySender } from './sender-type';
import type {
  GatewayEvents,
  IncomingMessage,
  MediaKind,
  OutgoingContent,
  SendOptions,
  SessionStatus,
  WhatsAppGateway,
} from './whatsapp-gateway.interface';

const MEDIA_TYPES: Partial<Record<keyof proto.IMessage, MediaKind>> = {
  imageMessage: 'image',
  documentMessage: 'document',
  documentWithCaptionMessage: 'document',
  audioMessage: 'audio',
  videoMessage: 'video',
  stickerMessage: 'sticker',
};

/**
 * Pesan sistem WhatsApp (sinkronisasi kunci, history sync, dsb.) yang datang
 * sebagai fromMe; tanpa filter ini mereka salah tercatat sebagai `human_phone`.
 * `albumMessage` hanya pembungkus kosong; foto dan videonya tiba sebagai pesan sendiri.
 */
const SYSTEM_TYPES = new Set<string>(['protocolMessage', 'senderKeyDistributionMessage', 'messageContextInfo', 'albumMessage']);

export function isUserContent(m: Pick<WAMessage, 'message'>): boolean {
  const type = getContentType(normalizeMessageContent(m.message) ?? undefined);
  return !!type && !SYSTEM_TYPES.has(type);
}

interface SessionHandle {
  sock: WASocket;
  status: SessionStatus;
  /** ID pesan yang dikirim backend; pesan fromMe lain berarti dari HP (PRD § D). */
  sentIds: Set<string>;
  clearAuth: () => Promise<void>;
  pairingRequested: boolean;
  lastInboundAt?: Date;
}

export interface BaileysGatewayOptions {
  store: AuthRowStore;
  enc: EncryptionService;
  events: GatewayEvents;
  /** getMessage untuk pengiriman ulang (keputusan teknis 4): dibaca dari DB. */
  getStoredMessage: (sessionId: string, key: WAMessageKey) => Promise<proto.IMessage | undefined>;
  /** Cek ID kiriman backend yang sudah tersimpan (bertahan setelah restart). */
  isSentByBackend?: (sessionId: string, waMessageId: string) => boolean;
  logLevel?: string;
}

export class BaileysGateway implements WhatsAppGateway {
  private readonly sessions = new Map<string, SessionHandle>();
  private readonly logger;

  constructor(private readonly opts: BaileysGatewayOptions) {
    this.logger = pino({ level: opts.logLevel ?? 'warn' });
  }

  async start(sessionId: string, startOpts: { pairingPhone?: string } = {}): Promise<void> {
    if (this.sessions.has(sessionId)) return;
    const { state, saveCreds, clear } = await usePostgresAuthState(sessionId, this.opts.store, this.opts.enc);

    // Keputusan teknis 1a: fetchLatestWaWebVersion, BUKAN fetchLatestBaileysVersion (isu #2943).
    const latest = await fetchLatestWaWebVersion().catch(() => undefined);
    const version = latest?.version ?? DEFAULT_CONNECTION_CONFIG.version;
    this.logger.info({ version, isLatest: latest?.isLatest }, 'versi WA Web');

    const sock = makeWASocket({
      version,
      auth: state,
      logger: this.logger.child({ session: sessionId }),
      syncFullHistory: false, // 1b: cegah 428 sebelum QR (isu #2961)
      markOnlineOnConnect: false, // 6: notifikasi tetap muncul di HP
      autoConnect: false,
      reconnect: defaultReconnectPolicy,
      getMessage: (key) => this.opts.getStoredMessage(sessionId, key),
    });

    const handle: SessionHandle = { sock, status: 'connecting', sentIds: new Set(), clearAuth: clear, pairingRequested: false };
    this.sessions.set(sessionId, handle);

    sock.ev.on('creds.update', () => void saveCreds());

    sock.ev.on('connection.update', async (u) => {
      if (u.qr) {
        if (startOpts.pairingPhone && !state.creds.registered) {
          if (!handle.pairingRequested) {
            handle.pairingRequested = true;
            const code = await sock.requestPairingCode(startOpts.pairingPhone.replace(/\D/g, ''));
            this.opts.events.onPairingCode?.(sessionId, code);
          }
        } else {
          this.opts.events.onQr?.(sessionId, u.qr);
        }
        this.setStatus(sessionId, 'waiting_qr');
      }
      if (u.connection === 'open') {
        // Dasar hitung "sesi sunyi": sejak tersambung, bila belum ada pesan masuk.
        handle.lastInboundAt ??= new Date();
        this.setStatus(sessionId, 'connected', sock.user?.id);
      }
      if (u.connection === 'close') {
        const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        if (code === DisconnectReason.loggedOut) {
          // Logout dari HP: berhenti menyambung, hapus kredensial; pesan tetap ada.
          await clear();
          this.sessions.delete(sessionId);
          this.setStatus(sessionId, 'logged_out', `kode ${code}`);
        } else {
          this.setStatus(sessionId, 'disconnected', `kode ${code ?? '-'}`);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const m of messages) {
        if (!m.key?.id || !m.message || !isUserContent(m)) continue;
        const parsed = this.parse(sessionId, handle, m);
        // Notify = pesan baru; append = riwayat/sinkronisasi offline. Keduanya disimpan.
        if (!parsed.fromMe && type === 'notify') handle.lastInboundAt = new Date();
        this.logger.debug({ type, id: m.key.id }, 'messages.upsert');
        await this.opts.events.onMessage?.(parsed);
      }
    });

    sock.ev.on('messages.update', async (updates) => {
      for (const { key, update } of updates) {
        if (key.id && typeof update.status === 'number') await this.opts.events.onAck?.(sessionId, key.id, update.status);
      }
    });

    sock.ev.on('lid-mapping.update', (m) => this.logger.info({ ...m }, 'lid-mapping.update'));

    // connect() baru selesai saat koneksi terbuka (setelah QR dipindai), jadi
    // tidak ditunggu; statusnya diikuti lewat connection.update.
    sock.connect().catch((err: Error) => {
      if (this.sessions.get(sessionId) === handle) this.setStatus(sessionId, 'failed', err.message);
    });
  }

  private parse(sessionId: string, handle: SessionHandle, m: WAMessage): IncomingMessage {
    const content = normalizeMessageContent(m.message);
    const type = getContentType(content ?? undefined);
    const inner = type ? (content?.[type] as Record<string, unknown> | undefined) : undefined;
    const text =
      content?.conversation ??
      content?.extendedTextMessage?.text ??
      (inner?.caption as string | undefined) ??
      undefined;
    const ctx = (inner?.contextInfo ?? undefined) as proto.IContextInfo | undefined;
    const me = handle.sock.user;
    const myIds = [me?.id, me?.lid].filter(Boolean).map((j) => j!.replace(/:\d+@/, '@'));
    const mentionsBot = (ctx?.mentionedJid ?? []).some((j) => myIds.includes(j));
    const mediaKind = type ? MEDIA_TYPES[type] : undefined;
    const key = m.key as WAMessageKey & { remoteJidAlt?: string; participantAlt?: string };

    return {
      sessionId,
      waMessageId: key.id!,
      chatJid: key.remoteJid!,
      chatJidAlt: key.remoteJidAlt ?? undefined,
      participant: key.participant ?? undefined,
      participantAlt: key.participantAlt ?? undefined,
      fromMe: !!key.fromMe,
      senderType: classifySender(
        key,
        (id) => handle.sentIds.has(id) || !!this.opts.isSentByBackend?.(sessionId, id),
      ),
      messageType: type,
      text: text ?? undefined,
      mentionsBot,
      receiverJid: me?.id ? jidNormalizedUser(me.id) : undefined,
      pushName: m.pushName ?? undefined,
      replyToWaId: ctx?.stanzaId ?? undefined,
      timestamp: m.messageTimestamp ? new Date(Number(m.messageTimestamp) * 1000) : undefined,
      media: mediaKind
        ? { kind: mediaKind, mime: inner?.mimetype as string | undefined, fileName: inner?.fileName as string | undefined }
        : undefined,
      raw: m,
    };
  }

  private setStatus(sessionId: string, status: SessionStatus, detail?: string) {
    const h = this.sessions.get(sessionId);
    if (h) h.status = status;
    this.opts.events.onStatus?.(sessionId, status, detail);
  }

  private get(sessionId: string): SessionHandle {
    const h = this.sessions.get(sessionId);
    if (!h) throw new Error(`Sesi ${sessionId} tidak aktif`);
    return h;
  }

  status(sessionId: string): SessionStatus {
    return this.sessions.get(sessionId)?.status ?? 'idle';
  }

  lastInboundAt(sessionId: string): Date | undefined {
    return this.sessions.get(sessionId)?.lastInboundAt;
  }

  linkedJid(sessionId: string): string | undefined {
    const id = this.sessions.get(sessionId)?.sock.user?.id;
    return id ? jidNormalizedUser(id) : undefined;
  }

  newMessageId(sessionId: string): string {
    return generateMessageIDV2(this.get(sessionId).sock.user?.id);
  }

  async stop(sessionId: string) {
    const h = this.sessions.get(sessionId);
    if (!h) return;
    this.sessions.delete(sessionId);
    await h.sock.disconnect().catch(() => undefined);
  }

  async logout(sessionId: string) {
    const h = this.get(sessionId);
    this.sessions.delete(sessionId);
    await h.sock.logout().catch(() => undefined);
    await h.clearAuth();
    this.setStatus(sessionId, 'logged_out', 'logout dari backend');
  }

  async send(sessionId: string, jid: string, content: OutgoingContent, opts: SendOptions = {}): Promise<string> {
    const h = this.get(sessionId);
    // ID dibuat sendiri dan dicatat SEBELUM kirim, karena event upsert untuk
    // pesan kita bisa tiba sebelum sendMessage selesai.
    const messageId = opts.messageId ?? generateMessageIDV2(h.sock.user?.id);
    h.sentIds.add(messageId);
    const payload = content.image
      ? { image: content.image.buffer, caption: content.image.caption }
      : content.document
        ? {
            document: content.document.buffer,
            mimetype: content.document.mimetype,
            fileName: content.document.fileName,
            caption: content.document.caption,
          }
        : { text: content.text ?? '' };
    const sent = await h.sock.sendMessage(jid, payload, { messageId });
    if (sent) opts.onSent?.(sent);
    return sent?.key.id ?? messageId;
  }

  async downloadMedia(sessionId: string, raw: unknown): Promise<Buffer> {
    const h = this.get(sessionId);
    return downloadMediaMessage(raw as WAMessage, 'buffer', {}, {
      logger: this.logger,
      reuploadRequest: h.sock.updateMediaMessage,
    });
  }

  async markRead(sessionId: string, raws: unknown[]) {
    const keys = raws.map((r) => (r as WAMessage).key).filter((k) => k?.id && !k.fromMe);
    if (keys.length) await this.get(sessionId).sock.readMessages(keys);
  }

  async setTyping(sessionId: string, jid: string, typing: boolean) {
    await this.get(sessionId).sock.sendPresenceUpdate(typing ? 'composing' : 'paused', jid);
  }

  async listGroups(sessionId: string) {
    const groups = await this.get(sessionId).sock.groupFetchAllParticipating();
    return Object.values(groups).map((g) => ({ id: g.id, subject: g.subject }));
  }

  async resolveLidForPhone(sessionId: string, phoneJid: string) {
    return this.get(sessionId).sock.signalRepository.lidMapping.getLIDForPN(phoneJid);
  }

  async resolvePhoneForLid(sessionId: string, lid: string) {
    return this.get(sessionId).sock.signalRepository.lidMapping.getPNForLID(lid);
  }
}
