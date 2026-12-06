import type { Mood } from '../core/mood';

/** Kleine Körperbewegungen als Pose-Offsets (Radiant), additiv auf die Grundhaltung. */
export interface Pose { headX: number; headY: number; headZ: number; chestX: number; spineZ: number; shoulderL: number; shoulderR: number; hipsY: number; hipsZ: number;
  /** Arme: arm = seitlich anheben, swing = nach vorn, fore = Ellbogen beugen (nach vorn), wrist = Handgelenk/Unterarm seitlich wedeln. R/L = rechts/links. */
  armR: number; armL: number; swingR: number; swingL: number; foreR: number; foreL: number; wristR: number; wristL: number }
export const ZERO: Pose = { headX: 0, headY: 0, headZ: 0, chestX: 0, spineZ: 0, shoulderL: 0, shoulderR: 0, hipsY: 0, hipsZ: 0, armR: 0, armL: 0, swingR: 0, swingL: 0, foreR: 0, foreL: 0, wristR: 0, wristL: 0 };
export type GestureName = 'nod' | 'nodSmall' | 'shrug' | 'tiltAway' | 'surprise' | 'thinkUp' | 'glance' | 'bounce' | 'sway' | 'tease' | 'wave' | 'explainR' | 'explainL' | 'explainBoth' | 'laugh' | 'stretch' | 'hairTouch';

/** 0 → 1 → 0 mit weichem Anstieg (bis a), Halten (bis b) und Abfall. */
export function envelope(p: number, a = 0.25, b = 0.7): number {
  if (p <= 0 || p >= 1) return 0;
  const s = (x: number) => x * x * (3 - 2 * x);
  if (p < a) return s(p / a);
  if (p <= b) return 1;
  return s((1 - p) / (1 - b));
}

export const DURATION: Record<GestureName, number> = { nod: 1.1, nodSmall: 0.9, shrug: 1.3, tiltAway: 1.8, surprise: 1.1, thinkUp: 2.4, glance: 1.4, bounce: 1.2, sway: 2.2, tease: 1.6, wave: 2.4, explainR: 2.2, explainL: 2.2, explainBoth: 2.5, laugh: 2.8, stretch: 3.4, hairTouch: 3.2 };

/** Pose einer Geste zum Zeitpunkt p (0..1). dir (+1/-1) spiegelt seitliche Bewegungen. */
export function gesturePose(name: GestureName, p: number, dir = 1): Partial<Pose> {
  const e = envelope(p);
  switch (name) {
    case 'nod': return { headX: 0.13 * Math.sin(p * Math.PI * 2) * (p < 1 ? 1 : 0), chestX: 0.02 * e };
    case 'nodSmall': return { headX: 0.06 * Math.sin(p * Math.PI * 2) };
    case 'shrug': { const s = envelope(p, 0.3, 0.6); return { shoulderL: 0.13 * s, shoulderR: -0.13 * s, headZ: 0.06 * dir * s, headX: 0.03 * s }; }
    case 'tiltAway': return { headZ: -0.12 * dir * e, headY: 0.1 * dir * e };
    case 'surprise': { const s = envelope(p, 0.12, 0.5); return { headX: -0.11 * s, chestX: -0.04 * s }; }
    case 'thinkUp': return { headX: -0.09 * e, headY: 0.16 * dir * e, headZ: -0.05 * dir * e };
    case 'glance': return { headY: 0.2 * dir * envelope(p, 0.2, 0.6) };
    case 'bounce': return { hipsY: 0.009 * Math.sin(p * Math.PI), headX: 0.03 * Math.sin(p * Math.PI * 2), chestX: -0.012 * Math.sin(p * Math.PI) };
    case 'sway': return { hipsZ: 0.045 * dir * Math.sin(p * Math.PI * 2), spineZ: -0.03 * dir * Math.sin(p * Math.PI * 2), headZ: 0.05 * dir * Math.sin(p * Math.PI * 2 + 0.5) * envelope(p, 0.15, 0.85) };
    case 'wave': { const a = envelope(p, 0.18, 0.82); return { armR: 1.1 * a, foreR: 0.25 * a, wristR: (1.05 + 0.3 * Math.sin(p * Math.PI * 7)) * a, headZ: 0.06 * dir * a, headX: -0.02 * a }; }
    case 'explainR': { const a = envelope(p, 0.25, 0.75); return { armR: 0.28 * a, swingR: 0.22 * a, foreR: 1.1 * a + 0.05 * Math.sin(p * Math.PI * 2) * a, headZ: 0.03 * dir * a }; }
    case 'explainL': { const a = envelope(p, 0.25, 0.75); return { armL: 0.28 * a, swingL: 0.22 * a, foreL: 1.1 * a + 0.05 * Math.sin(p * Math.PI * 2) * a, headZ: 0.03 * dir * a }; }
    case 'explainBoth': { const a = envelope(p, 0.25, 0.75); const w = 0.05 * Math.sin(p * Math.PI * 2) * a; return { armR: 0.3 * a, armL: 0.3 * a, swingR: 0.2 * a, swingL: 0.2 * a, foreR: 1.0 * a + w, foreL: 1.0 * a - w, headX: -0.02 * a, chestX: 0.01 * a }; }
    case 'laugh': { const a = envelope(p, 0.12, 0.8); const sh = Math.sin(p * Math.PI * 7) * a; return { headX: -0.06 * a + 0.016 * sh, chestX: -0.02 * a + 0.011 * sh, shoulderL: 0.032 * sh + 0.026 * a, shoulderR: -0.032 * sh - 0.026 * a, hipsY: 0.0025 * Math.abs(sh), headZ: 0.05 * dir * a }; }
    case 'stretch': { const a = envelope(p, 0.3, 0.7); return { armR: 1.9 * a, armL: 1.9 * a, headX: -0.1 * a, chestX: -0.05 * a, shoulderL: 0.08 * a, shoulderR: -0.08 * a, hipsY: 0.004 * a }; }
    case 'hairTouch': { const a = envelope(p, 0.3, 0.75); return { armR: 0.75 * a, swingR: -1.3 * a, foreR: 2.2 * a + 0.1 * Math.sin(p * Math.PI * 2) * a, headZ: 0.07 * dir * a, headX: 0.02 * a }; }
    case 'tease': { const s = envelope(p, 0.25, 0.65); return { headZ: 0.11 * dir * s, headY: -0.07 * dir * s, chestX: 0.025 * s, shoulderL: 0.05 * s * (dir > 0 ? 1 : 0), shoulderR: -0.05 * s * (dir > 0 ? 0 : 1) }; }
  }
}

