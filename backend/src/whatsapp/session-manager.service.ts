import { ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { BufferJSON, type proto } from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import { AuditService } from '../common/audit.service';
import { EncryptionService } from '../crypto/encryption.service';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { BaileysGateway } from './baileys.gateway';
import { PrismaAuthRowStore } from './prisma-auth-row-store';
import type { IncomingMessage, SessionStatus, WhatsAppGateway } from './whatsapp-gateway.interface';

export interface IncomingHandlers {
  onMessage(msg: IncomingMessage): Promise<void>;
  onAck(sessionId: string, waMessageId: string, ack: number): Promise<void>;
}

/**
 * Manajer sesi (PRD keputusan teknis 2): satu soket per kanal, dinyalakan
 * saat aplikasi hidup bila kredensialnya ada; status ke DB dan SSE.
 */
@Injectable()
export class SessionManager implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(SessionManager.name);
  readonly gateway: WhatsAppGateway;
  private handlers?: IncomingHandlers;
  private readonly lastQr = new Map<string, { qr: string; at: Date }>();
  private readonly silenceWarned = new Set<string>();
  private silenceTimer?: NodeJS.Timeout;
  private groupCache = new Map<string, { at: number; groups: { id: string; subject: string }[] }>();

  constructor(
    private readonly db: PrismaService,
    private readonly enc: EncryptionService,
    private readonly events: EventsService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {
    this.gateway = new BaileysGateway({
      store: new PrismaAuthRowStore(db),
      enc,
      logLevel: process.env.BAILEYS_LOG_LEVEL ?? 'warn',
      getStoredMessage: (sessionId, key) => this.getStoredMessage(sessionId, key),
      events: {
        onStatus: (s, status, detail) => this.onStatus(s, status, detail),
        onQr: (s, qr) => {
          this.lastQr.set(s, { qr, at: new Date() });
          this.events.emit({ type: 'session.qr', sessionId: s, qr });
          if (process.stdout.isTTY) {
            this.log.log(`QR untuk sesi ${s} (juga tampil di dashboard):`);
            qrcode.generate(qr, { small: true });
          }
        },
        onPairingCode: (s, code) => {
          this.events.emit({ type: 'session.pairing_code', sessionId: s, code });
          this.log.log(`Kode pairing sesi ${s}: ${code}`);
        },
        onMessage: (m) => this.handlers?.onMessage(m),
        onAck: (s, id, ack) => this.handlers?.onAck(s, id, ack),
      },
    });
  }

  setHandlers(h: IncomingHandlers) {
    this.handlers = h;
  }

  async onApplicationBootstrap() {
    // FR-A5: sambung ulang otomatis sesi yang sudah tertaut, tanpa scan ulang.
    const sessions = await this.db.waSession.findMany({ where: { enabled: true } });
    for (const s of sessions) {
      const creds = await this.db.waAuthCreds.findUnique({ where: { sessionId: s.id }, select: { sessionId: true } });
      if (creds) {
        this.log.log(`Menyambung sesi ${s.id}`);
        await this.gateway.start(s.id).catch((e: Error) => this.log.error(`sesi ${s.id} gagal start: ${e.message}`));
      } else {
        await this.db.waSession.update({ where: { id: s.id }, data: { status: 'idle', statusDetail: 'belum ditautkan' } });
      }
    }
    this.silenceTimer = setInterval(() => void this.checkSilence(), 60_000);
    this.silenceTimer.unref();
  }

  async onModuleDestroy() {
    if (this.silenceTimer) clearInterval(this.silenceTimer);
    const sessions = await this.db.waSession.findMany({ select: { id: true } });
    await Promise.all(sessions.map((s) => this.gateway.stop(s.id).catch(() => undefined)));
  }

  private async onStatus(sessionId: string, status: SessionStatus, detail?: string) {
    this.log.log(`[${sessionId}] status=${status}${detail ? ` (${detail})` : ''}`);
    if (status !== 'waiting_qr') this.lastQr.delete(sessionId);
    const linked = this.gateway.linkedJid(sessionId);
    await this.db.waSession
      .update({
        where: { id: sessionId },
        data: {
          status,
          statusDetail: detail ?? null,
          ...(status === 'connected' ? { lastSeenAt: new Date(), linkedNumber: linked ?? null } : {}),
          ...(status === 'logged_out' ? { linkedNumber: null } : {}),
        },
      })
      .catch((e: Error) => this.log.error(`gagal simpan status ${sessionId}: ${e.message}`));
    this.events.emit({ type: 'session.status', sessionId, status, detail });
    if (status === 'connected') this.silenceWarned.delete(sessionId);
    if (status === 'logged_out' || status === 'failed') {
      // FR-A4: peringatan di dashboard bila sesi terputus permanen.
      this.events.emit({ type: 'alert', level: 'error', code: `session.${status}`, sessionId, detail });
      await this.audit.record('system', `session.${status}`, { sessionId, detail });
    }
  }

  /** PRD 1c: tersambung tetapi tidak ada pesan masuk terlalu lama. */
  private async checkSilence() {
    const limitMin = this.settings.num('session.silence_warn_min');
    const sessions = await this.db.waSession.findMany({ where: { enabled: true }, select: { id: true } });
    for (const { id } of sessions) {
      const last = this.gateway.lastInboundAt(id);
      if (this.gateway.status(id) !== 'connected' || !last) continue;
      const minutes = Math.floor((Date.now() - last.getTime()) / 60_000);
      if (minutes >= limitMin && !this.silenceWarned.has(id)) {
        this.silenceWarned.add(id);
        this.events.emit({ type: 'alert', level: 'warning', code: 'session.silent', sessionId: id, detail: { minutes } });
        this.log.warn(`sesi ${id} sunyi ${minutes} menit`);
      } else if (minutes < limitMin) {
        this.silenceWarned.delete(id);
      }
    }
  }

  private async getStoredMessage(_sessionId: string, key: proto.IMessageKey): Promise<proto.IMessage | undefined> {
    if (!key.id) return undefined;
    const row = await this.db.message.findUnique({ where: { waMessageId: key.id }, select: { raw: true } });
    if (!row?.raw) return undefined;
    const raw = JSON.parse(JSON.stringify(row.raw), BufferJSON.reviver) as { message?: proto.IMessage };
    return raw.message ?? undefined;
  }

  private async ensure(sessionId: string) {
    const s = await this.db.waSession.findUnique({ where: { id: sessionId } });
    if (!s) throw new NotFoundException(`Sesi ${sessionId} tidak ada`);
    return s;
  }

  status(sessionId: string): SessionStatus {
    return this.gateway.status(sessionId);
  }

  latestQr(sessionId: string) {
    return this.lastQr.get(sessionId) ?? null;
  }

  /** FR-A1/FR-A6: tautkan (atau ganti) nomor lewat QR atau kode pairing. */
  async link(sessionId: string, pairingPhone?: string) {
    await this.ensure(sessionId);
    await this.gateway.stop(sessionId);
    await this.db.waSession.update({ where: { id: sessionId }, data: { enabled: true } });
    await this.gateway.start(sessionId, { pairingPhone });
  }

  async restart(sessionId: string) {
    await this.ensure(sessionId);
    await this.gateway.stop(sessionId);
    await this.gateway.start(sessionId);
  }

  /** Putus nomor dan hapus kredensial; riwayat, daftar izin, dan persona tetap (FR-A6). */
  async logout(sessionId: string, actor: string) {
    await this.ensure(sessionId);
    if (this.gateway.status(sessionId) === 'idle') {
      await new PrismaAuthRowStore(this.db).clear(sessionId);
      await this.onStatus(sessionId, 'logged_out', 'logout dari dashboard');
    } else {
      await this.gateway.logout(sessionId);
    }
    await this.audit.record(actor, 'session.logout', { sessionId });
  }

  /** Tambah kanal baru (mis. "SMK"). Belum ditautkan; QR diminta lewat `link`. */
  async create(id: string, name: string, actor: string) {
    if (await this.db.waSession.findUnique({ where: { id } })) throw new ConflictException(`Sesi ${id} sudah ada`);
    const persona = await this.db.persona.findFirst({ where: { isDefault: true } });
    const s = await this.db.waSession.create({
      data: { id, name, status: 'idle', statusDetail: 'belum ditautkan', enabled: true, personaId: persona?.id ?? null },
    });
    await this.audit.record(actor, 'session.created', { sessionId: id, name });
    return s;
  }

  /**
   * Hapus sesi permanen (FR-A3): logout, hapus kredensial, lalu hapus baris sesi beserta
   * kontak, chat, dan pesannya (cascade). File media di disk tidak ikut dihapus.
   */
  async remove(sessionId: string, actor: string) {
    await this.ensure(sessionId);
    if (this.gateway.status(sessionId) !== 'idle') {
      await this.gateway.logout(sessionId).catch((e: Error) => this.log.warn(`logout ${sessionId} gagal: ${e.message}`));
    }
    await this.gateway.stop(sessionId).catch(() => undefined);
    await new PrismaAuthRowStore(this.db).clear(sessionId);
    this.lastQr.delete(sessionId);
    const counts = await this.db.$transaction(async (tx) => {
      const chats = await tx.chat.count({ where: { sessionId } });
      const messages = await tx.message.count({ where: { chat: { sessionId } } });
      await tx.waSession.delete({ where: { id: sessionId } });
      return { chats, messages };
    });
    await this.audit.record(actor, 'session.deleted', { sessionId, ...counts });
    this.events.emit({ type: 'session.status', sessionId, status: 'deleted' });
    return counts;
  }

  /** Nonaktifkan: logout dan tidak disambungkan saat server restart; data tetap. */
  async disable(sessionId: string, actor: string) {
    await this.logout(sessionId, actor);
    await this.db.waSession.update({ where: { id: sessionId }, data: { enabled: false, status: 'idle' } });
    await this.audit.record(actor, 'session.disabled', { sessionId });
  }

  async listGroups(sessionId: string, force = false) {
    const cached = this.groupCache.get(sessionId);
    if (!force && cached && Date.now() - cached.at < 10 * 60_000) return cached.groups;
    const groups = await this.gateway.listGroups(sessionId);
    this.groupCache.set(sessionId, { at: Date.now(), groups });
    return groups;
  }

  async groupSubject(sessionId: string, jid: string): Promise<string | undefined> {
    try {
      return (await this.listGroups(sessionId)).find((g) => g.id === jid)?.subject;
    } catch {
      return undefined;
    }
  }
}
