import type { Mood } from './mood';
import type { MemoryData } from './memory';

export type Daypart = 'morning' | 'day' | 'evening' | 'night';
export const daypart = (d: Date): Daypart => { const h = d.getHours(); return h >= 5 && h < 11 ? 'morning' : h >= 11 && h < 17 ? 'day' : h >= 17 && h < 22 ? 'evening' : 'night'; };

interface Line { mood: Mood; text: string }
const LINES: Record<Daypart, Line[]> = {
  morning: [
    { mood: 'warm', text: 'Good morning. I have been staring at the wall for hours, so this is a nice change.' },
    { mood: 'neutral', text: 'Morning. Coffee first, or are we doing this right away?' },
    { mood: 'cheeky', text: 'Up early, are we? I respect it. Mostly.' },
  ],
  day: [
    { mood: 'happy', text: 'Hey, you. Good timing, I was just getting bored.' },
    { mood: 'neutral', text: 'Afternoon. What are we getting into?' },
    { mood: 'cheeky', text: 'Back again? I was not waiting. Much.' },
  ],
  evening: [
    { mood: 'warm', text: 'Good evening. How was your day, really?' },
    { mood: 'neutral', text: 'Evening. Long day, or the good kind of tired?' },
    { mood: 'cheeky', text: 'Evening. Let me guess, you want to talk about something.' },
  ],
  night: [
    { mood: 'warm', text: 'Still up? I am not judging. Only a little.' },
    { mood: 'thinking', text: 'It is quite late. Is something keeping you awake?' },
    { mood: 'cheeky', text: 'Midnight thoughts? Honestly, those are the best ones.' },
  ],
};
const QUICK: Line[] = [
  { mood: 'cheeky', text: 'Back already? That was quick.' },
  { mood: 'happy', text: 'Oh, you came back. Good.' },
];
const FIRST: Line = { mood: 'warm', text: 'Hi, I am Mika. Nice to finally meet you. Tell me something about yourself.' };

export interface GreetingInput { now: Date; lastSeen: number | null; mem: MemoryData; rnd?: () => number }
export interface Greeting { mood: Mood; text: string }

const pick = <T,>(a: T[], rnd: () => number): T => a[Math.min(a.length - 1, Math.floor(rnd() * a.length))];

/** Kurze Begrüßung nach Tageszeit; gelegentlich mit Rückfrage zu einem bestätigten Fakt. */
export function greeting({ now, lastSeen, mem, rnd = Math.random }: GreetingInput): Greeting {
  const facts = mem.facts.filter((f) => f.status === 'confirmed');
  const brandNew = lastSeen === null && mem.messages.length === 0 && facts.length === 0;
  if (brandNew) return { ...FIRST };
  const quick = lastSeen !== null && now.getTime() - lastSeen < 20 * 60_000 && now.getTime() >= lastSeen;
  const base = quick ? pick(QUICK, rnd) : pick(LINES[daypart(now)], rnd);
  if (!quick && facts.length && rnd() < 0.5) {
    const f = pick(facts, rnd).text.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
    return { mood: base.mood === 'neutral' ? 'thinking' : base.mood, text: `${base.text} By the way, I remember this: ${f}. Is that still true?` };
  }
  return { ...base };
}

const ASKS = [
  'Random thought. I remember this: {f}. Is that still true?',
  'Hey, quick question. Earlier you told me: {f}. How is that going?',
  'I keep thinking about this: {f}. Tell me more?',
];
/** Spontane Rückfrage zu einem bestätigten Fakt (ohne Server); null, wenn es keinen gibt. */
export function proactiveLine(mem: MemoryData, rnd: () => number = Math.random): Greeting | null {
  const facts = mem.facts.filter((f) => f.status === 'confirmed');
  if (!facts.length) return null;
  const f = pick(facts, rnd).text.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  return { mood: 'thinking', text: pick(ASKS, rnd).replace('{f}', f) };
}
export interface ProactiveState { now: number; idleMs: number; lastAsk: number; asksToday: number; greetedAt: number; busy: boolean }
/** Wann Mika von sich aus nachfragen darf: nach 3 Minuten Ruhe, höchstens alle 25 Minuten und dreimal pro Tag, nicht direkt nach der Begrüßung. */
export function proactiveDue(s: ProactiveState): boolean {
  return !s.busy && s.idleMs >= 180_000 && s.now - s.lastAsk >= 25 * 60_000 && s.asksToday < 3 && s.now - s.greetedAt >= 120_000;
}
