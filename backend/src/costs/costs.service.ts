import { Injectable } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { computeCostUsd, type ModelPrice, type Usage } from './cost';

/** Awal hari/bulan di zona waktu tertentu, sebagai Date UTC. */
export function periodStart(now: Date, timeZone: string, period: 'day' | 'month'): Date {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const y = get('year');
  const m = get('month');
  const d = period === 'day' ? get('day') : 1;
  // Selisih zona waktu pada saat itu (menit).
  const asUtc = Date.UTC(y, m - 1, d);
  const probe = new Date(asUtc);
  const tzParts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', day: '2-digit' }).formatToParts(probe);
  const tzHour = Number(tzParts.find((p) => p.type === 'hour')!.value);
  const tzMin = Number(tzParts.find((p) => p.type === 'minute')!.value);
  const tzDay = Number(tzParts.find((p) => p.type === 'day')!.value);
  let offsetMin = tzHour * 60 + tzMin;
  if (tzDay !== probe.getUTCDate()) offsetMin -= 24 * 60; // zona di belakang UTC
  return new Date(asUtc - offsetMin * 60_000);
}

@Injectable()
export class CostsService {
  /** Satu peringatan anggaran per periode. */
  private alerted = new Set<string>();

  constructor(
    private readonly db: PrismaService,
    private readonly settings: SettingsService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  private tz() {
    return this.settings.str('hours.timezone');
  }

  price(model: string): ModelPrice {
    const prices = this.settings.get<Record<string, ModelPrice>>('llm.prices');
    const p = prices[model];
    if (!p) throw new Error(`Harga model ${model} belum ada di setting llm.prices`);
    return p;
  }

  cost(model: string, usage: Usage) {
    return computeCostUsd(usage, this.price(model));
  }

  private async sumSince(since: Date, where: { sessionId?: string; chatId?: number } = {}) {
    const r = await this.db.llmCallLog.aggregate({ _sum: { costUsd: true }, _count: true, where: { ...where, createdAt: { gte: since } } });
    return { usd: Number(r._sum.costUsd ?? 0), calls: r._count };
  }

  /** FR-I3: anggaran harian dan bulanan. */
  async budgetStatus(now = new Date()) {
    const [day, month] = await Promise.all([
      this.sumSince(periodStart(now, this.tz(), 'day')),
      this.sumSince(periodStart(now, this.tz(), 'month')),
    ]);
    const dailyLimit = this.settings.num('budget.daily_usd');
    const monthlyLimit = this.settings.num('budget.monthly_usd');
    return {
      today: day.usd,
      month: month.usd,
      dailyLimit,
      monthlyLimit,
      exceeded: day.usd >= dailyLimit || month.usd >= monthlyLimit,
    };
  }

  async isBudgetExceeded(): Promise<boolean> {
    const s = await this.budgetStatus();
    if (s.exceeded) {
      const key = s.month >= s.monthlyLimit ? `month:${periodStart(new Date(), this.tz(), 'month').toISOString()}` : `day:${periodStart(new Date(), this.tz(), 'day').toISOString()}`;
      if (!this.alerted.has(key)) {
        this.alerted.add(key);
        this.events.emit({ type: 'alert', level: 'error', code: 'budget.exceeded', detail: s });
        await this.audit.record('system', 'budget.exceeded', s);
      }
    }
    return s.exceeded;
  }

  /** FR-I2: biaya hari ini dan bulan ini, per sesi dan per chat. */
  async summary() {
    const now = new Date();
    const dayStart = periodStart(now, this.tz(), 'day');
    const monthStart = periodStart(now, this.tz(), 'month');
    const group = async (by: 'sessionId' | 'chatId', since: Date) =>
      (
        await this.db.llmCallLog.groupBy({
          by: [by],
          where: { createdAt: { gte: since } },
          _sum: { costUsd: true, inputTokens: true, outputTokens: true },
          _count: true,
        })
      ).map((r) => ({
        [by]: r[by],
        usd: Number(r._sum.costUsd ?? 0),
        inputTokens: r._sum.inputTokens ?? 0,
        outputTokens: r._sum.outputTokens ?? 0,
        calls: r._count,
      }));
    return {
      budget: await this.budgetStatus(now),
      perSession: { today: await group('sessionId', dayStart), month: await group('sessionId', monthStart) },
      perChat: { today: await group('chatId', dayStart), month: await group('chatId', monthStart) },
    };
  }
}
