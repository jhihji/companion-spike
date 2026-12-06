import type { Mood } from '../core/mood';

export const EXPR = ['happy', 'relaxed', 'surprised'] as const;
export type Expr = (typeof EXPR)[number];

/** Zielwerte je Stimmung. Bewusst niedrig: "happy" kneift bei VRoid-Modellen die Augen stark zu. */
export const MOOD_TARGET: Record<Mood, Partial<Record<Expr, number>>> = {
  neutral: {}, thinking: {}, happy: { happy: 0.28 }, warm: { relaxed: 0.45, happy: 0.06 },
  surprised: { surprised: 0.45 }, cheeky: { happy: 0.2, relaxed: 0.12 }, laughing: { happy: 0.32, relaxed: 0.1 },
};

/** Obergrenzen für den Mund (Vokal "aa" und Rundung "oh"), unabhängig von Lautstärke und Zufall. */
export const MOUTH_MAX = 0.42;
export const OH_MAX = 0.1;
/** Weichheit (je Sekunde) für Ausdruck und Mund; kleiner = ruhiger. */
export const EXPR_RATE = 2.6;
export const MOUTH_RATE = 11;

/** Mundform aus Rohwert (0..1) und aktuellem Lächeln: beim Lächeln öffnet sich der Mund weniger weit. */
export function mouthShape(level: number, happy: number): { aa: number; oh: number } {
  const l = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0));
  const damp = 1 - Math.min(0.5, happy * 1.2);
  return { aa: Math.min(MOUTH_MAX, l * MOUTH_MAX) * damp, oh: Math.min(OH_MAX, l * OH_MAX) * damp };
}

/** Lidschlag wird schwächer, wenn das Lächeln die Augen schon verengt. */
export const blinkScale = (happy: number): number => 1 - Math.min(0.7, Math.max(0, happy) * 1.5);

/** Zielwerte mit Schläfrigkeit (Pyjama): mindestens leicht entspannte Augen. */
export const SLEEPY_RELAXED = 0.26;
export function exprTarget(mood: Mood, e: Expr, sleepy: boolean): number {
  const v = MOOD_TARGET[mood][e] ?? 0;
  return sleepy && e === 'relaxed' ? Math.max(v, SLEEPY_RELAXED) : v;
}
/** Pause bis zum nächsten Blinzeln (Sekunden); schläfrig etwas länger. */
export const blinkGap = (rnd: () => number, sleepy: boolean): number => (sleepy ? 2.6 + rnd() * 4 : 2 + rnd() * 3.5);
/** Dauer eines Lidschlags; schläfrig langsamer. */
export const blinkDuration = (sleepy: boolean): number => (sleepy ? 0.3 : 0.18);
/** Gelegentlich folgt direkt ein zweiter Lidschlag. */
export const isDoubleBlink = (rnd: () => number): boolean => rnd() < 0.18;
