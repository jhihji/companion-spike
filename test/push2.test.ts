import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildIcs, icsHasEvents } from '../src/core/ics';
import { urlB64ToBytes } from '../src/platform/push';

describe('Kalender-Absicherung (.ics)', () => {
  const now = new Date(2026, 11, 6, 10, 0); // Sonntag 6.12.2026
  it('enthält Geburtstag, eigene Daten und Feierabend mit Erinnerung', () => {
    const s = buildIcs({ birthday: '05-17', custom: '03-02 Anniversary\n11-30 Move day', workEnd: '17:30', now });
    expect(s.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true); expect(s.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(s.match(/BEGIN:VEVENT/g)).toHaveLength(4); expect(s.match(/BEGIN:VALARM/g)).toHaveLength(4);
    expect(s).toContain('DTSTART;VALUE=DATE:20260517'); expect(s).toContain('SUMMARY:Anniversary'); expect(s).toContain('RRULE:FREQ=YEARLY');
    expect(s).toContain('DTSTART:20261207T173000'); // erster Werktag ab Sonntag: Montag
    expect(s).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'); expect(s).toContain('TRIGGER:PT0S');
  });
  it('leer, wenn nichts eingestellt ist; Sonderzeichen werden maskiert', () => {
    expect(icsHasEvents(buildIcs({ now }))).toBe(false);
    expect(buildIcs({ custom: '04-01 Tea, cake; fun', now })).toContain('SUMMARY:Tea\\, cake\\; fun');
    expect(buildIcs({ birthday: 'kaputt', workEnd: '99:99', now })).not.toContain('VEVENT');
  });
});

describe('Service-Worker-Handler (push-sw.js)', () => {
  it('zeigt jede Nachricht sichtbar an und öffnet beim Tippen die App', async () => {
    const handlers: Record<string, (e: unknown) => void> = {};
    const shown: { title: string; opts: { body: string; tag: string } }[] = [];
    const opened: string[] = [];
    const self = {
      registration: { scope: 'https://me.github.io/app/', showNotification: async (title: string, opts: { body: string; tag: string }) => { shown.push({ title, opts }); } },
      addEventListener: (n: string, f: (e: unknown) => void) => { handlers[n] = f; },
      clients: { matchAll: async () => [], openWindow: async (u: string) => { opened.push(u); } },
    };
    new Function('self', 'URL', readFileSync('public/push-sw.js', 'utf8'))(self, URL);
    let p: Promise<unknown> = Promise.resolve();
    handlers.push({ data: { text: () => 'Time to switch off.' }, waitUntil: (x: Promise<unknown>) => { p = x; } }); await p;
    handlers.push({ data: null, waitUntil: (x: Promise<unknown>) => { p = x; } }); await p;
    expect(shown[0]).toMatchObject({ title: 'Mika', opts: { body: 'Time to switch off.', tag: 'mika' } });
    expect(shown[1].opts.body.length).toBeGreaterThan(5); // auch ohne Inhalt wird etwas angezeigt (iOS verlangt das)
    const close = vi.fn();
    handlers.notificationclick({ notification: { close, data: { url: 'https://me.github.io/app/' } }, waitUntil: (x: Promise<unknown>) => { p = x; } }); await p;
    expect(close).toHaveBeenCalled(); expect(opened).toEqual(['https://me.github.io/app/']);
  });
  it('Schlüssel-Umwandlung für den Browser', () => {
    expect(Array.from(urlB64ToBytes('AQID'))).toEqual([1, 2, 3]);
    expect(urlB64ToBytes('_-8').length).toBe(2);
  });
});
