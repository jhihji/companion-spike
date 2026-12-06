/**
 * Live-Daten (Stufe 5): erkennt lokal, ob eine Frage Wetter oder Wechselkurs betrifft,
 * und formt die Antwort der Dienste zu einem kurzen Kontextblock für Mika.
 * Der Chattext verlässt das Gerät dafür nie: nach außen gehen nur Ortsname bzw. Währungscodes.
 */

export type LiveIntent =
  | { kind: 'weather'; place: string | null; days: number[]; asked: string }
  | { kind: 'rate'; from: string | null; to: string | null; amount: number }
  | { kind: 'unsupported' };

const DAYS_EN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAYS_DE = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MAX_FORECAST_DAYS = 8; // Heute plus 7 Tage

const WEATHER_STRONG_RE = /\b(weather|forecast|wetter)\b/i;
const WEATHER_WEAK_RE = /\b(temperature|rain(?:ing|y)?|snow(?:ing|y)?|sunny|regnet|regen|schneit)\b/i;
const WEATHER_ASK_RE = /\b(will it|is it going to|does it|is it|wird es)\b/i;
const UNSUPPORTED_RE = /\b(news|headlines?|stock price|share price|stocks?|bitcoin|btc|ethereum|crypto|live score|final score|election results?|nachrichten|aktienkurs)\b|\b(search the web|google it|look (?:it )?up online|search online)\b/i;
const RATE_WORDS_RE = /\b(exchange rate|rate|convert|conversion|worth|kurs|wechselkurs|umrechn\w*|how much is|how many)\b/i;

/** Währungswörter und Symbole in Codes. Reihenfolge der Fundstelle im Text bestimmt „von“ und „nach“. */
const CURRENCY_WORDS: [RegExp, string][] = [
  [/\b(?:usd|us dollars?|dollars?|bucks)\b|\$/gi, 'USD'],
  [/\b(?:eur|euros?)\b|€/gi, 'EUR'],
  [/\b(?:gbp|pounds?|sterling)\b|£/gi, 'GBP'],
  [/\b(?:jpy|yen)\b|¥/gi, 'JPY'],
  [/\b(?:chf|swiss francs?|francs?)\b/gi, 'CHF'],
  [/\b(?:myr|ringgit)\b/gi, 'MYR'],
  [/\b(?:aed|dirhams?)\b/gi, 'AED'],
  [/\b(?:sgd)\b/gi, 'SGD'],
  [/\b(?:inr|rupees?)\b/gi, 'INR'],
  [/\b(?:cny|rmb|yuan|renminbi)\b/gi, 'CNY'],
  [/\b(?:aud)\b/gi, 'AUD'],
  [/\b(?:cad)\b/gi, 'CAD'],
  [/\b(?:thb|baht)\b/gi, 'THB'],
  [/\b(?:idr|rupiah)\b/gi, 'IDR'],
  [/\b(?:krw)\b/gi, 'KRW'],
  [/\b(?:try|lira)\b/gi, 'TRY'],
  [/\b(?:brl)\b/gi, 'BRL'],
  [/\b(?:zar|south african rand)\b/gi, 'ZAR'],
  [/\b(?:sek)\b/gi, 'SEK'],
  [/\b(?:nok)\b/gi, 'NOK'],
  [/\b(?:dkk)\b/gi, 'DKK'],
  [/\b(?:pln|zloty)\b/gi, 'PLN'],
  [/\b(?:czk)\b/gi, 'CZK'],
  [/\b(?:huf)\b/gi, 'HUF'],
  [/\b(?:hkd)\b/gi, 'HKD'],
  [/\b(?:nzd)\b/gi, 'NZD'],
  [/\b(?:php)\b/gi, 'PHP'],
  [/\b(?:sar|riyals?)\b/gi, 'SAR'],
];

export function findCurrencies(text: string): string[] {
  const hits: { i: number; code: string }[] = [];
  for (const [re, code] of CURRENCY_WORDS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) hits.push({ i: m.index, code });
  }
  hits.sort((a, b) => a.i - b.i);
  const out: string[] = [];
  for (const h of hits) if (!out.includes(h.code)) out.push(h.code);
  return out;
}

