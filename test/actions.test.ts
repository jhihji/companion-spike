import { describe, expect, it } from 'vitest';
import { detectAction, extractWhat, hasToolTag, parseToolTag, stripToolTags, toolPrompt, type Action } from '../src/core/actions';
import { formatWhen } from '../src/core/when';

const SUN = new Date(2026, 11, 6, 12, 0);
const d = (t: string, memo?: Parameters<typeof detectAction>[2]) => detectAction(t, SUN, memo);

describe('Zweck extrahieren', () => {
  it('ohne Zeit- und Dauerangaben', () => {
    expect(extractWhat('remind me on friday at 6pm to call mom')).toBe('call mom');
    expect(extractWhat('Erinner mich am Freitag um 18 Uhr an den Zahnarzt')).toBe('Zahnarzt');
    expect(extractWhat('remind me tomorrow that I need to pay rent')).toBe('I need to pay rent');
    expect(extractWhat('set a timer for 10 minutes')).toBe('');
    expect(extractWhat('timer for pasta 10 minutes')).toBe('pasta');
    expect(extractWhat('remind me in 20 minutes to take the laundry out')).toBe('take the laundry out');
    expect(extractWhat('erinnere mich morgen um 9 Uhr daran, dass ich Oma anrufen muss')).toBe('ich Oma anrufen muss');
    expect(extractWhat('remind me friday')).toBe('');
  });
});

describe('Timer per Regel', () => {
  it('Englisch und Deutsch', () => {
    expect(d('set a timer for 10 minutes')).toEqual({ kind: 'timer', seconds: 600, name: '' });
    expect(d('Timer 5 min for pasta')).toEqual({ kind: 'timer', seconds: 300, name: 'pasta' });
    expect(d('stell einen timer auf 20 minuten')).toEqual({ kind: 'timer', seconds: 1200, name: '' });
    expect(d('start a 45 second countdown')).toEqual({ kind: 'timer', seconds: 45, name: '' });
    expect(d('Stoppuhr 1 Stunde für Pizza')).toEqual({ kind: 'timer', seconds: 3600, name: 'Pizza' });
  });
  it('Rückfrage, wenn die Dauer fehlt, und Antwort darauf', () => {
    expect(d('set a timer')).toEqual({ kind: 'need', what: 'duration', title: '' });
    expect(d('15 minutes', { what: 'duration', title: 'tea', at: SUN.getTime() - 20000 })).toEqual({ kind: 'timer', seconds: 900, name: 'tea' });
    expect(d('15 minutes', { what: 'duration', title: 'tea', at: SUN.getTime() - 10 * 60000 })).toBeNull(); // Rückfrage zu alt
  });
  it('Abbrechen', () => {
    expect(d('cancel the timer')).toEqual({ kind: 'timer-cancel', name: '' });
    expect(d('stopp den timer')).toEqual({ kind: 'timer-cancel', name: '' });
    expect(d('lösch den Timer')).toEqual({ kind: 'timer-cancel', name: '' });
  });
});

describe('Termine per Regel', () => {
  const r = (t: string) => { const a = d(t); return a && a.kind === 'remind' ? { w: formatWhen(a.when), title: a.title, hadTime: a.hadTime } : a; };
  it('Wochentag, Uhrzeit, Zweck', () => {
    expect(r('Remind me on Friday at 6pm to call mom')).toEqual({ w: 'Friday 11 Dec at 18:00', title: 'call mom', hadTime: true });
    expect(r('Erinner mich am Freitag um 18 Uhr an den Zahnarzt')).toEqual({ w: 'Friday 11 Dec at 18:00', title: 'Zahnarzt', hadTime: true });
    expect(r('remind me tomorrow to buy flowers')).toEqual({ w: 'Monday 7 Dec at 09:00', title: 'buy flowers', hadTime: false });
    expect(r('remind me on 24.12. at 17:00')).toEqual({ w: 'Thursday 24 Dec at 17:00', title: 'Reminder', hadTime: true });
  });
  it('Rückfrage ohne Zeit, Antwort darauf', () => {
    expect(d('remind me to call the bank')).toEqual({ kind: 'need', what: 'time', title: 'call the bank' });
    const a = d('friday at 10', { what: 'time', title: 'call the bank', at: SUN.getTime() - 5000 }) as Extract<Action, { kind: 'remind' }>;
    expect(a.kind).toBe('remind'); expect(formatWhen(a.when)).toBe('Friday 11 Dec at 10:00'); expect(a.title).toBe('call the bank');
  });
  it('Vergangenes wird markiert', () => {
    const a = d('remind me today at 8:00 to stretch') as Extract<Action, { kind: 'remind' }>; expect(a.past).toBe(true);
  });
});

describe('Kalender-Formulierung', () => {
  it('„put dentist on friday 3pm in my calendar“', () => {
    const a = d('put dentist on friday 3pm in my calendar') as Extract<Action, { kind: 'remind' }>;
    expect(a.kind).toBe('remind'); expect(formatWhen(a.when)).toBe('Friday 11 Dec at 15:00');
    expect(d('add this to my calendar')).toBeNull(); // ohne Zeit keine Aktion
  });
});

