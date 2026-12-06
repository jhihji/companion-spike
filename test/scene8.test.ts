import { describe, it, expect } from 'vitest';
import { timeOfDay, sunTimes, resolveScene, resolveDecor, seasonDecor, occasionsFor } from '../src/core/occasions';
import { SCENES, LIGHTS, SCENE_FX, WINTER_DECOR, sceneSvg } from '../src/avatar/scenes';

const at = (m: number, day: number, h: number, min = 0) => new Date(2026, m - 1, day, h, min);

describe('Stufe 8: Tageszeit statt Jahreszeit', () => {
  it('Sonnenzeiten sind plausibel und springen nicht am Monatswechsel', () => {
    for (let m = 1; m <= 12; m++) { const t = sunTimes(at(m, 15, 12)); expect(t.rise).toBeGreaterThan(5); expect(t.rise).toBeLessThan(7.5); expect(t.set).toBeGreaterThan(17); expect(t.set).toBeLessThan(19.5); }
    expect(Math.abs(sunTimes(at(11, 30, 12)).set - sunTimes(at(12, 1, 12)).set)).toBeLessThan(0.05);
    expect(Math.abs(sunTimes(at(12, 31, 12)).rise - sunTimes(at(1, 1, 12)).rise)).toBeLessThan(0.05);
    expect(sunTimes(at(6, 15, 12)).set).toBeGreaterThan(sunTimes(at(12, 15, 12)).set);
  });
  it('Dezember: mittags Tag, nie "Winter-Nacht"', () => {
    expect(timeOfDay(at(12, 6, 12))).toBe('day'); expect(timeOfDay(at(12, 6, 9))).toBe('day'); expect(timeOfDay(at(12, 6, 15))).toBe('day');
    expect(resolveScene('auto', at(12, 6, 12), [])).toBe('day');
    expect(resolveScene('auto', at(12, 24, 12), occasionsFor(at(12, 24, 12)))).toBe('day'); // Weihnachten ohne dunkle Szene
  });
  it('Alle Phasen eines Dezembertages der Reihe nach', () => {
    const seq = [3, 6.25, 6.75, 7.5, 12, 15.5, 16.5, 17.5, 18.5, 20, 22.5, 23.5].map((h) => timeOfDay(at(12, 6, Math.floor(h), Math.round((h % 1) * 60))));
    expect(seq).toEqual(['night', 'dawn', 'dawn', 'day', 'day', 'day', 'sunset', 'sunset', 'cozy', 'cozy', 'cozy', 'night']);
  });
  it('Sommer: Tag länger, Abend später', () => {
    expect(timeOfDay(at(6, 15, 17, 30))).toBe('day'); expect(timeOfDay(at(12, 15, 17, 30))).toBe('sunset');
    expect(timeOfDay(at(6, 15, 5, 0))).toBe('dawn'); expect(timeOfDay(at(12, 15, 5, 0))).toBe('night');
  });
  it('Jede Minute des Jahres liefert eine gültige Phase und die Reihenfolge ist je Tag monoton', () => {
    const order = ['night', 'dawn', 'day', 'sunset', 'cozy'];
    for (const m of [1, 3, 6, 9, 12]) {
      let last = 0; let wrapped = false;
      for (let min = 0; min < 1440; min += 7) {
        const p = timeOfDay(at(m, 15, Math.floor(min / 60), min % 60)); const i = order.indexOf(p);
        expect(i).toBeGreaterThanOrEqual(0);
        if (i < last) { if (p === 'night' && last === 4) { wrapped = true; last = 0; continue; } throw new Error(`Reihenfolge ${m}/${min}`); }
        last = i;
      }
      expect(wrapped).toBe(true);
    }
  });
  it('Party-Anlass überschreibt die Tageszeit, manuelle Wahl gewinnt immer', () => {
    const nye = occasionsFor(at(12, 31, 12));
    expect(resolveScene('auto', at(12, 31, 12), nye)).toBe('party');
    expect(resolveScene('night', at(6, 10, 12), [])).toBe('night'); expect(resolveScene('dawn', at(6, 10, 22), [])).toBe('dawn');
  });
  it('Winter-Dekor: nur Dezember, Schalter Aus, nicht bei Party und reiner Winter-Szene', () => {
    expect(seasonDecor(at(12, 1, 12))).toBe(true); expect(seasonDecor(at(11, 30, 12))).toBe(false); expect(seasonDecor(at(1, 1, 12))).toBe(false); expect(seasonDecor(at(2, 10, 12))).toBe(false);
    expect(resolveDecor('auto', 'day', at(12, 6, 12))).toBe(true); expect(resolveDecor('auto', 'night', at(12, 6, 23))).toBe(true);
    expect(resolveDecor('off', 'day', at(12, 6, 12))).toBe(false);
    expect(resolveDecor('auto', 'day', at(6, 6, 12))).toBe(false);
    expect(resolveDecor('auto', 'party', at(12, 31, 12))).toBe(false); expect(resolveDecor('auto', 'winter', at(12, 6, 12))).toBe(false);
  });
  it('Neue Szene dawn ist vollständig (Licht, Partikel, Bild) und alle Szenen haben Dekorfarben', () => {
    expect(SCENES).toContain('dawn'); expect(LIGHTS.dawn.key.intensity).toBeGreaterThan(0); expect(LIGHTS.dawn.key.intensity).toBeLessThanOrEqual(2); expect(SCENE_FX.dawn.count).toBeLessThanOrEqual(12);
    for (const s of SCENES) expect(WINTER_DECOR[s].lights.length).toBeGreaterThan(0);
  });
  it('Dekor ist eine Auflage: gleiche Szene mit Dekor hat mehr Elemente, ohne Dekor bleibt unverändert', () => {
    for (const s of SCENES) {
      const plain = sceneSvg(s), deco = sceneSvg(s, true);
      expect(sceneSvg(s, false)).toBe(plain);
      if (s === 'winter' || s === 'party') expect(deco).toBe(plain); else { expect(deco.length).toBeGreaterThan(plain.length); expect(deco).toContain(WINTER_DECOR[s].pine); }
      expect(deco).not.toMatch(/class=|<animate|<style|@keyframes/); expect(deco).not.toContain('NaN'); expect(deco).not.toContain('undefined');
    }
  });
  it('Tageslicht mit Dekor bleibt hell: Tag-Szene hat helle Wand und hellen Himmel', () => {
    const v = sceneSvg('day', true); expect(v).toContain('#8fc3ff'); expect(v).not.toContain('#16294a');
  });
});
