import { describe, expect, it } from 'vitest';
import { addNote, categories, deleteEntry, filterWiki, matchWiki, mergeWiki, parseWikiList, saveEntry, wikiContext, WIKI, type WikiEntry } from '../src/core/wiki';
import { addTimer, ago, formatRemaining, MAX_TIMERS, parseTimers, removeTimers, splitTimers } from '../src/core/timers';
import { buildEventIcs, foldLine } from '../src/core/ics';

let n = 0; const id = () => 'id' + ++n;

describe('Wiki: anlegen, anhängen, nie überschreiben', () => {
  it('neu, anhängen, doppelte Zeilen, leer', () => {
    let l: WikiEntry[] = [];
    let r = addNote(l, { title: 'Shopping list', category: 'Lists', text: '- milk' }, 1, id); expect(r.status).toBe('added'); l = r.list;
    r = addNote(l, { title: 'shopping  LIST', text: '- eggs' }, 2, id); expect(r.status).toBe('appended'); l = r.list;
    expect(l).toHaveLength(1); expect(l[0].text).toBe('- milk\n- eggs'); expect(l[0].updatedAt).toBe(2);
    expect(addNote(l, { title: 'Shopping list', text: '- Milk' }, 3, id).status).toBe('exists');
    expect(addNote(l, { title: '', text: 'x' }, 3, id).status).toBe('empty'); expect(addNote(l, { title: 'x', text: '  ' }, 3, id).status).toBe('empty');
  });
  it('Obergrenzen', () => {
    let l: WikiEntry[] = [];
    for (let i = 0; i < WIKI.maxEntries; i++) l = addNote(l, { title: 'T' + i, text: 'x' }, i, id).list;
    expect(addNote(l, { title: 'One more', text: 'x' }, 1, id).status).toBe('full');
    const long = addNote([], { title: 'a'.repeat(300), category: 'c'.repeat(100), text: 't'.repeat(9000) }, 1, id).entry!;
    expect(long.title.length).toBe(WIKI.titleChars); expect(long.category.length).toBe(WIKI.categoryChars); expect(long.text.length).toBe(WIKI.textChars);
  });
  it('bearbeiten, löschen, Kategorien', () => {
    let l = addNote([], { title: 'A', category: 'Home', text: 'one' }, 1, id).list; const e = l[0];
    l = saveEntry(l, { ...e, title: 'A2', text: 'two' }, 5); expect(l[0]).toMatchObject({ title: 'A2', text: 'two', updatedAt: 5, createdAt: 1 });
    expect(saveEntry(l, { ...e, title: '  ' }, 6)).toBe(l); // leerer Titel ändert nichts
    l = saveEntry(l, { id: 'new', title: 'B', category: '', text: '', createdAt: 0, updatedAt: 0 }, 7); expect(l[0].category).toBe('Notes');
    expect(categories(l)).toEqual(['Home', 'Notes']); expect(deleteEntry(l, 'new')).toHaveLength(1);
  });
});

describe('Wiki: Suche und Kontext', () => {
  const l: WikiEntry[] = [
    { id: '1', title: 'Shopping list', category: 'Lists', text: '- milk\n- eggs\n- tomatoes', createdAt: 1, updatedAt: 3 },
    { id: '2', title: 'Cabin wifi', category: 'Home', text: 'Password is pine42, router in the hall', createdAt: 1, updatedAt: 2 },
    { id: '3', title: 'Einkaufsliste Baumarkt', category: 'Listen', text: '- Schrauben\n- Dübel', createdAt: 1, updatedAt: 1 },
  ];
  it('Filter: alle Suchwörter, neueste zuerst', () => {
    expect(filterWiki(l, '').map((e) => e.id)).toEqual(['1', '2', '3']);
    expect(filterWiki(l, 'wifi pine').map((e) => e.id)).toEqual(['2']); expect(filterWiki(l, 'pine milk')).toEqual([]); expect(filterWiki(l, 'LISTS').map((e) => e.id)).toEqual(['1']);
  });
  it('Kontext nur bei Treffer', () => {
    expect(wikiContext(l, 'what is on my shopping list?')).toContain('[Shopping list (Lists)] - milk; - eggs; - tomatoes');
    expect(wikiContext(l, 'what is the wifi password at the cabin')).toContain('pine42');
    expect(wikiContext(l, 'do you like football?')).toBe(''); expect(wikiContext([], 'shopping list')).toBe(''); expect(wikiContext(l, 'hi')).toBe('');
    expect(wikiContext(l, 'Was steht auf der Einkaufsliste?')).toContain('Baumarkt');
  });
  it('höchstens drei Treffer und Längenbegrenzung', () => {
    const many: WikiEntry[] = Array.from({ length: 8 }, (_, i) => ({ id: 'm' + i, title: 'Project plan ' + i, category: 'Work', text: 'plan '.repeat(400), createdAt: 1, updatedAt: i }));
    expect(matchWiki(many, 'project plan').length).toBe(3);
    expect(wikiContext(many, 'project plan').length).toBeLessThan(WIKI.contextChars + 200);
  });
});

