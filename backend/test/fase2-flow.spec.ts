/**
 * Tes integrasi Fase 2 ke Postgres sungguhan, dengan gateway WhatsApp dan model palsu,
 * termasuk HTTP controller sungguhan (tanpa login). Memakai sesi acak dan membersihkannya sendiri. Butuh seed.
 */
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { proto } from '@whiskeysockets/baileys';
import { config } from 'dotenv';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { PersonaController } from '../src/admin/persona.controller';
import { RulesController } from '../src/admin/rules.controller';
import { AgentService, TEST_SESSION_ID } from '../src/agent/agent.service';
import type { LlmProvider, LlmRequest } from '../src/agent/llm-provider';
import type { ContentBlock } from '../src/agent/prompt-builder';
import { AuditService } from '../src/common/audit.service';
import { CostsService } from '../src/costs/costs.service';
import { EncryptionService } from '../src/crypto/encryption.service';
import { type AppEvent, EventsService } from '../src/events/events.service';
import { InboxController } from '../src/inbox/inbox.controller';
import { MediaController } from '../src/inbox/media.controller';
import { IngestService } from '../src/ingest/ingest.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ActionsService } from '../src/school/actions.service';
import { SchoolService } from '../src/school/school.service';
import { ToolsService } from '../src/school/tools.service';
import { SettingsService } from '../src/settings/settings.service';
import { isUserContent } from '../src/whatsapp/baileys.gateway';
import { OutboxService } from '../src/whatsapp/outbox.service';
import { SessionManager } from '../src/whatsapp/session-manager.service';
import type { IncomingMessage, OutgoingContent, SendOptions } from '../src/whatsapp/whatsapp-gateway.interface';

config({ path: `${__dirname}/../../.env`, quiet: true });
const run = process.env.DATABASE_URL && process.env.ENCRYPTION_KEY ? describe : describe.skip;

class TestSettings extends SettingsService {
  overrides: Record<string, unknown> = {};
  override get<T>(key: string): T {
    return (key in this.overrides ? this.overrides[key] : super.get<T>(key)) as T;
  }
}

