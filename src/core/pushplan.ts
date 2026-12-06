import { occasionsFor } from './occasions';
import { parseTimeOfDay, workEndLine } from './reminders';

/** Was der Server je Abo speichert: nur Abo-Adresse und Schlüssel, Zeitzone, Feierabend-Uhrzeit und zwei Schalter. */
export interface PushPrefs { tz: string; workEnd: string; workEndOn: boolean; occasionsOn: boolean }
export interface PushRecord extends PushPrefs { endpoint: string; keys: { p256dh: string; auth: string }; last: { workEnd?: string; occ?: string }; createdAt: number }

export function validTz(tz: string): boolean { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return typeof tz === 'string' && tz.length <= 64; } catch { return false; } }

export interface Local { date: string; minutes: number; weekday: number; y: number; m: number; d: number }
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
/** Datum, Uhrzeit und Wochentag in der Zeitzone des Nutzers. */
export function localParts(now: Date, tz: string): Local {
  const zone = validTz(tz) ? tz : 'UTC';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(now).map((x) => [x.type, x.value]));
  const y = Number(p.year), m = Number(p.month), d = Number(p.day);
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: WD[p.weekday] ?? 0, y, m, d };
}

export interface PushMessage { kind: 'workEnd' | 'occ'; text: string }
/** Fenster, in dem eine Nachricht noch gesendet wird (der Cron läuft alle 5 Minuten). */
export const SEND_WINDOW_MIN = 45;
export const OCCASION_AT_MIN = 9 * 60;

/** Welche festen Nachrichten sind jetzt fällig? Ohne persönliche Daten: Geburtstag und eigene Daten gibt es hier nie. */
export function dueMessages(rec: PushPrefs & { last: PushRecord['last'] }, now: Date, rnd: () => number = Math.random): PushMessage[] {
  const out: PushMessage[] = [];
  const loc = localParts(now, rec.tz);
  const t = parseTimeOfDay(rec.workEnd);
  if (rec.workEndOn && t !== null && loc.weekday >= 1 && loc.weekday <= 5 && loc.minutes >= t && loc.minutes < t + SEND_WINDOW_MIN && rec.last.workEnd !== loc.date) {
    out.push({ kind: 'workEnd', text: workEndLine(rnd).text });
  }
  if (rec.occasionsOn && loc.minutes >= OCCASION_AT_MIN && loc.minutes < OCCASION_AT_MIN + SEND_WINDOW_MIN && rec.last.occ !== loc.date) {
    const o = occasionsFor(new Date(loc.y, loc.m - 1, loc.d, 12))[0];
    if (o) out.push({ kind: 'occ', text: o.text });
  }
  return out;
}

export function parsePrefs(raw: unknown): PushPrefs | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const tz = typeof r.tz === 'string' && validTz(r.tz) ? r.tz : null;
  const workEnd = typeof r.workEnd === 'string' ? r.workEnd.trim() : '';
  if (!tz || (workEnd && parseTimeOfDay(workEnd) === null)) return null;
  return { tz, workEnd, workEndOn: r.workEndOn === true, occasionsOn: r.occasionsOn === true };
}
