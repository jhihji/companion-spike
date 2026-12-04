import { describe, it, expect } from 'vitest';
import { splitSentences } from '../src/core/sentences';
import { isOriginAllowed, parseAllowedOrigins, corsHeaders } from '../src/core/cors';
import { WindowLimiter } from '../src/core/ratelimit';
import { parseChatRequest, LIMITS } from '../src/core/payload';
import { extractDelta } from '../src/core/adapter';

describe('splitSentences', () => {
  it('trennt vollständige Sätze, behält Rest', () => {
    const r = splitSentences('Hallo du! Wie geht es dir? Mir geh');
    expect(r.sentences).toEqual(['Hallo du!', 'Wie geht es dir?']);
    expect(r.rest).toBe(' Mir geh');
  });
  it('wartet am Pufferende auf mehr Text (3.14)', () => {
    expect(splitSentences('Pi ist 3.').sentences).toEqual([]);
  });
  it('Flush liefert den Rest', () => {
    expect(splitSentences('Ende ohne Punkt', true).sentences).toEqual(['Ende ohne Punkt']);
  });
  it('erkennt Abkürzungen nicht als Satzende', () => {
    const r = splitSentences('Das ist z.B. ein Test. Weiter geht es ', false);
    expect(r.sentences).toEqual(['Das ist z.B. ein Test.']);
  });
  it('Zeilenumbruch beendet Satz', () => {
    expect(splitSentences('Zeile eins\nZeile zwei\n').sentences).toEqual(['Zeile eins', 'Zeile zwei']);
  });
  it('leere Eingabe', () => {
    expect(splitSentences('', true)).toEqual({ sentences: [], rest: '' });
  });
});

describe('cors', () => {
  const allowed = parseAllowedOrigins('https://a.github.io/, https://b.example');
  it('erlaubt nur exakte Origins', () => {
    expect(isOriginAllowed('https://a.github.io', allowed)).toBe(true);
    expect(isOriginAllowed('https://evil.github.io', allowed)).toBe(false);
    expect(isOriginAllowed('https://a.github.io.evil.com', allowed)).toBe(false);
    expect(isOriginAllowed(null, allowed)).toBe(false);
    expect(isOriginAllowed('https://a.github.io', [])).toBe(false);
  });
  it('Header spiegeln genau die Origin', () => {
    expect(corsHeaders('https://a.github.io')['Access-Control-Allow-Origin']).toBe('https://a.github.io');
  });
});

describe('WindowLimiter', () => {
  it('begrenzt pro Fenster und setzt zurück', () => {
    const l = new WindowLimiter(2, 1000);
    expect(l.allow('x', 0)).toBe(true);
    expect(l.allow('x', 10)).toBe(true);
    expect(l.allow('x', 20)).toBe(false);
    expect(l.allow('y', 20)).toBe(true);
    expect(l.allow('x', 1001)).toBe(true);
  });
  it('wächst nicht unbegrenzt', () => {
    const l = new WindowLimiter(1, 1000, 3);
    for (let i = 0; i < 10; i++) l.allow('k' + i, 0);
    expect(l.allow('neu', 0)).toBe(true);
  });
});

describe('parseChatRequest', () => {
  const ok = (o: unknown) => JSON.stringify(o);
  it('akzeptiert gültige Anfrage und begrenzt maxTokens', () => {
    const r = parseChatRequest(ok({ messages: [{ role: 'user', content: 'Hi' }], maxTokens: 99999 }));
    expect(r.ok && r.value.maxTokens).toBe(LIMITS.maxTokens);
  });
  it('lehnt zu große Payload ab (413)', () => {
    const r = parseChatRequest(ok({ messages: [{ role: 'user', content: 'x'.repeat(20000) }] }));
    expect(r).toMatchObject({ ok: false, status: 413 });
  });
  it('lehnt kaputtes JSON, leere und fehlerhafte Nachrichten ab', () => {
    expect(parseChatRequest('{')).toMatchObject({ ok: false, status: 400 });
    expect(parseChatRequest(ok({ messages: [] }))).toMatchObject({ ok: false, status: 400 });
    expect(parseChatRequest(ok({ messages: [{ role: 'hacker', content: 'x' }] }))).toMatchObject({ ok: false, status: 400 });
    expect(parseChatRequest(ok({ messages: [{ role: 'user', content: 5 }] }))).toMatchObject({ ok: false, status: 400 });
  });
  it('lehnt zu viele Nachrichten ab', () => {
    const m = Array.from({ length: 31 }, () => ({ role: 'user', content: 'a' }));
    expect(parseChatRequest(ok({ messages: m }))).toMatchObject({ ok: false, status: 413 });
  });
  it('Fehlermeldung enthält keinen Nutzertext', () => {
    const r = parseChatRequest(ok({ messages: [{ role: 'user', content: 'x'.repeat(5000) }] }));
    expect(JSON.stringify(r)).not.toContain('xxxx');
  });
});

describe('extractDelta', () => {
  it('Workers-AI-Format', () => expect(extractDelta('data: {"response":"Hal"}')).toBe('Hal'));
  it('OpenAI-Format', () => expect(extractDelta('data: {"choices":[{"delta":{"content":"lo"}}]}')).toBe('lo'));
  it('DONE, Müll und leere Zeilen', () => {
    expect(extractDelta('data: [DONE]')).toBe('');
    expect(extractDelta('data: {kaputt')).toBe('');
    expect(extractDelta('')).toBe('');
  });
});
