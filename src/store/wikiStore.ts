import { dbOp } from './db';
import { parseWikiList, type WikiEntry } from '../core/wiki';
const KEY = 'wiki';
export async function loadWiki(): Promise<WikiEntry[]> {
  try {
    const raw = await dbOp<string | undefined>('meta', 'readonly', (s) => s.get(KEY));
    return raw ? parseWikiList(JSON.parse(raw)) : [];
  } catch { return []; }
}
export const saveWiki = (l: WikiEntry[]) => dbOp('meta', 'readwrite', (s) => s.put(JSON.stringify(l), KEY)).then(() => undefined);
