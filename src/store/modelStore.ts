import { dbOp } from './db';
const KEY = 'model';
export const saveModel = (b: Blob) => dbOp('blobs', 'readwrite', (s) => s.put(b, KEY)).then(() => undefined);
export const loadModel = () => dbOp<Blob | undefined>('blobs', 'readonly', (s) => s.get(KEY));
export const deleteModel = () => dbOp('blobs', 'readwrite', (s) => s.delete(KEY)).then(() => undefined);
