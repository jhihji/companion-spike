import { SCENE_FX, SCENE_GLOW, fxCount, sceneSvg, type SceneId } from '../avatar/scenes';

export type Effects = 'full' | 'light';
const VIEW_W = 400, VIEW_H = 800;

/**
 * Hintergrund hinter Mika. Die unscharfe SVG-Szene wird einmal in ein kleines Bild gerechnet (kein Filter und keine Animation im laufenden Betrieb).
 * Animiert werden nur wenige leichte Ebenen (Lampenflackern, einige Staub-/Konfetti-Teilchen) über Deckkraft und Verschiebung.
 */
export class Stage {
  private current: SceneId | null = null;
  private decorOn = false;
  private effects: Effects = 'full';
  private layer: HTMLElement | null = null;
  private glow: HTMLElement | null = null;
  private token = 0;
  constructor(private root: HTMLElement, private bg: HTMLElement, private fx: HTMLElement) {
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.placeGlow()).observe(root);
  }

  /** Rechnet die SVG-Szene in ein halbaufgelöstes Bild (die Unschärfe verdeckt den Verlust). */
  private async bake(s: SceneId, decor: boolean): Promise<HTMLElement> {
    const svg = sceneSvg(s, decor).replace('<svg ', '<svg width="400" height="800" ');
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    const img = new Image(); img.decoding = 'async'; img.src = url;
    try {
      await img.decode();
      const c = document.createElement('canvas'); c.width = 240; c.height = 480;
      const g = c.getContext('2d');
      if (!g) throw new Error('no 2d');
      g.drawImage(img, 0, 0, c.width, c.height);
      c.className = 'bg-img'; c.setAttribute('aria-hidden', 'true');
      return c;
    } catch { img.className = 'bg-img'; img.alt = ''; return img; }
  }

  async setScene(s: SceneId, decor = false) {
    if (s === this.current && decor === this.decorOn) return;
    const first = this.current === null;
    this.current = s; this.decorOn = decor; this.root.dataset.scene = s; this.root.dataset.decor = decor ? 'winter' : '';
    const my = ++this.token;
    const el = await this.bake(s, decor);
    if (my !== this.token) return; // inzwischen wurde eine andere Szene gewählt
    const next = document.createElement('div');
    next.className = 'bg-layer' + (first ? ' on' : '');
    next.append(el); this.bg.append(next);
    if (!first) requestAnimationFrame(() => requestAnimationFrame(() => next.classList.add('on')));
    const old = this.layer; this.layer = next;
    if (old) setTimeout(() => old.remove(), 1200);
    this.renderFx();
  }

  setEffects(e: Effects) { if (e !== this.effects) { this.effects = e; this.renderFx(); } }
  get mode(): Effects { return this.effects; }
  get scene() { return this.current; }
  get decor() { return this.decorOn; }

  /** Beim Verbergen der App Animationen anhalten (spart Akku). */
  setPaused(p: boolean) { this.root.classList.toggle('paused', p); }

  /** Lage der Lampenebene passend zum SVG-Ausschnitt (cover). */
  private placeGlow() {
    const g = this.glow, s = this.current; if (!g || !s) return;
    const d = SCENE_GLOW[s]; if (!d) return;
    const W = this.root.clientWidth, H = this.root.clientHeight; if (!W || !H) return;
    const k = Math.max(W / VIEW_W, H / VIEW_H);
    const x = d.cx * k + (W - VIEW_W * k) / 2, y = d.cy * k + (H - VIEW_H * k) / 2, r = d.r * k;
    g.style.cssText = `left:${x - r}px;top:${y - r}px;width:${2 * r}px;height:${2 * r}px;background:radial-gradient(closest-side,rgba(${d.color},.55),rgba(${d.color},0))`;
  }

  private renderFx() {
    const s = this.current; if (!s) return;
    this.fx.replaceChildren(); this.glow = null;
    const light = this.effects === 'light' || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const d = SCENE_GLOW[s];
    if (d) { const g = document.createElement('div'); g.className = 'glow' + (light ? ' still' : ''); this.fx.append(g); this.glow = g; this.placeGlow(); }
    const kind = SCENE_FX[s].kind, n = light ? 0 : fxCount(s, false);
    this.fx.dataset.kind = kind;
    if (kind === 'none' || !n) return;
    const cols = ['#ff4fa0', '#ffd54f', '#4fd8ff', '#b388ff'];
    for (let i = 0; i < n; i++) {
      const f = document.createElement('i'); const r = Math.random;
      const sz = kind === 'confetti' ? 5 + r() * 4 : 2 + r() * 2.5;
      f.style.cssText = `left:${r() * 100}%;width:${sz}px;height:${kind === 'confetti' ? sz * 1.6 : sz}px;animation-duration:${(kind === 'dust' ? 16 : 12) + r() * 9}s;animation-delay:${-r() * 20}s;--dx:${(r() - 0.5) * 80}px;opacity:${kind === 'dust' ? 0.15 + r() * 0.3 : 0.5 + r() * 0.4}` + (kind === 'confetti' ? `;background:${cols[i % cols.length]}` : '');
      this.fx.append(f);
    }
  }
}
