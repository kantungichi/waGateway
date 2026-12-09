/**
 * Normalisasi nomor telepon Indonesia untuk daftar izin (FR-B2).
 * Menerima 08xx, 628xx, +62 8xx, 8xx, atau JID (`628xx:1@s.whatsapp.net`).
 * Hasil: digit saja dengan awalan negara (`628xx`), atau null bila tidak valid.
 */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = input.trim();
  if (s.includes('@')) {
    const [user, server] = s.split('@');
    if (server !== 's.whatsapp.net' && server !== 'c.us') return null;
    s = user.split(':')[0];
  }
  let digits = s.replace(/[\s\-().+]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith('8')) digits = `62${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

export const phoneToJid = (phone: string) => `${phone}@s.whatsapp.net`;

/** `628xx@s.whatsapp.net` dari input apa pun yang valid, atau null. */
export function toPhoneJid(input: string | null | undefined): string | null {
  const p = normalizePhone(input);
  return p ? phoneToJid(p) : null;
}

export const isGroupJid = (jid: string) => jid.endsWith('@g.us');
export const isLidJid = (jid: string) => jid.endsWith('@lid');
