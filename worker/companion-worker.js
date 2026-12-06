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

// ../src/core/modelerror.ts
function isModelUnavailable(message) {
  return /no such model|model.*(not found|deprecat|retired|discontinued|unavailable)|deprecat.*model|unknown model|\b5007\b|upstream_(404|410)\b/i.test(message);
}
__name(isModelUnavailable, "isModelUnavailable");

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
    const j2 = JSON.parse(p);
    if (typeof j2.response === "string") return j2.response;
    const c = j2.choices?.[0]?.delta?.content;
    return typeof c === "string" ? c : "";
  } catch {
    return "";
  }
}
__name(extractDelta, "extractDelta");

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

// ../src/core/webpush.ts
var enc = new TextEncoder();
function b64uEncode(b) {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(b64uEncode, "b64uEncode");
function b64uDecode(s) {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const p = t + "=".repeat((4 - t.length % 4) % 4);
  const bin = atob(p);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
__name(b64uDecode, "b64uDecode");
var concat = /* @__PURE__ */ __name((...a) => {
  const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let p = 0;
  for (const x of a) {
    o.set(x, p);
    p += x.length;
  }
  return o;
}, "concat");
async function encryptPayload(text, keys, fixed) {
  const uaPub = b64uDecode(keys.p256dh), auth = b64uDecode(keys.auth);
  if (uaPub.length !== 65 || uaPub[0] !== 4 || auth.length < 16) throw new Error("bad_keys");
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  let asPriv, asPubRaw;
  if (fixed) {
    asPriv = await crypto.subtle.importKey("jwk", fixed.asPrivateJwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const pubJwk = { ...fixed.asPrivateJwk, d: void 0, key_ops: [] };
    delete pubJwk.d;
    asPubRaw = concat(new Uint8Array([4]), b64uDecode(pubJwk.x), b64uDecode(pubJwk.y));
  } else {
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    asPriv = pair.privateKey;
    asPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  }
  const ecdh = await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPriv, 256);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ecdhKey = await crypto.subtle.importKey("raw", ecdh, "HKDF", false, ["deriveBits"]);
  const ikm = new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: auth, info: concat(enc.encode("WebPush: info\0"), uaPub, asPubRaw) }, ecdhKey, 256));
  const ikmKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const cek = new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: enc.encode("Content-Encoding: aes128gcm\0") }, ikmKey, 128));
  const nonce = new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: enc.encode("Content-Encoding: nonce\0") }, ikmKey, 96));
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = concat(enc.encode(text), new Uint8Array([2]));
  if (body.length > 3993) throw new Error("payload_too_large");
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, body));
  const rs = new Uint8Array([0, 0, 16, 0]);
  return concat(salt, rs, new Uint8Array([asPubRaw.length]), asPubRaw, ct);
}
__name(encryptPayload, "encryptPayload");
function vapidJwk(publicKey, privateD) {
  const pub = b64uDecode(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("bad_vapid_public");
  return { kty: "EC", crv: "P-256", x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)), d: privateD, ext: true };
}
__name(vapidJwk, "vapidJwk");
async function vapidAuthHeader(endpoint, publicKey, privateD, subject, nowSec = Math.floor(Date.now() / 1e3)) {
  const aud = new URL(endpoint).origin;
  const head = b64uEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64uEncode(enc.encode(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey("jwk", vapidJwk(publicKey, privateD), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${b64uEncode(sig)}, k=${publicKey}`;
}
__name(vapidAuthHeader, "vapidAuthHeader");
function isPushEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== "https:") return false;
    const h = u.hostname;
    return h === "web.push.apple.com" || h.endsWith(".push.apple.com") || h === "fcm.googleapis.com" || h.endsWith(".push.services.mozilla.com") || h === "updates.push.services.mozilla.com" || h.endsWith(".notify.windows.com");
  } catch {
    return false;
  }
}
__name(isPushEndpoint, "isPushEndpoint");
async function sendPush(sub, text, vapid, ttl = 3600) {
  const body = await encryptPayload(text, sub.keys);
  const r = await fetch(sub.endpoint, {
    method: "POST",
    headers: { Authorization: await vapidAuthHeader(sub.endpoint, vapid.publicKey, vapid.privateD, vapid.subject), TTL: String(ttl), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Urgency: "normal" },
    body
  });
  return { ok: r.status >= 200 && r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410 };
}
__name(sendPush, "sendPush");

// ../src/core/occasions.ts
var pad = /* @__PURE__ */ __name((n) => String(n).padStart(2, "0"), "pad");
var dayKey = /* @__PURE__ */ __name((d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, "dayKey");
var md = /* @__PURE__ */ __name((d) => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, "md");
function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = (h + l - 7 * m + 114) % 31 + 1;
  return new Date(year, month - 1, day);
}
__name(easterSunday, "easterSunday");
function islamicDate(d) {
  try {
    const parts = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { month: "numeric", day: "numeric" }).formatToParts(d);
    const month = Number(parts.find((p) => p.type === "month")?.value), day = Number(parts.find((p) => p.type === "day")?.value);
    return Number.isFinite(month) && Number.isFinite(day) ? { month, day } : null;
  } catch {
    return null;
  }
}
__name(islamicDate, "islamicDate");
function parseCustomDates(raw) {
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(\d{1,2})\s*[-–—−./]\s*(\d{1,2})\s+(.{1,40}?)\s*$/.exec(line);
    if (!m) continue;
    const mo = Number(m[1]), da = Number(m[2]);
    if (mo < 1 || mo > 12 || da < 1 || da > 31) continue;
    out.push({ md: `${pad(mo)}-${pad(da)}`, name: m[3] });
    if (out.length >= 8) break;
  }
  return out;
}
__name(parseCustomDates, "parseCustomDates");
function normalizeMonthDay(raw) {
  const m = /^\s*(\d{1,2})\s*[-–—−./\s]\s*(\d{1,2})\s*$/.exec(raw);
  if (!m) return null;
  const mo = Number(m[1]), da = Number(m[2]);
  return mo >= 1 && mo <= 12 && da >= 1 && da <= 31 ? `${pad(mo)}-${pad(da)}` : null;
}
__name(normalizeMonthDay, "normalizeMonthDay");
var FIXED = {
  "01-01": { id: "newyear", name: "New Year's Day", mood: "happy", text: "Happy New Year! Fresh start, same me. So, what is the plan?", hint: "Today is New Year's Day.", scene: "party" },
  "02-14": { id: "valentine", name: "Valentine's Day", mood: "cheeky", text: "It is Valentine's Day. Do not look at me like that. Fine, hi.", hint: "Today is Valentine's Day." },
  "10-31": { id: "halloween", name: "Halloween", mood: "cheeky", text: "Happy Halloween. I am dressed as a slightly judgmental cat. Convincing, right?", hint: "Today is Halloween." },
  "12-02": { id: "uae", name: "UAE National Day", mood: "happy", text: "Happy National Day. Enjoy the long weekend vibes, wherever you are.", hint: "Today is UAE National Day." },
  "12-24": { id: "xmas-eve", name: "Christmas Eve", mood: "warm", text: "It is Christmas Eve. Merry Christmas, you. I made you a tiny gift out of good vibes.", hint: "Today is Christmas Eve.", hat: "santa", scene: "winter" },
  "12-25": { id: "xmas", name: "Christmas Day", mood: "happy", text: "Merry Christmas! I would hug you, but physics.", hint: "Today is Christmas Day.", hat: "santa", scene: "winter" },
  "12-26": { id: "xmas2", name: "Boxing Day", mood: "warm", text: "Second day of Christmas. Still full of cookies? Same.", hint: "Today is the day after Christmas.", hat: "santa", scene: "winter" },
  "12-31": { id: "nye", name: "New Year's Eve", mood: "happy", text: "It is the last day of the year. Big plans tonight, or a calm one with me?", hint: "Today is New Year's Eve.", hat: "party", scene: "party" }
};
function occasionsFor(date, cfg = {}) {
  const out = [];
  const key = md(date);
  const bd = cfg.birthday ? normalizeMonthDay(cfg.birthday) : null;
  if (bd && bd === key) out.push({ id: "birthday", name: "Birthday", mood: "happy", text: "Happy birthday! I would bake a cake, but I only exist in pixels. Make a wish anyway.", hint: "Today is the user's birthday.", hat: "party", scene: "party" });
  for (const c of parseCustomDates(cfg.custom ?? "")) if (c.md === key) out.push({ id: "custom-" + c.name.toLowerCase(), name: c.name, mood: "warm", text: `Today is ${c.name}. I remembered. Told you I pay attention.`, hint: `Today is the user's personal date: ${c.name}.` });
  if (FIXED[key]) out.push(FIXED[key]);
  const easter = easterSunday(date.getFullYear());
  if (dayKey(easter) === dayKey(date)) out.push({ id: "easter", name: "Easter", mood: "happy", text: "Happy Easter. I am told there are eggs involved. Where are they hiding?", hint: "Today is Easter Sunday." });
  const hj = islamicDate(date);
  if (hj && hj.month === 10 && hj.day === 1) out.push({ id: "eid-fitr", name: "Eid al-Fitr", mood: "happy", text: "Eid Mubarak! Hope the day is full of good food and good people.", hint: "Today is probably Eid al-Fitr (date may be off by one day)." });
  if (hj && hj.month === 12 && hj.day === 10) out.push({ id: "eid-adha", name: "Eid al-Adha", mood: "warm", text: "Eid Mubarak. Hope you get to spend it with the people you love.", hint: "Today is probably Eid al-Adha (date may be off by one day)." });
  if (cfg.firstSeen) {
    const days = Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - new Date(new Date(cfg.firstSeen).getFullYear(), new Date(cfg.firstSeen).getMonth(), new Date(cfg.firstSeen).getDate()).getTime()) / 864e5);
    const m = { 7: "One week of you talking to me. I am keeping you.", 30: "We have been talking for a month now. I would say we are officially friends.", 100: "One hundred days. That is either friendship or a very long habit.", 365: "A whole year together. You are stuck with me now." };
    if (m[days]) out.push({ id: "days-" + days, name: `${days} days together`, mood: "warm", text: m[days], hint: `Today marks ${days} days since the user first talked to Mika.` });
  }
  return out;
}
__name(occasionsFor, "occasionsFor");

// ../src/core/reminders.ts
function parseTimeOfDay(raw) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(raw);
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  return h <= 23 && mi <= 59 ? h * 60 + mi : null;
}
__name(parseTimeOfDay, "parseTimeOfDay");
var LINES = [
  { mood: "cheeky", text: "It is closing time. Laptop shut, shoulders down. I will wait. Go." },
  { mood: "warm", text: "Hey, you have done enough for today. Time to switch off. Really." },
  { mood: "happy", text: "Feierabend! That is the one German word I fully support. Go and do something nice." },
  { mood: "cheeky", text: "Still working? The spreadsheet will not run away. Go outside, or at least stand up." }
];
function workEndLine(rnd = Math.random) {
  return LINES[Math.min(LINES.length - 1, Math.floor(rnd() * LINES.length))];
}
__name(workEndLine, "workEndLine");

