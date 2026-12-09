import { BadRequestException } from '@nestjs/common';

/** Validasi input sederhana tanpa dependensi tambahan. */
export const body = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('Body harus objek JSON');
  return v as Record<string, unknown>;
};

export function reqString(o: Record<string, unknown>, k: string, opts: { max?: number; min?: number } = {}): string {
  const v = o[k];
  if (typeof v !== 'string' || !v.trim()) throw new BadRequestException(`${k} wajib diisi`);
  if (opts.min && v.length < opts.min) throw new BadRequestException(`${k} minimal ${opts.min} karakter`);
  if (opts.max && v.length > opts.max) throw new BadRequestException(`${k} maksimal ${opts.max} karakter`);
  return v;
}

export function optString(o: Record<string, unknown>, k: string, max = 10_000): string | undefined {
  const v = o[k];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new BadRequestException(`${k} harus teks`);
  if (v.length > max) throw new BadRequestException(`${k} maksimal ${max} karakter`);
  return v;
}

export function optBool(o: Record<string, unknown>, k: string): boolean | undefined {
  const v = o[k];
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') throw new BadRequestException(`${k} harus true/false`);
  return v;
}

export function optInt(o: Record<string, unknown>, k: string, min = 0, max = Number.MAX_SAFE_INTEGER): number | null | undefined {
  const v = o[k];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new BadRequestException(`${k} harus bilangan bulat ${min}..${max}`);
  return v;
}

export function parseId(v: string, name = 'id'): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequestException(`${name} tidak valid`);
  return n;
}
