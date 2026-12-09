import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EncryptionService } from '../crypto/encryption.service';
import { PrismaService } from '../prisma/prisma.service';

export type SettingType = 'string' | 'text' | 'number' | 'boolean' | 'json' | 'secret';

export interface SettingView {
  key: string;
  value: unknown;
  type: SettingType;
  group: string;
  description: string | null;
  /** Untuk secret: sudah diisi atau belum. Nilainya tidak pernah dikirim (FR-J2). */
  isSet?: boolean;
}

/**
 * Semua pengaturan dan teks sistem (FR-J5). Nilai awal dari seed; logika
 * aplikasi tidak menyimpan default sendiri, jadi kunci yang hilang = error.
 */
@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly log = new Logger(SettingsService.name);
  private cache = new Map<string, { value: unknown; type: SettingType; group: string; description: string | null }>();

  constructor(
    private readonly db: PrismaService,
    private readonly enc: EncryptionService,
  ) {}

  async onModuleInit() {
    await this.reload();
    if (!this.cache.size) this.log.warn('Tabel setting kosong. Jalankan: npm run seed');
  }

  async reload() {
    const rows = await this.db.setting.findMany();
    this.cache = new Map(
      rows.map((r) => [r.key, { value: r.value, type: r.type as SettingType, group: r.group, description: r.description }]),
    );
  }

  private raw(key: string) {
    const row = this.cache.get(key);
    if (!row) throw new Error(`Setting "${key}" belum ada; jalankan npm run seed`);
    return row;
  }

  get<T>(key: string): T {
    const row = this.raw(key);
    if (row.type === 'secret') throw new Error(`Setting "${key}" adalah secret; pakai getSecret`);
    return row.value as T;
  }

  num(key: string): number {
    const v = this.get<unknown>(key);
    if (typeof v !== 'number' || Number.isNaN(v)) throw new Error(`Setting "${key}" harus angka`);
    return v;
  }

  str(key: string): string {
    const v = this.get<unknown>(key);
    if (typeof v !== 'string') throw new Error(`Setting "${key}" harus teks`);
    return v;
  }

  bool(key: string): boolean {
    return this.get<unknown>(key) === true;
  }

  getSecret(key: string): string | null {
    const row = this.raw(key);
    if (row.type !== 'secret') throw new Error(`Setting "${key}" bukan secret`);
    return typeof row.value === 'string' && row.value ? this.enc.decrypt(row.value) : null;
  }

  list(): SettingView[] {
    return [...this.cache.entries()]
      .map(([key, r]) =>
        r.type === 'secret'
          ? { key, value: null, type: r.type, group: r.group, description: r.description, isSet: !!r.value }
          : { key, value: r.value, type: r.type, group: r.group, description: r.description },
      )
      .sort((a, b) => a.group.localeCompare(b.group) || a.key.localeCompare(b.key));
  }

  /** Validasi tipe lalu simpan. Secret dienkripsi; string kosong menghapus secret. */
  async set(key: string, value: unknown): Promise<SettingView> {
    const row = this.cache.get(key);
    if (!row) throw new NotFoundException(`Setting "${key}" tidak dikenal`);
    let stored: unknown = value;
    switch (row.type) {
      case 'number':
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new BadRequestException(`${key} harus angka`);
        break;
      case 'boolean':
        if (typeof value !== 'boolean') throw new BadRequestException(`${key} harus true/false`);
        break;
      case 'string':
      case 'text':
        if (typeof value !== 'string') throw new BadRequestException(`${key} harus teks`);
        break;
      case 'secret':
        if (typeof value !== 'string') throw new BadRequestException(`${key} harus teks`);
        stored = value.trim() ? this.enc.encrypt(value.trim()) : '';
        break;
      case 'json':
        if (value === undefined) throw new BadRequestException(`${key} wajib diisi`);
        break;
    }
    if (key === 'persona.base_rules' && !(typeof value === 'string' && value.trim())) {
      // FR-F5: aturan keamanan dasar tidak boleh dihapus.
      throw new BadRequestException('Aturan keamanan dasar tidak boleh kosong');
    }
    await this.db.setting.update({ where: { key }, data: { value: stored as Prisma.InputJsonValue } });
    row.value = stored;
    return this.list().find((s) => s.key === key)!;
  }
}
