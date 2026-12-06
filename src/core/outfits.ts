import type { Occasion } from './occasions';

export const OUTFITS = ['casual', 'pajama', 'festive'] as const;
export type OutfitId = (typeof OUTFITS)[number];
export type OutfitSetting = 'auto' | OutfitId;
export const OUTFIT_LABEL: Record<OutfitId, string> = { casual: 'Casual', pajama: 'Pajama', festive: 'Festive' };

/** Pyjama-Zeit in Minuten seit Mitternacht: 21:30 bis 06:00. */
export const PAJAMA_FROM = 21 * 60 + 30, PAJAMA_TO = 6 * 60;

export function isPajamaTime(d: Date): boolean { const m = d.getHours() * 60 + d.getMinutes(); return m >= PAJAMA_FROM || m < PAJAMA_TO; }
/** Ein Anlass mit Mütze, Party- oder Winterszene gilt als festlich. */
export function isFestive(occ: Occasion[]): boolean { return occ.some((o) => (o.hat && o.hat !== 'auto' && o.hat !== 'none') || o.scene === 'party' || o.scene === 'winter'); }

/** Gewünschtes Outfit (ohne Rücksicht auf vorhandene Dateien). Festlich bei Anlass bis 23 Uhr, danach Pyjama. */
export function wantedOutfit(setting: OutfitSetting, date: Date, occ: Occasion[]): OutfitId {
  if (setting !== 'auto') return setting;
  const h = date.getHours();
  if (isFestive(occ) && h >= 7 && h < 23) return 'festive';
  return isPajamaTime(date) ? 'pajama' : 'casual';
}

/** Rückfall: fehlt der Platz, gilt Casual, fehlt auch das, das erste vorhandene. null, wenn nichts da ist. */
export function pickOutfit(wanted: OutfitId, available: readonly OutfitId[]): OutfitId | null {
  if (available.includes(wanted)) return wanted;
  if (available.includes('casual')) return 'casual';
  return available[0] ?? null;
}

/** Hinweis für das Sprachmodell (ohne Aufforderung, es ständig zu erwähnen). */
export function outfitHint(o: OutfitId | null): string {
  return o === 'pajama' ? 'You are wearing cosy pyjamas.' : o === 'festive' ? 'You are dressed up festively.' : '';
}
