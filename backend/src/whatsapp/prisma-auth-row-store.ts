import type { PrismaClient } from '@prisma/client';
import type { AuthRowStore } from './postgres-auth-state';

const PAGE = 500;

export class PrismaAuthRowStore implements AuthRowStore {
  constructor(private readonly db: PrismaClient) {}

  async readCreds(sessionId: string) {
    const row = await this.db.waAuthCreds.findUnique({ where: { sessionId } });
    return row?.value ?? null;
  }

  async writeCreds(sessionId: string, value: string) {
    await this.db.waAuthCreds.upsert({
      where: { sessionId },
      create: { sessionId, value },
      update: { value },
    });
  }

  async readKeys(sessionId: string, type: string, ids: string[]) {
    if (!ids.length) return [];
    return this.db.waAuthKey.findMany({
      where: { sessionId, type, id: { in: ids } },
      select: { id: true, value: true },
    });
  }

  async writeKeys(sessionId: string, rows: { type: string; id: string; value: string | null }[]) {
    await this.db.$transaction(
      rows.map(({ type, id, value }) =>
        value === null
          ? this.db.waAuthKey.deleteMany({ where: { sessionId, type, id } })
          : this.db.waAuthKey.upsert({
              where: { sessionId_type_id: { sessionId, type, id } },
              create: { sessionId, type, id, value },
              update: { value },
            }),
      ),
    );
  }

  async *listKeys(sessionId: string, type: string) {
    let cursor: string | undefined;
    for (;;) {
      const page = await this.db.waAuthKey.findMany({
        where: { sessionId, type, ...(cursor ? { id: { gt: cursor } } : {}) },
        orderBy: { id: 'asc' },
        take: PAGE,
        select: { id: true, value: true },
      });
      yield* page;
      if (page.length < PAGE) return;
      cursor = page[page.length - 1].id;
    }
  }

  async clear(sessionId: string) {
    await this.db.$transaction([
      this.db.waAuthKey.deleteMany({ where: { sessionId } }),
      this.db.waAuthCreds.deleteMany({ where: { sessionId } }),
    ]);
  }
}
