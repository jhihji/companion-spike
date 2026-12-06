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

import { AI_VOICES, clampSpeed, isKnownVoice, mouthFromRms, pickEngine } from '../src/core/voice';
describe('KI-Stimme (Hilfsfunktionen)', () => {
  it('Engine nur AI, wenn bereit', () => {
    expect(pickEngine('ai', true)).toBe('ai');
    expect(pickEngine('ai', false)).toBe('system');
    expect(pickEngine('system', true)).toBe('system');
  });
  it('Tempo begrenzt', () => {
    expect(clampSpeed(0.2)).toBe(0.8); expect(clampSpeed(3)).toBe(1.5); expect(clampSpeed(NaN)).toBe(1); expect(clampSpeed(1.05)).toBe(1.05);
  });
  it('Stimmenliste enthält Kiki und Rosie', () => {
    expect(isKnownVoice('Kiki')).toBe(true); expect(isKnownVoice('Rosie')).toBe(true); expect(isKnownVoice('xx')).toBe(false);
    expect(new Set(AI_VOICES.map((v) => v.id)).size).toBe(AI_VOICES.length);
  });
  it('Mundöffnung aus Pegel: Stille 0, laut begrenzt', () => {
    expect(mouthFromRms(0)).toBe(0); expect(mouthFromRms(0.01)).toBe(0);
    expect(mouthFromRms(0.05)).toBeGreaterThan(0); expect(mouthFromRms(1)).toBe(0.7);
  });
});

import { estimateGenSec, shouldStartPlayback } from '../src/core/voice';
describe('Wiedergabestart ohne Pausen', () => {
  const base = { finished: false, bufferedSec: 3, pendingGenSec: 0, pendingCount: 0, rtf: 1.2 };
  it('schnelles Gerät startet sofort', () => { expect(shouldStartPlayback({ ...base, rtf: 0.4 })).toBe(true); });
  it('nichts gepuffert: nicht starten', () => { expect(shouldStartPlayback({ ...base, bufferedSec: 0, rtf: 0.3 })).toBe(false); });
  it('langsames Gerät wartet auf Ende der Antwort', () => { expect(shouldStartPlayback(base)).toBe(false); });
  it('nach Ende: erst starten, wenn der Puffer die Restrechenzeit deckt', () => {
    expect(shouldStartPlayback({ ...base, finished: true, pendingCount: 2, pendingGenSec: 8 })).toBe(false);
    expect(shouldStartPlayback({ ...base, finished: true, pendingCount: 2, pendingGenSec: 2 })).toBe(true);
    expect(shouldStartPlayback({ ...base, finished: true })).toBe(true);
  });
  it('viel Puffer startet immer', () => { expect(shouldStartPlayback({ ...base, bufferedSec: 11 })).toBe(true); });
  it('Schätzung', () => { expect(estimateGenSec(100, 0.06, 1.5)).toBeCloseTo(9); expect(estimateGenSec(-5, 1, 1)).toBe(0); });
});

import { BRIEF_HINT, buildMessages as bm } from '../src/core/persona';
describe('Kurzmodus für KI-Stimme', () => {
  it('hängt Hinweis an und bleibt unter 3900 Zeichen', () => {
    const m = buildMessages([], 'hi', 12, 'x'.repeat(5000), true);
    expect(m[0].content.endsWith(BRIEF_HINT)).toBe(true);
    expect(m[0].content.length).toBeLessThanOrEqual(3900);
    expect(bm([], 'hi')[0].content.includes(BRIEF_HINT)).toBe(false);
  });
});

