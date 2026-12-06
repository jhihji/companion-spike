import type { PushPrefs } from '../core/pushplan';

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isStandalone = () => (navigator as unknown as { standalone?: boolean }).standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
const base = (workerUrl: string) => workerUrl.trim().replace(/\/+$/, '');

export function urlB64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const t = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
}
export const deviceTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

export type PushState = 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on';
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (!isStandalone()) return 'needs-install';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('no service worker')), 3000))]);
    return (await reg.pushManager.getSubscription()) ? 'on' : 'off';
  } catch { return 'off'; }
}

async function post(workerUrl: string, path: string, body: unknown): Promise<Response> {
  return fetch(base(workerUrl) + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

/** Muss direkt aus einem Tipp aufgerufen werden (iOS verlangt eine Berührung für die Berechtigung). */
export async function enablePush(workerUrl: string, prefs: PushPrefs): Promise<{ ok: boolean; error?: string }> {
  if (!workerUrl.trim()) return { ok: false, error: 'Enter the worker address in the settings first.' };
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, error: 'Notifications were not allowed. You can allow them in iPhone Settings → Notifications → Mika.' };
  try {
    const kr = await fetch(base(workerUrl) + '/push/key');
    if (kr.status === 503) return { ok: false, error: 'Push is not set up on the worker yet (see the guide).' };
    if (!kr.ok) return { ok: false, error: 'Could not reach the worker (' + kr.status + ').' };
    const { key } = (await kr.json()) as { key: string };
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToBytes(key) }));
    const r = await post(workerUrl, '/push/subscribe', { subscription: sub.toJSON(), prefs });
    return r.ok ? { ok: true } : { ok: false, error: 'The worker refused the subscription (' + r.status + ').' };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Could not turn on notifications.' }; }
}

/** Einstellungen (Zeitzone, Uhrzeit, Schalter) erneut an den Server melden, falls ein Abo besteht. */
export async function syncPush(workerUrl: string, prefs: PushPrefs): Promise<void> {
  try { if (!workerUrl.trim() || !pushSupported()) return; const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await post(workerUrl, '/push/subscribe', { subscription: sub.toJSON(), prefs }); } catch { /* beim nächsten Start erneut */ }
}

export async function disablePush(workerUrl: string): Promise<void> {
  try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) { try { await post(workerUrl, '/push/unsubscribe', { subscription: sub.toJSON() }); } catch { /* Server nicht erreichbar: lokal trotzdem abmelden */ } await sub.unsubscribe(); } } catch { /* nichts zu tun */ }
}

export async function testPush(workerUrl: string, delaySec = 10): Promise<{ ok: boolean; error?: string }> {
  try {
    const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
    if (!sub) return { ok: false, error: 'Turn on notifications first.' };
    const r = await post(workerUrl, '/push/test', { subscription: sub.toJSON(), delaySec });
    return r.ok ? { ok: true } : { ok: false, error: 'The test failed (' + r.status + '). Turn notifications off and on again.' };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Test failed.' }; }
}
