/**
 * Tes integrasi alur pesan Fase 1 ke Postgres sungguhan (DATABASE_URL dari .env):
 * ingest -> aturan balas -> agent -> outbox, dengan gateway WhatsApp dan model palsu.
 * Memakai sesi acak `TEST-…` dan membersihkannya sendiri. Butuh seed (npm run seed).
 */
import { config } from 'dotenv';
import { proto } from '@whiskeysockets/baileys';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentService } from '../src/agent/agent.service';
import type { LlmProvider, LlmRequest } from '../src/agent/llm-provider';
import { AuditService } from '../src/common/audit.service';
import { CostsService } from '../src/costs/costs.service';
import { EncryptionService } from '../src/crypto/encryption.service';
import { EventsService } from '../src/events/events.service';
import { IngestService } from '../src/ingest/ingest.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ActionsService } from '../src/school/actions.service';
import { SchoolService } from '../src/school/school.service';
import { ToolsService } from '../src/school/tools.service';
import { SettingsService } from '../src/settings/settings.service';
import { OutboxService } from '../src/whatsapp/outbox.service';
import type { SessionManager } from '../src/whatsapp/session-manager.service';
import type { IncomingMessage, OutgoingContent } from '../src/whatsapp/whatsapp-gateway.interface';

config({ path: `${__dirname}/../../.env`, quiet: true });
const run = process.env.DATABASE_URL && process.env.ENCRYPTION_KEY ? describe : describe.skip;

class TestSettings extends SettingsService {
  overrides: Record<string, unknown> = {};
  override get<T>(key: string): T {
    return (key in this.overrides ? this.overrides[key] : super.get<T>(key)) as T;
  }
}

const BOT = '6280000000001@s.whatsapp.net';
const PHONE = '6281111111111';
const LID = `${randomBytes(6).readUIntBE(0, 6)}@lid`;
const GROUP = `1203630${randomBytes(4).readUInt32BE(0)}@g.us`;

