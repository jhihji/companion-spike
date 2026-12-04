import { describe, it, expect } from 'vitest';
import { parseMoodTag, cleanForSpeech } from '../src/core/mood';
import { buildMessages, PERSONA } from '../src/core/persona';
import { shouldRetryRecognition, recognitionErrorMessage } from '../src/core/retry';
import { parseSse } from '../src/core/sse';
import { streamChat, ChatError } from '../src/net/client';

describe('mood', () => {
  it('liest und entfernt die Marke', () => {
    expect(parseMoodTag('[mood:cheeky] Oh, really?')).toEqual({ mood: 'cheeky', text: 'Oh, really?' });
    expect(parseMoodTag('  [MOOD: Happy ]Hi')).toEqual({ mood: 'happy', text: 'Hi' });
  });
  it('unbekannte oder fehlende Marke', () => {
    expect(parseMoodTag('[mood:angry] Hm').mood).toBeNull();
    expect(parseMoodTag('Hello there.')).toEqual({ mood: null, text: 'Hello there.' });
  });
  it('cleanForSpeech entfernt Markup, Emojis, Sternchen-Aktionen', () => {
    expect(cleanForSpeech('*smiles* Hello **world** 😀 [mood:happy]')).toBe('Hello world');
    expect(cleanForSpeech('  ')).toBe('');
  });
});

describe('persona', () => {
  it('baut Nachrichten mit System, Verlauf und Nutzertext', () => {
    const h = Array.from({ length: 20 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', content: 'm' + i }));
    const m = buildMessages(h, 'Hi', 12);
    expect(m[0]).toEqual({ role: 'system', content: PERSONA });
    expect(m.length).toBe(14);
    expect(m[m.length - 1]).toEqual({ role: 'user', content: 'Hi' });
  });
  it('Persona bleibt unter dem Nachrichtenlimit des Workers', () => {
    expect(PERSONA.length).toBeLessThan(4000);
  });
  it('kürzt sehr lange Nutzertexte', () => {
    expect(buildMessages([], 'x'.repeat(5000))[1].content.length).toBe(1500);
  });
});

describe('retry', () => {
  it('wiederholt einmal bei Startfehlern', () => {
    expect(shouldRetryRecognition('audio-capture', 0, false)).toBe(true);
    expect(shouldRetryRecognition('audio-capture', 1, false)).toBe(false);
    expect(shouldRetryRecognition('aborted', 0, true)).toBe(false);
    expect(shouldRetryRecognition('not-allowed', 0, false)).toBe(false);
    expect(shouldRetryRecognition('no-speech', 0, false)).toBe(false);
  });
  it('Fehlertexte vorhanden', () => {
    expect(recognitionErrorMessage('not-allowed')).toMatch(/not allowed/);
    expect(recognitionErrorMessage('xyz')).toMatch(/xyz/);
  });
});

describe('sse', () => {
  it('zerlegt Ereignisse und behält Rest', () => {
    const r = parseSse('event: sentence\ndata: {"text":"Hi."}\n\nevent: done\ndata: {}\n\nevent: sent');
    expect(r.events).toEqual([{ event: 'sentence', data: '{"text":"Hi."}' }, { event: 'done', data: '{}' }]);
    expect(r.rest).toBe('event: sent');
  });
});

describe('streamChat', () => {
  const enc = new TextEncoder();
  const resp = (chunks: string[], status = 200) =>
    new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(enc.encode(x))); c.close(); } }), { status });
  it('meldet Sätze, auch über Chunk-Grenzen, und Zeiten', async () => {
    let n = 0;
    const got: string[] = [];
    const f = (async () => resp(['event: sentence\ndata: {"text":"A', '."}\n\nevent: sentence\ndata: {"text":"B."}\n\nevent: done\ndata: {}\n\n'])) as unknown as typeof fetch;
    const t = await streamChat('https://w', [{ role: 'user', content: 'x' }], (s) => got.push(s), undefined, f, () => ++n);
    expect(got).toEqual(['A.', 'B.']);
    expect(t.firstSentenceAt).toBeGreaterThan(t.sentAt);
    expect(t.doneAt).toBeGreaterThan(t.firstSentenceAt!);
  });
  it('429 und Netzwerkfehler als ChatError', async () => {
    const f429 = (async () => resp([], 429)) as unknown as typeof fetch;
    await expect(streamChat('u', [], () => {}, undefined, f429)).rejects.toMatchObject({ code: 'rate_limited' });
    const fNet = (async () => { throw new TypeError('x'); }) as unknown as typeof fetch;
    await expect(streamChat('u', [], () => {}, undefined, fNet)).rejects.toBeInstanceOf(ChatError);
  });
});

import { voiceRank } from '../src/voice/speaker';
describe('voiceRank', () => {
  it('bevorzugt Premium vor Enhanced vor lokal vor online', () => {
    const v = (name: string, localService: boolean) => ({ name, localService });
    expect(voiceRank(v('Ava (Premium)', true))).toBeGreaterThan(voiceRank(v('Zoe (Enhanced)', true)));
    expect(voiceRank(v('Zoe (Enhanced)', true))).toBeGreaterThan(voiceRank(v('Karen', true)));
    expect(voiceRank(v('Karen', true))).toBeGreaterThan(voiceRank(v('Online', false)));
  });
});
