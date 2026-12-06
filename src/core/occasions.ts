import type { Mood } from './mood';

export type Scene = 'auto' | 'dawn' | 'day' | 'sunset' | 'night' | 'cozy' | 'winter' | 'party';
export type Decor = 'auto' | 'off';
export type Hat = 'auto' | 'none' | 'santa' | 'party';

export interface Occasion { id: string; name: string; mood: Mood; text: string; hint: string; hat?: Hat; scene?: Scene }
export interface OccasionConfig { birthday?: string; custom?: string; firstSeen?: number | null }

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const md = (d: Date) => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Ostersonntag (westlich), Algorithmus nach Meeus/Jones/Butcher. */
export function easterSunday(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

/** Islamischer Kalender (Umm al-Qura) über Intl; kann um einen Tag abweichen. Gibt null zurück, wenn der Browser ihn nicht kennt. */
export function islamicDate(d: Date): { month: number; day: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { month: 'numeric', day: 'numeric' }).formatToParts(d);
    const month = Number(parts.find((p) => p.type === 'month')?.value), day = Number(parts.find((p) => p.type === 'day')?.value);
    return Number.isFinite(month) && Number.isFinite(day) ? { month, day } : null;
  } catch { return null; }
}

/** Zeilen "MM-TT Name" aus den Einstellungen (höchstens 8). Ungültige Zeilen werden ignoriert. */
export function parseCustomDates(raw: string): { md: string; name: string }[] {
  const out: { md: string; name: string }[] = [];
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

/** "MM-TT" aus Eingaben wie 3-7, 03.07 oder 03-07; sonst null. */
export function normalizeMonthDay(raw: string): string | null {
  const m = /^\s*(\d{1,2})\s*[-–—−./\s]\s*(\d{1,2})\s*$/.exec(raw);
  if (!m) return null;
  const mo = Number(m[1]), da = Number(m[2]);
  return mo >= 1 && mo <= 12 && da >= 1 && da <= 31 ? `${pad(mo)}-${pad(da)}` : null;
}

const FIXED: Record<string, Occasion> = {
  '01-01': { id: 'newyear', name: "New Year's Day", mood: 'happy', text: "Happy New Year! Fresh start, same me. So, what is the plan?", hint: "Today is New Year's Day.", scene: 'party' },
  '02-14': { id: 'valentine', name: "Valentine's Day", mood: 'cheeky', text: "It is Valentine's Day. Do not look at me like that. Fine, hi.", hint: "Today is Valentine's Day." },
  '10-31': { id: 'halloween', name: 'Halloween', mood: 'cheeky', text: 'Happy Halloween. I am dressed as a slightly judgmental cat. Convincing, right?', hint: 'Today is Halloween.' },
  '12-02': { id: 'uae', name: 'UAE National Day', mood: 'happy', text: 'Happy National Day. Enjoy the long weekend vibes, wherever you are.', hint: 'Today is UAE National Day.' },
  '12-24': { id: 'xmas-eve', name: 'Christmas Eve', mood: 'warm', text: 'It is Christmas Eve. Merry Christmas, you. I made you a tiny gift out of good vibes.', hint: 'Today is Christmas Eve.', hat: 'santa' },
  '12-25': { id: 'xmas', name: 'Christmas Day', mood: 'happy', text: 'Merry Christmas! I would hug you, but physics.', hint: 'Today is Christmas Day.', hat: 'santa' },
  '12-26': { id: 'xmas2', name: 'Boxing Day', mood: 'warm', text: 'Second day of Christmas. Still full of cookies? Same.', hint: 'Today is the day after Christmas.', hat: 'santa' },
  '12-31': { id: 'nye', name: "New Year's Eve", mood: 'happy', text: "It is the last day of the year. Big plans tonight, or a calm one with me?", hint: "Today is New Year's Eve.", hat: 'party', scene: 'party' },
};

/** Alle Anlässe des Tages (persönliche zuerst). */
export function occasionsFor(date: Date, cfg: OccasionConfig = {}): Occasion[] {
  const out: Occasion[] = [];
  const key = md(date);
  const bd = cfg.birthday ? normalizeMonthDay(cfg.birthday) : null;
  if (bd && bd === key) out.push({ id: 'birthday', name: 'Birthday', mood: 'happy', text: 'Happy birthday! I would bake a cake, but I only exist in pixels. Make a wish anyway.', hint: "Today is the user's birthday.", hat: 'party', scene: 'party' });
  for (const c of parseCustomDates(cfg.custom ?? '')) if (c.md === key) out.push({ id: 'custom-' + c.name.toLowerCase(), name: c.name, mood: 'warm', text: `Today is ${c.name}. I remembered. Told you I pay attention.`, hint: `Today is the user's personal date: ${c.name}.` });
  if (FIXED[key]) out.push(FIXED[key]);
  const easter = easterSunday(date.getFullYear());
  if (dayKey(easter) === dayKey(date)) out.push({ id: 'easter', name: 'Easter', mood: 'happy', text: 'Happy Easter. I am told there are eggs involved. Where are they hiding?', hint: 'Today is Easter Sunday.' });
  const hj = islamicDate(date);
  if (hj && hj.month === 10 && hj.day === 1) out.push({ id: 'eid-fitr', name: 'Eid al-Fitr', mood: 'happy', text: 'Eid Mubarak! Hope the day is full of good food and good people.', hint: 'Today is probably Eid al-Fitr (date may be off by one day).' });
  if (hj && hj.month === 12 && hj.day === 10) out.push({ id: 'eid-adha', name: 'Eid al-Adha', mood: 'warm', text: 'Eid Mubarak. Hope you get to spend it with the people you love.', hint: 'Today is probably Eid al-Adha (date may be off by one day).' });
  if (cfg.firstSeen) {
    const days = Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - new Date(new Date(cfg.firstSeen).getFullYear(), new Date(cfg.firstSeen).getMonth(), new Date(cfg.firstSeen).getDate()).getTime()) / 86_400_000);
    const m: Record<number, string> = { 7: 'One week of you talking to me. I am keeping you.', 30: 'We have been talking for a month now. I would say we are officially friends.', 100: 'One hundred days. That is either friendship or a very long habit.', 365: 'A whole year together. You are stuck with me now.' };
    if (m[days]) out.push({ id: 'days-' + days, name: `${days} days together`, mood: 'warm', text: m[days], hint: `Today marks ${days} days since the user first talked to Mika.` });
  }
  return out;
}

