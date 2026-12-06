import { describe, expect, it } from 'vitest';
import { cleanShortcutName, localIso, shortcutPayload, shortcutUrl, DEFAULT_SHORTCUT } from '../src/core/shortcut';
import { exportWithWiki, wikiFromExport } from '../src/core/wiki';
import { emptyMemory, exportJson, importJson } from '../src/core/memory';

const start = new Date(2026, 11, 11, 18, 5);
describe('Kurzbefehl-Übergabe (Stufe 6a)', () => {
  it('Nutzlast mit lokaler Zeit', () => {
    expect(localIso(start)).toBe('2026-12-11T18:05:00');
    expect(JSON.parse(shortcutPayload({ title: 'Call mom', start }))).toEqual({ title: 'Call mom', start: '2026-12-11T18:05:00', startText: '2026-12-11 18:05', minutes: 30, notes: 'Created by Mika' });
  });
  it('URL ist korrekt kodiert und rundet sich zurück', () => {
    const u = shortcutUrl('Mika Termin', { title: 'Tea & cake, 50%', start });
    expect(u.startsWith('shortcuts://run-shortcut?name=Mika%20Termin&input=text&text=')).toBe(true);
    expect(JSON.parse(decodeURIComponent(u.split('&text=')[1])).title).toBe('Tea & cake, 50%');
    expect(u).not.toMatch(/[ "{}]/);
  });
  it('Name: Standard, Bereinigung, Länge', () => {
    expect(cleanShortcutName('  ')).toBe(DEFAULT_SHORTCUT); expect(cleanShortcutName('a\nb')).toBe('a b'); expect(cleanShortcutName('x'.repeat(100)).length).toBe(60);
    expect(shortcutUrl('Mein Kalender', { title: 't', start })).toContain('name=Mein%20Kalender');
  });
  it('Titel wird auf 80 Zeichen begrenzt', () => { expect(JSON.parse(shortcutPayload({ title: 'x'.repeat(200), start })).title.length).toBe(80); });
});

describe('Wiki im Backup', () => {
  const wiki = [{ id: 'w1', title: 'Cabin wifi', category: 'Home', text: 'pine42', createdAt: 1, updatedAt: 2 }];
  it('Export enthält Gedächtnis und Wiki, Gedächtnis-Import ignoriert das Zusatzfeld', () => {
    const text = exportWithWiki(exportJson(emptyMemory()), wiki);
    expect(JSON.parse(text).wiki).toHaveLength(1); expect(importJson(text)).not.toBeNull(); expect(wikiFromExport(text)).toEqual(wiki);
  });
  it('alte Datei ohne Wiki und kaputte Daten', () => {
    expect(wikiFromExport(exportJson(emptyMemory()))).toEqual([]); expect(wikiFromExport('nope')).toEqual([]);
  });
});
