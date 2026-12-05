import type { ChatMessage } from '../core/payload';
import { parseSse } from '../core/sse';

export interface StreamTimings { sentAt: number; firstSentenceAt?: number; doneAt?: number }

export class ChatError extends Error {
  constructor(public code: string, public status = 0) { super(code); }
}

/** Ruft den Worker auf und meldet jeden Satz, sobald er ankommt. */
export async function streamChat(
  url: string,
  messages: ChatMessage[],
  onSentence: (text: string) => void,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  now: () => number = () => performance.now(),
  maxTokens = 200,
): Promise<StreamTimings> {
  const t: StreamTimings = { sentAt: now() };
  let res: Response;
  try {
    res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages, maxTokens }), signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ChatError('network');
  }
  if (!res.ok || !res.body) {
    if (res.status === 502) { try { if ((await res.text()).trim() === 'model_unavailable') throw new ChatError('model_unavailable', 502); } catch (e) { if (e instanceof ChatError) throw e; } }
    throw new ChatError(res.status === 429 ? 'rate_limited' : 'http_' + res.status, res.status);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const { events, rest } = parseSse(buf);
    buf = rest;
    for (const ev of events) {
      if (ev.event === 'sentence') {
        try {
          const text = String(JSON.parse(ev.data).text ?? '');
          if (text) { t.firstSentenceAt ??= now(); onSentence(text); }
        } catch { /* ignorieren */ }
      } else if (ev.event === 'error') throw new ChatError('stream_failed');
    }
  }
  t.doneAt = now();
  return t;
}