import { greeting, daypart } from '../src/core/greeting';
import { emptyMemory } from '../src/core/memory';
import { envelope, gesturePose, GesturePlayer, pickGesture, DURATION, MOOD_GESTURES } from '../src/avatar/gestures';
describe('Begrüßung', () => {
  const at = (h: number) => new Date(2026, 11, 5, h, 0, 0);
  const mem = (facts: string[]) => ({ ...emptyMemory(), messages: [{ role: 'user' as const, content: 'x' }], facts: facts.map((t, i) => ({ id: 'f' + i, text: t, status: 'confirmed' as const, createdAt: 1 })) });
  it('Tageszeiten', () => { expect([6, 12, 19, 23, 3].map((h) => daypart(at(h)))).toEqual(['morning', 'day', 'evening', 'night', 'night']); });
  it('erster Start ohne Gedächtnis', () => { expect(greeting({ now: at(9), lastSeen: null, mem: emptyMemory(), rnd: () => 0 }).text).toContain('I am Mika'); });
  it('schnelle Rückkehr', () => { const now = at(9); expect(greeting({ now, lastSeen: now.getTime() - 5 * 60_000, mem: mem([]), rnd: () => 0 }).text).toBe('Back already? That was quick.'); });
  it('nach Tageszeit, ohne Fakten', () => { expect(greeting({ now: at(8), lastSeen: 1, mem: mem([]), rnd: () => 0 }).text).toContain('Good morning'); });
  it('Rückfrage zu bestätigtem Fakt', () => {
    const g = greeting({ now: at(20), lastSeen: 1, mem: mem(['Likes long hikes.']), rnd: () => 0.1 });
    expect(g.text).toContain('I remember this: Likes long hikes. Is that still true?');
  });
  it('Fakt nur manchmal, nie unbestätigt', () => {
    expect(greeting({ now: at(20), lastSeen: 1, mem: mem(['A fact']), rnd: () => 0.9 }).text).not.toContain('remember');
    const m = { ...mem([]), facts: [{ id: 'p', text: 'Pending', status: 'pending' as const, createdAt: 1 }] };
    expect(greeting({ now: at(20), lastSeen: 1, mem: m, rnd: () => 0.1 }).text).not.toContain('Pending');
  });
});
describe('Gesten', () => {
  it('Hüllkurve geht von 0 über 1 zurück auf 0', () => { expect(envelope(0)).toBe(0); expect(envelope(0.5)).toBe(1); expect(envelope(1)).toBe(0); expect(envelope(0.1)).toBeGreaterThan(0); });
  it('Posen sind klein und enden bei null', () => {
    for (const n of Object.keys(DURATION) as (keyof typeof DURATION)[]) {
      for (const p of [0, 0.2, 0.5, 0.8, 1]) for (const [k, v] of Object.entries(gesturePose(n, p))) expect(Math.abs(v as number)).toBeLessThan(/^(arm|fore|wrist|swing)/.test(k) ? 2.4 : 0.25);
      for (const v of Object.values(gesturePose(n, 1))) expect(Math.abs(v)).toBeLessThan(1e-9);
    }
  });
  it('Spieler summiert, begrenzt auf drei und endet', () => {
    const g = new GesturePlayer();
    for (let i = 0; i < 5; i++) g.trigger('nod', 1);
    expect(g.update(0.1).headX).not.toBe(0);
    g.update(5); expect(g.busy).toBe(false); expect(g.update(0.1).headX).toBe(0);
  });
  it('Stimmung wählt passende Geste, neutral keine', () => {
    expect(pickGesture('neutral')).toBeNull();
    expect(pickGesture('surprised', () => 0)).toBe('surprise');
    for (const m of Object.keys(MOOD_GESTURES) as (keyof typeof MOOD_GESTURES)[]) { const g = pickGesture(m, () => 0.99); if (MOOD_GESTURES[m].length) expect(MOOD_GESTURES[m]).toContain(g); }
  });
});

