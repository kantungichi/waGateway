import type { PrismaClient } from '@prisma/client';

export interface QuotedPreview {
  id: string;
  text: string | null;
  senderType: string;
  personaName: string | null;
  messageType: string | null;
}

/** FR-C2: isi singkat pesan yang dikutip, per ID WhatsApp; hanya dari chat yang sama. */
export async function quotedPreviews(db: PrismaClient, chatId: number, rows: { replyToWaId: string | null }[]): Promise<Map<string, QuotedPreview>> {
  const ids = [...new Set(rows.map((r) => r.replyToWaId).filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const found = await db.message.findMany({
    where: { chatId, waMessageId: { in: ids } },
    select: { id: true, waMessageId: true, text: true, senderType: true, personaName: true, messageType: true },
  });
  return new Map(found.map(({ waMessageId, id, text, ...m }) => [waMessageId, { ...m, id: id.toString(), text: text?.slice(0, 200) ?? null }]));
}
