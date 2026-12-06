import { describe, expect, it } from 'vitest';
import { formatDuration, formatWhen, parseDuration, parseWhen } from '../src/core/when';

const SUN = new Date(2026, 11, 6, 12, 0); // Sonntag 6.12.2026, 12:00

describe('Dauer', () => {
  it('Englisch, Deutsch, Kombinationen', () => {
    expect(parseDuration('set a timer for 10 minutes')).toBe(600);
    expect(parseDuration('timer 90 seconds')).toBe(90);
    expect(parseDuration('1h 30m')).toBe(5400);
    expect(parseDuration('1.5 hours')).toBe(5400);
    expect(parseDuration('half an hour')).toBe(1800);
    expect(parseDuration('eine halbe Stunde')).toBe(1800);
    expect(parseDuration('stell einen timer auf 5 minuten')).toBe(300);
    expect(parseDuration('ten minutes')).toBe(600);
    expect(parseDuration('zwanzig Minuten')).toBe(1200);
    expect(parseDuration('an hour')).toBe(3600);
    expect(parseDuration('an hour and a half')).toBe(5400);
    expect(parseDuration('1 Stunde 15 Minuten')).toBe(4500);
  });
  it('nichts erkannt', () => {
    expect(parseDuration('set a timer')).toBeNull();
    expect(parseDuration('I have a meeting')).toBeNull();
    expect(parseDuration('mach einen timer')).toBeNull();
  });
  it('Anzeige', () => {
    expect(formatDuration(600)).toBe('10 minutes'); expect(formatDuration(3660)).toBe('1 hour 1 minute'); expect(formatDuration(45)).toBe('45 seconds'); expect(formatDuration(1)).toBe('1 second');
  });
});

describe('Zeitpunkt', () => {
  const f = (t: string, n = SUN) => { const w = parseWhen(t, n); return w ? formatWhen(w.date) + (w.hadTime ? '' : ' (default)') : null; };
  it('Wochentage mit Uhrzeit (EN/DE)', () => {
    expect(f('friday 18:00')).toBe('Friday 11 Dec at 18:00');
    expect(f('on Friday at 6pm')).toBe('Friday 11 Dec at 18:00');
    expect(f('am Freitag um 18 Uhr')).toBe('Friday 11 Dec at 18:00');
    expect(f('freitag 18.30 uhr')).toBe('Friday 11 Dec at 18:30');
    expect(f('thursday 7:15 am')).toBe('Thursday 10 Dec at 07:15');
  });
  it('heute, morgen, übermorgen, nur Uhrzeit', () => {
    expect(f('tomorrow at 9')).toBe('Monday 7 Dec at 09:00');
    expect(f('morgen um 8:30')).toBe('Monday 7 Dec at 08:30');
    expect(f('übermorgen 14 Uhr')).toBe('Tuesday 8 Dec at 14:00');
    expect(f('today at 15:00')).toBe('Sunday 6 Dec at 15:00');
    expect(f('at 9')).toBe('Monday 7 Dec at 09:00'); // 9 Uhr ist schon vorbei: nächster passender Tag
    expect(f('at 18:00')).toBe('Sunday 6 Dec at 18:00');
    expect(f('tonight')).toBe('Sunday 6 Dec at 20:00');
    expect(f('tomorrow morning')).toBe('Monday 7 Dec at 09:00 (default)'.replace('09:00 (default)', '08:00'));
    expect(f('mittag morgen')).toBe('Monday 7 Dec at 12:00');
  });
  it('Standardzeit, wenn nur ein Tag genannt wird', () => {
    expect(f('on thursday')).toBe('Thursday 10 Dec at 09:00 (default)');
    expect(f('tomorrow')).toBe('Monday 7 Dec at 09:00 (default)');
  });
  it('relativ: in N Minuten, Stunden, Tagen, Wochen', () => {
    const w = parseWhen('in 20 minutes', SUN)!; expect(w.date.getTime() - SUN.getTime()).toBe(20 * 60000); expect(w.hadTime).toBe(true);
    expect(parseWhen('in 2 hours', SUN)!.date.getHours()).toBe(14);
    expect(f('in 3 days')).toBe('Wednesday 9 Dec at 09:00 (default)');
    expect(f('in 2 weeks at 10:00')).toBe('Sunday 20 Dec at 10:00');
    expect(f('in drei Tagen um 18 Uhr')).toBe('Wednesday 9 Dec at 18:00');
  });
  it('Datumsangaben', () => {
    expect(f('15.12. 18:30')).toBe('Tuesday 15 Dec at 18:30');
    expect(f('on 24 december at 19:00')).toBe('Thursday 24 Dec at 19:00');
    expect(f('december 24th 7pm')).toBe('Thursday 24 Dec at 19:00');
    expect(f('2026-12-31 23:00')).toBe('Thursday 31 Dec at 23:00');
    expect(f('12/20 5pm')).toBe('Sunday 20 Dec at 17:00');
    expect(f('24.12.2026 10 Uhr')).toBe('Thursday 24 Dec at 10:00');
  });
  it('Vergangenes: Wochentag springt eine Woche, Datum ohne Jahr ins nächste Jahr, mit Jahr bleibt „past“', () => {
    expect(f('sunday at 9:00')).toBe('Sunday 13 Dec at 09:00');
    expect(f('next sunday 18:00')).toBe('Sunday 13 Dec at 18:00');
    expect(f('1.12. 10:00')).toBe('Wednesday 1 Dec at 10:00'.replace('Wednesday 1 Dec', 'Wednesday 1 Dec')); // 2027: Mittwoch
    expect(parseWhen('1.12.2026 10:00', SUN)!.past).toBe(true);
    expect(parseWhen('today at 8:00', SUN)!.past).toBe(true);
  });
  it('ungültig oder nichts erkannt', () => {
    expect(parseWhen('call mom', SUN)).toBeNull();
    expect(parseWhen('friday 25:00', SUN)).toBeNull();
    expect(parseWhen('31.02. 10:00', SUN)).toBeNull();
    expect(parseWhen('', SUN)).toBeNull();
  });
});
