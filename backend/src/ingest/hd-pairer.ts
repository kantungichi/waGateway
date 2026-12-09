/**
 * Menempelkan varian HD ke media pesan induk (FR-G5), tahan urutan:
 * anak bisa tiba sebelum induknya (disimpan sebagai yatim lalu ditempel).
 */
export interface HdFile {
  waMessageId: string;
  sha256: string | null;
  path: string | null;
  size: number | null;
}

export interface HdStore {
  /** ID media pesan induk, bila induk sudah tersimpan dan punya media. */
  findParentMediaId(sessionId: string, parentWaMessageId: string): Promise<bigint | null>;
  attachHd(mediaId: bigint, file: HdFile): Promise<void>;
  saveOrphan(sessionId: string, parentWaMessageId: string, file: HdFile): Promise<void>;
  /** Ambil dan hapus yatim untuk induk ini. */
  takeOrphans(sessionId: string, parentWaMessageId: string): Promise<HdFile[]>;
}

export class HdPairer {
  constructor(private readonly store: HdStore) {}

  /** Pesan anak HD tiba. Hasil: 'attached' atau 'orphaned'. */
  async onChild(sessionId: string, parentWaMessageId: string, file: HdFile): Promise<'attached' | 'orphaned'> {
    const mediaId = await this.store.findParentMediaId(sessionId, parentWaMessageId);
    if (mediaId !== null) {
      await this.store.attachHd(mediaId, file);
      return 'attached';
    }
    await this.store.saveOrphan(sessionId, parentWaMessageId, file);
    return 'orphaned';
  }

  /** Pesan induk (dengan media) baru tersimpan: tempelkan yatim yang menunggu. */
  async onParentStored(sessionId: string, parentWaMessageId: string, mediaId: bigint): Promise<number> {
    const orphans = await this.store.takeOrphans(sessionId, parentWaMessageId);
    // Bila lebih dari satu (tidak lazim), yang terakhir dipakai.
    const last = orphans[orphans.length - 1];
    if (last) await this.store.attachHd(mediaId, last);
    return orphans.length;
  }
}
