import type { Scene } from '../core/occasions';

export type SceneId = Exclude<Scene, 'auto'>;
export const SCENES: SceneId[] = ['dawn', 'day', 'sunset', 'night', 'cozy', 'winter', 'party'];

// ---- Licht: ein Profil je Szene (höchstens drei Lichter, keine Schatten)
export interface LightProfile {
  ambient: { color: number; intensity: number };
  key: { color: number; intensity: number; dir: [number, number, number] };
  rim: { color: number; intensity: number };
  /** Rand-Licht wechselt langsam die Farbe (Party). */
  cycle?: boolean;
}
export const LIGHTS: Record<SceneId, LightProfile> = {
  dawn: { ambient: { color: 0xf3e6f0, intensity: 0.98 }, key: { color: 0xffd9c4, intensity: 1.45, dir: [1.5, 1.2, 2] }, rim: { color: 0xffa8c0, intensity: 0.4 } },
  day: { ambient: { color: 0xffffff, intensity: 1.15 }, key: { color: 0xfff4e6, intensity: 1.7, dir: [1, 2, 2] }, rim: { color: 0xcfe6ff, intensity: 0.25 } },
  sunset: { ambient: { color: 0xffe6d6, intensity: 1.0 }, key: { color: 0xffc796, intensity: 1.55, dir: [1.6, 1, 2] }, rim: { color: 0xff8a96, intensity: 0.45 } },
  night: { ambient: { color: 0x93a6df, intensity: 0.85 }, key: { color: 0xffd0a0, intensity: 0.95, dir: [1.8, 1, 1.6] }, rim: { color: 0x6a7cff, intensity: 0.5 } },
  cozy: { ambient: { color: 0xffddb8, intensity: 0.9 }, key: { color: 0xffc489, intensity: 1.4, dir: [1.8, 1.2, 1.8] }, rim: { color: 0xff8a3d, intensity: 0.35 } },
  winter: { ambient: { color: 0xcfe4ff, intensity: 1.0 }, key: { color: 0xeaf3ff, intensity: 1.5, dir: [-1, 2, 2] }, rim: { color: 0x9cc8ff, intensity: 0.5 } },
  party: { ambient: { color: 0xd9b8ff, intensity: 0.9 }, key: { color: 0xffffff, intensity: 1.2, dir: [1, 2, 2] }, rim: { color: 0xff4fa0, intensity: 0.8 }, cycle: true },
};

const ch = (c: number, s: number) => (c >> s) & 255;
export function mixColor(a: number, b: number, t: number): number {
  const k = Math.min(1, Math.max(0, t));
  const m = (s: number) => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * k);
  return (m(16) << 16) | (m(8) << 8) | m(0);
}
const mix = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));
export function mixProfile(a: LightProfile, b: LightProfile, t: number): LightProfile {
  return {
    ambient: { color: mixColor(a.ambient.color, b.ambient.color, t), intensity: mix(a.ambient.intensity, b.ambient.intensity, t) },
    key: { color: mixColor(a.key.color, b.key.color, t), intensity: mix(a.key.intensity, b.key.intensity, t), dir: [mix(a.key.dir[0], b.key.dir[0], t), mix(a.key.dir[1], b.key.dir[1], t), mix(a.key.dir[2], b.key.dir[2], t)] },
    rim: { color: mixColor(a.rim.color, b.rim.color, t), intensity: mix(a.rim.intensity, b.rim.intensity, t) },
    cycle: t >= 0.5 ? b.cycle : a.cycle,
  };
}
/** Profile sind so nah beieinander, dass man den Unterschied nicht sieht (dann einrasten, damit nicht ewig gerechnet wird). */
export function profilesClose(a: LightProfile, b: LightProfile): boolean {
  const d = (x: number, y: number) => Math.abs(x - y);
  return d(a.ambient.intensity, b.ambient.intensity) < 0.004 && d(a.key.intensity, b.key.intensity) < 0.004 && d(a.rim.intensity, b.rim.intensity) < 0.004
    && d(a.key.dir[0], b.key.dir[0]) < 0.01 && d(a.key.dir[1], b.key.dir[1]) < 0.01 && d(a.key.dir[2], b.key.dir[2]) < 0.01
    && a.ambient.color === b.ambient.color && a.key.color === b.key.color && a.rim.color === b.rim.color;
}
/** Farbton verschieben (0..1), für das wandernde Partylicht. */
export function hueShift(color: number, turns: number): number {
  const r = ch(color, 16) / 255, g = ch(color, 8) / 255, b = ch(color, 0) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h / 6 + turns) % 1; if (h < 0) h += 1;
  const l = (mx + mn) / 2, s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const f = (n: number) => { const k = (n + h * 12) % 12; const a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return (Math.round(f(0) * 255) << 16) | (Math.round(f(8) * 255) << 8) | Math.round(f(4) * 255);
}

