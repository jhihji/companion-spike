import { describe, expect, it } from 'vitest';
import { blinkDuration, blinkGap, exprTarget, isDoubleBlink, SLEEPY_RELAXED } from '../src/avatar/expression';
import { gesturePose, DURATION, pickIdleGesture, idleGestureDelay } from '../src/avatar/gestures';
import { proactiveDue, proactiveLine } from '../src/core/greeting';
import { emptyMemory } from '../src/core/memory';

describe('Blinzeln und Schläfrigkeit', () => {
  it('Doppelblinzeln selten, Pausen unregelmäßig', () => {
    expect(isDoubleBlink(() => 0.1)).toBe(true); expect(isDoubleBlink(() => 0.5)).toBe(false);
    expect(blinkGap(() => 0, false)).toBeCloseTo(2); expect(blinkGap(() => 1, false)).toBeCloseTo(5.5);
    expect(blinkGap(() => 0, true)).toBeGreaterThan(blinkGap(() => 0, false));
  });
  it('schläfrig: Lidschlag langsamer, Augen leicht entspannt, Stimmung bleibt', () => {
    expect(blinkDuration(true)).toBeGreaterThan(blinkDuration(false));
    expect(exprTarget('neutral', 'relaxed', true)).toBe(SLEEPY_RELAXED);
    expect(exprTarget('neutral', 'relaxed', false)).toBe(0);
    expect(exprTarget('warm', 'relaxed', true)).toBeGreaterThanOrEqual(0.45);
    expect(exprTarget('happy', 'happy', true)).toBe(0.28);
  });
});

describe('Ruhe-Gesten', () => {
  it('Strecken und Haar-Zupfen beginnen und enden bei null und bleiben begrenzt', () => {
    for (const n of ['stretch', 'hairTouch'] as const) {
      expect(DURATION[n]).toBeGreaterThanOrEqual(3);
      for (const v of Object.values(gesturePose(n, 0))) expect(Math.abs(v)).toBeLessThan(1e-9);
      for (const v of Object.values(gesturePose(n, 1))) expect(Math.abs(v)).toBeLessThan(1e-9);
      for (const p of [0.2, 0.5, 0.8]) for (const [k, v] of Object.entries(gesturePose(n, p))) expect(Math.abs(v as number)).toBeLessThan(/^(arm|fore|swing)/.test(k) ? 2.4 : 0.25);
    }
  });
  it('Auswahl: im Pyjama eher Strecken, sonst eher Haar-Zupfen; Pausen 28 bis 60 s', () => {
    expect(pickIdleGesture(true, () => 0.5)).toBe('stretch'); expect(pickIdleGesture(false, () => 0.5)).toBe('hairTouch');
    expect(pickIdleGesture(false, () => 0.1)).toBe('stretch');
    expect(idleGestureDelay(() => 0)).toBe(28); expect(idleGestureDelay(() => 1)).toBe(60);
  });
});

describe('Spontane Rückfragen', () => {
  const mem = () => { const m = emptyMemory(); m.facts = [{ id: 'a', text: 'You are learning to bake bread.', status: 'confirmed', at: 1 } as never, { id: 'b', text: 'unsicher', status: 'pending', at: 1 } as never]; return m; };
  it('nur aus bestätigten Fakten, sonst nichts', () => {
    expect(proactiveLine(emptyMemory())).toBeNull();
    const l = proactiveLine(mem(), () => 0)!; expect(l.text).toContain('bake bread'); expect(l.text).not.toContain('unsicher'); expect(l.mood).toBe('thinking');
  });
  it('Regeln: Ruhe, Abstand, Tageslimit, nicht direkt nach Begrüßung, nie bei Beschäftigung', () => {
    const ok = { now: 10_000_000, idleMs: 200_000, lastAsk: 0, asksToday: 0, greetedAt: 0, busy: false };
    expect(proactiveDue(ok)).toBe(true);
    expect(proactiveDue({ ...ok, idleMs: 60_000 })).toBe(false);
    expect(proactiveDue({ ...ok, lastAsk: ok.now - 10 * 60_000 })).toBe(false);
    expect(proactiveDue({ ...ok, asksToday: 3 })).toBe(false);
    expect(proactiveDue({ ...ok, greetedAt: ok.now - 30_000 })).toBe(false);
    expect(proactiveDue({ ...ok, busy: true })).toBe(false);
  });
});
