import { isGroupJid, normalizePhone, toPhoneJid } from './phone';

describe('normalizePhone (FR-B2)', () => {
  it.each([
    ['081234567890', '6281234567890'],
    ['6281234567890', '6281234567890'],
    ['+62 812-3456-7890', '6281234567890'],
    ['81234567890', '6281234567890'],
    ['6281234567890@s.whatsapp.net', '6281234567890'],
    ['6281234567890:12@s.whatsapp.net', '6281234567890'],
  ])('%s -> %s', (input, out) => expect(normalizePhone(input)).toBe(out));

  it.each([[''], ['abc'], ['0812'], ['123@lid'], ['120363000000@g.us'], [null], [undefined]])('tidak valid: %s', (input) => {
    expect(normalizePhone(input as string)).toBeNull();
  });

  it('toPhoneJid dan isGroupJid', () => {
    expect(toPhoneJid('0812 3456 7890')).toBe('6281234567890@s.whatsapp.net');
    expect(isGroupJid('120363000000@g.us')).toBe(true);
    expect(isGroupJid('123@lid')).toBe(false);
  });
});
