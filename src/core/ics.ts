import { normalizeMonthDay, parseCustomDates } from './occasions';
import { parseTimeOfDay } from './reminders';

const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}${pad(m)}${pad(d)}`;
const stamp = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

export interface IcsInput { birthday?: string; custom?: string; workEnd?: string; now?: Date }
/** Lokale Kalenderdatei (nur im Gerät erzeugt) für Geburtstag, eigene Daten und Feierabend, als Absicherung ohne Push. */
export function buildIcs({ birthday = '', custom = '', workEnd = '', now = new Date() }: IcsInput): string {
  const L: string[] = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mika//Companion//EN', 'CALSCALE:GREGORIAN'];
  const y = now.getFullYear();
  const alarm = (trigger: string, text: string) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(text)}`, trigger, 'END:VALARM'];
  const yearly = (uid: string, md: string, title: string) => {
    const [m, d] = md.split('-').map(Number);
    L.push('BEGIN:VEVENT', `UID:${uid}@mika.local`, `DTSTAMP:${stamp(now)}`, `DTSTART;VALUE=DATE:${ymd(y, m, d)}`, 'RRULE:FREQ=YEARLY', `SUMMARY:${esc(title)}`, 'TRANSP:TRANSPARENT', ...alarm('TRIGGER;RELATED=START:PT9H', title), 'END:VEVENT');
  };
  const bd = birthday ? normalizeMonthDay(birthday) : null;
  if (bd) yearly('birthday', bd, 'Birthday');
  parseCustomDates(custom).forEach((c, i) => yearly('custom' + i, c.md, c.name));
  const t = parseTimeOfDay(workEnd);
  if (t !== null) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dow = start.getDay(); start.setDate(start.getDate() + (dow === 6 ? 2 : dow === 0 ? 1 : 0)); // erster Werktag ab heute
    const hh = pad(Math.floor(t / 60)), mm = pad(t % 60), end = t + 15, eh = pad(Math.floor(end / 60) % 24), em = pad(end % 60);
    L.push('BEGIN:VEVENT', 'UID:workend@mika.local', `DTSTAMP:${stamp(now)}`, `DTSTART:${ymd(start.getFullYear(), start.getMonth() + 1, start.getDate())}T${hh}${mm}00`, `DTEND:${ymd(start.getFullYear(), start.getMonth() + 1, start.getDate())}T${eh}${em}00`, 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'SUMMARY:Closing time', 'TRANSP:TRANSPARENT', ...alarm('TRIGGER:PT0S', 'Closing time. Switch off.'), 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.join('\r\n') + '\r\n';
}
export const icsHasEvents = (s: string) => s.includes('BEGIN:VEVENT');
