import { isPushEndpoint, sendPush, type PushSub } from '../../src/core/webpush';
import { dueMessages, parsePrefs, type PushRecord } from '../../src/core/pushplan';

export interface PushEnv {
  PUSH_KV?: { get(k: string): Promise<string | null>; put(k: string, v: string): Promise<void> };
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string; // Secret: nur der Wert d (base64url)
  VAPID_SUBJECT?: string; // "mailto:..." oder eine https-Adresse; Standard: erste erlaubte Herkunft
  ALLOWED_ORIGINS?: string;
}
const KEY = 'subs';
const MAX_SUBS = 5;
const j = (o: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...extra } });

async function load(env: PushEnv): Promise<PushRecord[]> {
  try { const v = JSON.parse((await env.PUSH_KV!.get(KEY)) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
const save = (env: PushEnv, subs: PushRecord[]) => env.PUSH_KV!.put(KEY, JSON.stringify(subs));
const subjectOf = (env: PushEnv) => env.VAPID_SUBJECT?.trim() || (env.ALLOWED_ORIGINS ?? '').split(',')[0]?.trim() || 'https://example.invalid';
export const pushConfigured = (env: PushEnv) => !!(env.PUSH_KV && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

function parseSub(raw: unknown): PushSub | null {
  const r = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (!r || typeof r.endpoint !== 'string' || typeof r.keys?.p256dh !== 'string' || typeof r.keys?.auth !== 'string') return null;
  if (r.endpoint.length > 600 || !isPushEndpoint(r.endpoint)) return null;
  return { endpoint: r.endpoint, keys: { p256dh: r.keys.p256dh, auth: r.keys.auth } };
}

/** Routen unter /push/…; Herkunft und Rate-Limit sind schon geprüft. */
export async function handlePush(path: string, req: Request, env: PushEnv, cors: Record<string, string>, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  const h = (o: unknown, s = 200) => j(o, s, cors);
  if (!pushConfigured(env)) return h({ error: 'push_not_configured' }, 503);
  if (path === '/push/key' && req.method === 'GET') return h({ key: env.VAPID_PUBLIC_KEY });
  if (req.method !== 'POST') return h({ error: 'method_not_allowed' }, 405);
  let body: unknown; try { body = JSON.parse(await req.text()); } catch { return h({ error: 'bad_json' }, 400); }
  const b = body as { subscription?: unknown; prefs?: unknown };
  const sub = parseSub(b.subscription);
  if (!sub) return h({ error: 'bad_subscription' }, 400);

  if (path === '/push/subscribe') {
    const prefs = parsePrefs(b.prefs); if (!prefs) return h({ error: 'bad_prefs' }, 400);
    const subs = await load(env); const i = subs.findIndex((s) => s.endpoint === sub.endpoint);
    if (i < 0 && subs.length >= MAX_SUBS) return h({ error: 'too_many' }, 429);
    const rec: PushRecord = { ...sub, ...prefs, last: i >= 0 ? subs[i].last : {}, createdAt: i >= 0 ? subs[i].createdAt : Date.now() };
    if (i >= 0) subs[i] = rec; else subs.push(rec);
    await save(env, subs); return h({ ok: true });
  }
  if (path === '/push/unsubscribe') { await save(env, (await load(env)).filter((s) => s.endpoint !== sub.endpoint)); return h({ ok: true }); }
  if (path === '/push/test') {
    const delay = Math.min(20, Math.max(0, Number((body as { delaySec?: unknown }).delaySec) || 0));
    if (delay > 0 && ctx) {
      const v = { publicKey: env.VAPID_PUBLIC_KEY!, privateD: env.VAPID_PRIVATE_KEY!, subject: subjectOf(env) };
      ctx.waitUntil(new Promise((r) => setTimeout(r, delay * 1000)).then(() => sendPush(sub, 'Test from Mika. If you can read this, notifications work.', v, 300)).catch(() => null));
      return h({ ok: true, scheduled: delay });
    }
    const r = await sendPush(sub, 'Test from Mika. If you can read this, notifications work.', { publicKey: env.VAPID_PUBLIC_KEY!, privateD: env.VAPID_PRIVATE_KEY!, subject: subjectOf(env) }, 300).catch(() => null);
    if (r?.gone) await save(env, (await load(env)).filter((s) => s.endpoint !== sub.endpoint));
    return h({ ok: !!r?.ok, status: r?.status ?? 0 }, r?.ok ? 200 : 502);
  }
  return h({ error: 'not_found' }, 404);
}

/** Cron (alle 5 Minuten): feste Texte an fällige Abos; ungültige Abos werden gelöscht. */
export async function runPushCron(env: PushEnv, now = new Date()): Promise<{ sent: number; removed: number }> {
  if (!pushConfigured(env)) return { sent: 0, removed: 0 };
  const subs = await load(env); let sent = 0, removed = 0, changed = false;
  const keep: PushRecord[] = [];
  for (const s of subs) {
    let drop = false;
    for (const m of dueMessages(s, now)) {
      const r = await sendPush(s, m.text, { publicKey: env.VAPID_PUBLIC_KEY!, privateD: env.VAPID_PRIVATE_KEY!, subject: subjectOf(env) }).catch(() => null);
      if (r?.gone) { drop = true; break; }
      if (r?.ok) { sent++; const d = new Intl.DateTimeFormat('en-CA', { timeZone: s.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); if (m.kind === 'workEnd') s.last.workEnd = d; else s.last.occ = d; changed = true; }
    }
    if (drop) { removed++; changed = true; } else keep.push(s);
  }
  if (changed) await save(env, keep);
  return { sent, removed };
}