/** Erste Zahl im Text; 1.000 oder 1,000 als Tausender, 2,5 als Dezimalzahl. */
export function parseAmount(text: string): number {
  const m = /(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)/.exec(text);
  if (!m) return 1;
  let s = m[1];
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else if (/^\d{1,3}([.,]\d{3})+[.,]\d+$/.test(s)) { const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(',')); s = s.slice(0, last).replace(/[.,]/g, '') + '.' + s.slice(last + 1); }
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n < 1e12 ? n : 1;
}

const PLACE_STOP = new Set(['the', 'a', 'an', 'my', 'your', 'this', 'that', 'general', 'case', 'fact', 'time', 'mind', 'order', 'terms', 'need', 'it', 'here', 'there']);
const DAY_WORDS = new Set([...DAYS_EN, ...DAYS_DE, 'today', 'tomorrow', 'tonight', 'heute', 'morgen', 'übermorgen', 'next', 'this', 'on', 'at', 'am', 'for', 'will', 'be', 'is', 'like', 'please']);

export function extractPlace(text: string): string | null {
  const stripTail = (s: string): string => {
    const parts = s.split(/\s+/).filter(Boolean);
    while (parts.length && DAY_WORDS.has(parts[parts.length - 1].toLowerCase().replace(/[.,]/g, ''))) parts.pop();
    return parts.join(' ').replace(/[,\s]+$/, '');
  };
  const cap = /\b(?:in|for|at|near|um|nach|für)\s+([\p{Lu}][\p{L}.'-]*(?:[ ,]+[\p{Lu}][\p{L}.'-]*){0,3})/u.exec(text);
  if (cap) { const p = stripTail(cap[1]); if (p && !PLACE_STOP.has(p.toLowerCase())) return p.slice(0, 60); }
  const low = /\b(?:in|for|near|nach)\s+([\p{L}][\p{L}.'-]+(?:\s+[\p{L}][\p{L}.'-]+)?)\s*(?:[?.!,]|$|\s+(?:on|this|next|tomorrow|today|tonight|at|will|am|heute|morgen))/iu.exec(text);
  if (low) { const p = stripTail(low[1]); if (p && !PLACE_STOP.has(p.toLowerCase().split(' ')[0])) return p.slice(0, 60); }
  return null;
}

/** Tage ab heute (0 = heute). Ohne Angabe: heute und morgen. */
export function parseDays(text: string, now: Date): { days: number[]; asked: string } {
  const t = text.toLowerCase();
  if (/\b(day after tomorrow|übermorgen)\b/.test(t)) return { days: [2], asked: 'the day after tomorrow' };
  if (/\b(tomorrow|morgen)\b/.test(t)) return { days: [1], asked: 'tomorrow' };
  if (/\b(tonight|today|heute|right now|currently)\b/.test(t)) return { days: [0], asked: 'today' };
  const inN = /\bin (\d)\s*days?\b/.exec(t);
  if (inN) { const n = Number(inN[1]); if (n >= 0 && n < MAX_FORECAST_DAYS) return { days: [n], asked: `in ${n} days` }; }
  for (let d = 0; d < 7; d++) {
    if (new RegExp(`\\b(${DAYS_EN[d]}|${DAYS_DE[d]})\\b`).test(t)) {
      let off = (d - now.getDay() + 7) % 7;
      if (off === 0 && /\bnext\b/.test(t)) off = 7;
      return { days: [off], asked: DAY_NAMES[d] };
    }
  }
  if (/\b(weekend|wochenende)\b/.test(t)) {
    const sat = (6 - now.getDay() + 7) % 7;
    return { days: [sat, Math.min(sat + 1, MAX_FORECAST_DAYS - 1)], asked: 'the weekend' };
  }
  return { days: [0, 1], asked: 'today and tomorrow' };
}

