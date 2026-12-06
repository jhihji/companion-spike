/**
 * Aktionen auf Zuruf (Stufe 6): Timer, Termine (.ics) und Wiki-Notizen.
 * Erkennung zweigleisig: klare Befehle per Regel (Deutsch und Englisch), freie Formulierungen über eine
 * Werkzeug-Notiz des Modells. Alles läuft lokal; nichts davon geht an einen Dienst.
 */
import { formatDuration, formatWhen, parseDuration, parseWhen } from './when';
import { parseLookupTag, type LiveIntent } from './live';

export type Action =
  | { kind: 'timer'; seconds: number; name: string }
  | { kind: 'timer-cancel'; name: string }
  | { kind: 'remind'; when: Date; hadTime: boolean; past: boolean; title: string }
  | { kind: 'note'; title: string; category: string; text: string }
  | { kind: 'wiki-open' }
  | { kind: 'need'; what: 'duration' | 'time'; title: string };

export interface ActionMemo { what: 'duration' | 'time'; title: string; at: number }
const MEMO_MS = 5 * 60 * 1000;

const trimEnd = (s: string): string => s.replace(/[\s.,;:!?]+$/g, '').replace(/\b(please|bitte)$/i, '').replace(/[\s.,;:!?]+$/g, '').trim();
const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

