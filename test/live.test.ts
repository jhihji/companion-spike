import { describe, expect, it } from 'vitest';
import { detectLive, extractPlace, findCurrencies, parseAmount, parseDays, formatWeather, formatRate, dayLabel, LIVE_OFF } from '../src/core/live';
import { fetchRate, geocode, pickPlace, placeCandidates, resolveLive } from '../src/platform/live';
import { buildMessages, PERSONA } from '../src/core/persona';

const SUN = new Date(2026, 11, 6, 12, 0); // Sonntag 6.12.2026

describe('Absicht erkennen', () => {
  it('Wetter mit Ort und Tag', () => {
    const i = detectLive('How will the weather be in Hamburg Germany on Thursday?', SUN);
    expect(i).toMatchObject({ kind: 'weather', place: 'Hamburg Germany', days: [4] });
  });
  it('Wetter ohne Ort, deutsch, Kleinschreibung', () => {
    expect(detectLive('wie ist das wetter morgen', SUN)).toMatchObject({ kind: 'weather', place: null, days: [1] });
    expect(detectLive('what is the weather in kuala lumpur tomorrow?', SUN)).toMatchObject({ kind: 'weather', place: 'kuala lumpur', days: [1] });
  });
  it('Standard: heute und morgen; Wochenende; in 3 Tagen; nächster Sonntag', () => {
    expect(parseDays('weather in Berlin', SUN).days).toEqual([0, 1]);
    expect(parseDays('weekend weather', SUN).days).toEqual([6, 7]);
    expect(parseDays('weather in 3 days', SUN).days).toEqual([3]);
    expect(parseDays('weather next sunday', SUN).days).toEqual([7]);
    expect(parseDays('weather on sunday', SUN).days).toEqual([0]);
    expect(parseDays('weather the day after tomorrow', SUN).days).toEqual([2]);
  });
  it('schwache Wetterwörter nur mit Ort oder Frageform', () => {
    expect(detectLive('I love the rain, it is so calming', SUN)).toBeNull();
    expect(detectLive('Will it rain tomorrow?', SUN)).toMatchObject({ kind: 'weather', place: null });
    expect(detectLive('is it snowing in Oslo', SUN)).toMatchObject({ kind: 'weather', place: 'Oslo' });
  });
  it('Kein Treffer bei normalem Gespräch und Fehlalarmen beim Ort', () => {
    expect(detectLive('I watched a great anime in the evening', SUN)).toBeNull();
    expect(extractPlace('the weather in general is fine')).toBeNull();
  });
  it('Wechselkurs: Währungen, Reihenfolge, Betrag', () => {
    expect(findCurrencies('how much is 100 usd in euro')).toEqual(['USD', 'EUR']);
    expect(detectLive('Convert 250 ringgit to dollars', SUN)).toEqual({ kind: 'rate', from: 'MYR', to: 'USD', amount: 250 });
    expect(detectLive('what is the dollar rate today', SUN)).toEqual({ kind: 'rate', from: 'USD', to: 'EUR', amount: 1 });
    expect(detectLive('exchange rate euro', SUN)).toEqual({ kind: 'rate', from: 'EUR', to: null, amount: 1 });
    expect(detectLive('$20 in €', SUN)).toMatchObject({ kind: 'rate', from: 'USD', to: 'EUR', amount: 20 });
  });
  it('Beträge: Tausender und Dezimal', () => {
    expect(parseAmount('1,000 usd')).toBe(1000);
    expect(parseAmount('1.250,50 eur')).toBe(1250.5);
    expect(parseAmount('2,5 eur')).toBe(2.5);
    expect(parseAmount('no number')).toBe(1);
  });
  it('Nachrichten und Kurse werden als nicht verfügbar markiert; Einzelwort Dollar allein nicht', () => {
    expect(detectLive('what are the news today', SUN)).toEqual({ kind: 'unsupported' });
    expect(detectLive('bitcoin price?', SUN)).toEqual({ kind: 'unsupported' });
    expect(detectLive('I earned a dollar yesterday', SUN)).toBeNull();
    expect(detectLive('x'.repeat(500) + ' weather', SUN)).toBeNull();
  });
});

