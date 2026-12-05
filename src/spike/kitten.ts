import '../style.css';
import { report, setReport } from './report';
import { KITTEN_MODELS, KITTEN_VOICES, KittenEngine } from '../kitten/engine';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let engine: KittenEngine | null = null;
let ctx: AudioContext | null = null;
let playing: AudioBufferSourceNode[] = [];
let token = 0;

setReport('env', { ua: navigator.userAgent, cores: navigator.hardwareConcurrency, isolated: self.crossOriginIsolated === true });
const modelSel = $('model') as HTMLSelectElement, voiceSel = $('voice') as HTMLSelectElement;
for (const m of KITTEN_MODELS) { const o = document.createElement('option'); o.value = m.id; o.textContent = m.label; modelSel.append(o); }
for (const v of KITTEN_VOICES) { const o = document.createElement('option'); o.value = v; o.textContent = v; voiceSel.append(o); }
voiceSel.value = 'Bella';

const splitSentences = (t: string): string[] => t.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
const speed = $('speed') as HTMLInputElement;
speed.addEventListener('input', () => { $('speed-v').textContent = speed.value; });
for (const id of ['say-all', 'say-seq', 'stop']) ($(id) as HTMLButtonElement).disabled = true;

$('load').addEventListener('click', async () => {
  const btn = $('load') as HTMLButtonElement, out = $('load-out'), prog = $('prog') as HTMLProgressElement;
  btn.disabled = true; prog.hidden = false; out.textContent = 'Loading …';
  const repo = modelSel.value; const t0 = performance.now();
  try {
    const r = await KittenEngine.load(repo, (m, f) => { out.textContent = m; prog.value = f * 100; });
    engine = r.engine;
    const ms = Math.round(performance.now() - t0);
    out.textContent = `Ready in ${(ms / 1000).toFixed(1)} s (threads ${r.threads}, isolated ${r.isolated}).`;
    setReport('load', { repo, ms, threads: r.threads, isolated: r.isolated });
    for (const id of ['say-all', 'say-seq', 'stop']) ($(id) as HTMLButtonElement).disabled = false;
  } catch (e) {
    out.textContent = 'Could not load: ' + (e instanceof Error ? e.message : String(e));
    setReport('load', { repo, error: String(e) });
    btn.disabled = false;
  } finally { prog.hidden = true; }
});

function audioCtx(): AudioContext { if (!ctx) ctx = new AudioContext(); void ctx.resume(); return ctx; }
function stop() { token++; for (const s of playing) { try { s.stop(); } catch { /* beendet */ } } playing = []; }
function enqueue(a: Float32Array, rate: number, at: number): number {
  const c = audioCtx();
  const buf = c.createBuffer(1, a.length, rate); buf.copyToChannel(a as Float32Array<ArrayBuffer>, 0);
  const src = c.createBufferSource(); src.buffer = buf; src.connect(c.destination);
  const start = Math.max(at, c.currentTime + 0.02); src.start(start); playing.push(src);
  return start + buf.duration;
}
const text = () => ($('text') as HTMLTextAreaElement).value.trim();
$('stop').addEventListener('click', stop);

$('say-all').addEventListener('click', async () => {
  if (!engine) return; stop(); audioCtx();
  const out = $('say-out'); out.textContent = 'Generating …';
  const t0 = performance.now();
  try {
    const a = await engine.generate(text(), voiceSel.value, Number(speed.value));
    const gen = performance.now() - t0, sec = a.length / engine.sampleRate;
    enqueue(a, engine.sampleRate, 0);
    const r = { mode: 'at once', voice: voiceSel.value, genMs: Math.round(gen), audioSec: Number(sec.toFixed(2)), realtimeFactor: Number((gen / 1000 / sec).toFixed(2)) };
    out.textContent = `Generated ${r.audioSec} s of speech in ${r.genMs} ms. Real-time factor ${r.realtimeFactor} (under 1.0 = faster than speaking).`;
    setReport('lastAtOnce', r);
  } catch (e) { out.textContent = 'Error: ' + String(e); }
});

$('say-seq').addEventListener('click', async () => {
  if (!engine) return; stop(); const my = token; audioCtx();
  const out = $('say-out'); out.textContent = 'Generating …';
  const t0 = performance.now();
  let at = 0, first = 0, totalSec = 0, n = 0;
  try {
    for (const s of splitSentences(text())) {
      if (my !== token) return;
      const a = await engine.generate(s, voiceSel.value, Number(speed.value));
      if (my !== token) return;
      if (!first) first = performance.now() - t0;
      totalSec += a.length / engine.sampleRate; n++;
      at = enqueue(a, engine.sampleRate, at);
    }
    const all = performance.now() - t0;
    const r = { mode: 'sentence by sentence', voice: voiceSel.value, sentences: n, firstSoundMs: Math.round(first), totalGenMs: Math.round(all), audioSec: Number(totalSec.toFixed(2)), realtimeFactor: Number((all / 1000 / totalSec).toFixed(2)) };
    out.textContent = `First sound after ${r.firstSoundMs} ms. Total generation ${r.totalGenMs} ms for ${r.audioSec} s of speech (factor ${r.realtimeFactor}).`;
    setReport('lastSequential', r);
  } catch (e) { out.textContent = 'Error: ' + String(e); }
});

$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(report, null, 2)); $('copy').textContent = 'Copied ✓'; } catch { ($('report') as HTMLTextAreaElement).select(); }
});