run('Alur balas Fase 1 (Postgres)', () => {
  const db = new PrismaService();
  const sid = `TEST-${randomBytes(4).toString('hex')}`;
  const enc = new EncryptionService();
  const settings = new TestSettings(db, enc);
  const events = new EventsService();
  const audit = new AuditService(db);
  const sent: { jid: string; content: OutgoingContent; messageId?: string }[] = [];
  const llmCalls: LlmRequest[] = [];
  let llmMode: 'ok' | 'error' = 'ok';
  let status = 'connected';
  let mediaDir = '';
  let seq = 0;

  const gateway = {
    newMessageId: () => `OUT${++seq}${randomBytes(3).toString('hex')}`,
    linkedJid: () => BOT,
    send: async (_s: string, jid: string, content: OutgoingContent, opts?: { messageId?: string }) => {
      sent.push({ jid, content, messageId: opts?.messageId });
      return opts?.messageId ?? 'x';
    },
    markRead: async () => undefined,
    setTyping: async () => undefined,
    downloadMedia: async (_s: string, raw: unknown) => Buffer.from(JSON.stringify((raw as { key: { id: string } }).key.id)),
    resolvePhoneForLid: async () => null,
    lastInboundAt: () => undefined,
  };
  const sessions = {
    gateway,
    status: () => status,
    groupSubject: async () => 'Grup Uji',
    setHandlers: () => undefined,
  } as unknown as SessionManager;
  const llm: LlmProvider = {
    complete: async (req) => {
      llmCalls.push(req);
      if (llmMode === 'error') throw new Error('overloaded');
      return { text: 'Halo, ada yang bisa dibantu?', model: req.model, stopReason: 'end_turn', usage: { inputTokens: 1000, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 } };
    },
  };
  const outbox = new OutboxService(db, sessions, events);
  const costs = new CostsService(db, settings, events, audit);
  const school = new SchoolService(db, new EncryptionService(), settings);
  const actions = new ActionsService(db, settings, school, outbox, events, audit);
  const agent = new AgentService(db, settings, sessions, outbox, costs, events, audit, new ToolsService(settings, school, actions, audit), llm);
  const ingest = new IngestService(db, sessions, settings, events, agent, actions);
  const enqueued: number[] = [];
  jest.spyOn(agent, 'enqueue').mockImplementation((id: number) => void enqueued.push(id));

  const incoming = (over: Partial<IncomingMessage> = {}): IncomingMessage => {
    const id = over.waMessageId ?? `IN${++seq}${randomBytes(3).toString('hex')}`;
    const message = (over.raw as { message?: proto.IMessage } | undefined)?.message ?? { conversation: over.text ?? 'halo' };
    return {
      sessionId: sid,
      waMessageId: id,
      chatJid: LID,
      chatJidAlt: `${PHONE}@s.whatsapp.net`,
      fromMe: false,
      senderType: 'contact',
      text: 'halo',
      mentionsBot: false,
      receiverJid: BOT,
      timestamp: new Date(),
      ...over,
      raw: { key: { id, remoteJid: over.chatJid ?? LID, fromMe: over.fromMe ?? false }, message },
    };
  };
  const chatOf = (jid = LID) => db.chat.findUniqueOrThrow({ where: { sessionId_remoteJid: { sessionId: sid, remoteJid: jid } } });
  const messagesOf = async (jid = LID) => db.message.findMany({ where: { chatId: (await chatOf(jid)).id }, orderBy: { id: 'asc' } });

  beforeAll(async () => {
    await settings.reload();
    mediaDir = await mkdtemp(join(tmpdir(), 'wagw-media-'));
    settings.overrides = { 'send.delay_min_ms': 0, 'send.delay_max_ms': 0, 'media.dir': mediaDir, 'budget.daily_usd': 1000, 'budget.monthly_usd': 1000 };
    await db.waSession.create({ data: { id: sid, name: 'Uji' } });
    // Admin memasukkan nomor (08xx) ke daftar izin sebelum kontak pernah mengirim pesan (FR-B2).
    await db.contact.create({ data: { sessionId: sid, phoneJid: `${PHONE}@s.whatsapp.net`, allowlisted: true } });
  });

  afterAll(async () => {
    await db.llmCallLog.deleteMany({ where: { sessionId: sid } });
    await db.mediaOrphan.deleteMany({ where: { sessionId: sid } });
    await db.waSession.delete({ where: { id: sid } });
    await rm(mediaDir, { recursive: true, force: true });
    await db.$disconnect();
  });

  beforeEach(() => {
    sent.length = 0;
    llmCalls.length = 0;
    enqueued.length = 0;
    llmMode = 'ok';
    status = 'connected';
  });

  it('kontak di daftar izin dibalas AI dengan tanda tangan; tercatat ai + biaya', async () => {
    await ingest.handle(incoming({ text: 'halo bot' }));
    const chat = await chatOf();
    expect(enqueued).toEqual([chat.id]);
    // Kontak LID dicocokkan ke nomor di daftar izin lewat remoteJidAlt.
    const contact = await db.contact.findUniqueOrThrow({ where: { sessionId_phoneJid: { sessionId: sid, phoneJid: `${PHONE}@s.whatsapp.net` } } });
    expect(contact.lid).toBe(LID);
    expect(chat.contactId).toBe(contact.id);

    await agent.process(chat.id);
    expect(llmCalls).toHaveLength(1);
    expect(llmCalls[0].system.startsWith('Aturan keamanan dasar')).toBe(true);
    expect(llmCalls[0].system).toContain('Akira');
    expect(llmCalls[0].messages).toEqual([{ role: 'user', content: 'halo bot' }]);
    expect(sent).toHaveLength(1);
    expect(sent[0].jid).toBe(LID); // kunci chat = remoteJid persis
    expect(sent[0].content.text).toBe('Halo, ada yang bisa dibantu?\n\n-Akira');

    const msgs = await messagesOf();
    const ai = msgs[msgs.length - 1];
    expect(ai.senderType).toBe('ai');
    expect(ai.personaName).toBe('Akira');
    expect(ai.waMessageId).toBe(sent[0].messageId);
    const log = await db.llmCallLog.findFirstOrThrow({ where: { messageId: ai.id } });
    expect(Number(log.costUsd)).toBeCloseTo((1000 * 0.1 + 20 * 0.5) / 1e6, 8);
  });

  it('duplikat dan gema kiriman backend tidak membuat baris baru', async () => {
    const before = (await messagesOf()).length;
    const last = (await messagesOf()).at(-1)!;
    // Gema pesan AI kita sendiri lewat messages.upsert (memori gateway kosong, misalnya setelah restart).
    await ingest.handle(incoming({ waMessageId: last.waMessageId, fromMe: true, senderType: 'human_phone', text: last.text! }));
    const first = (await messagesOf())[0];
    await ingest.handle(incoming({ waMessageId: first.waMessageId }));
    expect((await messagesOf()).length).toBe(before);
    // Gema tidak menjeda AI.
    expect((await chatOf()).aiPausedUntil).toBeNull();
  });

  it('balasan dari HP menjeda AI; pesan berikut tidak dibalas', async () => {
    await ingest.handle(incoming({ fromMe: true, senderType: 'human_phone', text: 'saya yang jawab' }));
    const chat = await chatOf();
    expect((await messagesOf()).at(-1)!.senderType).toBe('human_phone');
    expect(chat.aiPausedUntil!.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    expect(enqueued).toEqual([]);

    await ingest.handle(incoming({ text: 'oke pak' }));
    await agent.process(chat.id);
    expect(llmCalls).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it('setelah jeda dibuka, AI membaca riwayat termasuk balasan manusia', async () => {
    const chat = await chatOf();
    await db.chat.update({ where: { id: chat.id }, data: { aiPausedUntil: null } });
    await ingest.handle(incoming({ text: 'masih ada pertanyaan' }));
    await agent.process(chat.id);
    expect(llmCalls).toHaveLength(1);
    const assistant = llmCalls[0].messages.filter((m) => m.role === 'assistant').map((m) => m.content).join('\n');
    expect(assistant).toContain('[Dibalas admin] saya yang jawab');
    expect(assistant).not.toContain('-Akira');
    expect(llmCalls[0].messages.at(-1)).toEqual({ role: 'user', content: 'oke pak\n\nmasih ada pertanyaan' });
  });

  it('nomor di luar daftar izin hanya masuk inbox', async () => {
    const other = `${randomBytes(6).readUIntBE(0, 6)}@lid`;
    await ingest.handle(incoming({ chatJid: other, chatJidAlt: '6289999999999@s.whatsapp.net', text: 'halo' }));
    await agent.process((await chatOf(other)).id);
    expect(llmCalls).toHaveLength(0);
    expect(sent).toHaveLength(0);
    expect(await messagesOf(other)).toHaveLength(1);
  });

  it('grup terdaftar: tanpa mention diam, dengan mention dibalas', async () => {
    const g = { chatJid: GROUP, chatJidAlt: undefined, participant: '999@lid', participantAlt: '6287777777777@s.whatsapp.net' };
    await ingest.handle(incoming({ ...g, text: 'halo semua' }));
    const chat = await chatOf(GROUP);
    expect(chat.type).toBe('group');
    expect(chat.title).toBe('Grup Uji');
    await db.chat.update({ where: { id: chat.id }, data: { allowlisted: true } });
    await agent.process(chat.id);
    expect(sent).toHaveLength(0);

    await ingest.handle(incoming({ ...g, text: '@bot jam berapa?', mentionsBot: true }));
    await agent.process(chat.id);
    expect(sent).toHaveLength(1);
    expect(llmCalls[0].messages.at(-1)!.content).toContain('[6287777777777] @bot jam berapa?');

    // Membalas pesan AI tanpa mention: dijawab. Membalas pesan anggota lain: diam.
    const rows = await messagesOf(GROUP);
    const ai = rows.find((m) => m.senderType === 'ai')!;
    const member = rows.find((m) => m.senderType === 'contact')!;
    await ingest.handle(incoming({ ...g, text: 'bukan untuk bot', replyToWaId: member.waMessageId }));
    await agent.process(chat.id);
    expect(sent).toHaveLength(1);
    await ingest.handle(incoming({ ...g, text: 'kalau besok?', replyToWaId: ai.waMessageId }));
    await agent.process(chat.id);
    expect(sent).toHaveLength(2);
  });

  it('foto HD: anak tiba dulu, lalu induk; satu gelembung, AI dipicu sekali', async () => {
    const parentId = `SD${randomBytes(4).toString('hex')}`;
    const A = proto.MessageAssociation.AssociationType;
    const childMsg: proto.IMessage = {
      messageContextInfo: { messageAssociation: { associationType: A.HD_IMAGE_DUAL_UPLOAD, parentMessageKey: { id: parentId } } },
      associatedChildMessage: { message: { imageMessage: { mimetype: 'image/jpeg' } } },
    };
    const before = (await messagesOf()).length;
    await ingest.handle(incoming({ text: undefined, media: { kind: 'image', mime: 'image/jpeg' }, raw: { message: childMsg } }));
    expect((await messagesOf()).length).toBe(before);
    expect(enqueued).toEqual([]);

    await ingest.handle(
      incoming({ waMessageId: parentId, text: undefined, media: { kind: 'image', mime: 'image/jpeg' }, raw: { message: { imageMessage: { mimetype: 'image/jpeg' } } } }),
    );
    const msgs = await messagesOf();
    expect(msgs.length).toBe(before + 1);
    const media = await db.media.findUniqueOrThrow({ where: { messageId: msgs.at(-1)!.id } });
    expect(media.sha256).toBeTruthy();
    expect(media.sha256Hd).toBeTruthy();
    expect(media.sha256Hd).not.toBe(media.sha256);
    expect(enqueued).toHaveLength(1);
    expect(await db.mediaOrphan.count({ where: { sessionId: sid } })).toBe(0);
  });

  it('kata kunci eskalasi menandai butuh manusia tanpa balasan', async () => {
    const chat = await chatOf();
    await ingest.handle(incoming({ text: 'saya mau bicara dengan admin' }));
    await agent.process(chat.id);
    expect(sent).toHaveLength(0);
    const c = await chatOf();
    expect(c.needsHuman).toBe(true);
    expect(c.needsHumanReason).toBe('escalation:bicara dengan admin');
  });

  it('setelah "Aktifkan AI", pesan eskalasi lama tidak memicu eskalasi lagi', async () => {
    const chat = await chatOf();
    await agent.resume(chat.id);
    await ingest.handle(incoming({ text: 'jadwal ujian kapan?' }));
    await agent.process(chat.id);
    expect((await chatOf()).needsHuman).toBe(false);
    expect(sent).toHaveLength(1);
    // Pesan lama tetap terbaca sebagai riwayat, yang dibalas hanya pesan baru.
    expect(llmCalls[0].messages.at(-1)!.content).toContain('saya mau bicara dengan admin');
    expect(String(llmCalls[0].messages.at(-1)!.content).endsWith('jadwal ujian kapan?')).toBe(true);
  });

  it('model gagal: tanpa balasan pengganti, chat butuh manusia, error tercatat', async () => {
    llmMode = 'error';
    const chat = await chatOf();
    await ingest.handle(incoming({ text: 'tolong' }));
    await agent.process(chat.id);
    expect(sent).toHaveLength(0);
    expect((await chatOf()).needsHumanReason).toBe('llm_error');
    expect(await db.llmCallLog.count({ where: { sessionId: sid, status: 'error' } })).toBe(1);
    await agent.resume(chat.id);
  });

  it('anggaran habis: AI berhenti, chat butuh manusia', async () => {
    settings.overrides['budget.daily_usd'] = 0;
    const chat = await chatOf();
    await ingest.handle(incoming({ text: 'halo lagi' }));
    await agent.process(chat.id);
    expect(llmCalls).toHaveLength(0);
    expect((await chatOf()).needsHumanReason).toBe('budget_exceeded');
    settings.overrides['budget.daily_usd'] = 1000;
    await agent.resume(chat.id);
  });

  it('balasan manual dari web tercatat human_web dan menjeda AI', async () => {
    const chat = await chatOf();
    await db.chat.update({ where: { id: chat.id }, data: { aiPausedUntil: null, needsHuman: false } });
    const row = await outbox.sendText({ chatId: chat.id, text: 'dari dashboard', senderType: 'human_web' });
    await ingest.applyHumanPause(chat.id, 'human_web');
    expect(row.senderType).toBe('human_web');
    expect((await chatOf()).aiPausedUntil).not.toBeNull();
    // Gema upsert untuk pesan web tidak menjadi human_phone.
    await ingest.handle(incoming({ waMessageId: row.waMessageId, fromMe: true, senderType: 'human_phone', text: 'dari dashboard' }));
    expect((await messagesOf()).filter((m) => m.waMessageId === row.waMessageId)).toHaveLength(1);
  });

  it('sesi terputus: AI diam', async () => {
    status = 'disconnected';
    const chat = await chatOf();
    await db.chat.update({ where: { id: chat.id }, data: { aiPausedUntil: null } });
    await ingest.handle(incoming({ text: 'halo?' }));
    await agent.process(chat.id);
    expect(llmCalls).toHaveLength(0);
  });
});