describe('Texte', () => {
  it('Wetterzeile und Datum ohne Zeitzonenfehler', () => {
    expect(dayLabel('2026-12-10')).toBe('Thursday 10 Dec');
    const t = formatWeather('Hamburg, Germany', { time: ['2026-12-06', '2026-12-07'], weather_code: [3, 61], temperature_2m_max: [7.4, 5.2], temperature_2m_min: [3.1, 2.6], precipitation_probability_max: [20, 80], wind_speed_10m_max: [18.2, 30] }, [1]);
    expect(t).toContain('Monday 7 Dec: light rain, 3 to 5 °C, 80 % chance of precipitation, wind up to 30 km/h.');
    expect(t).not.toContain('Sunday');
    expect(formatWeather('X', { time: ['2026-12-06'], weather_code: [3], temperature_2m_max: [1], temperature_2m_min: [0] }, [5])).toBe('');
  });
  it('Kurszeile mit Betrag', () => {
    expect(formatRate(100, 'USD', 'EUR', 0.9213, '2026-12-04', 'ECB')).toContain('1 USD = 0.9213 EUR. 100.00 USD = 92.13 EUR.');
    expect(formatRate(1, 'EUR', 'JPY', 163.4, '2026-12-04', 'ECB')).toContain('1 EUR = 163.40 JPY.');
  });
});

const json = (data: unknown, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => data }) as unknown as Response;

