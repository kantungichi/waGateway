import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { hashPassword, verifyPassword } from './password';

export const SESSION_COOKIE = 'wagw_session';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

@Injectable()
export class AuthService {
  /** Percobaan login gagal per IP (dan per email), di memori. */
  private readonly failures = new Map<string, number[]>();

  constructor(
    private readonly db: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async needsSetup(): Promise<boolean> {
    return (await this.db.adminUser.count()) === 0;
  }

  validatePasswordStrength(password: string) {
    const min = this.settings.num('auth.min_password_length');
    if (password.length < min) throw new BadRequestException(`Password minimal ${min} karakter`);
    if (!/[a-zA-Z]/.test(password) || !/\d/.test(password))
      throw new BadRequestException('Password harus memuat huruf dan angka');
  }

  /** FR-J6 (bagian Fase 1): admin pertama + API key Claude. Hanya bila belum ada admin. */
  async setup(email: string, password: string, apiKey?: string) {
    if (!(await this.needsSetup())) throw new ConflictException('Setup awal sudah dilakukan');
    this.validatePasswordStrength(password);
    const user = await this.db.adminUser.create({
      data: { email: email.trim().toLowerCase(), passwordHash: await hashPassword(password) },
    });
    if (apiKey?.trim()) await this.settings.set('llm.api_key', apiKey);
    await this.audit.record(`admin:${user.id}`, 'setup.completed', { email: user.email, apiKeySet: !!apiKey?.trim() });
    return user;
  }

  private checkRateLimit(keys: string[]) {
    const windowMs = this.settings.num('auth.login_window_min') * 60_000;
    const max = this.settings.num('auth.login_max_attempts');
    const now = Date.now();
    for (const k of keys) {
      const recent = (this.failures.get(k) ?? []).filter((t) => now - t < windowMs);
      this.failures.set(k, recent);
      if (recent.length >= max)
        throw new HttpException('Terlalu banyak percobaan login; coba lagi nanti', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  async login(email: string, password: string, ip: string): Promise<{ token: string; expiresAt: Date }> {
    const e = email.trim().toLowerCase();
    const keys = [`ip:${ip}`, `email:${e}`];
    this.checkRateLimit(keys);
    const user = await this.db.adminUser.findUnique({ where: { email: e } });
    const ok = user ? await verifyPassword(password, user.passwordHash) : false;
    if (!user || !ok) {
      for (const k of keys) this.failures.set(k, [...(this.failures.get(k) ?? []), Date.now()]);
      await this.audit.record('system', 'login.failed', { email: e, ip });
      throw new UnauthorizedException('Email atau password salah');
    }
    for (const k of keys) this.failures.delete(k);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.settings.num('auth.session_hours') * 3_600_000);
    await this.db.adminSession.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt } });
    await this.db.adminSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.audit.record(`admin:${user.id}`, 'login', { ip });
    return { token, expiresAt };
  }

  async validate(token: string | undefined) {
    if (!token) return null;
    const s = await this.db.adminSession.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!s || s.expiresAt < new Date()) return null;
    return { id: s.user.id, email: s.user.email };
  }

  async logout(token: string | undefined) {
    if (token) await this.db.adminSession.deleteMany({ where: { tokenHash: sha256(token) } });
  }
}