import { addUsage, dayKey, estimateTokens, neurons, parseUsage, usageText, FREE_NEURONS_PER_DAY } from '../src/core/usage';
describe('Nutzungsanzeige', () => {
  const d = new Date(Date.UTC(2026, 11, 5, 10, 0, 0));
  it('Tag in UTC', () => { expect(dayKey(new Date(Date.UTC(2026, 11, 5, 23, 59)))).toBe('2026-12-05'); expect(dayKey(new Date(Date.UTC(2026, 11, 6, 0, 0)))).toBe('2026-12-06'); });
  it('Tokens und Neuronen', () => { expect(estimateTokens(360)).toBe(100); expect(neurons({ inTok: 1_000_000, outTok: 0 })).toBe(4119); expect(neurons({ inTok: 0, outTok: 1_000_000 })).toBe(34868); });
  it('summiert Anfragen und bleibt je Tag getrennt', () => {
    let u = addUsage(null, d, 3600, 0); u = addUsage(u, d, 0, 360, false);
    expect(u.replies).toBe(1); expect(u.inTok).toBe(1000); expect(u.outTok).toBe(100);
    const next = addUsage(u, new Date(Date.UTC(2026, 11, 6, 1)), 360, 0);
    expect(next.replies).toBe(1); expect(next.day).toBe('2026-12-06');
  });
  it('Text und Warnung', () => {
    expect(usageText(null, d)).toContain('0 requests');
    const big = { day: dayKey(d), replies: 5, inTok: 0, outTok: Math.ceil((FREE_NEURONS_PER_DAY * 0.9 * 1e6) / 34868) };
    expect(usageText(big, d)).toContain('Close to the free daily limit');
    expect(usageText({ day: '2000-01-01', replies: 9, inTok: 1, outTok: 1 }, d)).toContain('0 requests');
  });
  it('liest nur gültige Daten', () => { expect(parseUsage('kaputt')).toBeNull(); expect(parseUsage('{"day":"x","replies":-1,"inTok":0,"outTok":0}')).toBeNull(); expect(parseUsage(JSON.stringify({ day: 'x', replies: 1, inTok: 2, outTok: 3 }))?.replies).toBe(1); });
});

import { decryptText, encryptText, isEncrypted } from '../src/core/crypto';
describe('Passwortschutz für den Export', () => {
  const sample = JSON.stringify({ v: 1, facts: [{ text: 'Likes tea' }] });
  it('Rundlauf mit richtigem Passwort', async () => {
    const enc = await encryptText(sample, 'correct horse battery');
    expect(isEncrypted(enc)).toBe(true); expect(enc).not.toContain('Likes tea');
    expect(await decryptText(enc, 'correct horse battery')).toBe(sample);
  }, 30000);
  it('falsches Passwort, beschädigte und fremde Dateien ergeben null', async () => {
    const enc = await encryptText(sample, 'correct horse battery');
    expect(await decryptText(enc, 'wrong password!')).toBeNull();
    const o = JSON.parse(enc); o.data = o.data.slice(0, -4) + 'AAAA';
    expect(await decryptText(JSON.stringify(o), 'correct horse battery')).toBeNull();
    expect(await decryptText('{"a":1}', 'x')).toBeNull(); expect(await decryptText('kaputt', 'x')).toBeNull();
    expect(isEncrypted(sample)).toBe(false);
  }, 30000);
  it('zu kurzes Passwort wird abgelehnt, zwei Exporte unterscheiden sich', async () => {
    await expect(encryptText(sample, 'short')).rejects.toThrow();
    expect(await encryptText(sample, 'longenough1')).not.toBe(await encryptText(sample, 'longenough1'));
  }, 30000);
  it('Kdf-Wiederholungen außerhalb des Bereichs werden abgelehnt', async () => {
    const o = JSON.parse(await encryptText(sample, 'longenough1')); o.iter = 10;
    expect(await decryptText(JSON.stringify(o), 'longenough1')).toBeNull();
  }, 30000);
});

import { decryptWithVariants, inspectEncrypted } from '../src/core/crypto';
describe('Passwort-Import robuster', () => {
  it('erkennt beschädigte Dateien ohne Passwort', async () => {
    const enc = await encryptText('{"v":1}', 'longenough1');
    expect(inspectEncrypted(enc)).toBe('ok');
    const o = JSON.parse(enc); o.salt = 'AAAA';
    expect(inspectEncrypted(JSON.stringify(o))).toBe('damaged'); expect(inspectEncrypted('{"format":"mika-memory-encrypted"}')).toBe('damaged'); expect(inspectEncrypted('kaputt')).toBe('damaged');
  }, 30000);
  it('akzeptiert Leerzeichen am Rand der Eingabe', async () => {
    const enc = await encryptText('{"v":1}', 'longenough1');
    expect(await decryptWithVariants(enc, 'longenough1 ')).toBe('{"v":1}');
    expect(await decryptWithVariants(enc, ' longenough1')).toBe('{"v":1}');
    expect(await decryptWithVariants(enc, 'Longenough1')).toBeNull();
  }, 30000);
});

