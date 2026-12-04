import type { ChatMessage } from './payload';

/** Austauschbarer LLM-Anbieter. Liefert einen Stream aus Text-Stücken (Deltas). */
export interface LlmAdapter {
  readonly name: string;
  stream(messages: ChatMessage[], maxTokens: number): Promise<AsyncIterable<string>>;
}

/** Wandelt SSE-Zeilen ("data: {...}") im OpenAI- oder Workers-AI-Format in Text-Deltas. */
export async function* sseDeltas(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      const d = extractDelta(line);
      if (d) yield d;
    }
  }
  const d = extractDelta(buf.trim());
  if (d) yield d;
}

export function extractDelta(line: string): string {
  if (!line.startsWith('data:')) return '';
  const p = line.slice(5).trim();
  if (!p || p === '[DONE]') return '';
  try {
    const j = JSON.parse(p);
    if (typeof j.response === 'string') return j.response; // Workers AI
    const c = j.choices?.[0]?.delta?.content; // OpenAI-kompatibel (Groq u. a.)
    return typeof c === 'string' ? c : '';
  } catch { return ''; }
}
