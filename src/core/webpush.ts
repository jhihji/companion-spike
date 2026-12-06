/** Web Push (RFC 8291 aes128gcm, RFC 8292 VAPID) mit WebCrypto. Läuft im Worker und in Node-Tests. */
const enc = new TextEncoder();
type U8 = Uint8Array<ArrayBuffer>;

export function b64uEncode(b: Uint8Array): string {
  let s = ''; for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64uDecode(s: string): U8 {
  const t = s.replace(/-/g, '+').replace(/_/g, '/'); const p = t + '='.repeat((4 - (t.length % 4)) % 4);
  const bin = atob(p); const out: U8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
}
const concat = (...a: Uint8Array[]): U8 => { const o: U8 = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

export interface PushKeys { p256dh: string; auth: string }

/** Verschlüsselt einen Text für ein Abo. `fixed` nur für Tests (feste Salz- und Schlüsselwerte). */
export async function encryptPayload(text: string, keys: PushKeys, fixed?: { salt: U8; asPrivateJwk: JsonWebKey }): Promise<U8> {
  const uaPub = b64uDecode(keys.p256dh), auth = b64uDecode(keys.auth);
  if (uaPub.length !== 65 || uaPub[0] !== 4 || auth.length < 16) throw new Error('bad_keys');
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  let asPriv: CryptoKey, asPubRaw: U8;
  if (fixed) {
    asPriv = await crypto.subtle.importKey('jwk', fixed.asPrivateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const pubJwk = { ...fixed.asPrivateJwk, d: undefined, key_ops: [] } as JsonWebKey; delete pubJwk.d;
    asPubRaw = concat(new Uint8Array([4]), b64uDecode(pubJwk.x as string), b64uDecode(pubJwk.y as string));
  } else {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    asPriv = pair.privateKey; asPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)) as U8;
  }
  const ecdh = await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPriv, 256);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ecdhKey = await crypto.subtle.importKey('raw', ecdh, 'HKDF', false, ['deriveBits']);
  const ikm: U8 = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: auth, info: concat(enc.encode('WebPush: info\0'), uaPub, asPubRaw) }, ecdhKey, 256));
  const ikmKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const cek: U8 = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('Content-Encoding: aes128gcm\0') }, ikmKey, 128));
  const nonce: U8 = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('Content-Encoding: nonce\0') }, ikmKey, 96));
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = concat(enc.encode(text), new Uint8Array([2]));
  if (body.length > 3993) throw new Error('payload_too_large');
  const ct: U8 = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, body));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPubRaw.length]), asPubRaw, ct);
}

/** VAPID-Schlüssel aus dem öffentlichen Schlüssel (65 Byte, base64url) und dem privaten Wert d (32 Byte, base64url). */
export function vapidJwk(publicKey: string, privateD: string): JsonWebKey {
  const pub = b64uDecode(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('bad_vapid_public');
  return { kty: 'EC', crv: 'P-256', x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)), d: privateD, ext: true };
}

export async function vapidAuthHeader(endpoint: string, publicKey: string, privateD: string, subject: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = b64uEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64uEncode(enc.encode(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', vapidJwk(publicKey, privateD), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${b64uEncode(sig)}, k=${publicKey}`;
}

export interface PushSub { endpoint: string; keys: PushKeys }
/** Nur bekannte Push-Dienste zulassen (kein Missbrauch des Workers als Weiterleitung). */
export function isPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname;
    return h === 'web.push.apple.com' || h.endsWith('.push.apple.com') || h === 'fcm.googleapis.com' || h.endsWith('.push.services.mozilla.com') || h === 'updates.push.services.mozilla.com' || h.endsWith('.notify.windows.com');
  } catch { return false; }
}

export interface SendResult { ok: boolean; status: number; gone: boolean }
export async function sendPush(sub: PushSub, text: string, vapid: { publicKey: string; privateD: string; subject: string }, ttl = 3600): Promise<SendResult> {
  const body = await encryptPayload(text, sub.keys);
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidAuthHeader(sub.endpoint, vapid.publicKey, vapid.privateD, vapid.subject), TTL: String(ttl), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Urgency: 'normal' },
    body,
  });
  return { ok: r.status >= 200 && r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410 };
}
