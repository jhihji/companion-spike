/** Passwortschutz für den Gedächtnis-Export: PBKDF2 (SHA-256) + AES-GCM (WebCrypto). Ohne Passwort keine Wiederherstellung. */
export const MIN_PASSWORD = 8;
const ITER = 400_000;
const FORMAT = 'mika-memory-encrypted';

const b64 = (b: Uint8Array): string => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s: string): Uint8Array<ArrayBuffer> => { const r = atob(s); const o = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) o[i] = r.charCodeAt(i); return o; };

async function key(pass: string, salt: Uint8Array<ArrayBuffer>, iter: number, usage: KeyUsage): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

export function isEncrypted(text: string): boolean {
  try { const v = JSON.parse(text) as { format?: unknown }; return v?.format === FORMAT; } catch { return false; }
}

export async function encryptText(text: string, pass: string): Promise<string> {
  if (pass.length < MIN_PASSWORD) throw new Error('password too short');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await key(pass, salt, ITER, 'encrypt');
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(text)));
  return JSON.stringify({ format: FORMAT, v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data) });
}

/** Entschlüsselt oder gibt null zurück (falsches Passwort, beschädigt, kein Mika-Export). */
export async function decryptText(payload: string, pass: string): Promise<string | null> {
  try {
    const v = JSON.parse(payload) as { format?: string; iter?: number; salt?: string; iv?: string; data?: string };
    if (v.format !== FORMAT || !v.salt || !v.iv || !v.data) return null;
    const iter = Number(v.iter);
    if (!Number.isInteger(iter) || iter < 100_000 || iter > 5_000_000) return null;
    const k = await key(pass, unb64(v.salt), iter, 'decrypt');
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, k, unb64(v.data)));
  } catch { return null; }
}

/** Prüft nur den Aufbau der Datei (ohne Passwort): "damaged", wenn Felder fehlen oder unlesbar sind. */
export function inspectEncrypted(payload: string): 'ok' | 'damaged' {
  try {
    const v = JSON.parse(payload) as { format?: string; iter?: number; salt?: string; iv?: string; data?: string };
    if (v.format !== FORMAT || typeof v.salt !== 'string' || typeof v.iv !== 'string' || typeof v.data !== 'string') return 'damaged';
    if (unb64(v.salt).length !== 16 || unb64(v.iv).length !== 12 || unb64(v.data).length < 17) return 'damaged';
    return 'ok';
  } catch { return 'damaged'; }
}

/** Probiert das Passwort wie eingegeben und ohne Leerzeichen an den Rändern (Tastatur-Eigenheiten). */
export async function decryptWithVariants(payload: string, pass: string): Promise<string | null> {
  const first = await decryptText(payload, pass);
  if (first !== null) return first;
  const t = pass.trim();
  return t !== pass && t.length > 0 ? decryptText(payload, t) : null;
}
