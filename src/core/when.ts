/** Zeit- und Dauer-Erkennung (Englisch und Deutsch) für Timer und Termine. Rein lokal, ohne Modell. */

const WD: [string, number][] = [
  ['sunday', 0], ['sonntag', 0], ['monday', 1], ['montag', 1], ['tuesday', 2], ['dienstag', 2], ['wednesday', 3], ['mittwoch', 3],
  ['thursday', 4], ['donnerstag', 4], ['friday', 5], ['freitag', 5], ['saturday', 6], ['samstag', 6], ['sonnabend', 6],
];
const MONTHS: [string, number][] = [
  ['january', 1], ['januar', 1], ['february', 2], ['februar', 2], ['march', 3], ['märz', 3], ['maerz', 3], ['april', 4], ['may', 5], ['mai', 5],
  ['june', 6], ['juni', 6], ['july', 7], ['juli', 7], ['august', 8], ['september', 9], ['october', 10], ['oktober', 10],
  ['november', 11], ['december', 12], ['dezember', 12],
];
const NUM: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  ein: 1, eine: 1, einen: 1, einer: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, zwoelf: 12, fünfzehn: 15, fuenfzehn: 15, zwanzig: 20, dreißig: 30, dreissig: 30, vierzig: 40, fünfzig: 50, fuenfzig: 50,
};
const NUMW = Object.keys(NUM).join('|');
const UNIT_S: Record<string, number> = { s: 1, sec: 1, secs: 1, second: 1, seconds: 1, sek: 1, sekunde: 1, sekunden: 1, m: 60, min: 60, mins: 60, minute: 60, minutes: 60, minuten: 60, h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600, stunde: 3600, stunden: 3600, std: 3600 };

export const MAX_TIMER_S = 24 * 3600;
export const MIN_TIMER_S = 5;

/** Umlaute zu ASCII, damit Wortgrenzen (\\b) auch bei „übermorgen“ oder „nächsten“ funktionieren. */
const fold = (s: string): string => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');

const toNum = (s: string): number => (/^\d/.test(s) ? Number(s.replace(',', '.')) : NUM[s.toLowerCase()] ?? NaN);

/** Dauer in Sekunden aus „10 min“, „1h 30m“, „half an hour“, „eine halbe Stunde“; null, wenn keine erkannt. */
export function parseDuration(text: string): number | null {
  let t = fold(text);
  let total = 0, found = false;
  const take = (re: RegExp, sec: number) => { if (re.test(t)) { total += sec; found = true; t = t.replace(re, ' '); } };
  take(/\b(an hour and a half|anderthalb stunden?|eineinhalb stunden?)\b/, 5400);
  take(/\b(half an hour|half hour|halbe stunde|halbstunde)\b/, 1800);
  take(/\b(quarter of an hour|quarter hour|viertelstunde)\b/, 900);
  const re = new RegExp(`(\\d+(?:[.,]\\d+)?|\\b(?:${NUMW})\\b)\\s*(seconds?|secs?|sekunden?|sek|minutes?|mins?|minuten|hours?|hrs?|stunden?|std|s|m|h)\\b`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const n = toNum(m[1]), u = UNIT_S[m[2].toLowerCase()];
    if (Number.isFinite(n) && u) {
      // „a“ und „an“ nur mit ausgeschriebener Einheit (nicht „a s“)
      if (/^(a|an)$/.test(m[1]) && u < 60 && m[2].length < 3) continue;
      total += n * u; found = true;
    }
  }
  if (!found && /\b(an hour|eine stunde)\b/.test(t)) { total = 3600; found = true; }
  return found && total > 0 ? Math.round(total) : null;
}