/** Welche Gesten zu einer Stimmung passen (Reihenfolge = Gewicht, die erste ist die häufigste). */
export const MOOD_GESTURES: Record<Mood, GestureName[]> = {
  neutral: [], happy: ['bounce', 'nod', 'nodSmall'], warm: ['nodSmall', 'tiltAway', 'sway'], surprised: ['surprise'], laughing: ['laugh'],
  thinking: ['thinkUp', 'glance'], cheeky: ['tease', 'shrug', 'sway', 'glance', 'tiltAway'],
};

export function pickGesture(mood: Mood, rnd: () => number = Math.random): GestureName | null {
  const list = MOOD_GESTURES[mood];
  if (!list.length) return null;
  return list[rnd() < 0.6 ? 0 : Math.min(list.length - 1, 1 + Math.floor(rnd() * (list.length - 1)))];
}

/** Beim Sprechen: oft eine Handgeste, sonst eine zur Stimmung passende Geste. */
export function pickSpeakGesture(mood: Mood, rnd: () => number = Math.random): GestureName | null {
  if (mood === 'laughing') return 'laugh';
  if (rnd() < 0.5) { const hands: GestureName[] = mood === 'thinking' ? ['explainL', 'explainR'] : ['explainR', 'explainL', 'explainBoth']; return hands[Math.min(hands.length - 1, Math.floor(rnd() * hands.length))]; }
  return pickGesture(mood, rnd);
}

interface Active { name: GestureName; t: number; dir: number }
/** Spielt Gesten ab und summiert ihre Posen. Neue Gesten legen sich über laufende (höchstens 3). */
export class GesturePlayer {
  private active: Active[] = [];
  trigger(name: GestureName, dir = Math.random() < 0.5 ? -1 : 1) {
    const same = this.active.find((a) => a.name === name);
    if (same) { same.t = 0; same.dir = dir; return; } // dieselbe Geste startet neu, statt sich zu verdoppeln
    if (this.active.length >= 2) this.active.shift();
    this.active.push({ name, t: 0, dir });
  }
  get busy() { return this.active.length > 0; }
  update(dt: number): Pose {
    const sum: Pose = { ...ZERO };
    this.active = this.active.filter((a) => { a.t += dt; return a.t < DURATION[a.name]; });
    for (const a of this.active) {
      const part = gesturePose(a.name, a.t / DURATION[a.name], a.dir);
      for (const k of Object.keys(part) as (keyof Pose)[]) sum[k] += part[k] ?? 0;
    }
    return sum;
  }
}

/** Kleine Ruhe-Geste nach längerer Stille: im Pyjama eher Strecken, sonst eher Haar-Zupfen. */
export function pickIdleGesture(sleepy: boolean, rnd: () => number = Math.random): GestureName {
  const stretch = sleepy ? 0.6 : 0.35;
  return rnd() < stretch ? 'stretch' : 'hairTouch';
}
/** Sekunden Stille bis zur nächsten Ruhe-Geste. */
export const idleGestureDelay = (rnd: () => number = Math.random): number => 28 + rnd() * 32;
