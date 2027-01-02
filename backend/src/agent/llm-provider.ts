import type { ChatTurn } from './prompt-builder';

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}
export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

/** Lapisan penyedia model yang bisa diganti (PRD § Asumsi). */
export interface LlmRequest {
  model: string;
  system: string;
  messages: ChatTurn[];
  maxTokens: number;
  effort?: string;
  tools?: ToolDef[];
  /** Batas panggilan tercapai: model harus menjawab tanpa tool. */
  noMoreTools?: boolean;
}

export interface LlmResult {
  text: string;
  model: string;
  stopReason: string | null;
  toolCalls?: ToolCall[];
  /** Isi asli giliran model; dikirim balik apa adanya bersama hasil tool. */
  raw?: unknown;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
}

export interface LlmProvider {
  complete(req: LlmRequest): Promise<LlmResult>;
}

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');