export function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h} hour${h > 1 ? 's' : ''}`);
  if (m) parts.push(`${m} minute${m > 1 ? 's' : ''}`);
  if (s && !h) parts.push(`${s} second${s > 1 ? 's' : ''}`);
  return parts.join(' ') || '0 seconds';
}

export interface When { date: Date; hadDay: boolean; hadTime: boolean; past: boolean }
const DAY_MS = 86400000;
const atMidnight = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Zeitpunkt aus Text wie „friday 18:00“, „morgen um 9 Uhr“, „in 3 days“, „15.12. 18:30“, „6pm“. */
export function parseWhen(text: string, now: Date): When | null {
  const t = fold(text).replace(/\s+/g, ' ');
  let day: Date | null = null, hadDay = false, weekday = false, yearGiven = true;
  let h: number | null = null, min = 0;

  // relative Angaben mit Uhrzeit-Ergebnis: in 20 minutes / in 2 hours / in 3 days / in 2 weeks
  const rel = new RegExp(`\\b(?:in|nach)\\s+(\\d+|${NUMW})\\s*(minutes?|mins?|minuten|hours?|hrs?|stunden?|days?|tagen?|tage|weeks?|wochen?)\\b`).exec(t);
  if (rel) {
    const n = toNum(rel[1]), u = rel[2];
    if (Number.isFinite(n) && n > 0 && n < 1000) {
      if (/^(minutes?|mins?|minuten)$/.test(u)) return { date: new Date(now.getTime() + n * 60000), hadDay: true, hadTime: true, past: false };
      if (/^(hours?|hrs?|stunden?)$/.test(u)) return { date: new Date(now.getTime() + n * 3600000), hadDay: true, hadTime: true, past: false };
      day = new Date(atMidnight(now).getTime() + (/^(weeks?|wochen?)$/.test(u) ? n * 7 : n) * DAY_MS); hadDay = true;
    }
  }

  if (!day) {
    const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
    const de = /\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})?(?!\d)/.exec(t);
    const us = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(t);
    const mn = new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\.?\\s*(?:of\\s+)?(${MONTHS.map((x) => x[0]).join('|')})|(${MONTHS.map((x) => x[0]).join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?)\\b`).exec(t);
    const mk = (y: number | null, mo: number, d: number) => { const yy = y ?? now.getFullYear(); const dt = new Date(yy < 100 ? 2000 + yy : yy, mo - 1, d); return dt.getMonth() === mo - 1 && dt.getDate() === d ? dt : null; };
    if (iso) day = mk(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    else if (de && Number(de[2]) >= 1 && Number(de[2]) <= 12) { yearGiven = !!de[3]; day = mk(de[3] ? Number(de[3]) : null, Number(de[2]), Number(de[1])); }
    else if (us) { const a = Number(us[1]), b = Number(us[2]); yearGiven = !!us[3]; const [mo, d] = a > 12 ? [b, a] : [a, b]; if (mo >= 1 && mo <= 12) day = mk(us[3] ? Number(us[3]) : null, mo, d); }
    else if (mn) { yearGiven = false; const mo = MONTHS.find((x) => x[0] === (mn[2] ?? mn[3]))![1]; day = mk(null, mo, Number(mn[1] ?? mn[4])); }
    if (day) hadDay = true;
    else if (iso || (de && Number(de[2]) >= 1 && Number(de[2]) <= 12) || (us && Number(us[1]) <= 31 && Number(us[2]) <= 31 && (Number(us[1]) <= 12 || Number(us[2]) <= 12)) || mn) return null; // Datum erkannt, aber ungültig (z. B. 31.02.)
  }

  if (!day) {
    if (/\b(day after tomorrow|übermorgen|uebermorgen)\b/.test(t)) { day = new Date(atMidnight(now).getTime() + 2 * DAY_MS); hadDay = true; }
    else if (/\b(tomorrow|morgen)\b/.test(t)) { day = new Date(atMidnight(now).getTime() + DAY_MS); hadDay = true; }
    else if (/\b(today|tonight|heute|this evening|this morning|this afternoon)\b/.test(t)) { day = atMidnight(now); hadDay = true; }
    else {
      for (const [name, idx] of WD) {
        if (new RegExp(`\\b${name}\\b`).test(t)) {
          let off = (idx - now.getDay() + 7) % 7;
          if (/\bnext\b|\bnächsten?\b|\bnaechsten?\b/.test(t) && off === 0) off = 7;
          day = new Date(atMidnight(now).getTime() + off * DAY_MS); hadDay = true; weekday = true; break;
        }
      }
    }
  }

  // Uhrzeit
  let m: RegExpExecArray | null;
  if ((m = /\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/.exec(t))) { h = Number(m[1]); min = Number(m[2]); if (m[3] === 'pm' && h < 12) h += 12; if (m[3] === 'am' && h === 12) h = 0; }
  else if ((m = /\b(\d{1,2})\s*(am|pm)\b/.exec(t))) { h = Number(m[1]); if (m[2] === 'pm' && h < 12) h += 12; if (m[2] === 'am' && h === 12) h = 0; }
  else if ((m = /\b(\d{1,2})(?:[.:](\d{2}))?\s*uhr\b/.exec(t))) { h = Number(m[1]); min = m[2] ? Number(m[2]) : 0; }
  else if ((m = /\b(?:at|um|gegen|around)\s+(\d{1,2})(?!\d|:\d|\.\d)\b/.exec(t))) { h = Number(m[1]); }
  else if (/\b(noon|mittags?|midday)\b/.test(t)) { h = 12; }
  else if (/\b(midnight|mitternacht)\b/.test(t)) { h = 0; }
  else if (/\b(tonight|this evening|heute abend|abends?|evening)\b/.test(t)) { h = 20; }
  else if (/\b(morgens|frueh|in the morning|this morning|morning)\b/.test(t)) { h = 8; }
  else if (/\b(nachmittags?|afternoon)\b/.test(t)) { h = 15; }
  const hadTime = h !== null;
  if (h !== null && (h > 23 || min > 59)) return null;
  if (!hadDay && !hadTime) return null;

  let date: Date;
  if (day) date = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h ?? 9, min);
  else {
    date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h!, min);
    if (date.getTime() <= now.getTime()) date = new Date(date.getTime() + DAY_MS); // nur Uhrzeit: nächste passende
  }
  let past = date.getTime() <= now.getTime();
  if (past && weekday) { date = new Date(date.getTime() + 7 * DAY_MS); past = false; }
  if (past && !yearGiven && day) { date = new Date(date.getFullYear() + 1, date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()); past = false; }
  return { date, hadDay, hadTime, past };
}

const WDN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n: number) => String(n).padStart(2, '0');
/** „Friday 11 Dec at 18:00“ */
export const formatWhen = (d: Date): string => `${WDN[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} at ${p2(d.getHours())}:${p2(d.getMinutes())}`;
