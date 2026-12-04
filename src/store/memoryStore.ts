import { dbOp } from './db';
import { emptyMemory, importJson, exportJson, type MemoryData } from '../core/memory';
const KEY = 'memory';
export async function loadMemory(): Promise<MemoryData> {
  try {
    const raw = await dbOp<string | undefined>('meta', 'readonly', (s) => s.get(KEY));
    return (raw && importJson(raw)) || emptyMemory();
  } catch { return emptyMemory(); }
}
export const saveMemory = (m: MemoryData) => dbOp('meta', 'readwrite', (s) => s.put(exportJson(m), KEY)).then(() => undefined);
