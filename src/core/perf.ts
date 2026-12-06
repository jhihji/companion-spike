/** Misst die Bildzeiten der letzten Sekunden (für Diagnose und automatischen Sparmodus). */
export class FrameStats {
  private ms: number[] = [];
  constructor(private cap = 240) {}
  push(frameMs: number) { if (frameMs > 0 && frameMs < 2000) { this.ms.push(frameMs); if (this.ms.length > this.cap) this.ms.shift(); } }
  get count() { return this.ms.length; }
  summary(): { fps: number; p95: number; n: number } {
    const n = this.ms.length;
    if (!n) return { fps: 0, p95: 0, n: 0 };
    const avg = this.ms.reduce((a, b) => a + b, 0) / n;
    const sorted = [...this.ms].sort((a, b) => a - b);
    return { fps: Math.round(1000 / avg), p95: Math.round(sorted[Math.min(n - 1, Math.floor(n * 0.95))]), n };
  }
  reset() { this.ms = []; }
}
/** Sparmodus einschalten: genug Messwerte und im Schnitt unter 24 Bilder/s. */
export const needsLowMode = (s: { fps: number; n: number }, minFrames = 90, minFps = 24): boolean => s.n >= minFrames && s.fps < minFps;