const WDAYS = 'sunday|sonntag|monday|montag|tuesday|dienstag|wednesday|mittwoch|thursday|donnerstag|friday|freitag|saturday|samstag|sonnabend';
const MONTHS_RE = 'january|januar|february|februar|march|märz|maerz|april|may|mai|june|juni|july|juli|august|september|october|oktober|november|december|dezember';
const UNITS = 'seconds?|secs?|sekunden?|sek|minutes?|mins?|minuten|hours?|hrs?|stunden?|std|days?|tagen?|tage|weeks?|wochen?';
const TEMPORAL: RegExp[] = [
  new RegExp(`\\b(?:in|nach|for|für|fuer)\\s+(?:\\d+(?:[.,]\\d+)?|an?|one|two|three|four|five|ten|fifteen|twenty|thirty|ein|eine|einen|zwei|drei|fünf|zehn|zwanzig|dreißig)\\s*(?:${UNITS}|[smh])\\b`, 'gi'),
  new RegExp(`\\b\\d+(?:[.,]\\d+)?\\s*(?:${UNITS}|[smh])\\b`, 'gi'),
  /\b(?:half an hour|halbe stunde|an hour|eine stunde|quarter of an hour|viertelstunde)\b/gi,
  /\b(?:at|um|gegen|around)\s+\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|uhr)?\b/gi,
  /\b\d{1,2}:\d{2}\s*(?:am|pm)?\b|\b\d{1,2}\s*(?:am|pm|uhr)\b/gi,
  new RegExp(`\\b(?:(?:on|am|next|nächsten?|naechsten?|this|diesen?)\\s+)?(?:${WDAYS})\\b`, 'gi'),
  /\b(?:the day after tomorrow|übermorgen|uebermorgen|tomorrow|morgen|today|heute|tonight|this evening|heute abend|noon|midnight|mittags?)\b/gi,
  /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\.\d{1,2}\.(?:\d{2,4})?(?!\d)|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g,
  new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\.?\\s*(?:of\\s+)?(?:${MONTHS_RE})|(?:${MONTHS_RE})\\s+\\d{1,2}(?:st|nd|rd|th)?)\\b`, 'gi'),
];

/** Zweck aus „remind me on friday at 6pm to call mom“ -> „call mom“. Zeit- und Dauerangaben werden zuvor entfernt. */
export function extractWhat(text: string, fallback = false): string {
  let t = ' ' + text.trim() + ' ';
  for (const re of TEMPORAL) t = t.replace(re, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  const m = /\b(?:to|about|that|an|daran,?\s*dass|dass|wegen|for|für|fuer|called|named)\s+(.{2,80})$/i.exec(t);
  let w = m ? m[1] : '';
  if (!w && fallback) {
    // Ohne „to/about/…“: Rest nach Entfernen der Auftrags-Floskeln („remind me tomorrow at 9: test“)
    const rest = t.replace(/\b(?:please|bitte|can you|could you|kannst du|set\s+(?:a|an|my)\s+(?:reminder|appointment|event)|(?:a|an|my)\s+(?:reminder|appointment|event)|remind\s+me|reminder|erinner\w*|erinnerung|add\s+(?:an?\s+)?(?:appointment|event)|termin|me|mir|mich)\b/gi, ' ').replace(/[:;,.!?]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (rest.length >= 2) w = rest;
  }
  w = w.replace(/^(?:the|a|an|die|den|das|der|dem)\s+(?=\S)/i, '');
  w = w.replace(/\b(?:in|on|at|um|am|for|für)\s*$/i, '');
  return trimEnd(w).slice(0, 80);
}

function titleFrom(text: string): string {
  const first = text.split(/[.!?\n]/)[0].trim().split(/\s+/).slice(0, 6).join(' ');
  return cap(trimEnd(first)).slice(0, 60) || 'Note';
}

const NOTE_RES: RegExp[] = [
  /\badd\s+(.+?)\s+to\s+(?:my|the)\s+([\p{L}][\p{L} -]{1,28}?)\s*(?:list|notes?|wiki)\b/iu,
  /\b(?:füge|fuege|setz\w*|pack\w*|schreib\w*)\s+(.+?)\s+(?:auf|zu)\s+(?:meine|die|meiner)\s+([\p{L}][\p{L} -]{0,28}?)liste\b/iu,
  /^(?:please\s+)?(?:note(?:\s+down)?|write\s+down|save\s+a\s+note|take\s+a\s+note|notier\w*|notiz|schreib\s+auf|schreibe\s+auf)\b(?:\s+(?:that|this|dass|das|mir))?\s*[:,-]?\s+(.{3,400})$/iu,
  /\b(?:put|save|store|add)\s+(.{3,300}?)\s+(?:in|into|to)\s+(?:my\s+)?(?:wiki|notes?)\b/iu,
];

function splitItems(s: string): string[] {
  return s.split(/\s*(?:,|;|\band\b|\bund\b)\s*/i).map((x) => trimEnd(x)).filter(Boolean).slice(0, 10);
}

export function detectAction(text: string, now: Date, memo?: ActionMemo | null): Action | null {
  const t = text.trim();
  if (!t || t.length > 500) return null;

  // Antwort auf eine Rückfrage („Wie lange?“ / „Wann?“)
  if (memo && now.getTime() - memo.at <= MEMO_MS && t.length <= 60) {
    if (memo.what === 'duration') { const s = parseDuration(t); if (s) return { kind: 'timer', seconds: s, name: memo.title }; }
    else { const w = parseWhen(t, now); if (w) return { kind: 'remind', when: w.date, hadTime: w.hadTime, past: w.past, title: memo.title || 'Reminder' }; }
  }

  if (/\b(?:cancel|stop|abort|clear|kill|stopp\w*|abbrech\w*|lösch\w*|loesch\w*|beende\w*)\b[^.?!]{0,25}\b(?:timer|stoppuhr|countdown)s?\b/i.test(t)) {
    const n = /\b(?:timer|stoppuhr|countdown)\s+(?:for|called|named|für|fuer)?\s*([\p{L}][\p{L} ]{1,30})$/iu.exec(t);
    const b = /\b(?:cancel|stop|abort|clear|kill|stopp\w*|abbrech\w*|lösch\w*|loesch\w*|beende\w*)\s+(?:(?:the|my|den|die|der|meinen|meine|dem)\s+)?([\p{L}][\p{L} ]{0,30}?)\s+(?:timer|stoppuhr|countdown)s?\b/iu.exec(t);
    const bn = b && !/^(?:all|alle|every|my|the|this|that|current|running|den|die|der|dem|meinen|meine|diesen|jeden|a|an|ein|einen)$/i.test(b[1].trim()) ? b[1].trim() : '';
    return { kind: 'timer-cancel', name: n ? trimEnd(n[1]) : bn };
  }
  if (/(?<![\p{L}])(?:open|show|display|zeig\w*|öffne|oeffne|list)(?![\p{L}])[^.?!]{0,30}(?<![\p{L}])(?:wiki|notes|notizen|notizbuch)(?![\p{L}])/iu.test(t)) return { kind: 'wiki-open' };

  // Timer
  if (/\b(?:timer|stoppuhr|countdown)\b/i.test(t)) {
    const s = parseDuration(t);
    const name = extractWhat(t);
    if (s) return { kind: 'timer', seconds: s, name };
    if (/\b(?:set|start|stell\w*|mach\w*|create|begin|run|starte|please|bitte|can you|could you|kannst|want|need|brauche)\b/i.test(t) || t.split(/\s+/).length <= 3) return { kind: 'need', what: 'duration', title: name };
    return null;
  }

  // Termin / Erinnerung (Kalender)
  const calendarAdd = /\b(?:add|put|schedule|create|enter|trag\w*|leg\w*)\b[^.?!]{0,60}\b(?:calendar|kalender)\b/i.test(t);
  if (calendarAdd && parseWhen(t, now)) {
    const w = parseWhen(t, now)!;
    return { kind: 'remind', when: w.date, hadTime: w.hadTime, past: w.past, title: extractWhat(t.replace(/\b(?:in|to|into|auf|im|in meinen?)\s+(?:my\s+|the\s+|den\s+|meinen\s+)?(?:calendar|kalender)\b/gi, ' ')) || 'Event' };
  }
  if (/\b(?:remind me|reminder|erinner\w*\s+mich|erinnerung|set an? (?:appointment|event))\b/i.test(t)) {
    const w = parseWhen(t, now);
    const title = extractWhat(t, true) || 'Reminder';
    return w ? { kind: 'remind', when: w.date, hadTime: w.hadTime, past: w.past, title } : { kind: 'need', what: 'time', title: extractWhat(t, true) };
  }

  // Wiki-Notiz
  for (let i = 0; i < NOTE_RES.length; i++) {
    const m = NOTE_RES[i].exec(t);
    if (!m) continue;
    if (i <= 1) {
      const items = splitItems(m[1]);
      const list = trimEnd(m[2]);
      if (!items.length || !list) continue;
      return { kind: 'note', title: cap(list) + ' list', category: 'Lists', text: items.map((x) => '- ' + x).join('\n') };
    }
    const body = trimEnd(m[1]);
    if (body.length < 3) continue;
    return { kind: 'note', title: titleFrom(body), category: 'Notes', text: cap(body) };
  }
  return null;
}

// ---- Notiz des Modells: [timer: 10 min | pasta], [remind: friday 18:00 | call mom], [note: Title | Category | Text]

export const hasToolTag = (raw: string): boolean => /\[(?:lookup|timer|remind|note)\s*:/i.test(raw);
export const stripToolTags = (raw: string): string => raw.replace(/\[(?:lookup|timer|remind|note)\s*:[^\]]*\]?/gi, '').trim();

export type ToolCall = { type: 'lookup'; intent: LiveIntent } | { type: 'action'; action: Action };

export function parseToolTag(raw: string, now: Date): ToolCall | null {
  const m = /\[(lookup|timer|remind|note)\s*:\s*([^\]]*)\]/i.exec(raw);
  if (!m) return null;
  const kind = m[1].toLowerCase();
  if (kind === 'lookup') { const i = parseLookupTag(raw, now); return i ? { type: 'lookup', intent: i } : null; }
  const parts = m[2].split('|').map((x) => x.replace(/["`]/g, '').trim());
  if (kind === 'timer') {
    const s = parseDuration(parts[0] ?? '');
    return { type: 'action', action: s ? { kind: 'timer', seconds: s, name: (parts[1] ?? '').slice(0, 40) } : { kind: 'need', what: 'duration', title: parts[1] ?? '' } };
  }
  if (kind === 'remind') {
    const w = parseWhen(parts[0] ?? '', now);
    const title = (parts[1] ?? '').slice(0, 80) || 'Reminder';
    return { type: 'action', action: w ? { kind: 'remind', when: w.date, hadTime: w.hadTime, past: w.past, title } : { kind: 'need', what: 'time', title: parts[1] ?? '' } };
  }
  // note
  const title = (parts[0] ?? '').slice(0, 80), category = (parts[1] ?? '').slice(0, 30), text = parts.slice(2).join(' | ').trim();
  if (!title) return null;
  return { type: 'action', action: { kind: 'note', title: cap(title), category: category || 'Notes', text: text || title } };
}

