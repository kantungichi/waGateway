import { type HdFile, HdPairer, type HdStore } from './hd-pairer';

class MemStore implements HdStore {
  parents = new Map<string, bigint>();
  hd = new Map<bigint, HdFile>();
  orphans: { sessionId: string; parent: string; file: HdFile }[] = [];
  async findParentMediaId(s: string, p: string) {
    return this.parents.get(`${s}/${p}`) ?? null;
  }
  async attachHd(id: bigint, f: HdFile) {
    this.hd.set(id, f);
  }
  async saveOrphan(sessionId: string, parent: string, file: HdFile) {
    this.orphans.push({ sessionId, parent, file });
  }
  async takeOrphans(s: string, p: string) {
    const out = this.orphans.filter((o) => o.sessionId === s && o.parent === p).map((o) => o.file);
    this.orphans = this.orphans.filter((o) => !(o.sessionId === s && o.parent === p));
    return out;
  }
}

const file: HdFile = { waMessageId: 'CHILD1', sha256: 'hd', path: '/m/hd.mp4', size: 2 };

describe('HdPairer (FR-G5)', () => {
  it('induk dulu: anak langsung ditempel', async () => {
    const s = new MemStore();
    s.parents.set('SMA/P1', 10n);
    expect(await new HdPairer(s).onChild('SMA', 'P1', file)).toBe('attached');
    expect(s.hd.get(10n)).toEqual(file);
  });

  it('anak dulu: disimpan yatim, ditempel saat induk tiba', async () => {
    const s = new MemStore();
    const p = new HdPairer(s);
    expect(await p.onChild('SMA', 'P1', file)).toBe('orphaned');
    expect(s.hd.size).toBe(0);
    s.parents.set('SMA/P1', 10n);
    expect(await p.onParentStored('SMA', 'P1', 10n)).toBe(1);
    expect(s.hd.get(10n)).toEqual(file);
    expect(s.orphans).toHaveLength(0);
  });

  it('anak tanpa induk tetap yatim; sesi lain tidak tercampur', async () => {
    const s = new MemStore();
    const p = new HdPairer(s);
    await p.onChild('SMA', 'P1', file);
    expect(await p.onParentStored('SMP', 'P1', 99n)).toBe(0);
    expect(s.orphans).toHaveLength(1);
  });
});
