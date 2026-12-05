var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// ../src/core/cors.ts
function parseAllowedOrigins(value) {
  return (value ?? "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
}
__name(parseAllowedOrigins, "parseAllowedOrigins");
function isOriginAllowed(origin, allowed) {
  if (!origin) return false;
  return allowed.includes(origin.replace(/\/$/, ""));
}
__name(isOriginAllowed, "isOriginAllowed");
function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin"
  };
}
__name(corsHeaders, "corsHeaders");

// ../src/core/payload.ts
var LIMITS = { maxBytes: 16e3, maxMessages: 30, maxMessageChars: 4e3, maxTokens: 400 };
function parseChatRequest(raw, limits = LIMITS) {
  if (new TextEncoder().encode(raw).length > limits.maxBytes) return { ok: false, status: 413, error: "payload_too_large" };
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
  const d = data;
  if (!d || !Array.isArray(d.messages) || d.messages.length === 0) return { ok: false, status: 400, error: "no_messages" };
  if (d.messages.length > limits.maxMessages) return { ok: false, status: 413, error: "too_many_messages" };
  for (const m of d.messages) {
    if (!m || typeof m.content !== "string" || !["system", "user", "assistant"].includes(m.role)) return { ok: false, status: 400, error: "bad_message" };
    if (m.content.length > limits.maxMessageChars) return { ok: false, status: 413, error: "message_too_long" };
  }
  const maxTokens = Math.min(Math.max(Number(d.maxTokens) || 300, 16), limits.maxTokens);
  return { ok: true, value: { messages: d.messages, maxTokens } };
}
__name(parseChatRequest, "parseChatRequest");

// ../src/core/ratelimit.ts
var WindowLimiter = class {
  constructor(limit, windowMs, maxKeys = 5e3) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }
  limit;
  windowMs;
  maxKeys;
  static {
    __name(this, "WindowLimiter");
  }
  hits = /* @__PURE__ */ new Map();
  allow(key, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h || now - h.start >= this.windowMs) {
      if (this.hits.size >= this.maxKeys) this.prune(now);
      this.hits.set(key, { start: now, count: 1 });
      return true;
    }
    h.count++;
    return h.count <= this.limit;
  }
  prune(now) {
    for (const [k, v] of this.hits) if (now - v.start >= this.windowMs) this.hits.delete(k);
    if (this.hits.size >= this.maxKeys) this.hits.clear();
  }
};

// ../src/core/sentences.ts
var ABBREV = /(?<![A-Za-zÄÖÜäöüß])(?:z\.\s?B|d\.\s?h|u\.\s?a|bzw|ca|vgl|usw|etc|Dr|Hr|Fr|Nr|Mr|Mrs|St|e\.\s?g|i\.\s?e)\.$/i;
function splitSentences(buffer, flush = false) {
  const sentences = [];
  let start = 0;
  for (let i = 0; i < buffer.length; i++) {
    const c = buffer[i];
    if (c !== "." && c !== "!" && c !== "?" && c !== "\u2026" && c !== "\n") continue;
    const next = buffer[i + 1];
    const atEnd = next === void 0;
    if (c !== "\n") {
      if (!atEnd && !/\s/.test(next)) continue;
      if (atEnd && !flush) continue;
    }
    const chunk = buffer.slice(start, i + 1);
    if (c === "." && ABBREV.test(chunk.trim())) continue;
    if (c === "." && /\d\.$/.test(chunk.trim()) && next === " " && /^\s*[a-zäöü0-9]/.test(buffer.slice(i + 1, i + 3))) continue;
    const t = chunk.trim();
    if (t) sentences.push(t);
    start = i + 1;
  }
  let rest = buffer.slice(start);
  if (flush) {
    const t = rest.trim();
    if (t) sentences.push(t);
    rest = "";
  }
  return { sentences, rest };
}
__name(splitSentences, "splitSentences");

// ../src/core/adapter.ts
async function* sseDeltas(body) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      const d2 = extractDelta(line);
      if (d2) yield d2;
    }
  }
  const d = extractDelta(buf.trim());
  if (d) yield d;
}
__name(sseDeltas, "sseDeltas");
function extractDelta(line) {
  if (!line.startsWith("data:")) return "";
  const p = line.slice(5).trim();
  if (!p || p === "[DONE]") return "";
  try {
    const j = JSON.parse(p);
    if (typeof j.response === "string") return j.response;
    const c = j.choices?.[0]?.delta?.content;
    return typeof c === "string" ? c : "";
  } catch {
    return "";
  }
}
__name(extractDelta, "extractDelta");

// src/modelerror.ts
function isModelUnavailable(message) {
  return /no such model|model.*(not found|deprecat|retired|discontinued|unavailable)|deprecat.*model|unknown model|\b5007\b|upstream_(404|410)\b/i.test(message);
}
__name(isModelUnavailable, "isModelUnavailable");

// src/adapters.ts
var DEFAULT_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
function createAdapter(env) {
  if ((env.LLM_PROVIDER ?? "workers-ai") === "openai-compat") {
    return {
      name: "openai-compat",
      async stream(messages, maxTokens) {
        const r = await fetch(`${env.LLM_BASE_URL}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.LLM_API_KEY}` },
          body: JSON.stringify({ model: env.LLM_MODEL, messages, max_tokens: maxTokens, stream: true })
        });
        if (!r.ok || !r.body) throw new Error("upstream_" + r.status);
        return sseDeltas(r.body);
      }
    };
  }
  return {
    name: "workers-ai",
    async stream(messages, maxTokens) {
      if (!env.AI) throw new Error("no_ai_binding");
      const body = await env.AI.run(env.LLM_MODEL ?? DEFAULT_MODEL, { messages, max_tokens: maxTokens, stream: true });
      return sseDeltas(body);
    }
  };
}
__name(createAdapter, "createAdapter");

// src/index.ts
var fallback = new WindowLimiter(20, 6e4);
var index_default = {
  async fetch(req, env) {
    const origin = req.headers.get("Origin");
    const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    if (!isOriginAllowed(origin, allowed)) return new Response("forbidden", { status: 403 });
    const cors = corsHeaders(origin);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return new Response("method_not_allowed", { status: 405, headers: cors });
    const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
    const ok = env.RL ? (await env.RL.limit({ key: ip })).success : fallback.allow(ip);
    if (!ok) return new Response("rate_limited", { status: 429, headers: { ...cors, "Retry-After": "30" } });
    const parsed = parseChatRequest(await req.text());
    if (!parsed.ok) return new Response(parsed.error, { status: parsed.status, headers: cors });
    let deltas;
    try {
      deltas = await createAdapter(env).stream(parsed.value.messages, parsed.value.maxTokens ?? 300);
    } catch (e) {
      return new Response(isModelUnavailable(String(e?.message ?? e)) ? "model_unavailable" : "upstream_error", { status: 502, headers: cors });
    }
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(ctrl) {
        const send = /* @__PURE__ */ __name((event, data) => ctrl.enqueue(enc.encode(`event: ${event}
data: ${JSON.stringify(data)}

`)), "send");
        let buf = "";
        try {
          for await (const d of deltas) {
            buf += d;
            const r = splitSentences(buf);
            buf = r.rest;
            for (const s of r.sentences) send("sentence", { text: s });
          }
          for (const s of splitSentences(buf, true).sentences) send("sentence", { text: s });
          send("done", {});
        } catch {
          send("error", { error: "stream_failed" });
        }
        ctrl.close();
      }
    });
    return new Response(stream, { headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
