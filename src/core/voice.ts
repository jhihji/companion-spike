export const AI_VOICES: { id: string; label: string }[] = [
  { id: 'Kiki', label: 'Kiki' }, { id: 'Rosie', label: 'Rosie' }, { id: 'Luna', label: 'Luna' }, { id: 'Bella', label: 'Bella' },
  { id: 'Jasper', label: 'Jasper (male)' }, { id: 'Bruno', label: 'Bruno (male)' }, { id: 'Hugo', label: 'Hugo (male)' }, { id: 'Leo', label: 'Leo (male)' },
];
export const DEFAULT_AI_VOICE = 'Kiki';
export const DEFAULT_AI_SPEED = 1.3;
export type Engine = 'system' | 'ai';

export const clampSpeed = (rate: number): number => Math.min(1.5, Math.max(0.8, Number.isFinite(rate) ? rate : 1));
export const pickEngine = (wanted: Engine, aiReady: boolean): Engine => (wanted === 'ai' && aiReady ? 'ai' : 'system');
export const isKnownVoice = (id: string): boolean => AI_VOICES.some((v) => v.id === id);

/** Pegel (RMS 0..1) in Mundöffnung 0..1 umrechnen, mit Rauschgrenze. */
export function mouthFromRms(rms: number): number {
  const v = (rms - 0.015) * 7;
  return Math.min(0.85, Math.max(0, v));
}

/** Geschätzte Rechenzeit (s) für Text, aus gelernter Sprechdauer je Zeichen und Echtzeitfaktor. */
export const estimateGenSec = (chars: number, secPerChar: number, rtf: number): number => Math.max(0, chars) * secPerChar * rtf;

export interface PlayState { finished: boolean; bufferedSec: number; pendingGenSec: number; pendingCount: number; rtf: number }
/**
 * Entscheidet, ob die Wiedergabe beginnen soll, ohne später Pausen zu erzeugen.
 * Schnelles Gerät (rtf <= 0.6): sofort. Sonst warten, bis die Antwort vollständig ist
 * und genug Ton fertig ist, damit die Restberechnung währenddessen aufholt.
 */
export function shouldStartPlayback(s: PlayState): boolean {
  if (s.bufferedSec <= 0) return false;
  if (s.rtf <= 0.6) return true;
  if (s.bufferedSec >= 10) return true;
  if (!s.finished) return false;
  if (s.pendingCount === 0) return true;
  return s.bufferedSec >= s.pendingGenSec + 0.5;
}
