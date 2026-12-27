import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const CHAT_FILTERS = ['all', 'unread', 'needsHuman', 'paused', 'group', 'private'] as const;
export type ChatFilter = (typeof CHAT_FILTERS)[number];

/** Cari harfiah: `%`, `_`, dan `\` dari pengguna bukan wildcard. */
export const like = (q: string): Prisma.StringNullableFilter => ({ contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' });

/** Angka untuk pencarian nomor: `0812…` dan `+62 812-…` sama-sama cocok dengan JID `62812…`. */
export function phoneQuery(q: string): string | null {
  if (!/^[\d\s+().-]+$/.test(q)) return null;
  const d = q.replace(/\D/g, '').replace(/^0/, '62');
  return d.length >= 4 ? d : null;
}

/** FR-C5: filter dan pencarian daftar chat (nama, judul grup, nomor). */
export function chatWhere(o: { sessionId?: string; filter?: string; q?: string; now: Date }): Prisma.ChatWhereInput {
  const and: Prisma.ChatWhereInput[] = [];
  if (o.sessionId) and.push({ sessionId: o.sessionId });
  switch (o.filter || 'all') {
    case 'all':
      break;
    case 'unread':
      and.push({ unreadCount: { gt: 0 } });
      break;
    case 'needsHuman':
      and.push({ needsHuman: true });
      break;
    case 'paused':
      and.push({ OR: [{ aiPausedIndefinitely: true }, { aiPausedUntil: { gt: o.now } }] });
      break;
    case 'group':
    case 'private':
      and.push({ type: o.filter });
      break;
    default:
      throw new BadRequestException(`filter harus salah satu dari: ${CHAT_FILTERS.join(', ')}`);
  }
  const q = o.q?.trim();
  if (q) {
    const phone = phoneQuery(q);
    and.push({
      OR: [
        { title: like(q) },
        { contact: { name: like(q) } },
        { contact: { pushName: like(q) } },
        { contact: { role: like(q) } },
        ...(phone ? [{ contact: { phoneJid: { contains: phone } } }] : []),
      ],
    });
  }
  return and.length ? { AND: and } : {};
}