import { MOOD_TARGET, MOUTH_MAX, OH_MAX, blinkScale, mouthShape } from '../src/avatar/expression';
import { computeFraming } from '../src/avatar/framing';
describe('Mimik und Mund gedämpft', () => {
  it('Ausdruckswerte bleiben moderat', () => {
    for (const t of Object.values(MOOD_TARGET)) for (const v of Object.values(t)) expect(v).toBeLessThanOrEqual(0.5);
    expect(MOOD_TARGET.happy.happy).toBeLessThanOrEqual(0.3);
  });
  it('Mund hat feste Obergrenzen und öffnet beim Lächeln weniger', () => {
    expect(mouthShape(1, 0).aa).toBeLessThanOrEqual(MOUTH_MAX); expect(mouthShape(5, 0).aa).toBeLessThanOrEqual(MOUTH_MAX); expect(mouthShape(1, 0).oh).toBeLessThanOrEqual(OH_MAX);
    expect(mouthShape(1, 0.28).aa).toBeLessThan(mouthShape(1, 0).aa);
    expect(mouthShape(-1, 0).aa).toBe(0); expect(mouthShape(NaN, 0).aa).toBe(0);
  });
  it('Lidschlag wird bei Lächeln schwächer, nie negativ', () => { expect(blinkScale(0)).toBe(1); expect(blinkScale(0.3)).toBeLessThan(1); expect(blinkScale(5)).toBeGreaterThan(0); });
});
describe('Kamerarahmen', () => {
  const base = { topY: 1.7, aspect: 393 / 852, fovDeg: 30, viewportH: 852, topMarginPx: 59 + 72 };
  it('Scheitel liegt genau topMarginPx unter der Oberkante', () => {
    const f = computeFraming(base);
    const topOfView = f.targetY + f.visibleH / 2;
    const pxBelow = ((topOfView - base.topY) / f.visibleH) * base.viewportH;
    expect(pxBelow).toBeCloseTo(base.topMarginPx, 3);
  });
  it('mehr Notch-Abstand rückt das Modell nach unten, Kameradistanz bleibt', () => {
    const a = computeFraming({ ...base, topMarginPx: 72 }), b = computeFraming({ ...base, topMarginPx: 131 });
    expect(b.targetY).toBeGreaterThan(a.targetY); expect(b.distance).toBe(a.distance);
  });
  it('weiter weg als vorher und breit genug auf schmalen und breiten Ansichten', () => {
    const narrow = computeFraming({ ...base, aspect: 0.3 }), wide = computeFraming({ ...base, aspect: 1.6 });
    expect(narrow.visibleH).toBeGreaterThan(1.55 - 1e-9); expect(wide.visibleH).toBeGreaterThanOrEqual(1.55 - 1e-9);
    expect(narrow.distance).toBeGreaterThan(wide.distance);
    expect(computeFraming(base).visibleH).toBeGreaterThan(1.25);
  });
  it('Randfälle ohne Absturz', () => { const f = computeFraming({ ...base, aspect: 0, viewportH: 0, topMarginPx: -5 }); expect(Number.isFinite(f.distance) && Number.isFinite(f.targetY)).toBe(true); });
});

import { shouldRetryEmptyEnd } from '../src/core/retry';
describe('Spracherkennung: leeres Ende', () => {
  it('einmal erneut bei frühem Ende ohne Ergebnis', () => {
    expect(shouldRetryEmptyEnd(false, 0, false, 900)).toBe(true);
    expect(shouldRetryEmptyEnd(false, 1, false, 900)).toBe(false);
    expect(shouldRetryEmptyEnd(true, 0, false, 900)).toBe(false);
    expect(shouldRetryEmptyEnd(false, 0, true, 900)).toBe(false);
    expect(shouldRetryEmptyEnd(false, 0, false, 9000)).toBe(false);
  });
});

import { occasionsFor, easterSunday, normalizeMonthDay, parseCustomDates, resolveHat, resolveScene, islamicDate } from '../src/core/occasions';
import { workEndDue, parseTimeOfDay, workEndKey } from '../src/core/reminders';
import { isModelUnavailable } from '../src/core/modelerror';
import { contextLine } from '../src/core/persona';
import { roleOf, tintColor } from '../src/avatar/look';
import { MOODS } from '../src/core/mood';
import type { GestureName } from '../src/avatar/gestures';

