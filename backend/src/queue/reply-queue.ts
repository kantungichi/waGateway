/**
 * Antrian balasan in-process (keputusan sesi 1a: tanpa Redis).
 * - Debounce per chat: pesan beruntun digabung. Job berjalan `minMs` setelah
 *   pesan terakhir, tetapi paling lambat `maxMs` setelah pesan pertama.
 * - Satu job per chat pada satu waktu; pesan yang masuk saat job berjalan
 *   menjadwalkan satu job lagi setelahnya.
 * Retry untuk error model ditangani di handler (hanya error sementara).
 */
export interface ReplyQueueOptions<K> {
  window: () => { minMs: number; maxMs: number };
  handler: (key: K) => Promise<void>;
  onError?: (key: K, err: unknown) => void;
}

interface Slot {
  timer?: NodeJS.Timeout;
  firstAt?: number;
  running: boolean;
  rerun: boolean;
}

export class ReplyQueue<K extends string | number> {
  private readonly slots = new Map<K, Slot>();
  private stopped = false;

  constructor(private readonly opts: ReplyQueueOptions<K>) {}

  enqueue(key: K): void {
    if (this.stopped) return;
    const slot = this.slots.get(key) ?? { running: false, rerun: false };
    this.slots.set(key, slot);
    if (slot.running) {
      slot.rerun = true;
      return;
    }
    this.schedule(key, slot);
  }

  private schedule(key: K, slot: Slot) {
    const { minMs, maxMs } = this.opts.window();
    const now = Date.now();
    slot.firstAt ??= now;
    const delay = Math.max(0, Math.min(minMs, slot.firstAt + maxMs - now));
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = setTimeout(() => void this.run(key, slot), delay);
  }

  private async run(key: K, slot: Slot) {
    slot.timer = undefined;
    slot.firstAt = undefined;
    slot.running = true;
    try {
      await this.opts.handler(key);
    } catch (err) {
      this.opts.onError?.(key, err);
    } finally {
      slot.running = false;
      if (slot.rerun && !this.stopped) {
        slot.rerun = false;
        this.schedule(key, slot);
      } else if (!slot.timer) {
        this.slots.delete(key);
      }
    }
  }

  pending(): number {
    return this.slots.size;
  }

  stop(): void {
    this.stopped = true;
    for (const s of this.slots.values()) if (s.timer) clearTimeout(s.timer);
    this.slots.clear();
  }
}
