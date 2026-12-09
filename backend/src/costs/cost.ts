/**
 * Harga per juta token (USD), dibaca dari setting `llm.prices` (FR-J5).
 * Tarif "long" berlaku bila total token prompt melewati `long_threshold`.
 */
export interface ModelPrice {
  input: number;
  output: number;
  cache_read?: number;
  cache_write?: number;
  long_threshold?: number;
  long_input?: number;
  long_output?: number;
  long_cache_read?: number;
  long_cache_write?: number;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export function computeCostUsd(u: Usage, p: ModelPrice): number {
  const cr = u.cacheReadTokens ?? 0;
  const cw = u.cacheWriteTokens ?? 0;
  const promptTokens = u.inputTokens + cr + cw;
  const long = p.long_threshold !== undefined && promptTokens > p.long_threshold;
  const pick = (normal: number | undefined, longer: number | undefined, fallback: number) =>
    (long ? (longer ?? normal) : normal) ?? fallback;
  const inRate = pick(p.input, p.long_input, 0);
  const outRate = pick(p.output, p.long_output, 0);
  const crRate = pick(p.cache_read, p.long_cache_read, inRate);
  const cwRate = pick(p.cache_write, p.long_cache_write, inRate);
  const usd = (u.inputTokens * inRate + u.outputTokens * outRate + cr * crRate + cw * cwRate) / 1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}
