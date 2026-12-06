import { APP_VERSION } from '../version';
import { DailyForecast, LIVE_FAILED, LIVE_OFF, NEEDS_CURRENCY, NEEDS_PLACE, NOT_FOUND, NO_PAIR, UNSUPPORTED_LIVE, detectLive, formatRate, formatWeather, type LiveIntent } from '../core/live';

type F = (url: string, init?: RequestInit) => Promise<Response>;
const GEO = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const FX_V1 = 'https://api.frankfurter.dev/v1/latest';
const FX_V2 = 'https://api.frankfurter.dev/v2/rates';

/** Letzter Fehler eines Abrufs (Schritt und Meldung), für die Diagnose in den Einstellungen. */
export let lastLiveError = '';
const stepOf = (url: string): string => (url.includes('geocoding') ? 'place search' : url.includes('open-meteo') ? 'forecast' : 'exchange rate');

async function getJson(f: F, url: string, ms: number): Promise<unknown> {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try { const r = await f(url, { signal: ac.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  catch (e) { const m = e instanceof Error ? (e.name === 'AbortError' ? 'timeout' : e.message) : String(e); lastLiveError = `${stepOf(url)}: ${m}`; throw e; }
  finally { clearTimeout(t); }
}

interface GeoHit { name: string; latitude: number; longitude: number; country?: string; admin1?: string }

/** Ortsname für die Suche: erst vollständig, dann ohne Länderzusatz, dann nur das erste Wort. */
export function placeCandidates(place: string): { name: string; hint: string[] }[] {
  const parts = place.split(/[,\s]+/).filter(Boolean);
  const out: { name: string; hint: string[] }[] = [];
  const add = (name: string, hint: string[]) => { if (name && !out.some((o) => o.name.toLowerCase() === name.toLowerCase())) out.push({ name, hint }); };
  add(parts.join(' '), []);
  if (parts.length > 1) add(parts.slice(0, -1).join(' '), parts.slice(-1));
  if (parts.length > 2) add(parts[0], parts.slice(1));
  return out;
}

export function pickPlace(results: GeoHit[], hint: string[]): GeoHit | null {
  if (!results.length) return null;
  const h = hint.map((x) => x.toLowerCase());
  const m = results.find((r) => h.length && h.some((x) => (r.country ?? '').toLowerCase().includes(x) || (r.admin1 ?? '').toLowerCase().includes(x)));
  return m ?? results[0];
}

export async function geocode(place: string, f: F, ms = 8000): Promise<GeoHit | null> {
  let failed: unknown = null, answered = false;
  for (const c of placeCandidates(place)) {
    try {
      const j = (await getJson(f, `${GEO}?name=${encodeURIComponent(c.name)}&count=5&language=en&format=json`, ms)) as { results?: GeoHit[] };
      answered = true;
      const hit = pickPlace(j.results ?? [], c.hint);
      if (hit) return hit;
    } catch (e) { failed = e; }
  }
  if (!answered && failed) throw failed;
  return null;
}

/** Nur größere Orte (Einwohnerzahl), damit zufällige Wörter nicht als Ort durchgehen. */
export async function geocodeBig(name: string, f: F, ms = 8000): Promise<GeoHit | null> {
  const j = (await getJson(f, `${GEO}?name=${encodeURIComponent(name)}&count=5&language=en&format=json`, ms)) as { results?: (GeoHit & { population?: number })[] };
  const big = (j.results ?? []).filter((r) => (r.population ?? 0) >= 50_000).sort((a, b) => (b.population ?? 0) - (a.population ?? 0));
  return big[0] ?? null;
}

export async function fetchWeather(place: string, days: number[], f: F, ms = 8000, known?: GeoHit | null): Promise<string> {
  const hit = known ?? (await geocode(place, f, ms));
  if (!hit) return NOT_FOUND(place);
  const url = `${FORECAST}?latitude=${hit.latitude}&longitude=${hit.longitude}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max&timezone=auto&forecast_days=8`;
  const j = (await getJson(f, url, ms)) as { daily?: DailyForecast };
  if (!j.daily?.time?.length) return LIVE_FAILED;
  const label = [hit.name, hit.admin1 && hit.admin1 !== hit.name ? hit.admin1 : '', hit.country ?? ''].filter(Boolean).join(', ');
  return formatWeather(label, j.daily, days) || LIVE_FAILED;
}

interface Rate { rate: number; date: string; source: string }

function num(x: unknown): number | null { return typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null; }

export async function fetchRate(from: string, to: string, f: F, ms = 8000): Promise<Rate | null> {
  if (from === to) return { rate: 1, date: new Date().toISOString().slice(0, 10), source: 'same currency' };
  try {
    const j = (await getJson(f, `${FX_V1}?base=${from}&symbols=${to}`, ms)) as { rates?: Record<string, number>; date?: string };
    const r = num(j.rates?.[to]);
    if (r) return { rate: r, date: j.date ?? '', source: 'ECB reference rate via Frankfurter' };
  } catch { /* Paar fehlt in v1, dann v2 */ }
  const j2 = (await getJson(f, `${FX_V2}?base=${from}&quotes=${to}`, ms)) as unknown;
  const first = Array.isArray(j2) ? (j2[0] as { rate?: number; date?: string } | undefined) : undefined;
  const r2 = num(first?.rate) ?? num((j2 as { rates?: Record<string, number> })?.rates?.[to]);
  if (r2) return { rate: r2, date: first?.date ?? (j2 as { date?: string })?.date ?? '', source: 'central bank reference rate via Frankfurter' };
  return null;
}

/** Löst eine erkannte Absicht in einen Kontextblock auf; place nennt den tatsächlich verwendeten Ort. Wirft nie. */
export async function resolveLiveFull(intent: LiveIntent, enabled: boolean, f: F = (u, i) => fetch(u, i)): Promise<{ ctx: string; place: string | null }> {
  const soft = intent.kind === 'weather' && !intent.place && !!intent.candidates?.length;
  if (!enabled) return { ctx: soft && !intent.strict ? '' : LIVE_OFF, place: null };
  try {
    if (intent.kind === 'unsupported') return { ctx: UNSUPPORTED_LIVE, place: null };
    if (intent.kind === 'weather') {
      if (intent.place) return { ctx: await fetchWeather(intent.place, intent.days, f), place: intent.place };
      if (soft) {
        for (const c of intent.candidates ?? []) {
          let hit: GeoHit | null = null;
          try { hit = await geocodeBig(c, f); } catch { /* nächster Kandidat */ }
          if (hit) return { ctx: await fetchWeather(hit.name, intent.days, f, 8000, hit), place: hit.name };
        }
        return { ctx: intent.strict ? NEEDS_PLACE : '', place: null };
      }
      return { ctx: NEEDS_PLACE, place: null };
    }
    if (!intent.from || !intent.to) return { ctx: NEEDS_CURRENCY, place: null };
    const r = await fetchRate(intent.from, intent.to, f);
    return { ctx: r ? formatRate(intent.amount, intent.from, intent.to, r.rate, r.date, r.source) : NO_PAIR, place: null };
  } catch { return { ctx: LIVE_FAILED, place: null }; }
}

export async function resolveLive(intent: LiveIntent, enabled: boolean, f: F = (u, i) => fetch(u, i)): Promise<string> { return (await resolveLiveFull(intent, enabled, f)).ctx; }

export { detectLive };

/** Selbsttest für die Einstellungen: ein Wetter- und ein Kursabruf, mit dem Schritt, der scheitert. */
export async function diagnoseLive(f: F = (u, i) => fetch(u, i)): Promise<string> {
  const out: string[] = [`Stufe ${APP_VERSION}:`];
  lastLiveError = '';
  try { const w = await fetchWeather('Hamburg', [0], f); out.push(w.startsWith('Live data (weather') ? 'Weather: works.' : 'Weather: no data (' + (lastLiveError || w.slice(0, 60)) + ').'); }
  catch { out.push('Weather: failed at ' + lastLiveError + '.'); }
  lastLiveError = '';
  try { const r = await fetchRate('USD', 'EUR', f); out.push(r ? 'Exchange rate: works.' : 'Exchange rate: no data.'); }
  catch { out.push('Exchange rate: failed at ' + lastLiveError + '.'); }
  return out.join(' ');
}
