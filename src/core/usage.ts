/** Schätzung des Cloudflare-Workers-AI-Verbrauchs auf diesem Gerät (Modell llama-3.1-8b-instruct-fp8-fast). */
export const FREE_NEURONS_PER_DAY = 10_000;
export const NEURONS_PER_M_IN = 4119;
export const NEURONS_PER_M_OUT = 34868;

export interface Usage { day: string; replies: number; inTok: number; outTok: number }
export const dayKey = (d: Date): string => d.toISOString().slice(0, 10); // UTC, wie das Tageslimit
export const estimateTokens = (chars: number): number => Math.ceil(Math.max(0, chars) / 3.6);
export const neurons = (u: Pick<Usage, 'inTok' | 'outTok'>): number => (u.inTok * NEURONS_PER_M_IN + u.outTok * NEURONS_PER_M_OUT) / 1_000_000;
export const emptyUsage = (d: Date): Usage => ({ day: dayKey(d), replies: 0, inTok: 0, outTok: 0 });

export function addUsage(u: Usage | null, now: Date, inChars: number, outChars: number, count = true): Usage {
  const cur = u && u.day === dayKey(now) ? u : emptyUsage(now);
  return { ...cur, replies: cur.replies + (count ? 1 : 0), inTok: cur.inTok + estimateTokens(inChars), outTok: cur.outTok + estimateTokens(outChars) };
}

export function usageText(u: Usage | null, now: Date): string {
  const cur = u && u.day === dayKey(now) ? u : emptyUsage(now);
  const n = neurons(cur);
  const pct = Math.min(999, Math.round((n / FREE_NEURONS_PER_DAY) * 100));
  const used = n < 10 ? n.toFixed(1) : String(Math.round(n));
  const warn = pct >= 80 ? ' Close to the free daily limit.' : '';
  return `Today on this device: ${cur.replies} requests, about ${used} of ${FREE_NEURONS_PER_DAY.toLocaleString('en-US')} free units (${pct} %). Rough estimate, resets at 00:00 UTC.${warn}`;
}

export function parseUsage(raw: string | null): Usage | null {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<Usage> | null;
    if (v && typeof v.day === 'string' && [v.replies, v.inTok, v.outTok].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return v as Usage;
  } catch { /* ungültig */ }
  return null;
}
