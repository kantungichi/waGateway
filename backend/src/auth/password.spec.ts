import { hashPassword, verifyPassword } from './password';

describe('password (scrypt)', () => {
  it('benar lolos, salah gagal, hash acak per panggilan', async () => {
    const h1 = await hashPassword('rahasia-panjang-123');
    const h2 = await hashPassword('rahasia-panjang-123');
    expect(h1).not.toBe(h2);
    expect(await verifyPassword('rahasia-panjang-123', h1)).toBe(true);
    expect(await verifyPassword('rahasia-panjang-124', h1)).toBe(false);
  });
  it('format rusak ditolak', async () => {
    expect(await verifyPassword('x', 'bcrypt$abc')).toBe(false);
  });
});
