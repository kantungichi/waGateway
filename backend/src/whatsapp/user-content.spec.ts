import { isUserContent } from './baileys.gateway';

describe('isUserContent', () => {
  it('pesan sistem diabaikan', () => {
    expect(isUserContent({ message: { protocolMessage: { type: 3 } } })).toBe(false);
    expect(isUserContent({ message: {} })).toBe(false);
  });
  it('teks, media, dan teks + sender key dianggap pesan pengguna', () => {
    expect(isUserContent({ message: { conversation: 'halo' } })).toBe(true);
    expect(isUserContent({ message: { imageMessage: { mimetype: 'image/jpeg' } } })).toBe(true);
    expect(isUserContent({ message: { senderKeyDistributionMessage: {}, conversation: 'halo grup' } })).toBe(true);
  });
});
