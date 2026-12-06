import type { ChatMessage } from './payload';

export interface Fact { id: string; text: string; status: 'pending' | 'confirmed'; createdAt: number }
export interface Summary { text: string; updatedAt: number }
export interface MemoryData { v: 1; messages: ChatMessage[]; summary: Summary | null; facts: Fact[]; unsummarized: number }

export const MEM = { maxMessages: 400, consolidateEvery: 20, factsChars: 1800, summaryChars: 1100, factChars: 160, maxFacts: 200, maxPending: 10, msgChars: 4000 };

export const emptyMemory = (): MemoryData => ({ v: 1, messages: [], summary: null, facts: [], unsummarized: 0 });

export function addExchange(m: MemoryData, user: string, assistant: string): MemoryData {
  const messages: ChatMessage[] = [...m.messages, { role: 'user', content: user.slice(0, MEM.msgChars) }, { role: 'assistant', content: assistant.slice(0, MEM.msgChars) }];
  return { ...m, messages: messages.slice(-MEM.maxMessages), unsummarized: m.unsummarized + 2 };
}

export const recentHistory = (m: MemoryData, n = 12): ChatMessage[] => m.messages.slice(-n);
export const needsConsolidation = (m: MemoryData): boolean => m.unsummarized >= MEM.consolidateEvery;

export function normalizeFact(raw: string): string {
  return raw.replace(/^[\s\-•*"“]+|["”\s]+$/g, '').replace(/\s+/g, ' ').slice(0, MEM.factChars).trim();
}
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim();

export function isDuplicateFact(facts: Fact[], text: string): boolean {
  const k = key(text);
  if (!k) return true;
  return facts.some((f) => { const o = key(f.text); return o === k || o.includes(k) || k.includes(o); });
}

/** Liest die Modellausgabe "SUMMARY: … FACT: … FACT: …". */
export function parseMemoryOutput(text: string): { summary: string; facts: string[] } {
  const s = text.replace(/\s+/g, ' ').trim();
  const parts = s.split(/\bFACTS?:/i);
  const head = (parts.shift() ?? '').replace(/^.*?\bSUMMARY:\s*/i, '').trim();
  const facts = parts.map(normalizeFact).filter((f) => f.length >= 4 && !/^(none|n\/a|no new facts)\.?$/i.test(f));
  return { summary: head.slice(0, MEM.summaryChars), facts };
}

const MEMORY_SYSTEM = `You maintain private memory notes for a companion called Mika. Be factual and brief.
Output exactly: "SUMMARY: <one short paragraph, at most 80 words, of what has been discussed so far>" then up to 3 lines "FACT: <short durable fact about the user, such as a preference, name, plan or habit>".
Only include facts the user clearly stated. Skip small talk. Do not repeat known facts. If there is no new fact, write "FACT: none".`;

export function consolidationMessages(m: MemoryData, id = 'x'): ChatMessage[] {
  void id;
  const recent = m.messages.slice(-Math.min(m.unsummarized, 24));
  const convo = recent.map((x) => `${x.role === 'user' ? 'User' : 'Mika'}: ${x.content.replace(/^\[mood:[a-z]+\]\s*/i, '').slice(0, 260)}`).join('\n');
  const known = m.facts.slice(-20).map((f) => '- ' + f.text).join('\n') || '(none)';
  let content = `Previous summary: ${m.summary?.text ?? '(none)'}\n\nKnown facts:\n${known}\n\nNew conversation:\n${convo}`;
  if (content.length > 3800) content = content.slice(0, 3800);
  return [{ role: 'system', content: MEMORY_SYSTEM }, { role: 'user', content }];
}

export function applyConsolidation(m: MemoryData, output: string, now: number, newId: () => string): MemoryData {
  const p = parseMemoryOutput(output);
  if (!p.summary && !p.facts.length) return m;
  const facts = [...m.facts];
  let pending = facts.filter((f) => f.status === 'pending').length;
  for (const t of p.facts) {
    if (pending >= MEM.maxPending || facts.length >= MEM.maxFacts) break;
    if (isDuplicateFact(facts, t)) continue;
    facts.push({ id: newId(), text: t, status: 'pending', createdAt: now });
    pending++;
  }
  return { ...m, facts, summary: p.summary ? { text: p.summary, updatedAt: now } : m.summary, unsummarized: 0 };
}

