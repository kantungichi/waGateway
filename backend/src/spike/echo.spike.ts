/**
 * Skrip uji Fase 0. HANYA membalas JID di TEST_ALLOWED_JIDS.
 *
 *   npm run spike                         # sesi "SMA", tautkan lewat QR
 *   npm run spike -- --pair 628xxxx       # tautkan lewat kode pairing
 *   npm run spike -- --session SMP
 *   npm run spike -- --logout             # putus nomor sekarang (uji ganti nomor)
 *
 * Perintah dari nomor yang diizinkan: !echo <teks>, !img, !pdf, !groups,
 * !lid <628xx>, !pn <lid>, !info. Di grup, bot hanya menjawab bila di-mention.
 */
import { config as loadEnv } from 'dotenv';
import { BufferJSON, jidNormalizedUser, type proto } from '@whiskeysockets/baileys';
import { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import qrcode from 'qrcode-terminal';
import { EncryptionService } from '../crypto/encryption.service';
import { BaileysGateway } from '../whatsapp/baileys.gateway';
import { PrismaAuthRowStore } from '../whatsapp/prisma-auth-row-store';
import type { IncomingMessage } from '../whatsapp/whatsapp-gateway.interface';

const ROOT = resolve(__dirname, '../../..');
loadEnv({ path: join(ROOT, '.env'), quiet: true });

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : 'true');
};
const SESSION = flag('session') ?? 'SMA';
const PAIR = flag('pair');
const LOGOUT = !!flag('logout');
const MEDIA_DIR = join(ROOT, 'media', SESSION);
const ASSETS = resolve(__dirname, '../../assets');
const SILENCE_MIN = Number(process.env.SPIKE_SILENCE_WARN_MIN ?? 60);

const ALLOWED = new Set(
  (process.env.TEST_ALLOWED_JIDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.includes('@') ? jidNormalizedUser(s) : `${s.replace(/\D/g, '')}@s.whatsapp.net`)),
);

const db = new PrismaClient();
const enc = new EncryptionService();
const backendSent = new Set<string>();

