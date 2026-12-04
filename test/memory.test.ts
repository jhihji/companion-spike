import { describe, it, expect } from 'vitest';
import { addExchange, applyConsolidation, clearMessages, confirmFact, consolidationMessages, emptyMemory, exportJson, importJson, isDuplicateFact, MEM, memoryBlock, needsConsolidation, normalizeFact, parseMemoryOutput, pendingCount, recentHistory, removeFact } from '../src/core/memory';
import { buildMessages, PERSONA } from '../src/core/persona';

let n = 0;
const id = () => 'f' + ++n;
const fill = (k: number) => { let m = emptyMemory(); for (let i = 0; i < k; i++) m = addExchange(m, 'u' + i, 'a' + i); return m; };

describe('memory basics', () => {
  it('sammelt Nachrichten und zählt ungesicherte', () => {
    const m = fill(3);
    expect(m.messages.length).toBe(6);
    expect(m.unsummarized).toBe(6);
    expect(recentHistory(m, 4).map((x) => x.content)).toEqual(['u1', 'a1', 'u2', 'a2']);
  });
  it('Verlauf ist begrenzt', () => {
    expect(fill(300).messages.length).toBe(MEM.maxMessages);
  });
  it('Zusammenfassung nach 20 Nachrichten fällig', () => {
    expect(needsConsolidation(fill(9))).toBe(false);
    expect(needsConsolidation(fill(10))).toBe(true);
  });
  it('Chatverlauf löschen behält Fakten', () => {
    let m = fill(2); m = applyConsolidation(m, 'SUMMARY: s FACT: Likes tea.', 1, id);
    const c = clearMessages(m);
    expect(c.messages.length).toBe(0); expect(c.facts.length).toBe(1);
  });
});

describe('parseMemoryOutput', () => {
  it('liest Zusammenfassung und Fakten', () => {
    const r = parseMemoryOutput('SUMMARY: We talked about tea and trips. FACT: Likes green tea. FACT: Plans a trip to Japan.');
    expect(r.summary).toBe('We talked about tea and trips.');
    expect(r.facts).toEqual(['Likes green tea.', 'Plans a trip to Japan.']);
  });
  it('ignoriert "none" und Überschrift FACTS', () => {
    expect(parseMemoryOutput('SUMMARY: Short chat. FACT: none').facts).toEqual([]);
    expect(parseMemoryOutput('SUMMARY: x FACTS: FACT: Owns a cat.').facts).toEqual(['Owns a cat.']);
  });
  it('ohne Marker wird alles zur Zusammenfassung', () => {
    expect(parseMemoryOutput('Just some text.').summary).toBe('Just some text.');
  });
  it('kürzt zu lange Fakten', () => {
    expect(normalizeFact('- ' + 'x'.repeat(400)).length).toBe(MEM.factChars);
  });
});

describe('Konsolidierung', () => {
  it('legt Vorschläge als pending an, ohne Duplikate', () => {
    let m = fill(10);
    m = applyConsolidation(m, 'SUMMARY: Talked. FACT: Likes green tea. FACT: Likes green tea!', 5, id);
    expect(m.unsummarized).toBe(0);
    expect(m.facts.length).toBe(1);
    expect(m.facts[0].status).toBe('pending');
    expect(m.summary?.text).toBe('Talked.');
    m = applyConsolidation(m, 'SUMMARY: More. FACT: likes green tea', 6, id);
    expect(m.facts.length).toBe(1);
  });
  it('Ausgabe ohne Inhalt ändert nichts', () => {
    const m = fill(10);
    expect(applyConsolidation(m, '   ', 1, id)).toBe(m);
  });
  it('höchstens 10 offene Vorschläge', () => {
    const out = 'SUMMARY: s ' + Array.from({ length: 3 }, (_, i) => `FACT: unique fact number ${i}`).join(' ');
    let m = emptyMemory();
    for (let r = 0; r < 6; r++) m = applyConsolidation(m, out.replace(/number (\d)/g, `number $1 round${r}`), r, id);
    expect(pendingCount(m)).toBe(MEM.maxPending);
  });
  it('Prompt bleibt unter dem Nachrichtenlimit', () => {
    let m = fill(20); m = { ...m, summary: { text: 's'.repeat(1100), updatedAt: 1 } };
    const msgs = consolidationMessages(m);
    expect(msgs[1].content.length).toBeLessThanOrEqual(3800);
    expect(msgs[0].role).toBe('system');
  });
  it('erkennt Duplikate auch bei Teiltext', () => {
    expect(isDuplicateFact([{ id: '1', text: 'Likes green tea a lot', status: 'confirmed', createdAt: 0 }], 'likes green tea')).toBe(true);
  });
});

