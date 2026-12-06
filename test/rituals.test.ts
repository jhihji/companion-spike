import { describe, expect, it } from 'vitest';
import { dayKeyOf, nightKeyOf, parseNightTime, ritualDue, ritualHint, ritualLine, weekKeyOf, weeklyNoteTitle, type RitualSettings } from '../src/core/rituals';

const S: RitualSettings = { weeklyOn: true, nightOn: true, nightTime: '22:30' };
const at = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi);
const due = (now: Date, o: Partial<{ s: Partial<RitualSettings>; w: string; n: string }> = {}) => ritualDue({ now, settings: { ...S, ...o.s }, lastWeekly: o.w ?? '', lastNight: o.n ?? '' });

describe('Schlüssel', () => {
  it('ISO-Woche', () => {
    expect(weekKeyOf(at(2026, 12, 6, 12))).toBe('2026-W49'); expect(weekKeyOf(at(2026, 12, 7, 12))).toBe('2026-W50');
    expect(weekKeyOf(at(2026, 12, 28, 12))).toBe('2026-W53'); expect(weekKeyOf(at(2027, 1, 3, 12))).toBe('2026-W53'); expect(weekKeyOf(at(2027, 1, 4, 12))).toBe('2027-W01');
  });
  it('Abend zählt bis 03:00 zum Vortag', () => {
    expect(nightKeyOf(at(2026, 12, 6, 23, 0))).toBe('2026-12-06'); expect(nightKeyOf(at(2026, 12, 7, 0, 30))).toBe('2026-12-06'); expect(nightKeyOf(at(2026, 12, 7, 2, 59))).toBe('2026-12-06'); expect(nightKeyOf(at(2026, 12, 7, 3, 0))).toBe('2026-12-07');
    expect(dayKeyOf(at(2026, 1, 5, 1))).toBe('2026-01-05');
  });
  it('Uhrzeit-Eingabe', () => { expect(parseNightTime('23:05')).toEqual({ h: 23, m: 5 }); expect(parseNightTime('')).toEqual({ h: 22, m: 30 }); expect(parseNightTime('25:00')).toEqual({ h: 22, m: 30 }); expect(parseNightTime('abc')).toEqual({ h: 22, m: 30 }); });
});

describe('Sonntags-Check-in', () => {
  it('nur sonntags ab 18:00, einmal pro Woche', () => {
    expect(due(at(2026, 12, 6, 17, 59))).toBeNull(); expect(due(at(2026, 12, 6, 18, 0))).toBe('weekly');
    expect(due(at(2026, 12, 6, 19, 0), { w: '2026-W49' })).toBeNull(); expect(due(at(2026, 12, 13, 19, 0), { w: '2026-W49' })).toBe('weekly');
    expect(due(at(2026, 12, 7, 19, 0))).toBeNull(); // Montag
  });
  it('abschaltbar', () => { expect(due(at(2026, 12, 6, 19, 0), { s: { weeklyOn: false } })).toBeNull(); });
  it('Sonntag nach Mitternacht (Montag früh) löst keinen Check-in mehr aus', () => { expect(due(at(2026, 12, 7, 0, 30), { s: { nightOn: false } })).toBeNull(); });
});

describe('Gute-Nacht-Ritual', () => {
  it('ab Uhrzeit bis 03:00, einmal pro Abend', () => {
    expect(due(at(2026, 12, 8, 22, 29))).toBeNull(); expect(due(at(2026, 12, 8, 22, 30))).toBe('night'); expect(due(at(2026, 12, 9, 1, 0))).toBe('night');
    expect(due(at(2026, 12, 9, 1, 0), { n: '2026-12-08' })).toBeNull(); expect(due(at(2026, 12, 9, 3, 0))).toBeNull();
    expect(due(at(2026, 12, 8, 23, 0), { n: '2026-12-08' })).toBeNull(); expect(due(at(2026, 12, 9, 23, 0), { n: '2026-12-08' })).toBe('night');
  });
  it('abschaltbar und frei einstellbar', () => {
    expect(due(at(2026, 12, 8, 23, 0), { s: { nightOn: false } })).toBeNull();
    expect(due(at(2026, 12, 8, 22, 30), { s: { nightTime: '23:30' } })).toBeNull(); expect(due(at(2026, 12, 8, 23, 30), { s: { nightTime: '23:30' } })).toBe('night');
  });
  it('Sonntagabend: erst der Wochen-Check-in', () => {
    expect(due(at(2026, 12, 6, 22, 45))).toBe('weekly'); expect(due(at(2026, 12, 6, 22, 45), { w: '2026-W49' })).toBe('night');
  });
});

describe('Texte', () => {
  it('ruhig: keine Ausrufezeichen, keine Emojis, kurz, eine Frage', () => {
    for (const k of ['weekly', 'night'] as const) for (let i = 0; i < 3; i++) {
      const l = ritualLine(k, () => i / 3); expect(l.text).not.toMatch(/[!]|\p{Extended_Pictographic}/u); expect(l.text.length).toBeLessThan(70); expect((l.text.match(/\?/g) ?? []).length).toBe(1);
    }
    expect(ritualLine('night', () => 0.99).text.length).toBeGreaterThan(5);
  });
  it('Hinweise für das Modell: kurz, ohne Kitsch', () => {
    for (const k of ['weekly', 'night'] as const) { const h = ritualHint(k); expect(h.length).toBeLessThan(300); expect(h).toMatch(/No exclamation marks, no emojis/); }
    expect(ritualHint('night')).toMatch(/nothing cheesy or romantic/); expect(ritualHint('night')).toMatch(/mention nobody else/);
  });
  it('Notiz-Titel', () => { expect(weeklyNoteTitle(at(2026, 12, 6, 20))).toBe('Week review 2026-W49'); });
});
