import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import type { AuthedRequest } from '../auth/auth.guard';
import { AuditService } from '../common/audit.service';
import { body } from '../common/validate';
import { CostsService } from '../costs/costs.service';
import { SettingsService } from '../settings/settings.service';

@Controller()
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly costs: CostsService,
    private readonly audit: AuditService,
  ) {}

  /** Secret hanya ditampilkan sebagai "sudah diisi" (FR-J2). */
  @Get('settings')
  list() {
    return this.settings.list();
  }

  @Put('settings/:key')
  async set(@Param('key') key: string, @Body() raw: unknown, @Req() req: AuthedRequest) {
    const s = await this.settings.set(key, body(raw).value);
    await this.audit.record(`admin:${req.admin!.id}`, 'setting.updated', { key, ...(s.type === 'secret' ? {} : { value: s.value }) });
    return s;
  }

  /** FR-I2: biaya hari ini dan bulan ini, per sesi dan per chat. */
  @Get('costs/summary')
  summary() {
    return this.costs.summary();
  }
}
