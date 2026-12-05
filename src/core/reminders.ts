import type { Mood } from './mood';

/** "HH:MM" (24 h) → Minuten seit Mitternacht, sonst null. Leer = aus. */
export function parseTimeOfDay(raw: string): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(raw);
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  return h <= 23 && mi <= 59 ? h * 60 + mi : null;
}

export interface DueInput { now: Date; workEnd: string; lastDay: string; weekdaysOnly?: boolean; graceMin?: number }
const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Feierabend-Erinnerung ist fällig: ab der Uhrzeit bis graceMin später, höchstens einmal pro Tag, standardmäßig Mo bis Fr. */
export function workEndDue({ now, workEnd, lastDay, weekdaysOnly = true, graceMin = 180 }: DueInput): boolean {
  const t = parseTimeOfDay(workEnd);
  if (t === null || lastDay === key(now)) return false;
  const wd = now.getDay();
  if (weekdaysOnly && (wd === 0 || wd === 6)) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  return cur >= t && cur < t + graceMin;
}

export const workEndKey = key;

const LINES: { mood: Mood; text: string }[] = [
  { mood: 'cheeky', text: 'It is closing time. Laptop shut, shoulders down. I will wait. Go.' },
  { mood: 'warm', text: 'Hey, you have done enough for today. Time to switch off. Really.' },
  { mood: 'happy', text: 'Feierabend! That is the one German word I fully support. Go and do something nice.' },
  { mood: 'cheeky', text: 'Still working? The spreadsheet will not run away. Go outside, or at least stand up.' },
];
export function workEndLine(rnd: () => number = Math.random) { return LINES[Math.min(LINES.length - 1, Math.floor(rnd() * LINES.length))]; }
