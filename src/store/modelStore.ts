import { dbOp } from './db';
import { OUTFITS, type OutfitId } from '../core/outfits';
// Casual liegt unter dem alten Schlüssel `model`, damit vorhandene Installationen weiterlaufen.
const key = (o: OutfitId) => (o === 'casual' ? 'model' : `model:${o}`);
export const saveOutfit = (o: OutfitId, b: Blob) => dbOp('blobs', 'readwrite', (s) => s.put(b, key(o))).then(() => undefined);
export const loadOutfit = (o: OutfitId) => dbOp<Blob | undefined>('blobs', 'readonly', (s) => s.get(key(o)));
export const deleteOutfit = (o: OutfitId) => dbOp('blobs', 'readwrite', (s) => s.delete(key(o))).then(() => undefined);
export async function availableOutfits(): Promise<OutfitId[]> {
  const out: OutfitId[] = [];
  for (const o of OUTFITS) { try { if (await dbOp<Blob | undefined>('blobs', 'readonly', (s) => s.get(key(o)))) out.push(o); } catch { /* Platz leer */ } }
  return out;
}
export const saveModel = (b: Blob) => saveOutfit('casual', b);
export const loadModel = () => loadOutfit('casual');
export const deleteModel = async () => { for (const o of OUTFITS) await deleteOutfit(o); };
