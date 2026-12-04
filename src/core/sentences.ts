/** Teilt gestreamten Text in Sätze, damit die Sprachausgabe nach dem ersten Satz starten kann. */
const ABBREV = /(?<![A-Za-zÄÖÜäöüß])(?:z\.\s?B|d\.\s?h|u\.\s?a|bzw|ca|vgl|usw|etc|Dr|Hr|Fr|Nr|Mr|Mrs|St|e\.\s?g|i\.\s?e)\.$/i;

export interface SplitResult { sentences: string[]; rest: string }

export function splitSentences(buffer: string, flush = false): SplitResult {
  const sentences: string[] = [];
  let start = 0;
  for (let i = 0; i < buffer.length; i++) {
    const c = buffer[i];
    if (c !== '.' && c !== '!' && c !== '?' && c !== '…' && c !== '\n') continue;
    // Satzende nur, wenn danach Leerraum/Zeilenumbruch folgt (oder Flush am Ende)
    const next = buffer[i + 1];
    const atEnd = next === undefined;
    if (c !== '\n') {
      if (!atEnd && !/\s/.test(next)) continue;
      if (atEnd && !flush) continue; // Ende des Puffers: evtl. kommt noch Text (z. B. "3.14")
    }
    const chunk = buffer.slice(start, i + 1);
    if (c === '.' && ABBREV.test(chunk.trim())) continue;
    if (c === '.' && /\d\.$/.test(chunk.trim()) && next === ' ' && /^\s*[a-zäöü0-9]/.test(buffer.slice(i + 1, i + 3))) continue;
    const t = chunk.trim();
    if (t) sentences.push(t);
    start = i + 1;
  }
  let rest = buffer.slice(start);
  if (flush) {
    const t = rest.trim();
    if (t) sentences.push(t);
    rest = '';
  }
  return { sentences, rest };
}
