/** Lokales Mika-Wiki: eigene Notizen, strikt getrennt von den bestätigten Gedächtnis-Fakten. Bleibt auf dem Gerät. */
export interface WikiEntry { id: string; title: string; category: string; text: string; createdAt: number; updatedAt: number }
export const WIKI = { maxEntries: 300, titleChars: 80, categoryChars: 30, textChars: 4000, contextEntries: 3, contextChars: 1200 };

const clean = (s: unknown, n: number): string => String(s ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
export const normTitle = (t: string): string => t.toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim();

export function parseWikiList(raw: unknown): WikiEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: WikiEntry[] = [];
  for (const e of raw.slice(0, WIKI.maxEntries)) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>;
    const title = clean(o.title, WIKI.titleChars);
    if (!title) continue;
    out.push({ id: clean(o.id, 40) || 'w' + out.length, title, category: clean(o.category, WIKI.categoryChars) || 'Notes', text: clean(o.text, WIKI.textChars), createdAt: Number(o.createdAt) || 0, updatedAt: Number(o.updatedAt) || 0 });
  }
  return out;
}

export interface NoteInput { title: string; category?: string; text: string }
export type NoteStatus = 'added' | 'appended' | 'exists' | 'full' | 'empty';

/** Neue Notiz anlegen oder an eine gleichnamige anhängen (nie überschreiben). */
export function addNote(list: WikiEntry[], inp: NoteInput, now: number, newId: () => string): { list: WikiEntry[]; entry: WikiEntry | null; status: NoteStatus } {
  const title = clean(inp.title, WIKI.titleChars), text = clean(inp.text, WIKI.textChars), category = clean(inp.category, WIKI.categoryChars) || 'Notes';
  if (!title || !text) return { list, entry: null, status: 'empty' };
  const key = normTitle(title);
  const hit = list.find((e) => normTitle(e.title) === key);
  if (hit) {
    const lines = hit.text.split('\n').map((l) => l.trim().toLowerCase());
    if (text.split('\n').every((l) => lines.includes(l.trim().toLowerCase()))) return { list, entry: hit, status: 'exists' };
    const merged = (hit.text + '\n' + text).slice(0, WIKI.textChars);
    const entry = { ...hit, text: merged, updatedAt: now };
    return { list: list.map((e) => (e.id === hit.id ? entry : e)), entry, status: 'appended' };
  }
  if (list.length >= WIKI.maxEntries) return { list, entry: null, status: 'full' };
  const entry: WikiEntry = { id: newId(), title, category, text, createdAt: now, updatedAt: now };
  return { list: [entry, ...list], entry, status: 'added' };
}

export function saveEntry(list: WikiEntry[], e: WikiEntry, now: number): WikiEntry[] {
  const t = clean(e.title, WIKI.titleChars);
  if (!t) return list;
  const next: WikiEntry = { ...e, title: t, category: clean(e.category, WIKI.categoryChars) || 'Notes', text: clean(e.text, WIKI.textChars), updatedAt: now };
  return list.some((x) => x.id === e.id) ? list.map((x) => (x.id === e.id ? next : x)) : [next, ...list].slice(0, WIKI.maxEntries);
}
export const deleteEntry = (list: WikiEntry[], id: string): WikiEntry[] => list.filter((e) => e.id !== id);
export const categories = (list: WikiEntry[]): string[] => [...new Set(list.map((e) => e.category))].sort((a, b) => a.localeCompare(b));

/** Suche für die Oberfläche: alle Suchwörter müssen in Titel, Kategorie oder Text vorkommen. */
export function filterWiki(list: WikiEntry[], query: string): WikiEntry[] {
  const q = query.toLowerCase().split(/\s+/).filter(Boolean);
  const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  if (!q.length) return sorted;
  return sorted.filter((e) => { const h = `${e.title} ${e.category} ${e.text}`.toLowerCase(); return q.every((w) => h.includes(w)); });
}

const STOP = new Set('the a an and or but for with from that this what which who how are was were is it its you your my our me do does did can could would should will have has had not any some about into onto over under there here when where why than then them they their his her him she he we us i to of in on at by as be been am if so no yes please mika tell show give need want know think much many one das der die und oder aber für mit von dass was wie ist sind war ich du er sie es wir ihr mein meine mir mich dir auf bei zu im am aus nach noch auch nur mal bitte'.split(' '));
const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9äöüß]+/).filter((w) => w.length > 2 && !STOP.has(w));

/** Passende Notizen zur Nutzerfrage, bewertet nach Treffern in Titel (×3), Kategorie (×2) und Text. */
export function matchWiki(list: WikiEntry[], userText: string): WikiEntry[] {
  const q = [...new Set(words(userText))];
  if (!q.length || !list.length) return [];
  const scored = list.map((e) => {
    const tw = new Set(words(e.title)), cw = new Set(words(e.category)), xw = new Set(words(e.text));
    let s = 0;
    for (const w of q) { const stem = w.length > 4 ? w.slice(0, -1) : w; const hit = (set: Set<string>) => set.has(w) || [...set].some((x) => x.startsWith(stem) || stem.startsWith(x.slice(0, Math.max(4, x.length - 1)))); if (hit(tw)) s += 3; if (hit(cw)) s += 2; if (hit(xw)) s += 1; }
    return { e, s };
  }).filter((x) => x.s >= 3).sort((a, b) => b.s - a.s || b.e.updatedAt - a.e.updatedAt);
  return scored.slice(0, WIKI.contextEntries).map((x) => x.e);
}

/** Kontextblock mit den passenden Notizen; leer, wenn nichts passt. */
export function wikiContext(list: WikiEntry[], userText: string): string {
  const hits = matchWiki(list, userText);
  if (!hits.length) return '';
  let used = 0; const parts: string[] = [];
  for (const e of hits) {
    const body = e.text.slice(0, Math.max(120, Math.floor(WIKI.contextChars / hits.length) - e.title.length - 20));
    const line = `[${e.title} (${e.category})] ${body.replace(/\n/g, '; ')}`;
    if (used + line.length > WIKI.contextChars) break;
    parts.push(line); used += line.length;
  }
  return parts.length ? `Wiki notes (the user's own notes, use them if they help with this question, do not invent other notes): ${parts.join(' | ')}` : '';
}

/** Zusammenführen beim Import: bestehende Einträge bleiben, neue (nach Id) kommen dazu. */
export function mergeWiki(current: WikiEntry[], incoming: WikiEntry[]): WikiEntry[] {
  const ids = new Set(current.map((e) => e.id));
  return [...current, ...incoming.filter((e) => !ids.has(e.id))].slice(0, WIKI.maxEntries);
}

/** Backup: hängt das Wiki an den Gedächtnis-Export an (ein gemeinsamer, optional verschlüsselter Datei-Inhalt). */
export const exportWithWiki = (memJson: string, list: WikiEntry[]): string => JSON.stringify({ ...(JSON.parse(memJson) as object), wiki: list }, null, 1);
/** Liest das Wiki aus einer Export-Datei; ohne Wiki oder bei kaputten Daten leer. */
export function wikiFromExport(text: string): WikiEntry[] {
  try { return parseWikiList((JSON.parse(text) as { wiki?: unknown }).wiki); } catch { return []; }
}