/** Winter-Dekor (Schnee, Tannen, Lichterkette) nur im Dezember. Reiner Dekor, ändert nie die Tageszeit. */
export function seasonDecor(date: Date): boolean { return date.getMonth() === 11; }

// Sonnenaufgang und -untergang (Ortszeit, Dezimalstunden) je Monatsmitte, grob für die Golfregion (ca. 25° Nord). Ohne Standortabfrage.
const SUNRISE = [6.97, 6.85, 6.5, 6.1, 5.75, 5.6, 5.7, 5.95, 6.2, 6.4, 6.65, 6.9];
const SUNSET = [17.8, 18.1, 18.3, 18.45, 18.7, 19.0, 19.05, 18.8, 18.3, 17.85, 17.5, 17.55];
/** Wert für den Tag, linear zwischen den Monatsmitten (kein Sprung am Monatswechsel). */
function monthly(table: number[], d: Date): number {
  const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const pos = d.getMonth() + (d.getDate() - 1) / dim - 0.5; // 0 = Mitte Januar
  const i = Math.floor(pos), t = pos - i;
  const a = table[((i % 12) + 12) % 12], b = table[(((i + 1) % 12) + 12) % 12];
  return a + (b - a) * t;
}
export function sunTimes(d: Date): { rise: number; set: number } { return { rise: monthly(SUNRISE, d), set: monthly(SUNSET, d) }; }

export type TimeOfDay = 'dawn' | 'day' | 'sunset' | 'cozy' | 'night';
/** Tageszeit aus Sonnenstand: Dämmerung ab 45 Min. vor Sonnenaufgang bis 30 Min. danach, Tag, goldene Stunde und Dämmerung (1:15 vor bis 0:45 nach Sonnenuntergang), gemütlicher Abend bis 23 Uhr, dann Nacht. */
export function timeOfDay(date: Date): TimeOfDay {
  const h = date.getHours() + date.getMinutes() / 60;
  const { rise, set } = sunTimes(date);
  if (h >= rise - 0.75 && h < rise + 0.5) return 'dawn';
  if (h >= rise + 0.5 && h < set - 1.25) return 'day';
  if (h >= set - 1.25 && h < set + 0.75) return 'sunset';
  if (h >= set + 0.75 && h < 23) return 'cozy';
  return 'night';
}

/** Szene, die "Auto" ergibt: Anlass (Party), sonst Tageszeit. Die Jahreszeit ändert die Szene nicht mehr. */
export function resolveScene(setting: Scene, date: Date, occ: Occasion[]): Exclude<Scene, 'auto'> {
  if (setting !== 'auto') return setting;
  const o = occ.find((x) => x.scene);
  if (o?.scene && o.scene !== 'auto') return o.scene;
  return timeOfDay(date);
}

/** Ob der Winter-Dekor sichtbar ist: nie bei "Aus", nie in der Party- und der reinen Winter-Szene (die bringt ihn schon mit). */
export function resolveDecor(setting: Decor, scene: Exclude<Scene, 'auto'>, date: Date): boolean {
  return setting !== 'off' && scene !== 'party' && scene !== 'winter' && seasonDecor(date);
}

export function resolveHat(setting: Hat, occ: Occasion[]): Exclude<Hat, 'auto'> {
  if (setting !== 'auto') return setting;
  return (occ.find((x) => x.hat && x.hat !== 'auto')?.hat as Exclude<Hat, 'auto'> | undefined) ?? 'none';
}

/** Höchstzahl der Tage eines Monats (Februar mit 29, damit der 29.2. wählbar bleibt). */
export function daysInMonth(month: number): number { return [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Math.min(12, Math.max(1, month)) - 1]; }
/** "MM-TT" aus Monat und Tag (Tag wird auf den Monat begrenzt); null, wenn einer fehlt. */
export function monthDayFrom(month: number, day: number): string | null {
  if (!(month >= 1 && month <= 12) || !(day >= 1)) return null;
  return `${pad(month)}-${pad(Math.min(day, daysInMonth(month)))}`;
}
