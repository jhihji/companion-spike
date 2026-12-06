import { afterEach, describe, expect, it, vi } from 'vitest';
import { createECDH } from 'node:crypto';
import { b64uDecode, b64uEncode, encryptPayload, isPushEndpoint, vapidAuthHeader, vapidJwk } from '../src/core/webpush';
import { dueMessages, localParts, parsePrefs, validTz } from '../src/core/pushplan';
import worker from '../worker/src/index';

describe('Web Push Verschlüsselung (RFC 8291)', () => {
  it('stimmt mit dem Testvektor aus Anhang A überein', async () => {
    const asPrivate = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
    const e = createECDH('prime256v1'); e.setPrivateKey(Buffer.from(b64uDecode(asPrivate)));
    const pub = new Uint8Array(e.getPublicKey());
    const jwk = { kty: 'EC', crv: 'P-256', d: asPrivate, x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33)) };
    const out = await encryptPayload('When I grow up, I want to be a watermelon', { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }, { salt: b64uDecode('DGv6ra1nlYgDCS1FRnbzlw'), asPrivateJwk: jwk });
    expect(b64uEncode(out.slice(0, 21))).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABB'); // Salz, Blockgröße 4096, Schlüssellänge 65
    expect(b64uEncode(out.slice(86))).toBe('8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ');
  });
  it('lehnt falsche Schlüssel und zu große Nachrichten ab', async () => {
    await expect(encryptPayload('x', { p256dh: 'AAAA', auth: 'BTBZMqHH6r4Tts7J_aSIgg' })).rejects.toThrow('bad_keys');
    const k = createECDH('prime256v1'); k.generateKeys();
    await expect(encryptPayload('x'.repeat(4000), { p256dh: b64uEncode(new Uint8Array(k.getPublicKey())), auth: 'BTBZMqHH6r4Tts7J_aSIgg' })).rejects.toThrow('payload_too_large');
  });
});

