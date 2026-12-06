import { sseDeltas, type LlmAdapter } from '../../src/core/adapter';
import type { ChatMessage } from '../../src/core/payload';

export interface Env {
  AI?: { run(model: string, input: unknown): Promise<ReadableStream<Uint8Array>> };
  LLM_PROVIDER?: string; // "workers-ai" (Standard) | "openai-compat"
  LLM_MODEL?: string;
  LLM_BASE_URL?: string; // nur openai-compat, z. B. https://api.groq.com/openai/v1
  LLM_API_KEY?: string; // Secret, nur openai-compat
  ALLOWED_ORIGINS?: string;
  PUSH_KV?: { get(k: string): Promise<string | null>; put(k: string, v: string): Promise<void> };
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  RL?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

const DEFAULT_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';

export function createAdapter(env: Env): LlmAdapter {
  if ((env.LLM_PROVIDER ?? 'workers-ai') === 'openai-compat') {
    return {
      name: 'openai-compat',
      async stream(messages: ChatMessage[], maxTokens: number) {
        const r = await fetch(`${env.LLM_BASE_URL}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.LLM_API_KEY}` },
          body: JSON.stringify({ model: env.LLM_MODEL, messages, max_tokens: maxTokens, stream: true }),
        });
        if (!r.ok || !r.body) throw new Error('upstream_' + r.status);
        return sseDeltas(r.body);
      },
    };
  }
  return {
    name: 'workers-ai',
    async stream(messages: ChatMessage[], maxTokens: number) {
      if (!env.AI) throw new Error('no_ai_binding');
      const body = await env.AI.run(env.LLM_MODEL ?? DEFAULT_MODEL, { messages, max_tokens: maxTokens, stream: true });
      return sseDeltas(body);
    },
  };
}
