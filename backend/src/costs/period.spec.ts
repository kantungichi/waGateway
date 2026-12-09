import { periodStart } from './costs.service';

describe('periodStart (WIB)', () => {
  it('awal hari WIB = 17:00 UTC hari sebelumnya', () => {
    expect(periodStart(new Date('2026-12-10T03:00:00Z'), 'Asia/Jakarta', 'day').toISOString()).toBe('2026-12-09T17:00:00.000Z');
  });
  it('lewat tengah malam WIB sudah hari berikutnya', () => {
    expect(periodStart(new Date('2026-12-10T18:00:00Z'), 'Asia/Jakarta', 'day').toISOString()).toBe('2026-12-10T17:00:00.000Z');
  });
  it('awal bulan WIB', () => {
    expect(periodStart(new Date('2026-12-10T03:00:00Z'), 'Asia/Jakarta', 'month').toISOString()).toBe('2026-11-30T17:00:00.000Z');
  });
  it('zona di belakang UTC', () => {
    expect(periodStart(new Date('2026-12-10T03:00:00Z'), 'America/New_York', 'day').toISOString()).toBe('2026-12-09T05:00:00.000Z');
  });
});