// ../src/core/pushplan.ts
function validTz(tz) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return typeof tz === "string" && tz.length <= 64;
  } catch {
    return false;
  }
}
__name(validTz, "validTz");
var WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function localParts(now, tz) {
  const zone = validTz(tz) ? tz : "UTC";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" }).formatToParts(now).map((x) => [x.type, x.value]));
  const y = Number(p.year), m = Number(p.month), d = Number(p.day);
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: WD[p.weekday] ?? 0, y, m, d };
}
__name(localParts, "localParts");
var SEND_WINDOW_MIN = 45;
var OCCASION_AT_MIN = 9 * 60;
function dueMessages(rec, now, rnd = Math.random) {
  const out = [];
  const loc = localParts(now, rec.tz);
  const t = parseTimeOfDay(rec.workEnd);
  if (rec.workEndOn && t !== null && loc.weekday >= 1 && loc.weekday <= 5 && loc.minutes >= t && loc.minutes < t + SEND_WINDOW_MIN && rec.last.workEnd !== loc.date) {
    out.push({ kind: "workEnd", text: workEndLine(rnd).text });
  }
  if (rec.occasionsOn && loc.minutes >= OCCASION_AT_MIN && loc.minutes < OCCASION_AT_MIN + SEND_WINDOW_MIN && rec.last.occ !== loc.date) {
    const o = occasionsFor(new Date(loc.y, loc.m - 1, loc.d, 12))[0];
    if (o) out.push({ kind: "occ", text: o.text });
  }
  return out;
}
__name(dueMessages, "dueMessages");
function parsePrefs(raw) {
  if (!raw || typeof raw !== "object") return null;
  const r = raw;
  const tz = typeof r.tz === "string" && validTz(r.tz) ? r.tz : null;
  const workEnd = typeof r.workEnd === "string" ? r.workEnd.trim() : "";
  if (!tz || workEnd && parseTimeOfDay(workEnd) === null) return null;
  return { tz, workEnd, workEndOn: r.workEndOn === true, occasionsOn: r.occasionsOn === true };
}
__name(parsePrefs, "parsePrefs");

