import { computeCostUsd, type ModelPrice } from './cost';

// Harga Haiku 5.5 per docs Claude (dicek 10 Des 2026).
const haiku: ModelPrice = {
  input: 0.1,
  output: 0.5,
  cache_read: 0.01,
  cache_write: 0.125,
  long_threshold: 100_000,
  long_input: 0.5,
  long_output: 2.5,
  long_cache_read: 0.05,
  long_cache_write: 0.625,
};

describe('computeCostUsd (FR-I1)', () => {
  it('prompt pendek', () => {
    // 5.000 masuk * 0,10 + 300 keluar * 0,50 = 0,0005 + 0,00015
    expect(computeCostUsd({ inputTokens: 5000, outputTokens: 300 }, haiku)).toBeCloseTo(0.00065, 6);
  });
  it('cache read dan write', () => {
    // 10.000 * 0,01 + 10.000 * 0,125, di bawah ambang 100k
    expect(computeCostUsd({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 10_000, cacheWriteTokens: 10_000 }, haiku)).toBeCloseTo(
      0.00135,
      6,
    );
  });
  it('prompt di atas ambang memakai tarif panjang', () => {
    expect(computeCostUsd({ inputTokens: 200_000, outputTokens: 1000 }, haiku)).toBeCloseTo(0.1 + 0.0025, 6);
  });
  it('tanpa tarif cache memakai tarif input', () => {
    expect(computeCostUsd({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }, { input: 1, output: 2 })).toBe(1);
  });
});
