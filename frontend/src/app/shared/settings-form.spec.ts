import type { Setting } from '../core/types';
import { fromDraft, toDraft } from './settings-form';

const s = (type: Setting['type'], value: unknown): Setting => ({ key: 'k', type, value, group: 'g', description: null });

describe('toDraft/fromDraft', () => {
  it('angka: koma desimal diterima, teks kosong ditolak', () => {
    expect(fromDraft(s('number', 1), '0,5')).toBe(0.5);
    expect(() => fromDraft(s('number', 1), '')).toThrow('Harus angka');
    expect(() => fromDraft(s('number', 1), 'abc')).toThrow();
  });
  it('larik teks: satu per baris, baris kosong dibuang', () => {
    const kw = s('json', ['komplain', 'operator']);
    expect(toDraft(kw)).toBe('komplain\noperator');
    expect(fromDraft(kw, 'komplain\n\n  minta admin \n')).toEqual(['komplain', 'minta admin']);
  });
  it('JSON objek: harus valid', () => {
    const h = s('json', { mode: '24h' });
    expect(fromDraft(h, toDraft(h))).toEqual({ mode: '24h' });
    expect(() => fromDraft(h, '{rusak')).toThrow('JSON tidak valid');
  });
  it('secret tidak pernah dimuat ke form', () => {
    expect(toDraft({ ...s('secret', null), isSet: true })).toBe('');
  });
  it('boolean dari teks', () => {
    expect(fromDraft(s('boolean', false), 'true')).toBe(true);
    expect(fromDraft(s('boolean', true), 'false')).toBe(false);
  });
});
