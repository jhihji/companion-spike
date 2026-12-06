/**
 * Stufe 7: ruhige Rituale. Sonntags-Check-in (ab 18:00) und Gute-Nacht-Ritual (ab einstellbarer Uhrzeit).
 * Beides erscheint nur bei geöffneter App, höchstens einmal pro Woche bzw. Abend, standardmäßig nur als Text.
 * Nichts davon verlässt das Gerät; die Antwort des Nutzers geht wie jede Nachricht an das Sprachmodell.
 */
import type { Mood } from './mood';

export type RitualKind = 'weekly' | 'night';
export interface RitualSettings { weeklyOn: boolean; nightOn: boolean; nightTime: string }
export const WEEKLY_FROM_HOUR = 18;
export const NIGHT_UNTIL_HOUR = 3;
export const RITUAL_TTL_MS = 15 * 60_000;
export const DEFAULT_NIGHT_TIME = '22:30';

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKeyOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** ISO-Woche, z. B. 2026-W49. */
export function weekKeyOf(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7);
  return `${y}-W${pad(w)}`;
}
/** Der Abend zählt bis 03:00 zum Vortag, damit 00:30 noch „derselbe Abend“ ist. */
export const nightKeyOf = (d: Date): string => dayKeyOf(new Date(d.getTime() - NIGHT_UNTIL_HOUR * 3_600_000));

export function parseNightTime(s: string): { h: number; m: number } {
  const m = /^(\d{1,2}):(\d{2})$/.exec((s ?? '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) { const [h, mm] = DEFAULT_NIGHT_TIME.split(':').map(Number); return { h, m: mm }; }
  return { h: Number(m[1]), m: Number(m[2]) };
}

export interface RitualState { now: Date; settings: RitualSettings; lastWeekly: string; lastNight: string }
/** Welches Ritual jetzt dran ist (oder keins). Sonntagabend zählt der Check-in zugleich als Abendritual. */
export function ritualDue({ now, settings, lastWeekly, lastNight }: RitualState): RitualKind | null {
  const h = now.getHours();
  if (settings.weeklyOn && now.getDay() === 0 && h >= WEEKLY_FROM_HOUR && lastWeekly !== weekKeyOf(now)) return 'weekly';
  if (settings.nightOn) {
    const { h: nh, m: nm } = parseNightTime(settings.nightTime);
    const minutes = h * 60 + now.getMinutes();
    const inWindow = minutes >= nh * 60 + nm || h < NIGHT_UNTIL_HOUR;
    if (inWindow && lastNight !== nightKeyOf(now)) return 'night';
  }
  return null;
}

interface Line { mood: Mood; text: string }
const WEEKLY: Line[] = [
  { mood: 'warm', text: 'Sunday evening. How was your week?' },
  { mood: 'neutral', text: 'Quiet Sunday check-in: how did the week go?' },
  { mood: 'thinking', text: 'Before the new week starts: how was this one for you?' },
];
const NIGHT: Line[] = [
  { mood: 'warm', text: 'Before you wind down: how was your day?' },
  { mood: 'neutral', text: 'Quick end-of-day check: how did it go?' },
  { mood: 'thinking', text: 'Winding down. How was the day?' },
];
export function ritualLine(kind: RitualKind, rnd: () => number = Math.random): Line {
  const a = kind === 'weekly' ? WEEKLY : NIGHT;
  return { ...a[Math.min(a.length - 1, Math.floor(rnd() * a.length))] };
}

/** Kurzer Zusatz für das Sprachmodell, solange die Antwort auf ein Ritual aussteht. */
export function ritualHint(kind: RitualKind): string {
  return kind === 'weekly'
    ? 'Ritual: the person answers your Sunday check-in. Reply in at most 2 calm sentences: sum up their week in one short sentence, then at most one gentle question about the coming week. No exclamation marks, no emojis.'
    : 'Ritual: quiet end-of-day check. Reply in at most 2 short calm sentences: one sentence summing up what they said, then a plain good night. No exclamation marks, no emojis, nothing cheesy or romantic, mention nobody else.';
}

/** Titel und Kategorie für die optionale Wiki-Notiz zum Wochenrückblick. */
export const weeklyNoteTitle = (d: Date): string => `Week review ${weekKeyOf(d)}`;