describe('Anlässe', () => {
  const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h);
  it('feste Feiertage und Geburtstag', () => {
    expect(occasionsFor(d(2026, 12, 24)).map((o) => o.id)).toContain('xmas-eve');
    expect(occasionsFor(d(2026, 12, 25))[0].hat).toBe('santa');
    expect(occasionsFor(d(2027, 3, 7), { birthday: '03-07' })[0].id).toBe('birthday');
    expect(occasionsFor(d(2027, 3, 8), { birthday: '03-07' })).toEqual([]);
  });
  it('Ostern korrekt', () => { expect(easterSunday(2027).getMonth()).toBe(2); expect(easterSunday(2027).getDate()).toBe(28); expect(easterSunday(2026).getDate()).toBe(5); });
  it('eigene Daten parsen', () => {
    expect(parseCustomDates('6-12 Anniversary\nquatsch\n13-01 X\n02.29 Leap')).toEqual([{ md: '06-12', name: 'Anniversary' }, { md: '02-29', name: 'Leap' }]);
    expect(normalizeMonthDay('3.7')).toBe('03-07'); expect(normalizeMonthDay('13-1')).toBeNull(); expect(normalizeMonthDay('')).toBeNull();
    expect(occasionsFor(d(2027, 6, 12), { custom: '06-12 Anniversary' })[0].name).toBe('Anniversary');
  });
  it('Meilenstein nach Tagen', () => {
    const first = d(2026, 12, 5).getTime();
    expect(occasionsFor(d(2027, 1, 4), { firstSeen: first }).some((o) => o.id === 'days-30')).toBe(true);
    expect(occasionsFor(d(2026, 12, 20), { firstSeen: first }).some((o) => o.id.startsWith('days-'))).toBe(false);
  });
  it('Islamischer Kalender liefert Zahlen oder null, nie einen Fehler', () => { const r = islamicDate(d(2027, 3, 10)); expect(r === null || (r.month >= 1 && r.month <= 12)).toBe(true); });
  it('Szene und Mütze: Auto folgt Anlass (Party), sonst Tageszeit, nie der Jahreszeit; manuell gewinnt', () => {
    const xm = occasionsFor(d(2026, 12, 24));
    expect(resolveHat('auto', xm)).toBe('santa'); expect(resolveHat('party', xm)).toBe('party'); expect(resolveHat('auto', [])).toBe('none');
    expect(resolveScene('auto', d(2026, 12, 24, 13), xm)).toBe('day'); expect(resolveScene('auto', d(2026, 12, 10, 13), [])).toBe('day');
    expect(resolveScene('auto', d(2026, 6, 10, 13), [])).toBe('day'); expect(resolveScene('auto', d(2026, 6, 10, 18), [])).toBe('sunset'); expect(resolveScene('auto', d(2026, 6, 10, 23), [])).toBe('night');
    expect(resolveScene('cozy', d(2026, 12, 24), xm)).toBe('cozy');
  });
});
describe('Feierabend-Erinnerung', () => {
  const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m); // 7. Dez 2026 = Montag
  it('Zeit parsen', () => { expect(parseTimeOfDay('17:30')).toBe(1050); expect(parseTimeOfDay('')).toBeNull(); expect(parseTimeOfDay('25:00')).toBeNull(); expect(parseTimeOfDay('7:5')).toBeNull(); });
  it('fällig ab Uhrzeit, einmal pro Tag, nur Mo bis Fr, nur im Zeitfenster', () => {
    expect(workEndDue({ now: at(7, 17, 29), workEnd: '17:30', lastDay: '' })).toBe(false);
    expect(workEndDue({ now: at(7, 17, 30), workEnd: '17:30', lastDay: '' })).toBe(true);
    expect(workEndDue({ now: at(7, 17, 31), workEnd: '17:30', lastDay: workEndKey(at(7, 12)) })).toBe(false);
    expect(workEndDue({ now: at(7, 21, 0), workEnd: '17:30', lastDay: '' })).toBe(false);
    expect(workEndDue({ now: at(12, 17, 45), workEnd: '17:30', lastDay: '' })).toBe(false); // Samstag
    expect(workEndDue({ now: at(7, 17, 45), workEnd: '', lastDay: '' })).toBe(false);
  });
});
describe('Modellfehler, Persona-Kontext, Look', () => {
  it('erkennt abgeschaltete Modelle, nicht gewöhnliche Fehler', () => {
    expect(isModelUnavailable('5007: No such model @cf/x')).toBe(true); expect(isModelUnavailable('upstream_404')).toBe(true); expect(isModelUnavailable('Model llama is deprecated')).toBe(true);
    expect(isModelUnavailable('boom Hi')).toBe(false); expect(isModelUnavailable('upstream_500')).toBe(false);
  });
  it('Kontext und Länge', () => {
    expect(contextLine('evening', 'Friday', ['Today is Christmas Eve.'])).toContain('Christmas Eve');
    expect(contextLine('day', 'Monday')).not.toContain('mention');
    const m = buildMessages([], 'hi', 12, 'x'.repeat(5000), false, contextLine('day', 'Monday'));
    expect(m[0].content.length).toBeLessThanOrEqual(3900); expect(m[0].content).toContain('Context:');
    expect(PERSONA).toContain('[mood:laughing]');
  });
  it('Material-Rollen und Farben', () => {
    expect(roleOf('Tops_01_CLOTH')).toBe('tops'); expect(roleOf('Bottoms_01_CLOTH')).toBe('bottoms'); expect(roleOf('Shoes_01_CLOTH')).toBeNull(); expect(roleOf('Hair_00_HAIR')).toBeNull(); expect(roleOf('Body_00_SKIN')).toBeNull();
    expect(tintColor('original')).toBeNull(); expect(tintColor('rose')).not.toBeNull(); expect(tintColor('gibtsnicht')).toBeNull();
  });
  it('jede Stimmung hat Gesten-Eintrag und Ausdruck; neue Gesten bleiben in Grenzen', () => {
    for (const m of MOODS) expect(MOOD_GESTURES[m]).toBeDefined();
    expect(MOODS).toContain('laughing');
    const names = Object.keys(DURATION) as GestureName[];
    for (const n of names) for (let i = 0; i <= 20; i++) {
      const pose = gesturePose(n, i / 20, 1);
      for (const [k, v] of Object.entries(pose)) { const idle = n === 'stretch' || n === 'hairTouch'; const lim = idle ? (k.startsWith('arm') ? 2.0 : k.startsWith('fore') ? 2.4 : k.startsWith('swing') ? 1.4 : 0.25) : k.startsWith('arm') ? 1.2 : k.startsWith('fore') ? 1.5 : k.startsWith('wrist') ? 1.7 : k.startsWith('hips') ? 0.06 : 0.25; expect(Math.abs(v as number)).toBeLessThanOrEqual(lim); expect(Number.isFinite(v as number)).toBe(true); }
    }
    expect(gesturePose('wave', 0).armR ?? 0).toBe(0); expect(gesturePose('wave', 1).armR ?? 0).toBeCloseTo(0, 5);
    expect(gesturePose('wave', 0.5).armR).toBeGreaterThan(1);
  });
});