describe('Wiki-Notizen per Regel', () => {
  it('„note …“, „write down …“, deutsch', () => {
    expect(d('note: wifi password for the cabin is pine42')).toEqual({ kind: 'note', title: 'Wifi password for the cabin is', category: 'Notes', text: 'Wifi password for the cabin is pine42' });
    expect(d('Write down that the plumber is Mr Lee, 555 0100')).toMatchObject({ kind: 'note', category: 'Notes' });
    expect(d('Notiz: Zahnarzttermin ist immer dienstags')).toMatchObject({ kind: 'note', title: 'Zahnarzttermin ist immer dienstags' });
  });
  it('Listen: „add milk and eggs to my shopping list“, deutsch', () => {
    expect(d('add milk and eggs to my shopping list')).toEqual({ kind: 'note', title: 'Shopping list', category: 'Lists', text: '- milk\n- eggs' });
    expect(d('Füge Milch und Eier auf meine Einkaufsliste')).toMatchObject({ kind: 'note', category: 'Lists', text: '- Milch\n- Eier' });
  });
  it('„put … in my notes“ und Wiki öffnen', () => {
    expect(d('save the gate code 4711 in my notes')).toMatchObject({ kind: 'note', text: 'The gate code 4711' });
    expect(d('open my wiki')).toEqual({ kind: 'wiki-open' }); expect(d('Öffne meine Notizen')).toEqual({ kind: 'wiki-open' }); expect(d('show my notes')).toEqual({ kind: 'wiki-open' });
  });
  it('„remember that …“ gehört zum Gedächtnis, nicht zum Wiki', () => {
    expect(d('remember that I like green tea')).toBeNull(); expect(d('merk dir, dass ich Tee mag')).toBeNull();
  });
});

describe('kein Fehlalarm', () => {
  it('normale Sätze', () => {
    for (const t of ['I set my alarm clock for 6 am yesterday', 'my timer app is broken lol', 'how was your day?', 'what is the weather in Oslo', 'I took a note of that', 'the calendar is full this week', 'good morning', '']) {
      expect(d(t), t).toBeNull();
    }
  });
});

describe('Notiz des Modells', () => {
  const p = (raw: string) => parseToolTag(raw, SUN);
  it('timer, remind, note, lookup', () => {
    expect(p('[timer: 10 min | pasta]')).toEqual({ type: 'action', action: { kind: 'timer', seconds: 600, name: 'pasta' } });
    expect(p('[mood:thinking] [timer: 1h 30m]')).toEqual({ type: 'action', action: { kind: 'timer', seconds: 5400, name: '' } });
    const r = p('[remind: friday 18:00 | call mom]');
    expect(r).toMatchObject({ type: 'action', action: { kind: 'remind', title: 'call mom', hadTime: true } });
    expect(p('[remind: whenever | call mom]')).toEqual({ type: 'action', action: { kind: 'need', what: 'time', title: 'call mom' } });
    expect(p('[note: wifi code | Home | The code is pine42]')).toEqual({ type: 'action', action: { kind: 'note', title: 'Wifi code', category: 'Home', text: 'The code is pine42' } });
    expect(p('[note: Packing list | | sunscreen | towel]')).toMatchObject({ action: { text: 'sunscreen | towel', category: 'Notes' } });
    expect(p('[lookup: weather | Berlin | friday]')).toMatchObject({ type: 'lookup', intent: { kind: 'weather', place: 'Berlin' } });
    expect(p('[timer: soon | tea]')).toEqual({ type: 'action', action: { kind: 'need', what: 'duration', title: 'tea' } });
  });
  it('unbrauchbar', () => {
    expect(p('just chatting')).toBeNull(); expect(p('[note: | | text]')).toBeNull(); expect(p('[horoscope: leo]')).toBeNull();
  });
  it('Erkennung und Entfernen der Notizen, Prompt', () => {
    expect(hasToolTag('Hi [Timer: 5 min]')).toBe(true); expect(hasToolTag('plain')).toBe(false);
    expect(stripToolTags('Okay [timer: 5 min | tea] done')).toBe('Okay  done');
    const on = toolPrompt(true), off = toolPrompt(false);
    expect(on).toContain('[lookup: weather'); expect(off).not.toContain('lookup'); expect(off).toContain('[timer:'); expect(on.length).toBeLessThan(1100);
  });
});

describe('Timer abbrechen nach Name', () => {
  const now = new Date(2026, 11, 6, 12, 0);
  it('Name vor und nach „timer“', () => {
    expect(detectAction('cancel the pasta timer', now)).toEqual({ kind: 'timer-cancel', name: 'pasta' });
    expect(detectAction('stop timer pasta', now)).toMatchObject({ kind: 'timer-cancel', name: 'pasta' });
    expect(detectAction('cancel the timer', now)).toEqual({ kind: 'timer-cancel', name: '' });
    expect(detectAction('cancel all timers', now)).toEqual({ kind: 'timer-cancel', name: '' });
    expect(detectAction('stoppe den Nudel Timer', now)).toEqual({ kind: 'timer-cancel', name: 'Nudel' });
  });
});

describe('Zweck ohne „to“ und Doppelpunkt nach der Uhrzeit', () => {
  const now = new Date(2026, 11, 6, 16, 30);
  const r = (t: string) => { const a = detectAction(t, now); return a && a.kind === 'remind' ? { title: a.title, hadTime: a.hadTime } : a; };
  it('übernimmt den Rest als Titel', () => {
    expect(r('remind me tomorrow at 9: test')).toEqual({ title: 'test', hadTime: true });
    expect(r('remind me tomorrow 9am dentist')).toEqual({ title: 'dentist', hadTime: true });
    expect(r('remind me tomorrow at 9 to test')).toEqual({ title: 'test', hadTime: true });
    expect(r('set a reminder for tomorrow at 9')).toEqual({ title: 'Reminder', hadTime: true });
    expect(r('remind me tomorrow at 9')).toEqual({ title: 'Reminder', hadTime: true });
  });
});
