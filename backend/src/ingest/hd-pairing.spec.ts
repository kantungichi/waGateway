import { proto } from '@whiskeysockets/baileys';
import { detectHdChild } from './hd-pairing';

const child = (associationType: unknown, parentId = 'PARENT1'): proto.IMessage =>
  ({
    messageContextInfo: { messageAssociation: { associationType, parentMessageKey: { id: parentId } } },
    associatedChildMessage: { message: { videoMessage: { mimetype: 'video/mp4' } } },
  }) as unknown as proto.IMessage;

describe('detectHdChild (FR-G5)', () => {
  it('angka enum (pesan live): video dan foto HD', () => {
    const A = proto.MessageAssociation.AssociationType;
    expect(detectHdChild(child(A.HD_VIDEO_DUAL_UPLOAD))).toEqual({
      parentWaMessageId: 'PARENT1',
      associationType: 'HD_VIDEO_DUAL_UPLOAD',
    });
    expect(detectHdChild(child(A.HD_IMAGE_DUAL_UPLOAD))?.associationType).toBe('HD_IMAGE_DUAL_UPLOAD');
  });
  it('nama enum (JSON tersimpan)', () => {
    expect(detectHdChild(child('HD_VIDEO_DUAL_UPLOAD'))?.parentWaMessageId).toBe('PARENT1');
  });
  it('pesan induk SD dan pesan biasa bukan anak', () => {
    expect(detectHdChild({ videoMessage: { contextInfo: { pairedMediaType: 1 } } } as proto.IMessage)).toBeNull();
    expect(detectHdChild({ conversation: 'halo' })).toBeNull();
    expect(detectHdChild(undefined)).toBeNull();
  });
  it('asosiasi lain atau tanpa ID induk diabaikan', () => {
    expect(detectHdChild(child('MEDIA_ALBUM'))).toBeNull();
    expect(detectHdChild(child('HD_VIDEO_DUAL_UPLOAD', ''))).toBeNull();
  });
});