// ---- Partikel je Szene
export type FxKind = 'none' | 'dust' | 'confetti';
/** Partikel nur dort, wo sie im Raum Sinn ergeben: Staub im Licht, Konfetti auf der Party. Kein Schnee im Zimmer (Schnee ist nur im Fenster eingemalt). */
export const SCENE_FX: Record<SceneId, { kind: FxKind; count: number }> = {
  dawn: { kind: 'dust', count: 6 }, day: { kind: 'dust', count: 8 }, sunset: { kind: 'dust', count: 8 }, night: { kind: 'none', count: 0 },
  cozy: { kind: 'dust', count: 8 }, winter: { kind: 'none', count: 0 }, party: { kind: 'confetti', count: 12 },
};
/** Flackerndes Lampenlicht als eigene, leichte Ebene (nur Deckkraft wird animiert). Koordinaten wie im SVG (400 x 800). */
export const SCENE_GLOW: Partial<Record<SceneId, { cx: number; cy: number; r: number; color: string }>> = {
  cozy: { cx: 330, cy: 330, r: 230, color: '255,180,92' },
};

// ---- Hintergründe als schlanke SVG-Szenen (unscharfe Ebenen, einmal gezeichnet)
function rnd(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const stars = (n: number, x: number, y: number, w: number, h: number, seed: number) => { const r = rnd(seed); return Array.from({ length: n }, () => `<circle cx="${(x + r() * w).toFixed(0)}" cy="${(y + r() * h).toFixed(0)}" r="${(0.8 + r() * 1.4).toFixed(1)}" fill="#fff"/>`).join(''); };
const bokeh = (n: number, cols: string[], seed: number, y0: number, y1: number, rmin: number, rmax: number) => { const r = rnd(seed); return Array.from({ length: n }, (_, i) => `<circle cx="${(r() * 400).toFixed(0)}" cy="${(y0 + r() * (y1 - y0)).toFixed(0)}" r="${(rmin + r() * (rmax - rmin)).toFixed(0)}" fill="${cols[i % cols.length]}" opacity="${(0.25 + r() * 0.4).toFixed(2)}"/>`).join(''); };

/** Winter-Dekor als Auflage auf jeder Tageszeit: Farben passen sich dem Himmel an. */
export interface DecorStyle { pine: string; snow: string; ledge: string; lights: string[] }
export const WINTER_DECOR: Record<SceneId, DecorStyle> = {
  dawn: { pine: '#4a3b57', snow: '#ffffff', ledge: '#f6eef5', lights: ['#ffd08a', '#ffb0c8'] },
  day: { pine: '#3b5670', snow: '#f4f9ff', ledge: '#ffffff', lights: ['#ffd08a', '#ff9f9f'] },
  sunset: { pine: '#2a2038', snow: '#fff1e6', ledge: '#ffe9dc', lights: ['#ffd08a', '#ffb45c'] },
  cozy: { pine: '#0b1626', snow: '#ffffff', ledge: '#dfe9f7', lights: ['#ffd08a', '#ffb45c'] },
  night: { pine: '#05070f', snow: '#ffffff', ledge: '#cfdcf0', lights: ['#ffe29a', '#ffc46b'] },
  winter: { pine: '#0b1626', snow: '#ffffff', ledge: '#cfdcf0', lights: ['#ffd08a', '#ffb45c'] },
  party: { pine: '#1b0f2e', snow: '#ffffff', ledge: '#e6d9f5', lights: ['#ffd54f', '#ff4fa0'] },
};

interface Room { wall: [string, string]; floor: [string, string]; sky: [string, string]; win: [number, number, number, number]; sun?: { cx: number; cy: number; r: number; c: string }; stars?: boolean; skyline?: string; lamp?: { cx: number; cy: number; r: number; c: string }; beam?: string; shelf: string; plant: string; pine?: boolean; snow?: boolean; extra?: string; decor?: DecorStyle }

function room(o: Room): string {
  const [wx, wy, ww, wh] = o.win;
  const cx = wx + ww / 2, cy = wy + wh / 2;
  const sky = `<rect x="${wx}" y="${wy}" width="${ww}" height="${wh}" fill="url(#sky)"/>`
    + (o.sun ? `<circle cx="${o.sun.cx}" cy="${o.sun.cy}" r="${o.sun.r}" fill="${o.sun.c}" opacity=".9"/>` : '')
    + (o.stars ? stars(26, wx, wy, ww, wh * 0.7, 7) : '')
    + (o.skyline ? `<g fill="${o.skyline}">${Array.from({ length: 9 }, (_, i) => `<rect x="${wx + i * (ww / 9)}" y="${wy + wh - 18 - ((i * 37) % 30)}" width="${ww / 9 + 1}" height="${60}"/>`).join('')}</g>` : '')
    + (o.snow ? `<g fill="#fff">${Array.from({ length: 34 }, (_, i) => { const r = rnd(40 + i); return `<circle cx="${(wx + r() * ww).toFixed(0)}" cy="${(wy + r() * wh).toFixed(0)}" r="${(1 + r() * 2).toFixed(1)}" opacity=".75"/>`; }).join('')}</g>` : '')
    + (o.pine ? `<g fill="#0b1626">${[0.2, 0.55, 0.85].map((p, i) => `<polygon points="${wx + ww * p},${wy + wh - 70 - i * 8} ${wx + ww * p - 22},${wy + wh} ${wx + ww * p + 22},${wy + wh}"/>`).join('')}</g>` : '');
  const dc = o.decor;
  const skyDecor = dc ? `<g fill="${dc.snow}">${Array.from({ length: 30 }, (_, i) => { const r = rnd(70 + i); return `<circle cx="${(wx + r() * ww).toFixed(0)}" cy="${(wy + r() * wh * 0.85).toFixed(0)}" r="${(1.2 + r() * 2.2).toFixed(1)}" opacity=".85"/>`; }).join('')}</g><g fill="${dc.pine}">${[0.18, 0.5, 0.82].map((p, i) => `<polygon points="${wx + ww * p},${wy + wh - 78 - i * 10} ${wx + ww * p - 24},${wy + wh} ${wx + ww * p + 24},${wy + wh}"/>`).join('')}</g><rect x="${wx}" y="${wy + wh - 14}" width="${ww}" height="14" fill="${dc.ledge}"/>` : '';
  const garland = dc ? `<g filter="url(#mid)"><path d="M${wx - 6} ${wy - 4} Q${cx} ${wy + 26} ${wx + ww + 6} ${wy - 4}" stroke="#0008" stroke-width="2" fill="none"/>${Array.from({ length: 11 }, (_, i) => { const t = (i + 0.5) / 11, x = wx - 6 + (ww + 12) * t, y = wy - 4 + 4 * 2 * t * (1 - t) * 7.5; return `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="4.5" fill="${dc.lights[i % dc.lights.length]}" opacity=".95"/><circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="11" fill="${dc.lights[i % dc.lights.length]}" opacity=".22"/>`; }).join('')}</g>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>
<linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${o.wall[0]}"/><stop offset="1" stop-color="${o.wall[1]}"/></linearGradient>
<linearGradient id="flr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${o.floor[0]}"/><stop offset="1" stop-color="${o.floor[1]}"/></linearGradient>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${o.sky[0]}"/><stop offset="1" stop-color="${o.sky[1]}"/></linearGradient>
<radialGradient id="lamp"><stop offset="0" stop-color="${o.lamp?.c ?? '#fff'}" stop-opacity=".85"/><stop offset="1" stop-color="${o.lamp?.c ?? '#fff'}" stop-opacity="0"/></radialGradient>
<filter id="far" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="7"/></filter><filter id="mid"><feGaussianBlur stdDeviation="3"/></filter></defs>
<rect width="400" height="800" fill="url(#wall)"/>
<g filter="url(#far)">${sky}${skyDecor}<rect x="${wx}" y="${wy}" width="${ww}" height="${wh}" fill="none" stroke="#0007" stroke-width="7"/><line x1="${cx}" y1="${wy}" x2="${cx}" y2="${wy + wh}" stroke="#0006" stroke-width="5"/><line x1="${wx}" y1="${cy}" x2="${wx + ww}" y2="${cy}" stroke="#0006" stroke-width="5"/></g>
${o.beam ? `<polygon points="${wx},${wy + 20} ${wx + ww},${wy + 20} ${wx + ww + 120},700 ${wx - 40},700" fill="${o.beam}" opacity=".10" filter="url(#far)"/>` : ''}
<rect y="640" width="400" height="160" fill="url(#flr)"/>
<g filter="url(#mid)"><g fill="${o.shelf}"><rect x="318" y="330" width="80" height="12"/><rect x="326" y="296" width="9" height="34"/><rect x="338" y="288" width="11" height="42"/><rect x="352" y="300" width="8" height="30"/><rect x="364" y="292" width="12" height="38"/><rect x="318" y="430" width="80" height="12"/><rect x="332" y="400" width="14" height="30"/><rect x="350" y="392" width="9" height="38"/><rect x="368" y="408" width="22" height="22"/></g>
<g fill="${o.plant}"><rect x="20" y="640" width="46" height="62" rx="8"/><ellipse cx="43" cy="600" rx="34" ry="22" transform="rotate(-20 43 600)"/><ellipse cx="60" cy="580" rx="26" ry="18" transform="rotate(25 60 580)"/><ellipse cx="30" cy="570" rx="22" ry="15" transform="rotate(-40 30 570)"/></g></g>
${o.lamp ? `<circle cx="${o.lamp.cx}" cy="${o.lamp.cy}" r="${o.lamp.r}" fill="url(#lamp)"/>` : ''}${o.extra ?? ''}${garland}
</svg>`;
}

const SCENE_SVG: Record<SceneId, (decor?: DecorStyle) => string> = {
  dawn: (decor) => room({ wall: ['#e9dfe8', '#b7a9bd'], floor: ['#a1958e', '#6a5f5c'], sky: ['#9bb5e8', '#ffd2b8'], win: [34, 130, 170, 230], sun: { cx: 150, cy: 335, r: 30, c: '#fff1d0' }, beam: '#ffd9c0', shelf: '#7b6f8c', plant: '#556f5e', decor }),
  day: (decor) => room({ decor, wall: ['#e2ebf5', '#b9c5d6'], floor: ['#a39a8c', '#6f675b'], sky: ['#8fc3ff', '#e6f2ff'], win: [34, 130, 170, 230], beam: '#fff6d8', shelf: '#7d8aa0', plant: '#4f7a5c' }),
  sunset: (decor) => room({ decor: decor, wall: ['#5a3f56', '#2b1d2e'], floor: ['#3a2a30', '#1e1519'], sky: ['#ff9a6b', '#7a4f8f'], win: [34, 130, 170, 230], sun: { cx: 120, cy: 300, r: 38, c: '#ffd9a0' }, skyline: '#3b2a45', beam: '#ffb072', shelf: '#3d2c40', plant: '#2f3f35' }),
  night: (decor) => room({ decor: decor, wall: ['#1b2238', '#0b0e18'], floor: ['#10131d', '#080a10'], sky: ['#0b1130', '#1c2a5c'], win: [34, 130, 170, 230], stars: true, skyline: '#05070f', shelf: '#141a2b', plant: '#0f1a1a', extra: `<circle cx="170" cy="168" r="9" fill="#f4f1d8" opacity=".85" filter="url(#mid)"/>` }),
  cozy: (decor) => room({ decor: decor, wall: ['#4a3626', '#1d140e'], floor: ['#33231a', '#150e09'], sky: ['#0d1535', '#1c2a5c'], win: [34, 130, 150, 220], stars: true, lamp: { cx: 330, cy: 330, r: 230, c: '#ffb45c' }, shelf: '#2a1c12', plant: '#243a2a', extra: `<g filter="url(#mid)">${bokeh(9, ['#ffd08a', '#ffb45c'], 3, 60, 120, 5, 9)}</g>` }),
  winter: () => room({ wall: ['#2a4058', '#101a27'], floor: ['#1c2a3a', '#0c131c'], sky: ['#16294a', '#3a5c8a'], win: [34, 130, 170, 230], stars: true, pine: true, snow: true, beam: '#cfe4ff', shelf: '#1b2c40', plant: '#1f3a2f' }),
  party: () => room({ wall: ['#3a2354', '#130a1d'], floor: ['#241338', '#0d0716'], sky: ['#2a1450', '#5a2a80'], win: [34, 130, 170, 230], shelf: '#2a1840', plant: '#2a1f40', extra: `<g filter="url(#mid)"><path d="M0 60 Q100 120 200 70 T400 80" stroke="#ffffff55" stroke-width="2" fill="none"/>${bokeh(26, ['#ff4fa0', '#ffd54f', '#4fd8ff', '#b388ff'], 11, 40, 700, 6, 22)}</g>` }),
};
/** Szene als SVG; decor = Winter-Dekor als Auflage (Szenen "winter" und "party" ignorieren ihn). */
export const sceneSvg = (s: SceneId, decor = false): string => SCENE_SVG[s](decor ? WINTER_DECOR[s] : undefined);

/** Anzahl Partikel, abhängig vom Sparmodus. */
export const fxCount = (s: SceneId, low: boolean): number => Math.round(SCENE_FX[s].count * (low ? 0.4 : 1));
