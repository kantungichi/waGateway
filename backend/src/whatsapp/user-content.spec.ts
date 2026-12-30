import { proto } from '@whiskeysockets/baileys';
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
  it('pembungkus album diabaikan; foto dan video di dalamnya tetap pesan pengguna', () => {
    const messageContextInfo = {
      messageAssociation: { associationType: proto.MessageAssociation.AssociationType.MEDIA_ALBUM, parentMessageKey: { id: 'ALBUM1' } },
    };
    expect(isUserContent({ message: { messageContextInfo: {}, albumMessage: { expectedImageCount: 3 } } })).toBe(false);
    expect(isUserContent({ message: { messageContextInfo, imageMessage: { mimetype: 'image/jpeg' } } })).toBe(true);
    expect(isUserContent({ message: { messageContextInfo, associatedChildMessage: { message: { videoMessage: { mimetype: 'video/mp4' } } } } })).toBe(true);
  });
});
