/**
 * Stufe 6a: Übergabe eines Termins an einen iOS-Kurzbefehl („Mika Termin“).
 * Die Daten gehen nur lokal von der App an die Kurzbefehle-App, nichts verlässt das Gerät.
 */
const pad = (n: number) => String(n).padStart(2, '0');
export const DEFAULT_SHORTCUT = 'Mika Termin';
export const cleanShortcutName = (s: string): string => s.replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || DEFAULT_SHORTCUT;

export interface ShortcutEvent { title: string; start: Date; minutes?: number; notes?: string }

/** Lokale Zeit ohne Zeitzonen-Zusatz: die Kurzbefehle-App liest sie als lokale Zeit. */
export const localIso = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
export const localText = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** JSON-Nutzlast, die der Kurzbefehl als Wörterbuch liest. */
export function shortcutPayload(e: ShortcutEvent): string {
  return JSON.stringify({ title: e.title.slice(0, 80), start: localIso(e.start), startText: localText(e.start), minutes: e.minutes ?? 30, notes: (e.notes ?? 'Created by Mika').slice(0, 200) });
}

export function shortcutUrl(name: string, e: ShortcutEvent): string {
  return `shortcuts://run-shortcut?name=${encodeURIComponent(cleanShortcutName(name))}&input=text&text=${encodeURIComponent(shortcutPayload(e))}`;
}
