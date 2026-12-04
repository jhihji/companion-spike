import { describe, it, expect } from 'vitest';
import worker from '../worker/src/index';
import type { Env } from '../worker/src/adapters';

const enc = new TextEncoder();
function fakeAI(chunks: string[]) {
  return { run: async () => new ReadableStream<Uint8Array>({ start(c) { for (const ch of chunks) c.enqueue(enc.encode(`data: ${JSON.stringify({ response: ch })}\n\n`)); c.enqueue(enc.encode('data: [DONE]\n\n')); c.close(); } }) };
}
const base = (over: Partial<Env> = {}): Env => ({ ALLOWED_ORIGINS: 'https://me.github.io', AI: fakeAI(['Hallo! Wie ', 'geht es dir? Gut']), ...over });
const post = (body: unknown, origin = 'https://me.github.io') =>
  new Request('https://w.example/', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const msgs = { messages: [{ role: 'user', content: 'Hi' }] };

describe('worker', () => {
  it('blockt fremde Origin', async () => {
    expect((await worker.fetch(post(msgs, 'https://evil.com'), base())).status).toBe(403);
  });
  it('beantwortet Preflight', async () => {
    const r = await worker.fetch(new Request('https://w.example/', { method: 'OPTIONS', headers: { Origin: 'https://me.github.io' } }), base());
    expect(r.status).toBe(204);
  });
  it('streamt Sätze einzeln', async () => {
    const r = await worker.fetch(post(msgs), base());
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).toContain('event: sentence\ndata: {"text":"Hallo!"}');
    expect(text).toContain('{"text":"Wie geht es dir?"}');
    expect(text).toContain('{"text":"Gut"}');
    expect(text).toContain('event: done');
  });
  it('weist zu große Anfragen ab', async () => {
    const r = await worker.fetch(post({ messages: [{ role: 'user', content: 'x'.repeat(17000) }] }), base());
    expect(r.status).toBe(413);
  });
  it('429 bei Rate-Limit', async () => {
    const r = await worker.fetch(post(msgs), base({ RL: { limit: async () => ({ success: false }) } }));
    expect(r.status).toBe(429);
  });
  it('502 wenn Anbieter ausfällt, ohne Inhalte', async () => {
    const r = await worker.fetch(post(msgs), base({ AI: { run: async () => { throw new Error('boom Hi'); } } }));
    expect(r.status).toBe(502);
    expect(await r.text()).toBe('upstream_error');
  });
  it('405 bei GET', async () => {
    const r = await worker.fetch(new Request('https://w.example/', { headers: { Origin: 'https://me.github.io' } }), base());
    expect(r.status).toBe(405);
  });
});