import { pickSpeakGesture } from '../src/avatar/gestures';
describe('Sprechgesten', () => {
  it('lachend lacht, sonst Hand- oder Stimmungsgesten', () => {
    expect(pickSpeakGesture('laughing')).toBe('laugh');
    expect(pickSpeakGesture('neutral', () => 0.1)).toBe('explainR');
    expect(pickSpeakGesture('neutral', () => 0.9)).toBeNull();
    expect(pickSpeakGesture('thinking', () => 0.4)).toBe('explainL');
  });
});

describe('Gesten verdoppeln sich nicht', () => {
  it('gleiche Geste zweimal ausgelöst bleibt bei einfacher Stärke', () => {
    const a = new GesturePlayer(), b = new GesturePlayer();
    a.trigger('wave', 1); b.trigger('wave', 1); b.trigger('wave', 1);
    a.update(0.9); b.update(0.9);
    expect(b.update(0.1).armR).toBeCloseTo(a.update(0.1).armR, 6);
  });
});

import { monthDayFrom, daysInMonth } from '../src/core/occasions';
describe('Geburtstag: Eingabe', () => {
  it('Monat und Tag ergeben MM-TT, Tag wird begrenzt', () => {
    expect(monthDayFrom(12, 5)).toBe('12-05'); expect(monthDayFrom(2, 31)).toBe('02-29'); expect(monthDayFrom(4, 31)).toBe('04-30'); expect(monthDayFrom(0, 5)).toBeNull(); expect(monthDayFrom(5, 0)).toBeNull();
    expect(daysInMonth(2)).toBe(29); expect(daysInMonth(12)).toBe(31);
  });
  it('tolerant gegenüber Strichen von iOS und Leerzeichen', () => {
    expect(normalizeMonthDay('12–05')).toBe('12-05'); expect(normalizeMonthDay('12—5')).toBe('12-05'); expect(normalizeMonthDay('12 05')).toBe('12-05'); expect(normalizeMonthDay('12/5')).toBe('12-05');
    expect(parseCustomDates('6–12 Anniversary')).toEqual([{ md: '06-12', name: 'Anniversary' }]);
  });
});

