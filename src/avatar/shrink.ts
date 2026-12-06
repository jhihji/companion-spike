/** Verkleinert die Texturen einer GLB/VRM-Datei, ohne am Modell sonst etwas zu ändern. */
export type Resizer = (bytes: Uint8Array, mime: string, maxSize: number) => Promise<{ bytes: Uint8Array; mime: string } | null>;

interface Glb { json: any; bin: Uint8Array }
const MAGIC = 0x46546c67, JSON_T = 0x4e4f534a, BIN_T = 0x004e4942;

export function parseGlb(buf: ArrayBuffer): Glb | null {
  if (buf.byteLength < 20) return null;
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC || dv.getUint32(4, true) !== 2) return null;
  let off = 12, json: any = null, bin: Uint8Array | null = null;
  while (off + 8 <= buf.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true), start = off + 8;
    if (start + len > buf.byteLength) return null;
    if (type === JSON_T) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, start, len)));
    else if (type === BIN_T && !bin) bin = new Uint8Array(buf, start, len);
    off = start + len;
  }
  return json && bin ? { json, bin } : null;
}

const pad4 = (n: number) => (n + 3) & ~3;

export function buildGlb(json: unknown, bin: Uint8Array): ArrayBuffer {
  let js = new TextEncoder().encode(JSON.stringify(json));
  const jl = pad4(js.length), bl = pad4(bin.length);
  const out = new Uint8Array(12 + 8 + jl + 8 + bl), dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, JSON_T, true); out.fill(0x20, 20, 20 + jl); out.set(js, 20);
  const bo = 20 + jl; dv.setUint32(bo, bl, true); dv.setUint32(bo + 4, BIN_T, true); out.set(bin, bo + 8);
  return out.buffer;
}

/**
 * Ersetzt zu große Bilder durch verkleinerte. Liefert die neue Datei oder null, wenn nichts zu tun war oder etwas nicht passte
 * (dann bleibt das Original gültig).
 */
export async function shrinkGlb(buf: ArrayBuffer, maxSize: number, resize: Resizer): Promise<{ data: ArrayBuffer; changed: number; before: number; after: number } | null> {
  const g = parseGlb(buf); if (!g) return null;
  const images: any[] = g.json.images ?? [], views: any[] = g.json.bufferViews ?? [];
  if (!images.length || !views.length) return null;
  const replaced = new Map<number, { bytes: Uint8Array; mime: string }>();
  for (let i = 0; i < images.length; i++) {
    const im = images[i]; if (typeof im.bufferView !== 'number' || !views[im.bufferView]) continue;
    const v = views[im.bufferView]; const bytes = g.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const mime = im.mimeType ?? 'image/png';
    let r: Awaited<ReturnType<Resizer>> = null;
    try { r = await resize(bytes, mime, maxSize); } catch { r = null; }
    if (r && r.bytes.length < bytes.length) replaced.set(im.bufferView, r);
  }
  if (!replaced.size) return null;
  // Neue Binärdaten: unveränderte Ansichten kopieren, ersetzte austauschen; Ausrichtung auf 4 Byte
  const parts: Uint8Array[] = []; let off = 0;
  const order = views.map((_, i) => i).sort((a, b) => (views[a].byteOffset ?? 0) - (views[b].byteOffset ?? 0));
  const nv = views.map((v) => ({ ...v }));
  for (const i of order) {
    const v = views[i], r = replaced.get(i);
    const data = r ? r.bytes : g.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const padded = pad4(data.length), chunk = new Uint8Array(padded); chunk.set(data);
    nv[i].byteOffset = off; nv[i].byteLength = data.length; parts.push(chunk); off += padded;
  }
  const bin = new Uint8Array(off); let p = 0; for (const c of parts) { bin.set(c, p); p += c.length; }
  const json = { ...g.json, bufferViews: nv, images: images.map((im) => (typeof im.bufferView === 'number' && replaced.has(im.bufferView) ? { ...im, mimeType: replaced.get(im.bufferView)!.mime } : im)), buffers: [{ ...(g.json.buffers?.[0] ?? {}), byteLength: bin.length }] };
  const data = buildGlb(json, bin);
  return { data, changed: replaced.size, before: buf.byteLength, after: data.byteLength };
}

/** Browser-Verkleinerer: skaliert auf höchstens maxSize Pixel Kantenlänge; null, wenn das Bild schon klein genug ist. */
export const canvasResizer: Resizer = async (bytes, mime, maxSize) => {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
  try {
    const m = Math.max(bmp.width, bmp.height); if (m <= maxSize) return null;
    const k = maxSize / m, w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); if (!g) return null;
    g.drawImage(bmp, 0, 0, w, h);
    const outMime = mime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, outMime, 0.9));
    if (!blob) return null;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: outMime };
  } finally { bmp.close(); }
};

/** Verkleinert eine Modell-Datei, wenn sie sich verkleinern lässt; sonst bleibt sie unverändert. */
export async function shrinkModel(blob: Blob, maxSize = 1024): Promise<Blob> {
  try {
    const r = await shrinkGlb(await blob.arrayBuffer(), maxSize, canvasResizer);
    return r ? new Blob([r.data], { type: blob.type || 'model/gltf-binary' }) : blob;
  } catch { return blob; }
}
