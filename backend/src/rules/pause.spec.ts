import { computeHumanPause, type PauseInput } from './pause';

const now = new Date('2026-12-10T03:00:00Z');
const base = (over: Partial<PauseInput> = {}): PauseInput => ({
  senderType: 'human_phone',
  pauseEnabled: true,
  globalMinutes: 60,
  chatMinutes: null,
  now,
  currentPausedUntil: null,
  ...over,
});
const plus = (min: number) => new Date(now.getTime() + min * 60_000);

describe('computeHumanPause (FR-E1)', () => {
  it('balasan dari HP menjeda selama durasi global', () => expect(computeHumanPause(base())).toEqual(plus(60)));
  it('balasan dari web juga menjeda', () => expect(computeHumanPause(base({ senderType: 'human_web' }))).toEqual(plus(60)));
  it('pesan kontak dan AI tidak menjeda', () => {
    expect(computeHumanPause(base({ senderType: 'contact' }))).toBeNull();
    expect(computeHumanPause(base({ senderType: 'ai' }))).toBeNull();
  });
  it('pesan sistem (protocolMessage, anak HD) tidak menjeda', () => {
    expect(computeHumanPause(base({ isSystem: true }))).toBeNull();
  });
  it('jeda otomatis bisa dimatikan', () => expect(computeHumanPause(base({ pauseEnabled: false }))).toBeNull());
  it('durasi per chat mengalahkan global', () => expect(computeHumanPause(base({ chatMinutes: 15 }))).toEqual(plus(15)));
  it('durasi 0 berarti tidak menjeda', () => expect(computeHumanPause(base({ chatMinutes: 0 }))).toBeNull());
  it('tidak memperpendek jeda yang lebih panjang', () => {
    expect(computeHumanPause(base({ currentPausedUntil: plus(600) }))).toBeNull();
  });
  it('memperpanjang jeda yang lebih pendek atau sudah lewat', () => {
    expect(computeHumanPause(base({ currentPausedUntil: plus(5) }))).toEqual(plus(60));
    expect(computeHumanPause(base({ currentPausedUntil: plus(-5) }))).toEqual(plus(60));
  });
});