const TZ = process.env.SPIKE_TZ ?? 'Asia/Jakarta';
const fmtTime = (d: Date) => d.toLocaleTimeString('id-ID', { timeZone: TZ, hour12: false });
const log = (...a: unknown[]) => console.log(fmtTime(new Date()), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isGroup = (jid: string) => jid.endsWith('@g.us');

function isAllowed(m: IncomingMessage): boolean {
  const ids = isGroup(m.chatJid) ? [m.participant, m.participantAlt] : [m.chatJid, m.chatJidAlt];
  return ids.some((j) => j && ALLOWED.has(jidNormalizedUser(j)));
}

const gw: BaileysGateway = new BaileysGateway({
  store: new PrismaAuthRowStore(db),
  enc,
  logLevel: process.env.SPIKE_LOG_LEVEL ?? 'warn',
  isSentByBackend: (_s, id) => backendSent.has(id),
  getStoredMessage: async (_s, key) => {
    const row = await db.spikeMessage.findUnique({ where: { waMessageId: key.id ?? '' } });
    if (!row?.rawMessage) return undefined;
    const raw = JSON.parse(JSON.stringify(row.rawMessage), BufferJSON.reviver) as { message?: proto.IMessage };
    return raw.message ?? undefined;
  },
  events: {
    onQr: (_s, qr) => {
      log('Pindai QR ini dari WhatsApp > Perangkat tertaut:');
      qrcode.generate(qr, { small: true });
    },
    onPairingCode: (_s, code) => log(`KODE PAIRING: ${code}  (WhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon)`),
    onStatus: async (s, status, detail) => {
      log(`[${s}] status=${status}${detail ? ` (${detail})` : ''}`);
      if (status === 'connected' && LOGOUT) {
        log('Logout sesi (uji ganti nomor)...');
        await gw.logout(s);
        await shutdown(0);
      }
      if (status === 'logged_out' && !LOGOUT) log('Sesi di-logout. Jalankan ulang skrip untuk menautkan nomor (baru).');
    },
    onAck: async (_s, id, ack) => {
      await db.spikeMessage.updateMany({ where: { waMessageId: id }, data: { ack } });
      log(`ack ${id} -> ${ack}`);
    },
    onMessage: handleMessage,
  },
});

async function handleMessage(m: IncomingMessage) {
  let mediaPath: string | undefined;
  let mediaSha256: string | undefined;
  if (m.media && !m.fromMe) {
    try {
      const buf = await gw.downloadMedia(SESSION, m.raw);
      mediaSha256 = createHash('sha256').update(buf).digest('hex');
      const ext = (m.media.mime?.split('/')[1]?.split(';')[0] ?? 'bin').replace(/[^a-z0-9]/gi, '');
      await mkdir(MEDIA_DIR, { recursive: true });
      mediaPath = join(MEDIA_DIR, `${mediaSha256}.${ext}`);
      await writeFile(mediaPath, buf);
    } catch (e) {
      log('gagal unduh media:', (e as Error).message);
    }
  }

  // Simpan dulu (duplikat dibuang lewat wa_message_id unik), baru proses.
  const exists = await db.spikeMessage.findUnique({ where: { waMessageId: m.waMessageId } });
  if (exists) return;
  await db.spikeMessage.create({
    data: {
      sessionId: m.sessionId,
      waMessageId: m.waMessageId,
      remoteJid: m.chatJid,
      remoteJidAlt: m.chatJidAlt,
      participant: m.participant,
      participantAlt: m.participantAlt,
      fromMe: m.fromMe,
      senderType: m.senderType,
      messageType: m.messageType,
      text: m.text,
      mentionsBot: m.mentionsBot,
      receiverNumber: m.receiverJid,
      mediaPath,
      mediaSha256,
      mediaMime: m.media?.mime,
      rawMessage: JSON.parse(JSON.stringify(m.raw, BufferJSON.replacer)),
      waTimestamp: m.timestamp,
    },
  });
  log(
    `[${m.senderType}] chat=${m.chatJid}${m.chatJidAlt ? ` alt=${m.chatJidAlt}` : ''}` +
      `${m.participant ? ` from=${m.participant}${m.participantAlt ? `/${m.participantAlt}` : ''}` : ''}` +
      ` type=${m.messageType}${m.mentionsBot ? ' @bot' : ''}${mediaPath ? ` media=${mediaPath}` : ''} text=${JSON.stringify(m.text ?? '')}`,
  );

  if (m.fromMe || !isAllowed(m)) return;
  if (isGroup(m.chatJid) && !m.mentionsBot) return;
  const text = (m.text ?? '').replace(/@\d+/g, '').trim();
  if (!text.startsWith('!')) return;
  await reply(m, text);
}

async function reply(m: IncomingMessage, text: string) {
  const [cmd, ...rest] = text.split(/\s+/);
  const arg = rest.join(' ');
  const t0 = Date.now();
  await gw.markRead(SESSION, m.raw);
  await gw.setTyping(SESSION, m.chatJid, true);
  await sleep(2000 + Math.random() * 4000); // jeda acak 2-6 detik (mitigasi blokir)
  await gw.setTyping(SESSION, m.chatJid, false);

  let id: string | undefined;
  const send = async (c: Parameters<BaileysGateway['send']>[2]) => {
    id = await gw.send(SESSION, m.chatJid, c);
    backendSent.add(id);
  };

  switch (cmd.toLowerCase()) {
    case '!echo':
      await send({ text: arg || '(kosong)' });
      break;
    case '!img':
      await send({ image: { buffer: await readFile(join(ASSETS, 'sample.png')), caption: 'gambar uji' } });
      break;
    case '!pdf':
      await send({
        document: { buffer: await readFile(join(ASSETS, 'sample.pdf')), mimetype: 'application/pdf', fileName: 'uji-fase0.pdf' },
      });
      break;
    case '!groups': {
      const groups = await gw.listGroups(SESSION);
      await send({ text: groups.map((g) => `${g.subject}\n${g.id}`).join('\n\n') || '(tidak ada grup)' });
      break;
    }
    case '!lid': {
      const pn = `${arg.replace(/\D/g, '').replace(/^0/, '62')}@s.whatsapp.net`;
      await send({ text: `${pn} -> ${(await gw.resolveLidForPhone(SESSION, pn)) ?? 'tidak diketahui'}` });
      break;
    }
    case '!pn':
      await send({ text: `${arg} -> ${(await gw.resolvePhoneForLid(SESSION, arg)) ?? 'tidak diketahui'}` });
      break;
    case '!info':
      await send({
        text: `sesi=${SESSION}\nstatus=${gw.status(SESSION)}\nchat=${m.chatJid}\nalt=${m.chatJidAlt ?? '-'}\npenerima=${m.receiverJid}`,
      });
      break;
    default:
      return;
  }
  log(`balas ${cmd} -> ${id} dalam ${((Date.now() - t0) / 1000).toFixed(1)} dtk`);
}

async function shutdown(code = 0) {
  await gw.stop(SESSION).catch(() => undefined);
  await db.$disconnect();
  process.exit(code);
}

async function main() {
  if (!ALLOWED.size) log('PERINGATAN: TEST_ALLOWED_JIDS kosong; skrip tidak akan membalas siapa pun.');
  for (const r of await db.spikeMessage.findMany({ where: { sessionId: SESSION, senderType: 'backend' }, select: { waMessageId: true } }))
    backendSent.add(r.waMessageId);
  log(`Mulai sesi ${SESSION}; nomor yang diizinkan: ${[...ALLOWED].join(', ') || '-'}`);
  log(`Peringatan sesi sunyi setelah ${SILENCE_MIN} menit tanpa pesan masuk (SPIKE_SILENCE_WARN_MIN); jam log ${TZ}`);
  await gw.start(SESSION, { pairingPhone: PAIR && PAIR !== 'true' ? PAIR : undefined });

  // Peringatan "sunyi" (PRD 1c): tersambung tetapi tidak ada pesan masuk.
  setInterval(() => {
    const last = gw.lastInboundAt(SESSION);
    if (gw.status(SESSION) === 'connected' && last && Date.now() - last.getTime() > SILENCE_MIN * 60_000)
      log(`PERINGATAN: sesi sunyi sejak ${fmtTime(last)} (${Math.floor((Date.now() - last.getTime()) / 60_000)} menit)`);
  }, 60_000).unref();
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
main().catch(async (e) => {
  console.error(e);
  await shutdown(1);
});