describe('VAPID', () => {
  it('Signatur lässt sich mit dem öffentlichen Schlüssel prüfen', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const pub = b64uEncode(pubRaw);
    const h = await vapidAuthHeader('https://web.push.apple.com/abc', pub, jwk.d as string, 'https://me.github.io', 1_800_000_000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h)!;
    expect(m[4]).toBe(pub);
    expect(JSON.parse(new TextDecoder().decode(b64uDecode(m[2])))).toEqual({ aud: 'https://web.push.apple.com', exp: 1_800_000_000 + 43200, sub: 'https://me.github.io' });
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, b64uDecode(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`));
    expect(ok).toBe(true);
    expect(vapidJwk(pub, 'd').x).toBeTruthy();
    expect(() => vapidJwk('AAAA', 'd')).toThrow();
  });
  it('nur bekannte Push-Dienste', () => {
    expect(isPushEndpoint('https://web.push.apple.com/Qx')).toBe(true);
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isPushEndpoint('http://web.push.apple.com/x')).toBe(false);
    expect(isPushEndpoint('https://evil.example/x')).toBe(false);
    expect(isPushEndpoint('https://web.push.apple.com.evil.com/x')).toBe(false);
    expect(isPushEndpoint('nonsense')).toBe(false);
  });
});

describe('Versandplan', () => {
  const rec = (o: Partial<Parameters<typeof dueMessages>[0]> = {}) => ({ tz: 'Asia/Dubai', workEnd: '17:30', workEndOn: true, occasionsOn: true, last: {}, ...o });
  it('Ortszeit je Zeitzone', () => {
    const l = localParts(new Date('2026-03-10T13:35:00Z'), 'Asia/Dubai');
    expect(l).toMatchObject({ date: '2026-03-10', minutes: 17 * 60 + 35, weekday: 2 });
    expect(localParts(new Date('2026-03-10T23:30:00Z'), 'Asia/Dubai').date).toBe('2026-03-11');
    expect(localParts(new Date('2026-03-10T12:00:00Z'), 'Kein/Ort').minutes).toBe(720);
    expect(validTz('Europe/Berlin')).toBe(true); expect(validTz('x')).toBe(false);
  });
  it('Feierabend: Mo bis Fr, im Fenster, einmal pro Tag', () => {
    const at = (iso: string) => new Date(iso);
    expect(dueMessages(rec(), at('2026-03-10T13:35:00Z')).map((m) => m.kind)).toEqual(['workEnd']); // Di 17:35 Dubai
    expect(dueMessages(rec(), at('2026-03-10T13:20:00Z'))).toEqual([]); // 17:20: noch zu früh
    expect(dueMessages(rec(), at('2026-03-10T14:30:00Z'))).toEqual([]); // 18:30: Fenster vorbei
    expect(dueMessages(rec({ last: { workEnd: '2026-03-10' } }), at('2026-03-10T13:35:00Z'))).toEqual([]);
    expect(dueMessages(rec(), at('2026-03-14T13:35:00Z'))).toEqual([]); // Samstag
    expect(dueMessages(rec({ workEndOn: false }), at('2026-03-10T13:35:00Z'))).toEqual([]);
    expect(dueMessages(rec({ workEnd: '' }), at('2026-03-10T13:35:00Z'))).toEqual([]);
  });
  it('Anlass um 9 Uhr, nur feste Anlässe', () => {
    const m = dueMessages(rec({ workEndOn: false }), new Date('2026-12-24T05:10:00Z')); // 09:10 Dubai
    expect(m).toHaveLength(1); expect(m[0].kind).toBe('occ'); expect(m[0].text.length).toBeGreaterThan(10);
    expect(dueMessages(rec({ workEndOn: false }), new Date('2026-12-23T05:10:00Z'))).toEqual([]);
    expect(dueMessages(rec({ workEndOn: false, occasionsOn: false }), new Date('2026-12-24T05:10:00Z'))).toEqual([]);
    expect(dueMessages(rec({ workEndOn: false, last: { occ: '2026-12-24' } }), new Date('2026-12-24T05:10:00Z'))).toEqual([]);
  });
  it('Einstellungen werden streng geprüft', () => {
    expect(parsePrefs({ tz: 'Asia/Dubai', workEnd: '17:30', workEndOn: true, occasionsOn: false })).toEqual({ tz: 'Asia/Dubai', workEnd: '17:30', workEndOn: true, occasionsOn: false });
    expect(parsePrefs({ tz: 'Asia/Dubai', workEnd: '25:99' })).toBeNull();
    expect(parsePrefs({ tz: 'nope', workEnd: '' })).toBeNull();
    expect(parsePrefs(null)).toBeNull();
    expect(Object.keys(parsePrefs({ tz: 'UTC', workEnd: '', birthday: '05-17', name: 'x' })!).sort()).toEqual(['occasionsOn', 'tz', 'workEnd', 'workEndOn']); // keine weiteren Felder
  });
});

class FakeKV { m = new Map<string, string>(); async get(k: string) { return this.m.get(k) ?? null; } async put(k: string, v: string) { this.m.set(k, v); } }
async function makeSub(host = 'https://web.push.apple.com/tok1') {
  const k = createECDH('prime256v1'); k.generateKeys();
  return { endpoint: host, keys: { p256dh: b64uEncode(new Uint8Array(k.getPublicKey())), auth: b64uEncode(crypto.getRandomValues(new Uint8Array(16))) } };
}
async function env() {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { ALLOWED_ORIGINS: 'https://me.github.io', PUSH_KV: new FakeKV(), VAPID_PUBLIC_KEY: b64uEncode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), VAPID_PRIVATE_KEY: jwk.d as string };
}
const call = (e: Awaited<ReturnType<typeof env>>, path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', origin = 'https://me.github.io') =>
  worker.fetch(new Request('https://w.example' + path, { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }), e as never);

describe('Worker: Push-Routen und Cron', () => {
  afterEach(() => vi.unstubAllGlobals());
  const prefs = { tz: 'Asia/Dubai', workEnd: '17:30', workEndOn: true, occasionsOn: true };
  it('ohne Einrichtung: 503; fremde Herkunft: 403', async () => {
    const e = await env();
    expect((await call({ ALLOWED_ORIGINS: 'https://me.github.io' } as never, '/push/key')).status).toBe(503);
    expect((await call(e, '/push/key', undefined, 'GET', 'https://evil.example')).status).toBe(403);
    expect(await (await call(e, '/push/key')).json()).toEqual({ key: e.VAPID_PUBLIC_KEY });
  });
  it('anmelden, speichern ohne Geburtstag, abmelden', async () => {
    const e = await env(); const sub = await makeSub();
    expect((await call(e, '/push/subscribe', { subscription: sub, prefs: { ...prefs, birthday: '05-17' } })).status).toBe(200);
    const stored = JSON.parse(e.PUSH_KV.m.get('subs')!); expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain('05-17'); expect(Object.keys(stored[0]).sort()).toEqual(['createdAt', 'endpoint', 'keys', 'last', 'occasionsOn', 'tz', 'workEnd', 'workEndOn']);
    expect((await call(e, '/push/subscribe', { subscription: sub, prefs: { ...prefs, workEnd: '18:00' } })).status).toBe(200);
    expect(JSON.parse(e.PUSH_KV.m.get('subs')!)).toHaveLength(1); // Aktualisierung statt Duplikat
    expect((await call(e, '/push/unsubscribe', { subscription: sub })).status).toBe(200);
    expect(JSON.parse(e.PUSH_KV.m.get('subs')!)).toEqual([]);
  });
  it('lehnt fremde Adressen, kaputte Daten und zu viele Abos ab', async () => {
    const e = await env();
    expect((await call(e, '/push/subscribe', { subscription: await makeSub('https://evil.example/x'), prefs })).status).toBe(400);
    expect((await call(e, '/push/subscribe', { subscription: await makeSub(), prefs: { tz: 'x' } })).status).toBe(400);
    expect((await call(e, '/push/subscribe', 'kein json' as never)).status).toBe(400);
    for (let i = 0; i < 5; i++) expect((await call(e, '/push/subscribe', { subscription: await makeSub('https://web.push.apple.com/t' + i), prefs })).status).toBe(200);
    expect((await call(e, '/push/subscribe', { subscription: await makeSub('https://web.push.apple.com/t9'), prefs })).status).toBe(429);
  });
  it('Test sendet verschlüsselt an die Abo-Adresse', async () => {
    const e = await env(); const sub = await makeSub();
    const f = vi.fn(async () => new Response(null, { status: 201 })); vi.stubGlobal('fetch', f);
    const r = await call(e, '/push/test', { subscription: sub });
    expect(r.status).toBe(200);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe(sub.endpoint); expect(init.headers['Content-Encoding']).toBe('aes128gcm'); expect(init.headers.Authorization).toMatch(/^vapid t=.+, k=/);
    expect((init.body as Uint8Array).length).toBeGreaterThan(90);
  });
  it('Cron sendet fällige Nachrichten einmal pro Tag und räumt tote Abos auf', async () => {
    const e = await env(); const sub = await makeSub(); const dead = await makeSub('https://web.push.apple.com/dead');
    await call(e, '/push/subscribe', { subscription: sub, prefs }); await call(e, '/push/subscribe', { subscription: dead, prefs });
    const f = vi.fn(async (u: string) => new Response(null, { status: u.endsWith('/dead') ? 410 : 201 })); vi.stubGlobal('fetch', f);
    const { runPushCron } = await import('../worker/src/push');
    const now = new Date('2026-03-10T13:35:00Z'); // Di 17:35 Dubai
    expect(await runPushCron(e as never, now)).toEqual({ sent: 1, removed: 1 });
    const left = JSON.parse(e.PUSH_KV.m.get('subs')!); expect(left).toHaveLength(1); expect(left[0].last.workEnd).toBe('2026-03-10');
    expect(await runPushCron(e as never, new Date('2026-03-10T13:40:00Z'))).toEqual({ sent: 0, removed: 0 }); // nicht doppelt
    expect(await runPushCron({ ALLOWED_ORIGINS: 'x' } as never, now)).toEqual({ sent: 0, removed: 0 }); // ohne Einrichtung: nichts
  });
});
