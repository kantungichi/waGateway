import { ReplyQueue } from './reply-queue';

describe('ReplyQueue', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const make = (handler: (k: string) => Promise<void>) =>
    new ReplyQueue<string>({ window: () => ({ minMs: 3000, maxMs: 5000 }), handler });

  it('pesan beruntun digabung jadi satu job', async () => {
    const calls: string[] = [];
    const q = make(async (k) => void calls.push(k));
    q.enqueue('c1');
    await jest.advanceTimersByTimeAsync(1000);
    q.enqueue('c1');
    await jest.advanceTimersByTimeAsync(1000);
    q.enqueue('c1');
    await jest.advanceTimersByTimeAsync(2999);
    expect(calls).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(['c1']);
  });

  it('paling lambat maxMs setelah pesan pertama', async () => {
    const calls: number[] = [];
    const q = make(async () => void calls.push(Date.now()));
    const start = Date.now();
    for (let i = 0; i < 6; i++) {
      q.enqueue('c1');
      await jest.advanceTimersByTimeAsync(1000);
    }
    expect(calls).toHaveLength(1);
    expect(calls[0] - start).toBe(5000);
  });

  it('satu job per chat; pesan saat job berjalan memicu satu job lagi', async () => {
    let active = 0;
    let maxActive = 0;
    let runs = 0;
    const q = make(async () => {
      active++;
      runs++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 10_000));
      active--;
    });
    q.enqueue('c1');
    await jest.advanceTimersByTimeAsync(3000); // job 1 mulai
    q.enqueue('c1');
    q.enqueue('c1');
    await jest.advanceTimersByTimeAsync(10_000); // job 1 selesai, job 2 dijadwalkan
    await jest.advanceTimersByTimeAsync(3000 + 10_000);
    expect(runs).toBe(2);
    expect(maxActive).toBe(1);
    expect(q.pending()).toBe(0);
  });

  it('chat berbeda berjalan terpisah; error tidak menghentikan antrian', async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const q = new ReplyQueue<string>({
      window: () => ({ minMs: 3000, maxMs: 5000 }),
      handler: async (k) => {
        calls.push(k);
        if (k === 'bad') throw new Error('x');
      },
      onError: (k) => errors.push(k),
    });
    q.enqueue('bad');
    q.enqueue('c2');
    await jest.advanceTimersByTimeAsync(3000);
    expect(calls.sort()).toEqual(['bad', 'c2']);
    expect(errors).toEqual(['bad']);
    q.enqueue('bad');
    await jest.advanceTimersByTimeAsync(3000);
    expect(calls).toHaveLength(3);
  });
});