import { LIGHTS, SCENES, SCENE_FX, mixColor, mixProfile, hueShift, profilesClose, sceneSvg, fxCount } from '../src/avatar/scenes';
import { FrameStats, needsLowMode } from '../src/core/perf';
describe('Szenen und Licht', () => {
  it('jede Szene hat Licht, Partikelvorgabe und gültiges SVG unter 12 KB', () => {
    for (const s of SCENES) {
      expect(LIGHTS[s].key.intensity).toBeGreaterThan(0); expect(LIGHTS[s].key.intensity).toBeLessThanOrEqual(2); expect(LIGHTS[s].ambient.intensity).toBeLessThanOrEqual(1.3);
      expect(SCENE_FX[s]).toBeDefined();
      const svg = sceneSvg(s);
      expect(svg.startsWith('<svg')).toBe(true); expect(svg.endsWith('</svg>')).toBe(true); expect(svg.length).toBeLessThan(12000);
      expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/); // keine Fremdquellen
    }
  });
  it('Farben und Profile mischen sauber', () => {
    expect(mixColor(0x000000, 0xffffff, 0)).toBe(0); expect(mixColor(0x000000, 0xffffff, 1)).toBe(0xffffff); expect(mixColor(0xff0000, 0x0000ff, 0.5)).toBe(0x800080);
    const m = mixProfile(LIGHTS.day, LIGHTS.night, 0.5);
    expect(m.key.intensity).toBeCloseTo((LIGHTS.day.key.intensity + LIGHTS.night.key.intensity) / 2, 6);
    expect(profilesClose(LIGHTS.day, LIGHTS.day)).toBe(true); expect(profilesClose(LIGHTS.day, LIGHTS.night)).toBe(false);
    expect(profilesClose(mixProfile(LIGHTS.day, LIGHTS.night, 0.001), LIGHTS.day)).toBe(true);
  });
  it('Farbton wandert, Grau bleibt grau, volle Runde ergibt die Ausgangsfarbe', () => {
    expect(hueShift(0x808080, 0.3)).toBe(0x808080);
    expect(hueShift(0xff4fa0, 1)).toBe(hueShift(0xff4fa0, 0)); expect(hueShift(0xff4fa0, 0.5)).not.toBe(0xff4fa0);
  });
  it('Sparmodus reduziert Partikel, nie auf negativ', () => { for (const s of SCENES) { expect(fxCount(s, true)).toBeLessThanOrEqual(fxCount(s, false)); expect(fxCount(s, true)).toBeGreaterThanOrEqual(0); } });
  it('Bildzeiten: Durchschnitt, p95 und Sparmodus-Schwelle', () => {
    const f = new FrameStats(); for (let i = 0; i < 100; i++) f.push(i < 95 ? 16.7 : 50);
    const s = f.summary(); expect(s.n).toBe(100); expect(s.fps).toBeGreaterThan(50); expect(s.p95).toBeGreaterThanOrEqual(17);
    expect(needsLowMode({ fps: 20, n: 200 })).toBe(true); expect(needsLowMode({ fps: 20, n: 10 })).toBe(false); expect(needsLowMode({ fps: 40, n: 200 })).toBe(false);
    f.push(0); f.push(-3); f.push(99999); expect(f.count).toBe(100);
    expect(new FrameStats().summary()).toEqual({ fps: 0, p95: 0, n: 0 });
  });
  it('Auto-Szene: abends gemütlich', () => {
    const at = (h: number) => new Date(2026, 5, 10, h);
    expect(resolveScene('auto', at(20), [])).toBe('cozy'); expect(resolveScene('auto', at(23), [])).toBe('night'); expect(resolveScene('auto', at(18), [])).toBe('sunset');
  });
});

