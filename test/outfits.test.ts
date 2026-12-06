import { describe, expect, it } from 'vitest';
import { wantedOutfit, pickOutfit, isPajamaTime, outfitHint } from '../src/core/outfits';
import { occasionsFor } from '../src/core/occasions';
import { buildGlb, parseGlb, shrinkGlb, type Resizer } from '../src/avatar/shrink';

const at = (iso: string) => new Date(iso);
describe('Outfit-Automatik', () => {
  it('Pyjama von 21:30 bis 06:00', () => {
    expect(isPajamaTime(at('2026-03-10T21:29:00'))).toBe(false);
    expect(isPajamaTime(at('2026-03-10T21:30:00'))).toBe(true);
    expect(isPajamaTime(at('2026-03-10T05:59:00'))).toBe(true);
    expect(isPajamaTime(at('2026-03-10T06:00:00'))).toBe(false);
  });
  it('Alltag am Tag, Pyjama in der Nacht', () => {
    expect(wantedOutfit('auto', at('2026-03-10T14:00:00'), [])).toBe('casual');
    expect(wantedOutfit('auto', at('2026-03-10T23:30:00'), [])).toBe('pajama');
  });
  it('festlich bei Anlass, nachts aber Pyjama', () => {
    const xmas = new Date(2026, 11, 24, 18, 0), occ = occasionsFor(xmas);
    expect(wantedOutfit('auto', xmas, occ)).toBe('festive');
    const late = new Date(2026, 11, 24, 23, 30);
    expect(wantedOutfit('auto', late, occasionsFor(late))).toBe('pajama');
    const early = new Date(2026, 11, 24, 6, 30);
    expect(wantedOutfit('auto', early, occasionsFor(early))).toBe('casual');
  });
  it('Geburtstag gilt als festlich', () => {
    const d = new Date(2026, 4, 17, 12, 0), occ = occasionsFor(d, { birthday: '05-17' });
    expect(wantedOutfit('auto', d, occ)).toBe('festive');
  });
  it('manuelle Wahl gewinnt', () => {
    expect(wantedOutfit('pajama', at('2026-03-10T12:00:00'), [])).toBe('pajama');
  });
  it('Rückfall: fehlender Platz gibt Casual, sonst das erste vorhandene, sonst null', () => {
    expect(pickOutfit('festive', ['casual', 'pajama'])).toBe('casual');
    expect(pickOutfit('pajama', ['casual', 'pajama'])).toBe('pajama');
    expect(pickOutfit('casual', ['festive'])).toBe('festive');
    expect(pickOutfit('casual', [])).toBeNull();
  });
  it('Hinweis nur für Pyjama und Festlich', () => {
    expect(outfitHint('casual')).toBe(''); expect(outfitHint(null)).toBe('');
    expect(outfitHint('pajama')).toContain('pyjamas');
  });
});

function makeGlb(images: number[]): ArrayBuffer {
  // Bilder als Byte-Folgen bekannter Länge, dazwischen eine Geometrie-Ansicht
  const parts = images.map((n, i) => new Uint8Array(n).fill(i + 1));
  const geom = new Uint8Array(10).fill(99);
  const all = [geom, ...parts]; const views: any[] = []; let off = 0; const chunks: Uint8Array[] = [];
  for (const c of all) { const pad = (c.length + 3) & ~3; const b = new Uint8Array(pad); b.set(c); views.push({ buffer: 0, byteOffset: off, byteLength: c.length }); chunks.push(b); off += pad; }
  const bin = new Uint8Array(off); let p = 0; for (const c of chunks) { bin.set(c, p); p += c.length; }
  const json = { asset: { version: '2.0' }, buffers: [{ byteLength: bin.length }], bufferViews: views, images: parts.map((_, i) => ({ bufferView: i + 1, mimeType: 'image/png' })), extensions: { VRMC_vrm: { x: 1 } } };
  return buildGlb(json, bin);
}

describe('Texturen verkleinern (GLB)', () => {
  it('GLB lässt sich bauen und wieder lesen', () => {
    const g = parseGlb(makeGlb([100, 50]))!;
    expect(g.json.images).toHaveLength(2); expect(g.bin.length % 4).toBe(0);
  });
  it('ersetzt große Bilder, behält Geometrie und Erweiterungen, Ausrichtung auf 4 Byte', async () => {
    const buf = makeGlb([4001, 7, 3000]);
    const resize: Resizer = async (bytes) => (bytes.length > 1000 ? { bytes: new Uint8Array(Math.floor(bytes.length / 4)).fill(bytes[0]), mime: 'image/jpeg' } : null);
    const r = (await shrinkGlb(buf, 1024, resize))!;
    expect(r.changed).toBe(2); expect(r.after).toBeLessThan(r.before);
    const g = parseGlb(r.data)!;
    expect(g.json.extensions.VRMC_vrm.x).toBe(1);
    expect(g.json.images[0].mimeType).toBe('image/jpeg'); expect(g.json.images[1].mimeType).toBe('image/png');
    for (const v of g.json.bufferViews) expect(v.byteOffset % 4).toBe(0);
    const geom = g.json.bufferViews[0]; expect(Array.from(g.bin.subarray(geom.byteOffset, geom.byteOffset + geom.byteLength))).toEqual(new Array(10).fill(99));
    const v1 = g.json.bufferViews[1]; expect(v1.byteLength).toBe(1000); expect(g.bin[v1.byteOffset]).toBe(1);
    const v2 = g.json.bufferViews[2]; expect(v2.byteLength).toBe(7); expect(g.bin[v2.byteOffset]).toBe(2);
    expect(g.json.buffers[0].byteLength).toBe(g.bin.length);
  });
  it('nichts zu tun, Fehler oder keine GLB liefern null (Original bleibt)', async () => {
    expect(await shrinkGlb(makeGlb([500]), 1024, async () => null)).toBeNull();
    expect(await shrinkGlb(makeGlb([500]), 1024, async () => { throw new Error('x'); })).toBeNull();
    expect(await shrinkGlb(new ArrayBuffer(64), 1024, async () => null)).toBeNull();
    expect(await shrinkGlb(makeGlb([500]), 1024, async (b) => ({ bytes: new Uint8Array(b.length + 5), mime: 'image/png' }))).toBeNull();
  });
});