describe('Wiki: Import, Zusammenführen, kaputte Daten', () => {
  it('parseWikiList säubert', () => {
    const r = parseWikiList([{ id: 'a', title: ' T ', category: '', text: 'x', createdAt: 1, updatedAt: 2 }, { title: '' }, null, 7, { title: 'No id' }]);
    expect(r.map((e) => e.title)).toEqual(['T', 'No id']); expect(r[0].category).toBe('Notes'); expect(parseWikiList('nope')).toEqual([]);
  });
  it('mergeWiki fügt nur neue Ids hinzu', () => {
    const a = [{ id: '1', title: 'A', category: 'N', text: 'x', createdAt: 1, updatedAt: 1 }], b = [{ ...a[0], text: 'changed' }, { id: '2', title: 'B', category: 'N', text: 'y', createdAt: 1, updatedAt: 1 }];
    const m = mergeWiki(a, b); expect(m).toHaveLength(2); expect(m[0].text).toBe('x');
  });
});

describe('Timer', () => {
  it('anlegen, Grenzen, Aufteilung, Entfernen', () => {
    let r = addTimer([], 600, '  pasta  ', 1000, 't1'); expect(r.ok).toBe(true); expect(r.list[0]).toEqual({ id: 't1', name: 'pasta', endsAt: 601000, seconds: 600 });
    expect(addTimer([], 2, '', 0, 'x')).toMatchObject({ ok: false, reason: 'too_short' }); expect(addTimer([], 90000, '', 0, 'x')).toMatchObject({ ok: false, reason: 'too_long' });
    let l = r.list; for (let i = 0; i < MAX_TIMERS; i++) l = addTimer(l, 60, 'x' + i, 1000, 'i' + i).list;
    expect(l.length).toBe(MAX_TIMERS); expect(addTimer(l, 60, 'y', 1000, 'z').reason).toBe('too_many');
    const s = splitTimers([{ id: 'a', name: '', endsAt: 500, seconds: 5 }, { id: 'b', name: '', endsAt: 1500, seconds: 5 }], 1000);
    expect(s.running.map((t) => t.id)).toEqual(['b']); expect(s.expired.map((t) => t.id)).toEqual(['a']);
    expect(removeTimers(s.running, (t) => t.id === 'b')).toEqual([]);
  });
  it('Anzeige und Hintergrund-Hinweis', () => {
    expect(formatRemaining(9 * 60000 + 42000)).toBe('9:42'); expect(formatRemaining(3909000)).toBe('1:05:09'); expect(formatRemaining(-5)).toBe('0:00'); expect(formatRemaining(1)).toBe('0:01');
    expect(ago(20000)).toBe('just now'); expect(ago(120000)).toBe('2 minutes ago'); expect(ago(3 * 3600000)).toBe('3 hours ago');
  });
  it('kaputter Speicher', () => {
    expect(parseTimers('not json')).toEqual([]); expect(parseTimers(null)).toEqual([]); expect(parseTimers('{"a":1}')).toEqual([]);
    expect(parseTimers(JSON.stringify([{ id: 'a', name: 'x', endsAt: 5, seconds: 5 }, { id: 3 }, null]))).toHaveLength(1);
  });
});

describe('Kalendertermin (.ics)', () => {
  const start = new Date(2026, 11, 11, 18, 0);
  it('gültiger Aufbau, lokale Zeit, Erinnerung zur Startzeit, CRLF', () => {
    const s = buildEventIcs({ title: 'Call mom', start, uid: 'abc-123', now: new Date(Date.UTC(2026, 11, 6, 12, 0, 0)) });
    expect(s.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true); expect(s.endsWith('END:VCALENDAR\r\n')).toBe(true);
    for (const l of ['VERSION:2.0', 'BEGIN:VEVENT', 'UID:abc-123@mika.local', 'DTSTAMP:20261206T120000Z', 'DTSTART:20261211T180000', 'DTEND:20261211T183000', 'SUMMARY:Call mom', 'BEGIN:VALARM', 'TRIGGER:PT0S', 'END:VEVENT']) expect(s).toContain(l);
    expect(s).not.toMatch(/[^\r]\n/); expect(s).toMatch(/DTSTART:\d{8}T\d{6}\r\n/);
  });
  it('Sonderzeichen, lange Zeilen, Beschreibung, Dauer', () => {
    const s = buildEventIcs({ title: 'Tea, cake; fun\nline2', start, uid: 'u', description: 'x'.repeat(200), durationMin: 90, now: new Date(0) });
    expect(s).toContain('SUMMARY:Tea\\, cake\\; fun\\nline2'); expect(s).toContain('DTEND:20261211T193000');
    for (const line of s.split('\r\n')) expect(line.length).toBeLessThanOrEqual(75);
    expect(s.replace(/\r\n /g, '')).toContain('DESCRIPTION:' + 'x'.repeat(200));
    expect(foldLine('a'.repeat(160)).split('\r\n').map((x) => x.length)).toEqual([74, 74, 14]);
  });
  it('UID wird bereinigt', () => { expect(buildEventIcs({ title: 't', start, uid: 'a b/c@d' }).includes('UID:abcd@mika.local')).toBe(true); });
});