describe('Gedächtnisblock und Prompt', () => {
  it('nur bestätigte Fakten gehen in den Prompt', () => {
    let m = applyConsolidation(fill(1), 'SUMMARY: Chat. FACT: Likes tea. FACT: Has a dog.', 1, id);
    expect(memoryBlock(m)).not.toContain('Likes tea');
    m = confirmFact(m, m.facts[0].id);
    const b = memoryBlock(m);
    expect(b).toContain('Likes tea');
    expect(b).not.toContain('Has a dog');
    expect(b).toContain('Summary of earlier conversations: Chat.');
  });
  it('leer, wenn nichts bekannt', () => {
    expect(memoryBlock(emptyMemory())).toBe('');
  });
  it('Faktenbudget wird eingehalten', () => {
    let m = emptyMemory();
    for (let i = 0; i < 60; i++) m = { ...m, facts: [...m.facts, { id: 'a' + i, text: 'Fact ' + i + ' ' + 'x'.repeat(100), status: 'confirmed', createdAt: i }] };
    expect(memoryBlock(m).length).toBeLessThan(MEM.factsChars + MEM.summaryChars + 300);
  });
  it('Systemtext bleibt unter 4000 Zeichen', () => {
    let m = { ...emptyMemory(), summary: { text: 's'.repeat(1100), updatedAt: 1 } };
    for (let i = 0; i < 60; i++) m = { ...m, facts: [...m.facts, { id: 'a' + i, text: 'f'.repeat(150), status: 'confirmed', createdAt: i }] };
    const sys = buildMessages([], 'hi', 12, memoryBlock(m))[0].content;
    expect(sys.length).toBeLessThanOrEqual(3900);
    expect(sys.startsWith(PERSONA)).toBe(true);
  });
  it('ohne Block unveränderte Persona', () => {
    expect(buildMessages([], 'hi')[0].content).toBe(PERSONA);
  });
  it('vergessen entfernt den Fakt', () => {
    let m = applyConsolidation(fill(1), 'SUMMARY: s FACT: Likes tea.', 1, id);
    m = removeFact(m, m.facts[0].id);
    expect(m.facts.length).toBe(0);
  });
});

describe('Export und Import', () => {
  it('Rundlauf', () => {
    let m = applyConsolidation(fill(2), 'SUMMARY: s FACT: Likes tea.', 1, id);
    m = confirmFact(m, m.facts[0].id);
    const back = importJson(exportJson(m));
    expect(back).toEqual(m);
  });
  it('lehnt Müll und falsche Version ab', () => {
    expect(importJson('{')).toBeNull();
    expect(importJson('{"v":2,"messages":[],"facts":[]}')).toBeNull();
    expect(importJson('[]')).toBeNull();
  });
  it('bereinigt ungültige Einträge und Längen', () => {
    const r = importJson(JSON.stringify({ v: 1, messages: [{ role: 'hacker', content: 'x' }, { role: 'user', content: 'ok' }], facts: [{ text: 5 }, { text: 'Good fact', status: 'weird' }], summary: null }));
    expect(r?.messages.length).toBe(1);
    expect(r?.facts.length).toBe(1);
    expect(r?.facts[0].status).toBe('pending');
  });
  it('lehnt zu große Dateien ab', () => {
    expect(importJson(' '.repeat(2_000_001))).toBeNull();
  });
});
