import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { AgentService } from '../agent/agent.service';
import { PrismaService } from '../prisma/prisma.service';
import { SessionManager } from '../whatsapp/session-manager.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly db: PrismaService,
    private readonly sessions: SessionManager,
    private readonly agent: AgentService,
  ) {}

  /** Publik: hanya ok/tidak, tanpa detail. */
  @Public()
  @Get()
  async ping() {
    await this.db.$queryRaw`SELECT 1`;
    return { ok: true };
  }

  /** FR-I4 (dasar): status sesi, antrian, error model 24 jam terakhir. */
  @Get('detail')
  async detail() {
    const sessions = await this.db.waSession.findMany({ select: { id: true, status: true, statusDetail: true, lastSeenAt: true, linkedNumber: true } });
    const since = new Date(Date.now() - 86_400_000);
    const llmErrors = await this.db.llmCallLog.count({ where: { status: 'error', createdAt: { gte: since } } });
    return {
      sessions: sessions.map((s) => ({ ...s, live: this.sessions.status(s.id), lastInboundAt: this.sessions.gateway.lastInboundAt(s.id) ?? null })),
      queuePending: this.agent.pendingJobs(),
      llmErrors24h: llmErrors,
    };
  }
}
