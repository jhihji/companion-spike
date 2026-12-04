export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface ChatRequest { messages: ChatMessage[]; maxTokens?: number }

export const LIMITS = { maxBytes: 16_000, maxMessages: 30, maxMessageChars: 4_000, maxTokens: 400 };

export type Parsed = { ok: true; value: ChatRequest } | { ok: false; status: number; error: string };

/** Validiert Größe und Form der Anfrage. Gibt nie Inhalte in Fehlermeldungen zurück. */
export function parseChatRequest(raw: string, limits = LIMITS): Parsed {
  if (new TextEncoder().encode(raw).length > limits.maxBytes) return { ok: false, status: 413, error: 'payload_too_large' };
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return { ok: false, status: 400, error: 'invalid_json' }; }
  const d = data as Partial<ChatRequest> | null;
  if (!d || !Array.isArray(d.messages) || d.messages.length === 0) return { ok: false, status: 400, error: 'no_messages' };
  if (d.messages.length > limits.maxMessages) return { ok: false, status: 413, error: 'too_many_messages' };
  for (const m of d.messages) {
    if (!m || typeof m.content !== 'string' || !['system', 'user', 'assistant'].includes(m.role)) return { ok: false, status: 400, error: 'bad_message' };
    if (m.content.length > limits.maxMessageChars) return { ok: false, status: 413, error: 'message_too_long' };
  }
  const maxTokens = Math.min(Math.max(Number(d.maxTokens) || 300, 16), limits.maxTokens);
  return { ok: true, value: { messages: d.messages as ChatMessage[], maxTokens } };
}
