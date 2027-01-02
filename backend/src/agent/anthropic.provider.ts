import Anthropic from '@anthropic-ai/sdk';
import { Injectable } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import type { LlmProvider, LlmRequest, LlmResult } from './llm-provider';
import type { ChatTurn } from './prompt-builder';

/** Giliran netral -> format Claude API; gambar dan PDF sebagai base64. */
export function toAnthropicMessages(turns: ChatTurn[]): Anthropic.MessageParam[] {
  return turns.map((t) => ({
    role: t.role,
    content:
      t.raw
        ? (t.raw as Anthropic.ContentBlockParam[])
        : typeof t.content === 'string'
        ? t.content
        : t.content.map((b): Anthropic.ContentBlockParam => {
            if (b.type === 'image') return { type: 'image', source: { type: 'base64', media_type: b.mime, data: b.data } };
            if (b.type === 'pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b.data } };
            if (b.type === 'tool_result') return { type: 'tool_result', tool_use_id: b.id, content: b.text, is_error: b.isError };
            return { type: 'text', text: b.text };
          }),
  }));
}

/**
 * Claude API (API key prabayar dari Claude Console, FR-I3). SDK sendiri yang
 * mengulang error sementara (429, 5xx, koneksi), sesuai `llm.retry_max`.
 */
@Injectable()
export class AnthropicProvider implements LlmProvider {
  private client?: { key: string; retries: number; timeout: number; sdk: Anthropic };

  constructor(private readonly settings: SettingsService) {}

  private sdk(): Anthropic {
    const key = this.settings.getSecret('llm.api_key');
    if (!key) throw new Error('API key Claude belum diisi (Pengaturan)');
    const retries = this.settings.num('llm.retry_max');
    const timeout = this.settings.num('llm.timeout_ms');
    if (!this.client || this.client.key !== key || this.client.retries !== retries || this.client.timeout !== timeout) {
      this.client = { key, retries, timeout, sdk: new Anthropic({ apiKey: key, maxRetries: retries, timeout }) };
    }
    return this.client.sdk;
  }

  async complete(req: LlmRequest): Promise<LlmResult> {
    const res = await this.sdk().messages.create({
      model: req.model,
      max_tokens: req.maxTokens,
      system: req.system,
      messages: toAnthropicMessages(req.messages),
      ...(req.tools?.length
        ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })), ...(req.noMoreTools ? { tool_choice: { type: 'none' as const } } : {}) }
        : {}),
      ...(req.effort ? { output_config: { effort: req.effort as 'low' | 'medium' | 'high' } } : {}),
    });
    // Penolakan model (refusal) dianggap tanpa jawaban: chat ditandai butuh manusia.
    const text = res.stop_reason === 'refusal' ? '' : res.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
    return {
      text,
      model: res.model,
      stopReason: res.stop_reason ?? null,
      // Hanya bila model selesai menulis panggilannya; `max_tokens` bisa memotong parameter.
      toolCalls: res.stop_reason === 'tool_use' ? res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input })) : [],
      raw: res.content,
      usage: {
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
      },
    };
  }
}
