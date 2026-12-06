import { corsHeaders, isOriginAllowed, parseAllowedOrigins } from '../../src/core/cors';
import { parseChatRequest } from '../../src/core/payload';
import { WindowLimiter } from '../../src/core/ratelimit';
import { splitSentences } from '../../src/core/sentences';
import { isModelUnavailable } from '../../src/core/modelerror';
import { createAdapter, type Env } from './adapters';
import { handlePush, runPushCron } from './push';

// Zustandsloser Proxy: kein Speichern, kein console.log von Nutzertext.
const fallback = new WindowLimiter(20, 60_000);

export default {
  async fetch(req: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const origin = req.headers.get('Origin');
    const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    if (!isOriginAllowed(origin, allowed)) return new Response('forbidden', { status: 403 });
    const cors = corsHeaders(origin as string);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const path = new URL(req.url).pathname;
    if (path.startsWith('/push/')) return handlePush(path, req, env, cors, ctx);
    if (req.method !== 'POST') return new Response('method_not_allowed', { status: 405, headers: cors });

    const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
    const ok = env.RL ? (await env.RL.limit({ key: ip })).success : fallback.allow(ip);
    if (!ok) return new Response('rate_limited', { status: 429, headers: { ...cors, 'Retry-After': '30' } });

    const parsed = parseChatRequest(await req.text());
    if (!parsed.ok) return new Response(parsed.error, { status: parsed.status, headers: cors });

    let deltas: AsyncIterable<string>;
    try {
      deltas = await createAdapter(env).stream(parsed.value.messages, parsed.value.maxTokens ?? 300);
    } catch (e) {
      return new Response(isModelUnavailable(String((e as Error)?.message ?? e)) ? 'model_unavailable' : 'upstream_error', { status: 502, headers: cors });
    }

    // Sätze einzeln als SSE-Events ausliefern (Sprachausgabe startet nach Satz 1).
    const enc = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(ctrl) {
        const send = (event: string, data: unknown) => ctrl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        let buf = '';
        try {
          for await (const d of deltas) {
            buf += d;
            const r = splitSentences(buf);
            buf = r.rest;
            for (const s of r.sentences) send('sentence', { text: s });
          }
          for (const s of splitSentences(buf, true).sentences) send('sentence', { text: s });
          send('done', {});
        } catch {
          send('error', { error: 'stream_failed' });
        }
        ctrl.close();
      },
    });
    return new Response(stream, { headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } });
  },
  async scheduled(_event: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) { ctx.waitUntil(runPushCron(env)); },
};
