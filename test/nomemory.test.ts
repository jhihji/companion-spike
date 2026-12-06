import { describe, expect, it } from 'vitest';
import { emptyMemory, memoryContext, type MemoryData } from '../src/core/memory';
import { buildMessages, PERSONA } from '../src/core/persona';

describe('Keine erfundenen Erinnerungen (Stufe 5h)', () => {
  it('Leerzustand steht ausdrücklich im Kontext', () => {
    const c = memoryContext(emptyMemory(), true);
    expect(c).toContain('nothing saved yet'); expect(c).toContain('Treat every topic as new'); expect(c).toContain('Never say or imply that you talked about something before');
  });
  it('Gedächtnis aus: eigener Hinweis', () => {
    expect(memoryContext(emptyMemory(), false)).toContain('memory is switched off');
  });
  it('mit Inhalt: Fakten und Regel „nur was hier steht“', () => {
    const m: MemoryData = { ...emptyMemory(), facts: [{ id: 'a', text: 'Likes green tea', status: 'confirmed', createdAt: 1 }], summary: { text: 'We talked about tea.', updatedAt: 1 } };
    const c = memoryContext(m, true);
    expect(c).toContain('Likes green tea'); expect(c).toContain('Only what is written above counts as memory'); expect(c).not.toContain('nothing saved yet');
  });
  it('unbestätigte Fakten zählen nicht als Erinnerung', () => {
    const m: MemoryData = { ...emptyMemory(), facts: [{ id: 'a', text: 'Supports a football club', status: 'pending', createdAt: 1 }] };
    const c = memoryContext(m, true); expect(c).toContain('nothing saved yet'); expect(c).not.toContain('football');
  });
  it('Persona verbietet „wie besprochen“ und lädt nicht mehr zum Erinnern ein', () => {
    expect(PERSONA).toContain('Never say "as we discussed"'); expect(PERSONA).toContain('only if the notes contain something relevant');
    expect(PERSONA).toContain('treat the topic as new'); expect(PERSONA).not.toContain('Bring up things you remember naturally.');
  });
  it('landet im Systemtext, auch mit Live-Werkzeug, und bleibt unter dem Limit', () => {
    const tool = 'Context: x\n\n' + 'T'.repeat(800);
    const sys = buildMessages([], 'do you like football?', 12, memoryContext(emptyMemory(), true), false, tool)[0].content;
    expect(sys).toContain('nothing saved yet'); expect(sys.length).toBeLessThanOrEqual(3900);
    expect(PERSONA.length).toBeLessThan(2600);
  });
});
