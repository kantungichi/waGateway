/** Jam aktif per sesi (FR-B5). */
export type ActiveHours = { mode: '24h' } | { mode: 'range'; start: string; end: string };

const toMinutes = (hhmm: string): number => {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(hhmm.trim());
  if (!m) throw new Error(`Format jam tidak valid: ${hhmm}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) throw new Error(`Format jam tidak valid: ${hhmm}`);
  return h * 60 + min;
};

/** Menit sejak tengah malam di zona waktu tertentu. */
export function localMinutes(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

/** `start` inklusif, `end` eksklusif; rentang boleh melewati tengah malam (22:00–06:00). */
export function isWithinActiveHours(hours: ActiveHours, now: Date, timeZone: string): boolean {
  if (hours.mode === '24h') return true;
  const start = toMinutes(hours.start);
  const end = toMinutes(hours.end);
  const t = localMinutes(now, timeZone);
  if (start === end) return true;
  return start < end ? t >= start && t < end : t >= start || t < end;
}

export function parseActiveHours(v: unknown): ActiveHours {
  const o = v as Partial<{ mode: string; start: string; end: string }> | null;
  if (o?.mode === 'range' && typeof o.start === 'string' && typeof o.end === 'string') {
    toMinutes(o.start);
    toMinutes(o.end);
    return { mode: 'range', start: o.start, end: o.end };
  }
  if (o?.mode === '24h') return { mode: '24h' };
  throw new Error('Jam aktif harus { mode: "24h" } atau { mode: "range", start, end }');
}
