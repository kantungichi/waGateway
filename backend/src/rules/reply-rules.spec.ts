import { isWithinActiveHours } from '../common/active-hours';
import { evaluateReply, type ReplyContext } from './reply-rules';

// 10:00 WIB = 03:00 UTC
const at = (hhmmWib: string) => {
  const [h, m] = hhmmWib.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 10, (h - 7 + 24) % 24, m));
};

const base = (over: Partial<ReplyContext> = {}): ReplyContext => ({
  now: at('10:00'),
  timeZone: 'Asia/Jakarta',
  sessionAiEnabled: true,
  sessionConnected: true,
  chatType: 'private',
  blocked: false,
  allowlisted: true,
  mentionsBot: false,
  repliesToAi: false,
  activeHours: { mode: '24h' },
  pausedUntil: null,
  pausedIndefinitely: false,
  needsHuman: false,
  text: 'halo',
  escalationKeywords: ['bicara dengan admin'],
  aiRepliesLastHour: 0,
  limitPerHour: 20,
  budgetExceeded: false,
  ...over,
});

describe('evaluateReply (PRD langkah 2)', () => {
  it('semua lolos = balas', () => expect(evaluateReply(base())).toEqual({ reply: true, reason: 'ok' }));

  it.each<[Partial<ReplyContext>, string]>([
    [{ sessionAiEnabled: false }, 'session_ai_off'],
    [{ sessionConnected: false }, 'session_disconnected'],
    [{ blocked: true }, 'blocked'],
    [{ allowlisted: false }, 'not_allowlisted'],
    [{ chatType: 'group', mentionsBot: false }, 'group_no_mention'],
    [{ activeHours: { mode: 'range', start: '07:00', end: '09:00' } }, 'off_hours'],
    [{ pausedUntil: new Date(at('10:00').getTime() + 60_000) }, 'paused'],
    [{ pausedIndefinitely: true }, 'paused'],
    [{ needsHuman: true }, 'needs_human'],
    [{ aiRepliesLastHour: 20 }, 'rate_limited'],
    [{ budgetExceeded: true }, 'budget_exceeded'],
  ])('%j -> %s', (over, reason) => {
    expect(evaluateReply(base(over))).toEqual({ reply: false, reason });
  });

  it('blokir mengalahkan daftar izin (FR-B4)', () => {
    expect(evaluateReply(base({ blocked: true, allowlisted: true })).reason).toBe('blocked');
  });
  it('kontak di luar daftar izin diam walau semua lain lolos', () => {
    expect(evaluateReply(base({ allowlisted: false, mentionsBot: true })).reply).toBe(false);
  });
  it('grup terdaftar dengan mention = balas', () => {
    expect(evaluateReply(base({ chatType: 'group', mentionsBot: true })).reply).toBe(true);
  });
  it('grup terdaftar, membalas pesan AI tanpa mention = balas; tidak terdaftar = diam', () => {
    expect(evaluateReply(base({ chatType: 'group', repliesToAi: true })).reply).toBe(true);
    expect(evaluateReply(base({ chatType: 'group', repliesToAi: true, allowlisted: false })).reason).toBe('not_allowlisted');
  });
  it('grup tidak terdaftar walau di-mention = diam', () => {
    expect(evaluateReply(base({ chatType: 'group', mentionsBot: true, allowlisted: false })).reason).toBe('not_allowlisted');
  });
  it('jeda yang sudah lewat tidak menghalangi', () => {
    expect(evaluateReply(base({ pausedUntil: new Date(at('10:00').getTime() - 1) })).reply).toBe(true);
  });
  it('kata kunci eskalasi (FR-B7), tanpa peduli huruf besar', () => {
    expect(evaluateReply(base({ text: 'Saya mau BICARA DENGAN ADMIN' }))).toEqual({
      reply: false,
      reason: 'escalation',
      escalationKeyword: 'bicara dengan admin',
    });
  });
  it('urutan: jeda dicek sebelum eskalasi, eskalasi sebelum batas', () => {
    expect(evaluateReply(base({ pausedIndefinitely: true, text: 'bicara dengan admin' })).reason).toBe('paused');
    expect(evaluateReply(base({ aiRepliesLastHour: 99, text: 'bicara dengan admin' })).reason).toBe('escalation');
  });
  it('batas per jam: 19 dari 20 masih boleh', () => {
    expect(evaluateReply(base({ aiRepliesLastHour: 19 })).reply).toBe(true);
  });
});

describe('isWithinActiveHours (FR-B5, WIB)', () => {
  const tz = 'Asia/Jakarta';
  const day = { mode: 'range' as const, start: '07:00', end: '21:00' };
  const night = { mode: 'range' as const, start: '22:00', end: '06:00' };
  it('24 jam selalu aktif', () => expect(isWithinActiveHours({ mode: '24h' }, at('03:00'), tz)).toBe(true));
  it('rentang siang: batas awal inklusif, batas akhir eksklusif', () => {
    expect(isWithinActiveHours(day, at('06:59'), tz)).toBe(false);
    expect(isWithinActiveHours(day, at('07:00'), tz)).toBe(true);
    expect(isWithinActiveHours(day, at('20:59'), tz)).toBe(true);
    expect(isWithinActiveHours(day, at('21:00'), tz)).toBe(false);
  });
  it('rentang lintas tengah malam', () => {
    expect(isWithinActiveHours(night, at('23:30'), tz)).toBe(true);
    expect(isWithinActiveHours(night, at('02:00'), tz)).toBe(true);
    expect(isWithinActiveHours(night, at('12:00'), tz)).toBe(false);
  });
});
