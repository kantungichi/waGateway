import { randomBytes } from 'node:crypto';
import { EncryptionService } from './encryption.service';

const key = randomBytes(32).toString('base64');

describe('EncryptionService', () => {
  it('enkripsi lalu dekripsi menghasilkan teks asli', () => {
    const enc = new EncryptionService(key);
    const ct = enc.encrypt('rahasia 🔐');
    expect(ct).not.toContain('rahasia');
    expect(enc.decrypt(ct)).toBe('rahasia 🔐');
  });

  it('IV acak: dua enkripsi teks sama berbeda', () => {
    const enc = new EncryptionService(key);
    expect(enc.encrypt('x')).not.toBe(enc.encrypt('x'));
  });

  it('gagal bila ciphertext atau tag diubah', () => {
    const enc = new EncryptionService(key);
    const [v, iv, tag, ct] = enc.encrypt('data penting').split(':');
    const flipped = Buffer.from(ct, 'base64');
    flipped[0] ^= 1;
    expect(() => enc.decrypt([v, iv, tag, flipped.toString('base64')].join(':'))).toThrow();
    const badTag = Buffer.from(tag, 'base64');
    badTag[0] ^= 1;
    expect(() => enc.decrypt([v, iv, badTag.toString('base64'), ct].join(':'))).toThrow();
  });

  it('gagal dengan kunci lain', () => {
    const ct = new EncryptionService(key).encrypt('x');
    expect(() => new EncryptionService(randomBytes(32).toString('base64')).decrypt(ct)).toThrow();
  });

  it('menolak kunci yang bukan 32 byte', () => {
    expect(() => new EncryptionService(randomBytes(16).toString('base64'))).toThrow(/32 byte/);
    expect(() => new EncryptionService('')).toThrow();
  });
});