describe('Abruf (simuliert)', () => {
  it('Ortskandidaten und Treffer nach Länderzusatz', () => {
    expect(placeCandidates('Hamburg Germany').map((c) => c.name)).toEqual(['Hamburg Germany', 'Hamburg']);
    const r = [{ name: 'Hamburg', latitude: 1, longitude: 1, country: 'United States' }, { name: 'Hamburg', latitude: 53.55, longitude: 10, country: 'Germany' }];
    expect(pickPlace(r, ['germany'])?.latitude).toBe(53.55);
    expect(pickPlace(r, [])?.country).toBe('United States');
  });
  it('Wetter komplett: Geocoding, Vorhersage, nur Ortsname in den Adressen', async () => {
    const urls: string[] = [];
    const f = async (u: string) => {
      urls.push(u);
      if (u.includes('geocoding')) return u.includes('Hamburg%20Germany') ? json({}) : json({ results: [{ name: 'Hamburg', latitude: 53.55, longitude: 10, country: 'Germany', admin1: 'Hamburg' }] });
      return json({ daily: { time: ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'], weather_code: [3, 3, 3, 3, 71], temperature_2m_max: [4, 4, 4, 4, 1.4], temperature_2m_min: [1, 1, 1, 1, -2.2], precipitation_probability_max: [0, 0, 0, 0, 70], wind_speed_10m_max: [10, 10, 10, 10, 22] } });
    };
    const ctx = await resolveLive({ kind: 'weather', place: 'Hamburg Germany', days: [4], asked: 'Thursday' }, true, f);
    expect(ctx).toContain('Hamburg, Germany'); expect(ctx).toContain('Thursday 10 Dec: light snow, -2 to 1 °C, 70 %');
    expect(urls.every((u) => /^https:\/\/(geocoding-api|api)\.open-meteo\.com\//.test(u))).toBe(true);
    expect(urls.some((u) => /thursday|how will/i.test(decodeURIComponent(u)))).toBe(false);
  });
  it('Ort nicht gefunden, Dienst down, Schalter aus, kein Ort, keine Währung', async () => {
    expect(await resolveLive({ kind: 'weather', place: 'Zzzz', days: [0], asked: '' }, true, async () => json({ results: [] }))).toContain('nothing was found');
    expect(await resolveLive({ kind: 'weather', place: 'Oslo', days: [0], asked: '' }, true, async () => { throw new Error('offline'); })).toContain('did not answer');
    expect(await resolveLive({ kind: 'weather', place: 'Oslo', days: [0], asked: '' }, false, async () => { throw new Error('nie aufgerufen'); })).toBe(LIVE_OFF);
    expect(await resolveLive({ kind: 'weather', place: null, days: [0], asked: '' }, true)).toContain('did not say where');
    expect(await resolveLive({ kind: 'rate', from: 'EUR', to: null, amount: 1 }, true)).toContain('which currency');
    expect(await resolveLive({ kind: 'unsupported' }, true)).toContain('cannot look up');
  });
  it('Kurs: v1, Rückfall auf v2 (z. B. AED), kein Paar', async () => {
    expect((await fetchRate('USD', 'EUR', async () => json({ date: '2026-12-04', rates: { EUR: 0.92 } })))?.rate).toBe(0.92);
    const f = async (u: string) => (u.includes('/v1/') ? json({ message: 'not found' }, false) : json([{ date: '2026-12-04', base: 'USD', quote: 'AED', rate: 3.6725 }]));
    const r = await fetchRate('USD', 'AED', f); expect(r?.rate).toBe(3.6725); expect(r?.source).toContain('central bank');
    expect(await fetchRate('USD', 'XXX', async (u) => (u.includes('/v1/') ? json({}, false) : json([])))).toBeNull();
    expect(await fetchRate('USD', 'USD', async () => { throw new Error('x'); })).toMatchObject({ rate: 1 });
    expect(await resolveLive({ kind: 'rate', from: 'USD', to: 'EUR', amount: 100 }, true, async () => json({ date: '2026-12-04', rates: { EUR: 0.9 } }))).toContain('100.00 USD = 90.00 EUR');
  });
  it('Geocoding gibt bei Fehlern null zurück statt zu raten', async () => {
    expect(await geocode('Nowhere', async () => json({ results: [] }))).toBeNull();
  });
});

describe('Persona', () => {
  it('kennt ihre Grenzen und nimmt den Live-Block mit, bleibt unter dem Limit', () => {
    expect(PERSONA).toContain('cannot browse the internet');
    const m = buildMessages([], 'weather?', 12, 'M'.repeat(5000), false, 'Context: x\n\nLive data: ' + 'y'.repeat(400));
    expect(m[0].content).toContain('Live data: yyyy'); expect(m[0].content.length).toBeLessThanOrEqual(3900);
    expect(buildMessages([], 'hi')[0].content.length).toBeLessThanOrEqual(3900);
  });
});

describe('Diagnose und Ausfallsicherheit', () => {
  it('weiter mit dem nächsten Ortsnamen, wenn der erste Abruf scheitert', async () => {
    let n = 0;
    const f = async (u: string) => { n++; if (u.includes('Hamburg%20Germany')) throw new Error('HTTP 400'); return json({ results: [{ name: 'Hamburg', latitude: 53.5, longitude: 10, country: 'Germany' }] }); };
    expect((await geocode('Hamburg Germany', f))?.name).toBe('Hamburg'); expect(n).toBe(2);
    await expect(geocode('Hamburg', async () => { throw new Error('offline'); })).rejects.toThrow();
  });
  it('Diagnose nennt den scheiternden Schritt', async () => {
    const { diagnoseLive } = await import('../src/platform/live');
    const bad = await diagnoseLive(async (u) => { if (u.includes('geocoding')) throw new TypeError('Load failed'); return json({ date: 'd', rates: { EUR: 0.9 } }); });
    expect(bad).toContain('Weather: failed at place search: Load failed'); expect(bad).toContain('Exchange rate: works');
    const good = await diagnoseLive(async (u) => (u.includes('geocoding') ? json({ results: [{ name: 'Hamburg', latitude: 1, longitude: 1 }] }) : u.includes('open-meteo') ? json({ daily: { time: ['2026-12-06'], weather_code: [3], temperature_2m_max: [1], temperature_2m_min: [0] } }) : json({ date: 'd', rates: { EUR: 0.9 } })));
    expect(good).toMatch(/^Stufe \w+: Weather: works\. Exchange rate: works\.$/);
  });
});

import { liveFixedReply, withLiveData, NEEDS_PLACE, LIVE_FAILED, NOT_FOUND, UNSUPPORTED_LIVE, NO_PAIR, NEEDS_CURRENCY } from '../src/core/live';
describe('Feste Antworten und Datenblock an der Frage', () => {
  it('feste Sätze für alle Fälle ohne Daten, keine für echte Daten', () => {
    for (const c of [LIVE_OFF, NEEDS_PLACE, NEEDS_CURRENCY, LIVE_FAILED, NO_PAIR, UNSUPPORTED_LIVE, NOT_FOUND('Zzzz')]) expect(liveFixedReply(c)).toMatch(/^\[mood:(neutral|thinking)\] /);
    expect(liveFixedReply('Live data (weather forecast for X, from Open-Meteo): ...')).toBeNull();
    expect(liveFixedReply('')).toBeNull();
  });
  it('Datenblock steht in der letzten Nachricht und überlebt die Längenbegrenzung', () => {
    const block = 'Live data (weather forecast for Hamburg, Germany, from Open-Meteo): ' + 'x'.repeat(480);
    const msgs = buildMessages([{ role: 'assistant', content: 'old' }], withLiveData('weather in Hamburg? ' + 'q'.repeat(900), block), 12, '', false, '');
    const last = msgs[msgs.length - 1].content;
    expect(last).toContain('Live data (weather forecast for Hamburg'); expect(last.endsWith(']')).toBe(true); expect(last.length).toBeLessThan(4000);
  });
  it('Persona verbietet erfundene Erinnerungen', () => { expect(PERSONA).toContain('never claim to remember'); });
});

describe('Anschlussfragen', () => {
  const memo = (place: string | null) => ({ place, days: [0, 1], at: SUN.getTime() - 60_000 });
  it('„Und am Donnerstag?“ nutzt den Ort der letzten Wetterfrage', () => {
    expect(detectLive('And on Thursday?', SUN, memo('Hamburg'))).toMatchObject({ kind: 'weather', place: 'Hamburg', days: [4] });
    expect(detectLive('what about tomorrow?', SUN, memo('Oslo'))).toMatchObject({ place: 'Oslo', days: [1] });
    expect(detectLive('und am Samstag?', SUN, memo('Berlin'))).toMatchObject({ place: 'Berlin', days: [6] });
  });
  it('„Und in Berlin?“ nimmt die Tage der letzten Frage', () => {
    expect(detectLive('And in Berlin?', SUN, { place: 'Hamburg', days: [4], at: SUN.getTime() })).toMatchObject({ place: 'Berlin', days: [4] });
  });
  it('Antwort auf „Welche Stadt?“', () => {
    expect(detectLive('Hamburg', SUN, memo(null))).toMatchObject({ kind: 'weather', place: 'Hamburg', days: [0, 1] });
    expect(detectLive('kuala lumpur', SUN, memo(null))).toMatchObject({ place: 'kuala lumpur' });
  });
  it('kein Fehlalarm: ohne Memo, zu alt, normale Sätze', () => {
    expect(detectLive('And on Thursday?', SUN)).toBeNull();
    expect(detectLive('And on Thursday?', SUN, { place: 'Hamburg', days: [0], at: SUN.getTime() - 20 * 60_000 })).toBeNull();
    expect(detectLive('On Thursday I have a dentist appointment.', SUN, memo('Hamburg'))).toBeNull();
    expect(detectLive('Hamburg is lovely, I think', SUN, memo(null))).toBeNull();
    expect(detectLive('thanks, that helps a lot', SUN, memo('Hamburg'))).toBeNull();
  });
});

describe('Lockere Erkennung mit Ortssuche (Deutsch, klein geschrieben, ohne Präposition)', () => {
  const memo = { place: 'Hamburg', days: [4], at: SUN.getTime() - 30_000 };
  it('„gleicher tag berlin“ und „kannst du im internet für berlin checken?“', () => {
    expect(detectLive('gleicher tag berlin', SUN, memo)).toMatchObject({ kind: 'weather', place: null, days: [4], candidates: ['berlin'], strict: false });
    const k = detectLive('kannst du im internet für berlin checken?', SUN, memo); expect(k).toMatchObject({ kind: 'weather', days: [4] }); expect(JSON.stringify(k)).toContain('berlin');
    expect(detectLive('berlin', SUN, memo)).toMatchObject({ candidates: ['berlin'] });
    expect(detectLive('und kuala lumpur?', SUN, memo)).toMatchObject({ candidates: expect.arrayContaining(['kuala lumpur']) });
  });
  it('strenge Wetterfrage ohne Präposition liefert Kandidaten', () => {
    expect(detectLive('wetter hamburg donnerstag', SUN)).toMatchObject({ kind: 'weather', place: null, candidates: ['hamburg'], strict: true, days: [4] });
  });
  it('kein Fehlalarm bei normalen Sätzen nach einer Wetterfrage', () => {
    expect(detectLive('On Thursday I have a dentist appointment.', SUN, memo)).toBeNull();
    expect(detectLive('I love paris in spring, honestly the best', SUN, memo)).toBeNull();
  });
  it('Auflösen: nur größere Orte, sonst normaler Chat statt Antwort', async () => {
    const { resolveLiveFull } = await import('../src/platform/live');
    const f = async (u: string) => {
      if (u.includes('geocoding')) return json({ results: u.includes('name=berlin') ? [{ name: 'Berlin', latitude: 52.5, longitude: 13.4, country: 'Germany', population: 3600000 }] : [{ name: 'Tiny', latitude: 1, longitude: 1, population: 900 }] });
      return json({ daily: { time: ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'], weather_code: [3, 3, 3, 3, 71], temperature_2m_max: [4, 4, 4, 4, 1], temperature_2m_min: [1, 1, 1, 1, -2], precipitation_probability_max: [0, 0, 0, 0, 70], wind_speed_10m_max: [5, 5, 5, 5, 20] } });
    };
    const ok = await resolveLiveFull({ kind: 'weather', place: null, days: [4], asked: '', candidates: ['berlin'], strict: false }, true, f);
    expect(ok.place).toBe('Berlin'); expect(ok.ctx).toContain('Thursday 10 Dec: light snow');
    const no = await resolveLiveFull({ kind: 'weather', place: null, days: [4], asked: '', candidates: ['have'], strict: false }, true, f);
    expect(no).toEqual({ ctx: '', place: null });
    const strictNo = await resolveLiveFull({ kind: 'weather', place: null, days: [0], asked: '', candidates: ['have'], strict: true }, true, f);
    expect(strictNo.ctx).toContain('did not say where');
    expect((await resolveLiveFull({ kind: 'weather', place: null, days: [4], asked: '', candidates: ['berlin'], strict: false }, false, f)).ctx).toBe(''); // Schalter aus: normaler Chat
  });
});

describe('Version', () => { it('wird angezeigt', async () => { const { APP_VERSION } = await import('../src/version'); expect(APP_VERSION).toBe('8'); }); });
describe('Groß-/Kleinschreibung egal', () => {
  const memo = { place: 'Hamburg', days: [4], at: SUN.getTime() - 30_000 };
  it('automatisch großgeschriebene Eingaben werden genauso erkannt', () => {
    for (const t of ['Gleicher Tag Berlin', 'gleicher tag berlin', 'Kannst du im Internet für Berlin checken?', 'kannst du im internet für berlin checken?', 'Und München?', 'und münchen?']) {
      const r = detectLive(t, SUN, memo); expect(r?.kind, t).toBe('weather'); expect(r && 'days' in r ? r.days : null, t).toEqual([4]);
    }
  });
});

import { parseLookupTag, dropRefusals, hasLookupTag, stripLookupTags, LOOKUP_TOOL } from '../src/core/live';
describe('Stufe 5g: Notiz des Modells', () => {
  it('Wetter-Notiz in verschiedenen Schreibweisen', () => {
    expect(parseLookupTag('[lookup: weather | Berlin | thursday]', SUN)).toMatchObject({ kind: 'weather', place: 'Berlin', days: [4] });
    expect(parseLookupTag('[mood:thinking] [Lookup: Weather | "Kuala Lumpur" | tomorrow]', SUN)).toMatchObject({ place: 'Kuala Lumpur', days: [1] });
    expect(parseLookupTag('[lookup: weather | Oslo]', SUN)).toMatchObject({ place: 'Oslo', days: [0, 1] });
    expect(parseLookupTag('[lookup: weather | Oslo | weekend]', SUN)).toMatchObject({ days: [6, 7] });
    expect(parseLookupTag('[lookup: weather | unknown | today]', SUN)).toMatchObject({ place: null, days: [0] });
  });
  it('Kurs-Notiz', () => {
    expect(parseLookupTag('[lookup: rate | 100 USD to EUR]', SUN)).toEqual({ kind: 'rate', from: 'USD', to: 'EUR', amount: 100 });
    expect(parseLookupTag('[lookup: rate | 2,5 MYR | AED]', SUN)).toEqual({ kind: 'rate', from: 'MYR', to: 'AED', amount: 2.5 });
    expect(parseLookupTag('[lookup: rate | USD]', SUN)).toMatchObject({ from: 'USD', to: 'EUR' });
    expect(parseLookupTag('[lookup: rate | ???]', SUN)).toMatchObject({ from: null, to: null });
  });
  it('Unbrauchbares und Tag-Erkennung', () => {
    expect(parseLookupTag('Sure, it will be sunny!', SUN)).toBeNull();
    expect(parseLookupTag('[lookup: horoscope | leo]', SUN)).toBeNull();
    expect(hasLookupTag('[lookup: weather | x | y]')).toBe(true); expect(hasLookupTag('just chatting')).toBe(false);
    expect(stripLookupTags('Hi [lookup: weather | a | b] there')).toBe('Hi  there');
    expect(LOOKUP_TOOL.length).toBeLessThan(800);
  });
  it('alte Absagen verschwinden samt Frage aus dem Verlauf', () => {
    const h = [
      { role: 'user', content: 'weather in hamburg?' }, { role: 'assistant', content: "I'm not connected to the internet, so I can't check the weather." },
      { role: 'user', content: 'I like anime' }, { role: 'assistant', content: 'Ha, me too! Which one?' },
      { role: 'user', content: 'can you check berlin?' }, { role: 'assistant', content: 'No access to the internet, sorry.' },
    ];
    expect(dropRefusals(h).map((m) => m.content)).toEqual(['I like anime', 'Ha, me too! Which one?']);
    expect(dropRefusals([{ role: 'assistant', content: 'I cannot stop laughing, that was hilarious' }]).length).toBe(1);
  });
});
