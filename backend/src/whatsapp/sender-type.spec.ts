import { classifySender, resolveSenderType } from './sender-type';

describe('classifySender (PRD § D)', () => {
  const sent = new Set(['BACKEND1']);
  const isSent = (id: string) => sent.has(id);

  it('pesan bukan fromMe = kontak', () => {
    expect(classifySender({ id: 'BACKEND1', fromMe: false }, isSent)).toBe('contact');
  });
  it('fromMe dengan ID yang dikirim backend = backend', () => {
    expect(classifySender({ id: 'BACKEND1', fromMe: true }, isSent)).toBe('backend');
  });
  it('fromMe dengan ID tak dikenal = manusia dari HP', () => {
    expect(classifySender({ id: 'PHONE1', fromMe: true }, isSent)).toBe('human_phone');
  });
  it('fromMe tanpa ID = manusia dari HP', () => {
    expect(classifySender({ fromMe: true }, isSent)).toBe('human_phone');
  });
});

describe('resolveSenderType', () => {
  it('baris yang dicatat backend menentukan ai atau human_web', () => {
    expect(resolveSenderType('backend', 'ai')).toBe('ai');
    expect(resolveSenderType('backend', 'human_web')).toBe('human_web');
  });
  it('setelah restart (memori kosong) ID tetap dikenali dari DB', () => {
    expect(resolveSenderType('human_phone', 'ai')).toBe('ai');
  });
  it('tanpa catatan: kontak tetap kontak, fromMe jadi HP', () => {
    expect(resolveSenderType('contact', undefined)).toBe('contact');
    expect(resolveSenderType('human_phone', undefined)).toBe('human_phone');
    expect(resolveSenderType('backend', undefined)).toBe('human_phone');
  });
});
