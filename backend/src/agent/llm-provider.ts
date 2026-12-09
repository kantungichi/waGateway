import type { ChatTurn } from './prompt-builder';

/** Lapisan penyedia model yang bisa diganti (PRD § Asumsi). */
export interface LlmRequest {
  model: string;
  system: string;
  messages: ChatTurn[];
  maxTokens: number;
  effort?: string;
}

export interface LlmResult {
  text: string;
  model: string;
  stopReason: string | null;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
}

export interface LlmProvider {
  complete(req: LlmRequest): Promise<LlmResult>;
}

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');
