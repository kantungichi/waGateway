import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuditService {
  private readonly log = new Logger('Audit');
  constructor(private readonly db: PrismaService) {}

  /** Jangan pernah memasukkan secret ke `detail`. */
  async record(actor: string, action: string, detail?: Record<string, unknown>) {
    try {
      await this.db.auditLog.create({ data: { actor, action, detail: detail as Prisma.InputJsonValue } });
    } catch (e) {
      this.log.error(`gagal mencatat audit ${action}: ${(e as Error).message}`);
    }
  }
}