/** Text für den Systemprompt: bestätigte Fakten und Zusammenfassung, mit festem Budget. */
export function memoryBlock(m: MemoryData): string {
  const lines: string[] = [];
  let used = 0;
  for (const f of [...m.facts].reverse()) {
    if (f.status !== 'confirmed') continue;
    const line = '- ' + f.text;
    if (used + line.length > MEM.factsChars) break;
    lines.push(line); used += line.length + 1;
  }
  const parts: string[] = [];
  if (lines.length) parts.push('Things the user told you and confirmed:\n' + lines.join('\n'));
  if (m.summary?.text) parts.push('Summary of earlier conversations: ' + m.summary.text.slice(0, MEM.summaryChars));
  if (!parts.length) return '';
  return parts.join('\n\n') + '\nUse this naturally and sparingly. Never list it back. Never invent memories.';
}

export const confirmFact = (m: MemoryData, id: string): MemoryData => ({ ...m, facts: m.facts.map((f) => (f.id === id ? { ...f, status: 'confirmed' } : f)) });
export const removeFact = (m: MemoryData, id: string): MemoryData => ({ ...m, facts: m.facts.filter((f) => f.id !== id) });
export const clearSummary = (m: MemoryData): MemoryData => ({ ...m, summary: null });
export const clearMessages = (m: MemoryData): MemoryData => ({ ...m, messages: [], unsummarized: 0 });
export const pendingCount = (m: MemoryData): number => m.facts.filter((f) => f.status === 'pending').length;

export const exportJson = (m: MemoryData): string => JSON.stringify(m, null, 1);

export function importJson(text: string): MemoryData | null {
  if (text.length > 2_000_000) return null;
  let d: unknown;
  try { d = JSON.parse(text); } catch { return null; }
  const o = d as Partial<MemoryData> | null;
  if (!o || o.v !== 1 || !Array.isArray(o.messages) || !Array.isArray(o.facts)) return null;
  const messages = o.messages.filter((x) => x && (x.role === 'user' || x.role === 'assistant') && typeof x.content === 'string').slice(-MEM.maxMessages).map((x) => ({ role: x.role, content: x.content.slice(0, MEM.msgChars) }));
  const facts: Fact[] = [];
  for (const f of o.facts.slice(0, MEM.maxFacts)) {
    if (!f || typeof f.text !== 'string') continue;
    const t = normalizeFact(f.text);
    if (t) facts.push({ id: typeof f.id === 'string' ? f.id.slice(0, 40) : 'i' + facts.length, text: t, status: f.status === 'confirmed' ? 'confirmed' : 'pending', createdAt: Number(f.createdAt) || 0 });
  }
  const s = o.summary && typeof o.summary.text === 'string' ? { text: o.summary.text.slice(0, MEM.summaryChars), updatedAt: Number(o.summary.updatedAt) || 0 } : null;
  return { v: 1, messages, summary: s, facts, unsummarized: Math.max(0, Math.min(Number(o.unsummarized) || 0, MEM.maxMessages)) };
}

const NEW_TOPICS = 'Treat every topic as new to you. Never say or imply that you talked about something before, that you know their favourite teams, players, shows or hobbies, or that they told you something, unless it is written in these notes or shown in the chat messages.';

/** Gedächtnis-Text für den Systemprompt mit ausdrücklichem Leerzustand, damit Mika keine Erinnerungen erfindet. */
export function memoryContext(m: MemoryData, enabled: boolean): string {
  if (!enabled) return 'Memory notes: memory is switched off, so you know nothing about the user from earlier. ' + NEW_TOPICS;
  const block = memoryBlock(m);
  if (!block) return 'Memory notes: nothing saved yet (no stored facts, no summary). You know nothing about the user from earlier. ' + NEW_TOPICS;
  return block + '\nOnly what is written above counts as memory. For any other topic, treat it as new. ' + NEW_TOPICS.split('. ')[1];
}
