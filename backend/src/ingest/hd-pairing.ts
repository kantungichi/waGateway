import { proto } from '@whiskeysockets/baileys';

/**
 * Pasangan SD/HD (FR-G5, temuan Fase 0). Pesan anak HD membawa
 * `associatedChildMessage` dan `messageContextInfo.messageAssociation`
 * dengan `associationType` HD_*_DUAL_UPLOAD yang menunjuk ke induknya.
 * Nilai enum datang sebagai angka pada pesan live, dan sebagai nama pada JSON.
 */
export interface HdChildInfo {
  parentWaMessageId: string;
  associationType: string;
}

const enumName = (v: unknown): string | undefined => {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return proto.MessageAssociation.AssociationType[v];
  return undefined;
};

export function detectHdChild(message: proto.IMessage | null | undefined): HdChildInfo | null {
  if (!message?.associatedChildMessage) return null;
  const assoc =
    message.messageContextInfo?.messageAssociation ??
    message.associatedChildMessage.message?.messageContextInfo?.messageAssociation;
  const type = enumName(assoc?.associationType);
  const parentId = assoc?.parentMessageKey?.id;
  if (!type || !/^HD_[A-Z]+_DUAL_UPLOAD$/.test(type) || !parentId) return null;
  return { parentWaMessageId: parentId, associationType: type };
}
