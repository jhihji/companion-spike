export interface FramingInput {
  /** Höchster Punkt des Modells inklusive Ohren (Meter). */
  topY: number;
  aspect: number;
  fovDeg: number;
  viewportH: number;
  /** Abstand von der Oberkante bis zum Scheitel (Pixel), enthält Notch und Kopfleiste. */
  topMarginPx: number;
  /** Sichtbare Höhe und Mindestbreite in Metern. */
  wantH?: number;
  wantW?: number;
}
export interface Framing { distance: number; targetY: number; visibleH: number }

/** Kamera so wählen, dass der Scheitel genau topMarginPx unter der Oberkante liegt und genug vom Körper sichtbar ist. */
export function computeFraming(i: FramingInput): Framing {
  const wantH = i.wantH ?? 1.55, wantW = i.wantW ?? 0.62;
  const t = Math.tan((i.fovDeg * Math.PI) / 360);
  const distance = Math.max(wantH / (2 * t), wantW / (2 * t * Math.max(0.2, i.aspect)));
  const visibleH = 2 * distance * t;
  const marginWorld = (Math.max(0, i.topMarginPx) / Math.max(1, i.viewportH)) * visibleH;
  return { distance, targetY: i.topY + marginWorld - visibleH / 2, visibleH };
}
