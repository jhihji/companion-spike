import { MAX_TIMER_S, MIN_TIMER_S } from './when';

export interface Timer { id: string; name: string; endsAt: number; seconds: number }
export const MAX_TIMERS = 5;

export function addTimer(list: Timer[], seconds: number, name: string, now: number, id: string): { list: Timer[]; ok: boolean; reason?: 'too_short' | 'too_long' | 'too_many' } {
  if (!Number.isFinite(seconds) || seconds < MIN_TIMER_S) return { list, ok: false, reason: 'too_short' };
  if (seconds > MAX_TIMER_S) return { list, ok: false, reason: 'too_long' };
  if (list.length >= MAX_TIMERS) return { list, ok: false, reason: 'too_many' };
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 40);
  return { list: [...list, { id, name: clean, endsAt: now + seconds * 1000, seconds }], ok: true };
}

/** Teilt in laufende und abgelaufene Timer. */
export function splitTimers(list: Timer[], now: number): { running: Timer[]; expired: Timer[] } {
  return { running: list.filter((t) => t.endsAt > now), expired: list.filter((t) => t.endsAt <= now) };
}

export const removeTimers = (list: Timer[], pick: (t: Timer) => boolean): Timer[] => list.filter((t) => !pick(t));

/** „9:42“ oder „1:05:09“ */
export function formatRemaining(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`;
}

/** „2 minutes ago“ für Timer, die im Hintergrund abgelaufen sind. */
export function ago(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m > 1 ? 's' : ''} ago`;
  const h = Math.round(m / 60);
  return `${h} hour${h > 1 ? 's' : ''} ago`;
}

/** Schutz gegen kaputte oder fremde Daten im Speicher. */
export function parseTimers(raw: string | null): Timer[] {
  try {
    const a = JSON.parse(raw ?? '[]');
    if (!Array.isArray(a)) return [];
    return a.filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string' && Number.isFinite(t.endsAt) && Number.isFinite(t.seconds)).slice(0, MAX_TIMERS)
      .map((t) => ({ id: t.id.slice(0, 40), name: t.name.slice(0, 40), endsAt: Number(t.endsAt), seconds: Number(t.seconds) }));
  } catch { return []; }
}