export function detectLive(text: string, now: Date): LiveIntent | null {
  if (text.length > 400) return null;
  const place = extractPlace(text);
  if (WEATHER_STRONG_RE.test(text) || (WEATHER_WEAK_RE.test(text) && (place || WEATHER_ASK_RE.test(text)))) {
    const d = parseDays(text, now); return { kind: 'weather', place, days: d.days, asked: d.asked };
  }
  const cur = findCurrencies(text);
  if (cur.length >= 2 || (cur.length === 1 && RATE_WORDS_RE.test(text))) {
    const amount = parseAmount(text);
    if (cur.length >= 2) return { kind: 'rate', from: cur[0], to: cur[1], amount };
    return cur[0] === 'EUR' ? { kind: 'rate', from: 'EUR', to: null, amount } : { kind: 'rate', from: cur[0], to: 'EUR', amount };
  }
  if (UNSUPPORTED_RE.test(text)) return { kind: 'unsupported' };
  return null;
}

// ---- Texte für den Kontext

export const WMO: Record<number, string> = {
  0: 'clear sky', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 56: 'freezing drizzle', 57: 'freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains',
  80: 'light rain showers', 81: 'rain showers', 82: 'heavy rain showers', 85: 'snow showers', 86: 'heavy snow showers',
  95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with hail',
};

export interface DailyForecast { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max?: (number | null)[]; wind_speed_10m_max?: number[]; }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** „Thursday 10 Dec“ aus einem ISO-Datum, ohne Zeitzonen-Verschiebung. */
export function dayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}

export function formatWeather(placeLabel: string, daily: DailyForecast, days: number[]): string {
  const lines: string[] = [];
  for (const i of days) {
    if (i < 0 || i >= daily.time.length) continue;
    const code = daily.weather_code[i];
    const hi = Math.round(daily.temperature_2m_max[i]), lo = Math.round(daily.temperature_2m_min[i]);
    const rain = daily.precipitation_probability_max?.[i];
    const wind = daily.wind_speed_10m_max?.[i];
    lines.push(`${dayLabel(daily.time[i])}: ${WMO[code] ?? 'mixed weather'}, ${lo} to ${hi} °C${rain != null ? `, ${Math.round(rain)} % chance of precipitation` : ''}${wind != null ? `, wind up to ${Math.round(wind)} km/h` : ''}.`);
  }
  if (!lines.length) return '';
  return `Live data (weather forecast for ${placeLabel}, from Open-Meteo): ${lines.join(' ')} Answer from this, in your own words, with natural rounding. Do not add details that are not here.`;
}

const money = (n: number): string => (Math.abs(n) >= 1000 ? n.toFixed(0) : n.toFixed(2));
const rateStr = (r: number): string => (r >= 100 ? r.toFixed(2) : r >= 1 ? r.toFixed(4) : r.toPrecision(4));

export function formatRate(amount: number, from: string, to: string, rate: number, date: string, source: string): string {
  const one = `1 ${from} = ${rateStr(rate)} ${to}`;
  const conv = amount !== 1 ? ` ${money(amount)} ${from} = ${money(amount * rate)} ${to}.` : '';
  return `Live data (${source}, ${date}): ${one}.${conv} These are daily reference rates published on working days, not what a bank or card will give; on weekends they are from the last working day. Answer from this in your own words.`;
}

export const NEEDS_PLACE = 'Live data: the person asked about the weather but did not say where. Ask which city they mean, in one short question.';
export const NEEDS_CURRENCY = 'Live data: the person asked about an exchange rate but did not say which two currencies. Ask which currency they mean, in one short question.';
export const LIVE_OFF = 'Live data: the person asked for something current, but live lookups are switched off. Say you cannot look it up right now and that they can switch on "Live data" in Settings if they want you to check weather and exchange rates. Do not guess numbers.';
export const LIVE_FAILED = 'Live data: the lookup service did not answer just now. Say lightly that the weather or rate service did not respond and offer to try again in a moment. Do not say you have no internet in general, and do not guess numbers.';
export const NOT_FOUND = (what: string) => `Live data: nothing was found for "${what.replace(/["\n]/g, ' ').slice(0, 60)}". Say you could not find that place and ask them to name a nearby bigger city.`;
export const NO_PAIR = 'Live data: no rate is available for that currency pair. Say you cannot look that one up.';
export const UNSUPPORTED_LIVE = 'Live data: the person asks for live information such as news, prices or scores, which you cannot look up. Say so briefly in your own words, and offer what you do know without pretending it is current.';