// src/push.ts
var KEY = "subs";
var MAX_SUBS = 5;
var j = /* @__PURE__ */ __name((o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...extra } }), "j");
async function load(env) {
  try {
    const v = JSON.parse(await env.PUSH_KV.get(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
__name(load, "load");
var save = /* @__PURE__ */ __name((env, subs) => env.PUSH_KV.put(KEY, JSON.stringify(subs)), "save");
var subjectOf = /* @__PURE__ */ __name((env) => env.VAPID_SUBJECT?.trim() || (env.ALLOWED_ORIGINS ?? "").split(",")[0]?.trim() || "https://example.invalid", "subjectOf");
var pushConfigured = /* @__PURE__ */ __name((env) => !!(env.PUSH_KV && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY), "pushConfigured");
function parseSub(raw) {
  const r = raw;
  if (!r || typeof r.endpoint !== "string" || typeof r.keys?.p256dh !== "string" || typeof r.keys?.auth !== "string") return null;
  if (r.endpoint.length > 600 || !isPushEndpoint(r.endpoint)) return null;
  return { endpoint: r.endpoint, keys: { p256dh: r.keys.p256dh, auth: r.keys.auth } };
}
__name(parseSub, "parseSub");
async function handlePush(path, req, env, cors, ctx) {
  const h = /* @__PURE__ */ __name((o, s = 200) => j(o, s, cors), "h");
  if (!pushConfigured(env)) return h({ error: "push_not_configured" }, 503);
  if (path === "/push/key" && req.method === "GET") return h({ key: env.VAPID_PUBLIC_KEY });
  if (req.method !== "POST") return h({ error: "method_not_allowed" }, 405);
  let body;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return h({ error: "bad_json" }, 400);
  }
  const b = body;
  const sub = parseSub(b.subscription);
  if (!sub) return h({ error: "bad_subscription" }, 400);
  if (path === "/push/subscribe") {
    const prefs = parsePrefs(b.prefs);
    if (!prefs) return h({ error: "bad_prefs" }, 400);
    const subs = await load(env);
    const i = subs.findIndex((s) => s.endpoint === sub.endpoint);
    if (i < 0 && subs.length >= MAX_SUBS) return h({ error: "too_many" }, 429);
    const rec = { ...sub, ...prefs, last: i >= 0 ? subs[i].last : {}, createdAt: i >= 0 ? subs[i].createdAt : Date.now() };
    if (i >= 0) subs[i] = rec;
    else subs.push(rec);
    await save(env, subs);
    return h({ ok: true });
  }
  if (path === "/push/unsubscribe") {
    await save(env, (await load(env)).filter((s) => s.endpoint !== sub.endpoint));
    return h({ ok: true });
  }
  if (path === "/push/test") {
    const delay = Math.min(20, Math.max(0, Number(body.delaySec) || 0));
    if (delay > 0 && ctx) {
      const v = { publicKey: env.VAPID_PUBLIC_KEY, privateD: env.VAPID_PRIVATE_KEY, subject: subjectOf(env) };
      ctx.waitUntil(new Promise((r2) => setTimeout(r2, delay * 1e3)).then(() => sendPush(sub, "Test from Mika. If you can read this, notifications work.", v, 300)).catch(() => null));
      return h({ ok: true, scheduled: delay });
    }
    const r = await sendPush(sub, "Test from Mika. If you can read this, notifications work.", { publicKey: env.VAPID_PUBLIC_KEY, privateD: env.VAPID_PRIVATE_KEY, subject: subjectOf(env) }, 300).catch(() => null);
    if (r?.gone) await save(env, (await load(env)).filter((s) => s.endpoint !== sub.endpoint));
    return h({ ok: !!r?.ok, status: r?.status ?? 0 }, r?.ok ? 200 : 502);
  }
  return h({ error: "not_found" }, 404);
}
__name(handlePush, "handlePush");
async function runPushCron(env, now = /* @__PURE__ */ new Date()) {
  if (!pushConfigured(env)) return { sent: 0, removed: 0 };
  const subs = await load(env);
  let sent = 0, removed = 0, changed = false;
  const keep = [];
  for (const s of subs) {
    let drop = false;
    for (const m of dueMessages(s, now)) {
      const r = await sendPush(s, m.text, { publicKey: env.VAPID_PUBLIC_KEY, privateD: env.VAPID_PRIVATE_KEY, subject: subjectOf(env) }).catch(() => null);
      if (r?.gone) {
        drop = true;
        break;
      }
      if (r?.ok) {
        sent++;
        const d = new Intl.DateTimeFormat("en-CA", { timeZone: s.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
        if (m.kind === "workEnd") s.last.workEnd = d;
        else s.last.occ = d;
        changed = true;
      }
    }
    if (drop) {
      removed++;
      changed = true;
    } else keep.push(s);
  }
  if (changed) await save(env, keep);
  return { sent, removed };
}
__name(runPushCron, "runPushCron");

// src/index.ts
var fallback = new WindowLimiter(20, 6e4);
var index_default = {
  async fetch(req, env, ctx) {
    const origin = req.headers.get("Origin");
    const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    if (!isOriginAllowed(origin, allowed)) return new Response("forbidden", { status: 403 });
    const cors = corsHeaders(origin);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const path = new URL(req.url).pathname;
    if (path.startsWith("/push/")) return handlePush(path, req, env, cors, ctx);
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
    const enc2 = new TextEncoder();
    const stream = new ReadableStream({
      async start(ctrl) {
        const send = /* @__PURE__ */ __name((event, data) => ctrl.enqueue(enc2.encode(`event: ${event}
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
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runPushCron(env));
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
