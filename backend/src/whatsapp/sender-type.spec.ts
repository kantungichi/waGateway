import { classifySender } from './sender-type';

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
