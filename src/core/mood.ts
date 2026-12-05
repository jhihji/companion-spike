export const MOODS = ['neutral', 'happy', 'warm', 'surprised', 'thinking', 'cheeky', 'laughing'] as const;
export type Mood = (typeof MOODS)[number];

/** Liest eine Stimmungsmarke wie "[mood:happy]" am Anfang eines Textes und entfernt sie. */
export function parseMoodTag(text: string): { mood: Mood | null; text: string } {
  const m = /^\s*\[\s*mood\s*:\s*([a-z]+)\s*\]\s*/i.exec(text);
  if (!m) return { mood: null, text };
  const name = m[1].toLowerCase() as Mood;
  return { mood: (MOODS as readonly string[]).includes(name) ? name : null, text: text.slice(m[0].length) };
}

/** Bereitet einen Satz für die Sprachausgabe auf: ohne Markup, Emojis und Handlungs-Sternchen. */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/\*[^*]{0,60}\*/g, ' ')
    .replace(/[*_`#>~]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\[mood:[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}
