import type { PrismaClient } from '@prisma/client';
import type { HdFile, HdStore } from './hd-pairer';

export class PrismaHdStore implements HdStore {
  constructor(private readonly db: PrismaClient) {}

  async findParentMediaId(sessionId: string, parentWaMessageId: string) {
    const m = await this.db.message.findFirst({
      where: { waMessageId: parentWaMessageId, chat: { sessionId } },
      select: { media: { select: { id: true } } },
    });
    return m?.media?.id ?? null;
  }

  async attachHd(mediaId: bigint, f: HdFile) {
    await this.db.media.update({
      where: { id: mediaId },
      data: { sha256Hd: f.sha256, pathHd: f.path, sizeHd: f.size, waMessageIdHd: f.waMessageId },
    });
  }

  async saveOrphan(sessionId: string, parentWaMessageId: string, f: HdFile) {
    await this.db.mediaOrphan.upsert({
      where: { id: f.waMessageId },
      create: { id: f.waMessageId, sessionId, parentWaMessageId, sha256: f.sha256, path: f.path, size: f.size },
      update: {},
    });
  }

  async takeOrphans(sessionId: string, parentWaMessageId: string) {
    const rows = await this.db.mediaOrphan.findMany({ where: { sessionId, parentWaMessageId }, orderBy: { createdAt: 'asc' } });
    if (rows.length) await this.db.mediaOrphan.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    return rows.map((r) => ({ waMessageId: r.id, sha256: r.sha256, path: r.path, size: r.size }));
  }
}