run('Fase 2 (Postgres + HTTP)', () => {
  const db = new PrismaService();
  const tag = randomBytes(4).toString('hex');
  const sid = `TEST2-${tag}`;
  const settings = new TestSettings(db, new EncryptionService());
  const events = new EventsService();
  const audit = new AuditService(db);
  const sent: OutgoingContent[] = [];
  const calls: LlmRequest[] = [];
  const files = new Map<string, Buffer>();
  const seen: AppEvent[] = [];
  let llmText = 'Baik.';
  let mediaDir = '';
  let seq = 0;
  let base = '';
  let app: Awaited<ReturnType<typeof NestFactory.create>>;

  const sessions = {
    gateway: {
      newMessageId: () => `OUT2${++seq}${tag}`,
      linkedJid: () => '6280000000001@s.whatsapp.net',
      send: async (_s: string, _j: string, content: OutgoingContent, o?: SendOptions) => {
        sent.push(content);
        o?.onSent?.({ key: { id: o.messageId }, message: { imageMessage: { mediaKey: 'k' } } });
        return o?.messageId ?? 'x';
      },
      markRead: async () => undefined,
      setTyping: async () => undefined,
      downloadMedia: async (_s: string, raw: unknown) => {
        const f = files.get((raw as { key: { id: string } }).key.id);
        if (!f) throw new Error('unduhan gagal');
        return f;
      },
      resolvePhoneForLid: async () => null,
    },
    status: () => 'connected',
    groupSubject: async () => 'Grup Uji',
    setHandlers: () => undefined,
  } as unknown as SessionManager;
  const llm: LlmProvider = {
    complete: async (req) => {
      calls.push(req);
      return { text: llmText, model: req.model, stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 } };
    },
  };
  const outbox = new OutboxService(db, sessions, events);
  const costs = new CostsService(db, settings, events, audit);
  const school = new SchoolService(db, new EncryptionService(), settings);
  const actions = new ActionsService(db, settings, school, outbox, events, audit);
  const agent = new AgentService(db, settings, sessions, outbox, costs, events, audit, new ToolsService(settings, school, actions, audit), llm);
  const ingest = new IngestService(db, sessions, settings, events, agent, actions);
  const queued = jest.spyOn(agent, 'enqueue').mockImplementation(() => undefined);

  let n = 0;
  /** Chat pribadi baru yang sudah di daftar izin. */
  async function newContact() {
    const user = `62811${tag.replace(/\D/g, '0').slice(0, 4)}${String(++n).padStart(4, '0')}`;
    const phoneJid = `${user}@s.whatsapp.net`;
    await db.contact.create({ data: { sessionId: sid, phoneJid, allowlisted: true } });
    const jid = `${randomBytes(6).readUIntBE(0, 6)}@lid`;
    const say = async (over: Partial<IncomingMessage> & { file?: Buffer; message?: proto.IMessage } = {}) => {
      const id = over.waMessageId ?? `IN2${++seq}${tag}`;
      const { file, message, ...rest } = over;
      if (file) files.set(id, file);
      await ingest.handle({
        sessionId: sid, waMessageId: id, chatJid: jid, chatJidAlt: phoneJid, fromMe: false, senderType: 'contact', mentionsBot: false, timestamp: new Date(), ...rest,
        raw: { key: { id, remoteJid: jid }, message: message ?? { conversation: over.text ?? '' } },
      });
      return id;
    };
    const chat = () => db.chat.findUniqueOrThrow({ where: { sessionId_remoteJid: { sessionId: sid, remoteJid: jid } } });
    const process = async () => agent.process((await chat()).id);
    return { say, chat, process, user, jid };
  }
  const photo = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: '#aa3344' } }).jpeg().toBuffer();
  const makePdf = async (pages: number) => {
    const d = await PDFDocument.create();
    for (let i = 0; i < pages; i++) d.addPage();
    return Buffer.from(await d.save());
  };
  const blocks = (i = 0) => calls[i].messages.at(-1)!.content as ContentBlock[];
  const http = async (path: string, init: RequestInit = {}) => fetch(base + path, init);
  const json = async <T = any>(path: string, method = 'GET', data?: unknown) => {
    const r = await http(path, { method, ...(data ? { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } } : {}) });
    return { status: r.status, body: (await r.json()) as T };
  };

  beforeAll(async () => {
    await settings.reload();
    mediaDir = await mkdtemp(join(tmpdir(), 'wagw-f2-'));
    settings.overrides = { 'send.delay_min_ms': 0, 'send.delay_max_ms': 0, 'media.dir': mediaDir, 'budget.daily_usd': 1000, 'budget.monthly_usd': 1000 };
    await db.waSession.create({ data: { id: sid, name: 'Uji Fase 2', enabled: false } });
    events.stream().subscribe((e) => seen.push(e));

    const value = (provide: unknown, useValue: unknown) => ({ provide: provide as never, useValue });
    @Module({
      controllers: [InboxController, MediaController, PersonaController, RulesController],
      providers: [value(PrismaService, db), value(SettingsService, settings), value(EventsService, events), value(AuditService, audit), value(SessionManager, sessions), value(OutboxService, outbox), value(AgentService, agent), value(IngestService, ingest)],
    })
    class TestModule {}
    app = await NestFactory.create(TestModule, { logger: false });
    app.use((req: { admin?: unknown }, _res: unknown, next: () => void) => {
      req.admin = { id: 1 };
      next();
    });
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    await db.$connect();
    await db.llmCallLog.deleteMany({ where: { OR: [{ sessionId: sid }, { sessionId: TEST_SESSION_ID, error: null, inputTokens: 100, outputTokens: 10 }] } });
    await db.mediaOrphan.deleteMany({ where: { sessionId: sid } });
    await db.waSession.delete({ where: { id: sid } });
    await db.persona.deleteMany({ where: { name: { contains: tag } } });
    await rm(mediaDir, { recursive: true, force: true });
    await db.$disconnect();
  });

  beforeEach(() => {
    sent.length = calls.length = seen.length = 0;
    llmText = 'Baik.';
    queued.mockClear();
    for (const k of ['media.voice_video_mode', 'context.history_n', 'context.summary_every']) delete settings.overrides[k];
  });

  describe('media dipahami AI', () => {
    it('foto dikirim ke model sebagai gambar, HD diutamakan', async () => {
      const c = await newContact();
      const id = await c.say({ media: { kind: 'image', mime: 'image/jpeg' }, text: 'ini apa?', file: await photo(100, 100), message: { imageMessage: {} } });
      await c.say({
        file: await photo(300, 300), media: { kind: 'image', mime: 'image/jpeg' },
        message: { messageContextInfo: { messageAssociation: { associationType: proto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD, parentMessageKey: { id } } }, associatedChildMessage: { message: { imageMessage: {} } } },
      });
      await c.process();
      const [img, text] = blocks();
      expect(img.type).toBe('image');
      expect((await sharp(Buffer.from((img as { data: string }).data, 'base64')).metadata()).width).toBe(300);
      expect(text).toEqual({ type: 'text', text: '[gambar] ini apa?' });
      expect(sent[0].text).toBe('Baik.\n\n-Akira');

      // Pertanyaan lanjutan masih membawa gambarnya.
      await c.say({ text: 'warnanya?' });
      await c.process();
      expect(JSON.stringify(calls[1].messages)).toContain('"type":"image"');
    });

    it('PDF dikirim sebagai dokumen; di atas batas halaman dibalas teks tetap tanpa memanggil model', async () => {
      const c = await newContact();
      const doc = { media: { kind: 'document' as const, mime: 'application/pdf', fileName: 'surat.pdf' }, message: { documentMessage: {} } };
      await c.say({ ...doc, file: await makePdf(2) });
      await c.process();
      expect(blocks().map((b) => b.type)).toEqual(['pdf', 'text']);

      const d = await newContact();
      await d.say({ ...doc, file: await makePdf(21) });
      await d.process();
      expect(calls).toHaveLength(1);
      expect(sent[1].text).toContain('maksimal 20 halaman dan 10 MB');
      expect(sent[1].text).toContain('-Akira');

      // Dengan teks, model tetap menjawab dan diberi tahu dokumennya tidak terbaca.
      const e = await newContact();
      await e.say({ ...doc, text: 'jam berapa buka?', file: await makePdf(21) });
      await e.process();
      expect(calls[1].messages.at(-1)!.content).toBe('[dokumen] surat.pdf (terlalu besar, tidak bisa dibaca) jam berapa buka?');
    });

    it('PDF dan foto kiriman admin dari web ikut terbaca; Excel diberi keterangan', async () => {
      const c = await newContact();
      await c.say({ text: 'halo' });
      const chatId = (await c.chat()).id;
      const staff = async (kind: string, mime: string, fileName: string, buf: Buffer) => {
        const path = join(mediaDir, `${++seq}-${fileName}`);
        await writeFile(path, buf);
        await db.message.create({
          data: { chatId, waMessageId: `WEB${seq}${tag}`, direction: 'out', senderType: 'human_web', media: { create: { kind, mime, fileName, path, size: buf.length, sha256: `${seq}${tag}` } } },
        });
      };
      await staff('document', 'application/pdf', 'sptjm.pdf', await makePdf(1));
      await staff('image', 'image/jpeg', 'harga.jpg', await photo(50, 50));
      await staff('document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'soal.xlsx', Buffer.from('PK'));
      await new Promise((r) => setTimeout(r, 5));
      await c.say({ text: 'kalau ini bisa baca?' });
      await c.process();
      expect(calls[0].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
      expect(blocks().map((b) => b.type)).toEqual(['pdf', 'text', 'image', 'text', 'text']);
      expect(JSON.stringify(blocks()[1])).toContain('sptjm.pdf');
      expect(calls[0].messages[1].content).toContain('soal.xlsx (jenis file ini tidak bisa dibaca)');
    });

    it('album: pembungkus tidak disimpan; video dibalas teks tetap, foto dijawab sekali', async () => {
      const c = await newContact();
      const d = await newContact();
      // Saringan yang sama dengan `messages.upsert` di gateway.
      const receive = async (to: typeof c, over: Parameters<typeof c.say>[0] & { message: proto.IMessage }) => {
        if (isUserContent({ message: over.message })) await to.say(over);
      };
      const stored = async (of: typeof c) => db.message.count({ where: { chatId: (await of.chat()).id, senderType: 'contact' } });

      await receive(c, { messageType: 'albumMessage', message: { albumMessage: { expectedVideoCount: 2 } } });
      for (let i = 0; i < 2; i++) {
        await receive(c, { media: { kind: 'video', mime: 'video/mp4' }, file: Buffer.from(`mp4-${i}`), message: { videoMessage: {} } });
      }
      await c.process();
      expect(calls).toHaveLength(0);
      expect(sent).toHaveLength(1);
      expect(await stored(c)).toBe(2);

      await receive(d, { messageType: 'albumMessage', message: { albumMessage: { expectedImageCount: 3 } } });
      for (let i = 1; i <= 3; i++) {
        await receive(d, { media: { kind: 'image', mime: 'image/jpeg' }, file: await photo(100 * i, 100), message: { imageMessage: {} } });
      }
      await d.process();
      expect(calls).toHaveLength(1);
      expect(sent).toHaveLength(2);
      expect(blocks().filter((b) => b.type === 'image')).toHaveLength(3);
      expect(await stored(d)).toBe(3);
    });

    it('bukti pembayaran: balasan terkirim tanpa penanda, chat ditandai butuh manusia, AI diam sampai diaktifkan', async () => {
      llmText = 'Admin akan memeriksanya.\n[[ADMIN]]';
      const c = await newContact();
      await c.say({ media: { kind: 'image', mime: 'image/jpeg' }, file: await photo(100, 100), message: { imageMessage: {} } });
      await c.process();
      expect(calls[0].system).toContain('tulis [[ADMIN]]');
      expect(sent[0].text).toBe('Admin akan memeriksanya.\n\n-Akira');
      const chat = await c.chat();
      expect(chat).toMatchObject({ needsHuman: true, needsHumanReason: 'payment_proof' });

      await c.say({ text: 'sudah dicek?' });
      await c.process();
      expect(sent).toHaveLength(1);

      llmText = 'Baik.';
      await agent.resume(chat.id);
      await c.say({ text: 'jadwal ujian kapan?' });
      await c.process();
      expect(sent).toHaveLength(2);
      expect((await c.chat()).needsHuman).toBe(false);
    });

    it('handoff.enabled mati: tanpa aturan penanda', async () => {
      settings.overrides['handoff.enabled'] = false;
      const c = await newContact();
      await c.say({ text: 'halo' });
      await c.process();
      delete settings.overrides['handoff.enabled'];
      expect(calls[0].system).not.toContain('[[ADMIN]]');
    });

    it('voice note: teks tetap atau diam sesuai setting; tidak memanggil model', async () => {
      const voice = { media: { kind: 'audio' as const, mime: 'audio/ogg; codecs=opus' }, message: { audioMessage: {} }, file: Buffer.from('ogg') };
      const c = await newContact();
      await c.say(voice);
      await c.process();
      expect(sent[0].text).toContain('voice note');
      settings.overrides['media.voice_video_mode'] = 'silent';
      const d = await newContact();
      await d.say(voice);
      await d.process();
      expect(sent).toHaveLength(1);
      expect(calls).toHaveLength(0);
    });
  });

  it('chat panjang diringkas; panggilan berikutnya memakai ringkasan tanpa celah atau pesan ganda', async () => {
    Object.assign(settings.overrides, { 'context.history_n': 4, 'context.summary_every': 3 });
    const c = await newContact();
    for (let i = 1; i <= 6; i++) await c.say({ text: `pesan-${i}` });
    llmText = 'Ringkasan: Budi menanyakan jadwal.';
    await c.process(); // 6 pesan + 1 balasan; jendela 4 terakhir -> pesan-1..3 diringkas
    expect(calls).toHaveLength(2);
    expect(calls[1].messages[0].content).toContain('pesan-3');
    expect(calls[1].messages[0].content).not.toContain('pesan-4');
    const chat = await c.chat();
    expect(chat.summary).toBe('Ringkasan: Budi menanyakan jadwal.');
    expect(await db.llmCallLog.count({ where: { chatId: chat.id, purpose: 'summary' } })).toBe(1);

    calls.length = 0;
    await c.say({ text: 'pesan-7' });
    await c.process();
    const all = JSON.stringify(calls[0].messages);
    expect(calls[0].messages[0].content).toContain('Ringkasan: Budi');
    expect(all).not.toContain('pesan-3');
    for (const x of ['pesan-4', 'pesan-5', 'pesan-6', 'pesan-7']) expect(all).toContain(x);
    // Isi ringkasan berasal dari kontak: tidak boleh masuk system prompt.
    expect(calls[0].system).not.toContain('Budi');
  });

  it('reaksi menempel pada pesan, bisa ditarik, tidak memicu AI atau jeda', async () => {
    const c = await newContact();
    const id = await c.say({ text: 'halo' });
    queued.mockClear();
    const react = (text: string, fromMe = false) => c.say({ messageType: 'reactionMessage', fromMe, senderType: fromMe ? 'human_phone' : 'contact', message: { reactionMessage: { key: { id }, text } } });
    await react('👍');
    await react('❤️', true);
    const get = () => db.message.findUniqueOrThrow({ where: { waMessageId: id } });
    expect((await get()).reactions).toEqual({ [`${c.user}@s.whatsapp.net`]: '👍', me: '❤️' });
    await react('');
    expect((await get()).reactions).toEqual({ me: '❤️' });
    const chat = await c.chat();
    expect(await db.message.count({ where: { chatId: chat.id } })).toBe(1);
    expect(chat.aiPausedUntil).toBeNull();
    expect(queued).not.toHaveBeenCalled();
    expect(seen.filter((e) => e.type === 'message.reaction')).toHaveLength(3);
  });

  describe('API inbox', () => {
    it('riwayat bisa dicari, difilter, dan dibuka di sekitar hasilnya', async () => {
      const c = await newContact();
      const kata = `zebra${tag}`;
      for (let i = 0; i < 6; i++) await c.say({ text: i === 2 ? `diskon 100% ${kata.toUpperCase()}` : `isi ${i}` });
      const chat = await c.chat();
      await outbox.sendText({ chatId: chat.id, text: `jawaban ${kata}`, senderType: 'ai' });

      const hits = await json(`/chats/search?q=${kata}`);
      expect(hits.body.map((m: any) => m.senderType)).toEqual(['ai', 'contact']);
      expect(hits.body[0].chat.id).toBe(chat.id);
      expect((await json(`/chats/search?q=${kata}&ai=1`)).body).toHaveLength(1);
      expect((await json(`/chats/search?q=${encodeURIComponent('100% z')}&chatId=${chat.id}`)).body).toHaveLength(1);
      expect((await json(`/chats/search?q=${encodeURIComponent('d%z')}&chatId=${chat.id}`)).body).toHaveLength(0);
      expect((await json('/chats/search?q=a')).status).toBe(400);

      const pivot = hits.body[1].id;
      const around = await json(`/chats/${chat.id}/messages?around=${pivot}&limit=2`);
      expect(around.body.map((m: any) => m.text)).toEqual(['isi 1', expect.stringContaining('100%'), 'isi 3', 'isi 4']);
      const after = await json(`/chats/${chat.id}/messages?after=${around.body.at(-1).id}&limit=1`);
      expect(after.body[0].text).toBe('isi 5');
      expect((await json(`/chats/${chat.id}/messages?ai=1`)).body).toHaveLength(1);
      expect((await json(`/chats/${chat.id}/messages?before=abc`)).status).toBe(400);

      const list = async (q: string) => (await json(`/chats?sessionId=${sid}&${q}`)).body.map((x: any) => x.id);
      expect(await list(`q=0${c.user.slice(2)}`)).toEqual([chat.id]);
      expect(await list('filter=unread')).toContain(chat.id);
      expect(await list('filter=paused')).not.toContain(chat.id);
      await db.chat.update({ where: { id: chat.id }, data: { aiPausedIndefinitely: true, summaryUntilId: 5n } });
      expect(await list('filter=paused')).toContain(chat.id);
      expect((await json('/chats?filter=ngawur')).status).toBe(400);
    });

    it('kutipan ikut dengan pesan balasan', async () => {
      const c = await newContact();
      const id = await c.say({ text: 'pertanyaan awal' });
      await c.say({ text: 'maksudnya ini', replyToWaId: id });
      const { body } = await json(`/chats/${(await c.chat()).id}/messages`);
      expect(body[1].quoted.text).toBe('pertanyaan awal');
      expect(body[0].quoted).toBeNull();
    });

    it('catatan kontak tersimpan dan dibaca AI', async () => {
      const c = await newContact();
      await c.say({ text: 'halo' });
      const id = (await c.chat()).id;
      const r = await json(`/chats/${id}/contact`, 'PATCH', { name: 'Bu Sari', role: 'Wali murid', notes: 'Panggil Ibu' });
      expect(r.body.contact).toMatchObject({ name: 'Bu Sari', role: 'Wali murid', notes: 'Panggil Ibu' });
      await c.process();
      expect(calls[0].system).toContain('Bu Sari · Wali murid · Panggil Ibu');
      expect((await json(`/chats/${id}/contact`, 'PATCH', { notes: ' ' })).body.contact).toMatchObject({ name: 'Bu Sari', notes: null });
    });

    it('file media: tipe aman, Range, unduh, dan path di luar folder ditolak', async () => {
      const c = await newContact();
      const buf = await photo(50, 50);
      await c.say({ media: { kind: 'image', mime: 'image/jpeg' }, file: buf, message: { imageMessage: {} } });
      const { body } = await json(`/chats/${(await c.chat()).id}/messages`);
      const m = body[0].media;
      expect(m).toMatchObject({ available: true, hd: false });
      expect(JSON.stringify(body)).not.toContain(mediaDir);

      const r = await http(`/media/${m.id}`);
      expect(r.headers.get('content-type')).toBe('image/jpeg');
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(Buffer.from(await r.arrayBuffer()).equals(buf)).toBe(true);
      const part = await http(`/media/${m.id}`, { headers: { Range: 'bytes=0-9' } });
      expect([part.status, (await part.arrayBuffer()).byteLength]).toEqual([206, 10]);
      expect((await http(`/media/${m.id}?download=1`)).headers.get('content-disposition')).toMatch(/^attachment/);

      await db.media.update({ where: { id: BigInt(m.id) }, data: { mime: 'text/html' } });
      const html = await http(`/media/${m.id}`);
      expect(html.headers.get('content-type')).toBe('application/octet-stream');
      expect(html.headers.get('content-disposition')).toMatch(/^attachment/);

      const outside = join(tmpdir(), `luar-${tag}.txt`);
      await writeFile(outside, 'rahasia');
      await db.media.update({ where: { id: BigInt(m.id) }, data: { path: outside } });
      expect((await http(`/media/${m.id}`)).status).toBe(404);
      await rm(outside);
      expect((await http('/media/abc')).status).toBe(404);
    });

    it('lampiran dari web: foto sebagai gambar, file lain sebagai dokumen, AI dijeda', async () => {
      const c = await newContact();
      await c.say({ text: 'halo' });
      const id = (await c.chat()).id;
      const upload = async (buf: Buffer, name: string, type: string, caption?: string) => {
        const f = new FormData();
        f.append('file', new Blob([new Uint8Array(buf)], { type }), name);
        if (caption) f.append('caption', caption);
        const r = await http(`/chats/${id}/attachments`, { method: 'POST', body: f });
        return { status: r.status, body: (await r.json()) as any };
      };
      const a = await upload(await photo(40, 40), 'foto.jpg', 'image/jpeg', 'ini fotonya');
      expect(a.status).toBe(201);
      expect(a.body).toMatchObject({ senderType: 'human_web', text: 'ini fotonya', media: { kind: 'image', available: true } });
      expect(sent[0].image?.caption).toBe('ini fotonya');
      expect((await db.message.findUniqueOrThrow({ where: { waMessageId: a.body.waMessageId } })).raw).toMatchObject({ message: { imageMessage: { mediaKey: 'k' } } });
      // Bukan gambar walaupun mengaku image/jpeg: dikirim sebagai dokumen.
      const b = await upload(Buffer.from('halo'), 'catatan é.txt', 'image/jpeg');
      expect(b.body.media).toMatchObject({ kind: 'document', fileName: 'catatan é.txt' });
      expect(sent[1].document?.fileName).toBe('catatan é.txt');
      expect((await c.chat()).aiPausedUntil).not.toBeNull();
    });
  });

  describe('persona', () => {
    it('riwayat versi dan kembalikan ke versi lama', async () => {
      const p = (await json('/personas', 'POST', { name: `Uji ${tag}`, content: { role: 'satu' } })).body;
      await json(`/personas/${p.id}`, 'PUT', { name: `Uji ${tag}`, content: { role: 'dua' } });
      const r = await json(`/personas/${p.id}/restore`, 'POST', { version: 1 });
      expect(r.body.content).toEqual({ role: 'satu' });
      const v = (await json(`/personas/${p.id}/versions`)).body;
      expect(v.map((x: any) => [x.version, x.content.role])).toEqual([[3, 'satu'], [2, 'dua'], [1, 'satu']]);
      expect((await json(`/personas/${p.id}/restore`, 'POST', { version: 99 })).status).toBe(404);
    });

    it('persona khusus grup dipakai saat membalas; persona terpakai tidak bisa dihapus', async () => {
      const p = (await json('/personas', 'POST', { name: `Grup ${tag}`, content: { role: 'penjaga grup' } })).body;
      const jid = `1203${Date.now()}@g.us`;
      const id = `ING${tag}`;
      await ingest.handle({ sessionId: sid, waMessageId: id, chatJid: jid, participant: '1@lid', participantAlt: '6287700000000@s.whatsapp.net', fromMe: false, senderType: 'contact', text: '@bot halo', mentionsBot: true, timestamp: new Date(), raw: { key: { id }, message: {} } });
      const chat = await db.chat.update({ where: { sessionId_remoteJid: { sessionId: sid, remoteJid: jid } }, data: { allowlisted: true, summaryUntilId: 1n } });
      expect((await json(`/chats/${chat.id}`, 'PATCH', { personaId: p.id })).body.personaId).toBe(p.id);
      await agent.process(chat.id);
      expect(calls[0].system).toContain('penjaga grup');
      expect(sent[0].text).toContain(`-Grup ${tag}`);
      expect((await json(`/personas/${p.id}`, 'DELETE')).status).toBe(400);
      expect((await json(`/chats/${chat.id}`, 'PATCH', { personaId: 999999 })).status).toBe(400);
      // Kolom BigInt baru tidak boleh merusak halaman Aturan Balas.
      expect((await json(`/rules/groups?sessionId=${sid}`)).body).toHaveLength(1);
      expect((await json('/rules/groups', 'POST', { sessionId: sid, groupJid: jid })).status).toBe(201);
    });

    it('ruang uji membalas tanpa mengirim ke WhatsApp, juga dengan PDF', async () => {
      const f = new FormData();
      f.append('payload', JSON.stringify({ name: 'Draf', content: { role: 'peran draf' }, messages: [{ role: 'user', text: 'isi suratnya apa?' }] }));
      f.append('file', new Blob([new Uint8Array(await makePdf(1))], { type: 'application/pdf' }), 'surat.pdf');
      const r = await http('/personas/test', { method: 'POST', body: f });
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ text: 'Baik.\n\n-Draf', inputTokens: 100, tools: [] });
      expect(calls[0].system.startsWith('Aturan keamanan dasar')).toBe(true); // FR-F5
      expect(calls[0].system).toContain('peran draf');
      expect(blocks().map((b) => b.type)).toEqual(['pdf', 'text']);
      expect(sent).toHaveLength(0);
      const bad = new FormData();
      bad.append('payload', '{');
      expect((await http('/personas/test', { method: 'POST', body: bad })).status).toBe(400);
    });
  });
});