/** Werkzeug-Anweisung für das Modell. Live-Zeilen nur bei eingeschaltetem „Live data“. */
export function toolPrompt(liveOn: boolean): string {
  const lines = ['Tools: when the person asks for one of these, reply with ONLY the one tag line and nothing else.'];
  if (liveOn) lines.push('[lookup: weather | CITY | DAY] (DAY: today, tomorrow, a weekday or weekend) and [lookup: rate | AMOUNT FROM to TO] for current weather or exchange rates, only if no "Live data" is given.');
  lines.push('[timer: DURATION | NAME] e.g. [timer: 10 min | pasta]', '[remind: DAY TIME | WHAT] e.g. [remind: friday 18:00 | call mom] makes a calendar entry', '[note: TITLE | CATEGORY | TEXT] saves a note to the user\'s wiki when they ask to note something down',
    'Take details from the chat when they say "same", "that". If a detail is missing, ask for it instead. Never use a tool for anything else.');
  return lines.join('\n');
}

// ---- Feste Bestätigungen

export function describeNeed(a: Extract<Action, { kind: 'need' }>): string {
  return a.what === 'duration' ? '[mood:thinking] Sure. How long should the timer run?' : '[mood:thinking] Sure. When should I remind you, and about what?';
}
export const describeTimer = (seconds: number, name: string): string => `${formatDuration(seconds)}${name ? ' for ' + name : ''}`;
export const describeWhen = formatWhen;
