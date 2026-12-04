export interface SseEvent { event: string; data: string }

/** Zerlegt einen SSE-Puffer in vollständige Ereignisse und liefert den Rest. */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  const events: SseEvent[] = [];
  const parts = buffer.split('\n\n');
  const rest = parts.pop() ?? '';
  for (const p of parts) {
    let event = 'message';
    const data: string[] = [];
    for (const line of p.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trim());
    }
    if (data.length) events.push({ event, data: data.join('\n') });
  }
  return { events, rest };
}