import { findBlocked, MUST_BE_TAPPABLE } from '../src/ui/guard';
import { SCENE_GLOW } from '../src/avatar/scenes';
describe('Bedienung bleibt frei, kein Schnee im Zimmer', () => {
  it('findBlocked meldet nur verdeckte Elemente', () => {
    expect(findBlocked(['a', 'b', 'c'], (id) => (id === 'b' ? 'blocked' : id === 'c' ? 'absent' : 'ok'))).toEqual(['b']);
    expect(findBlocked(MUST_BE_TAPPABLE, () => 'ok')).toEqual([]);
    expect([...MUST_BE_TAPPABLE]).toEqual(expect.arrayContaining(['gear', 'mic', 'txt', 'send']));
  });
  it('keine Szene hat fallenden Schnee; Partikel sind sparsam', () => {
    for (const s of SCENES) { expect(['none', 'dust', 'confetti']).toContain(SCENE_FX[s].kind); expect(SCENE_FX[s].count).toBeLessThanOrEqual(12); }
    expect(SCENE_FX.winter.kind).toBe('none');
    expect(sceneSvg('winter')).toContain('<circle'); // Schnee nur im Fenster eingemalt
  });
  it('Szenen-SVG enthält keine Animation und keine Klassen (alles wird einmal gerechnet)', () => {
    for (const s of SCENES) { const v = sceneSvg(s); expect(v).not.toMatch(/class=|<animate|<style|@keyframes/); }
    expect(SCENE_GLOW.cozy).toBeDefined();
  });
});

describe('gedämpfte Freude-Bewegung (excited)', () => {
  it('Lachen und Hüpfen sind langsam und weich', () => {
    expect(DURATION.laugh).toBeGreaterThanOrEqual(2.5);
    expect(DURATION.bounce).toBeGreaterThanOrEqual(1.1);
    // Spitzen-Schultergeschwindigkeit (rad/s) bleibt klein, Wackelfrequenz höchstens ca. 2 Hz
    let vmax = 0, cross = 0, prev = 0;
    const N = 400, dt = DURATION.laugh / N;
    for (let i = 1; i <= N; i++) {
      const a = gesturePose('laugh', (i - 1) / N).shoulderL ?? 0, b = gesturePose('laugh', i / N).shoulderL ?? 0;
      vmax = Math.max(vmax, Math.abs(b - a) / dt);
      const d = b - a; if (prev < 0 && d >= 0) cross++; prev = d;
    }
    expect(vmax).toBeLessThan(0.35); // vorher ca. 0,9
    expect(cross / DURATION.laugh).toBeLessThanOrEqual(2);
    expect(Math.abs(gesturePose('bounce', 0.5).hipsY ?? 0)).toBeLessThanOrEqual(0.01);
  });
});

describe('ruhige Körperbewegung', () => {
  it('höchstens zwei Gesten gleichzeitig, Nicken und Handgesten langsam', () => {
    const gp = new GesturePlayer(); gp.trigger('nodSmall'); gp.trigger('explainR'); gp.trigger('sway');
    const pose = gp.update(0.2); expect(gp.busy).toBe(true);
    expect(pose.headX).toBe(0); // das älteste (nodSmall) wurde von der dritten Geste verdrängt: nur zwei laufen
    expect(pose.armR).toBeGreaterThan(0);
    expect(DURATION.nodSmall).toBeGreaterThanOrEqual(0.9);
    expect(DURATION.explainR).toBeGreaterThanOrEqual(2.2);
    let vmax = 0; const N = 300, dt = DURATION.explainR / N;
    for (let i = 1; i <= N; i++) { const w = (q: number) => (gesturePose('explainR', q).foreR ?? 0) - 1.1 * envelope(q, 0.25, 0.75); vmax = Math.max(vmax, Math.abs(w(i / N) - w((i - 1) / N)) / dt); }
    expect(vmax).toBeLessThan(0.2); // vorher ca. 0,67; Wackeln des Unterarms (rad/s), ohne das Anheben
  });
});
