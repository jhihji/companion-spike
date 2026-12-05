import '../style.css';
import { report, setReport } from './report';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';

interface Audio { audio: Float32Array; sampling_rate: number }
interface Tts { voices: Record<string, { name: string; language: string; gender: string }>; generate(text: string, o: { voice: string; speed: number }): Promise<Audio> }

let tts: Tts | null = null;
let ctx: AudioContext | null = null;
let playing: AudioBufferSourceNode[] = [];
let token = 0;

const deviceSel = $('device') as HTMLSelectElement;
const hasGpu = 'gpu' in navigator;
for (const [v, l] of [['wasm', 'CPU (WASM)'], ...(hasGpu ? [['webgpu', 'GPU (WebGPU)']] : [])]) {
  const o = document.createElement('option'); o.value = v; o.textContent = l; deviceSel.append(o);
}
deviceSel.value = 'wasm';
setReport('env', { webgpu: hasGpu, ua: navigator.userAgent, cores: navigator.hardwareConcurrency, memGB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 'n/a' });

function splitSentences(t: string): string[] { return t.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? []; }

$('load').addEventListener('click', async () => {
  const btn = $('load') as HTMLButtonElement, out = $('load-out'), prog = $('prog') as HTMLProgressElement;
  btn.disabled = true; prog.hidden = false; out.textContent = 'Loading engine …';
  const dtype = ($('dtype') as HTMLSelectElement).value, device = deviceSel.value;
  const t0 = performance.now();
  const files = new Map<string, { loaded: number; total: number }>();
  try {
    const { KokoroTTS } = await import('kokoro-js');
    tts = (await KokoroTTS.from_pretrained(MODEL, {
      dtype: dtype as 'q8' | 'q4', device: device as 'wasm' | 'webgpu',
      progress_callback: (p: { status?: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status === 'progress' && p.file && p.total) {
          files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
          let l = 0, t = 0; for (const f of files.values()) { l += f.loaded; t += f.total; }
          prog.value = (l / t) * 100; out.textContent = `Downloading ${(l / 1048576).toFixed(0)} of ${(t / 1048576).toFixed(0)} MB …`;
        }
      },
    } as never)) as unknown as Tts;
    const ms = Math.round(performance.now() - t0);
    out.textContent = `Ready in ${(ms / 1000).toFixed(1)} s (${device}, ${dtype}).`;
    setReport('load', { ms, device, dtype });
    const vs = $('voice') as HTMLSelectElement; vs.replaceChildren(); vs.disabled = false;
    for (const [id, v] of Object.entries(tts.voices)) {
      if (!v.language.toLowerCase().startsWith('en')) continue;
      const o = document.createElement('option'); o.value = id; o.textContent = `${v.name} (${v.language}, ${v.gender})`; vs.append(o);
    }
    vs.value = 'af_heart';
    for (const id of ['say-all', 'say-seq', 'stop']) ($(id) as HTMLButtonElement).disabled = false;
  } catch (e) {
    out.textContent = 'Could not load: ' + (e instanceof Error ? e.message : String(e));
    setReport('load', { error: String(e), device, dtype });
    btn.disabled = false;
  } finally { prog.hidden = true; }
});

const speed = $('speed') as HTMLInputElement;
speed.addEventListener('input', () => { $('speed-v').textContent = speed.value; });

function audioCtx(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  void ctx.resume();
  return ctx;
}
function stop() { token++; for (const s of playing) { try { s.stop(); } catch { /* schon beendet */ } } playing = []; }
function enqueue(a: Audio, at: number): number {
  const c = audioCtx();
  const buf = c.createBuffer(1, a.audio.length, a.sampling_rate);
  buf.copyToChannel(a.audio as Float32Array<ArrayBuffer>, 0);
  const src = c.createBufferSource(); src.buffer = buf; src.connect(c.destination);
  const start = Math.max(at, c.currentTime + 0.02); src.start(start); playing.push(src);
  return start + buf.duration;
}
const voice = () => ($('voice') as HTMLSelectElement).value;
const text = () => ($('text') as HTMLTextAreaElement).value.trim();

$('stop').addEventListener('click', stop);

$('say-all').addEventListener('click', async () => {
  if (!tts) return; stop(); audioCtx();
  const out = $('say-out'); out.textContent = 'Generating …';
  const t0 = performance.now();
  try {
    const a = await tts.generate(text(), { voice: voice(), speed: Number(speed.value) });
    const gen = performance.now() - t0, sec = a.audio.length / a.sampling_rate;
    enqueue(a, 0);
    const r = { mode: 'at once', voice: voice(), genMs: Math.round(gen), audioSec: Number(sec.toFixed(2)), realtimeFactor: Number((gen / 1000 / sec).toFixed(2)) };
    out.textContent = `Generated ${r.audioSec} s of speech in ${r.genMs} ms. Real-time factor ${r.realtimeFactor} (under 1.0 = faster than speaking).`;
    setReport('lastAtOnce', r);
  } catch (e) { out.textContent = 'Error: ' + String(e); }
});

$('say-seq').addEventListener('click', async () => {
  if (!tts) return; stop(); const my = token; audioCtx();
  const out = $('say-out'); out.textContent = 'Generating …';
  const t0 = performance.now();
  let at = 0, first = 0, totalSec = 0, n = 0;
  try {
    for (const s of splitSentences(text())) {
      if (my !== token) return;
      const a = await tts.generate(s, { voice: voice(), speed: Number(speed.value) });
      if (my !== token) return;
      if (!first) first = performance.now() - t0;
      totalSec += a.audio.length / a.sampling_rate; n++;
      at = enqueue(a, at);
    }
    const all = performance.now() - t0;
    const r = { mode: 'sentence by sentence', voice: voice(), sentences: n, firstSoundMs: Math.round(first), totalGenMs: Math.round(all), audioSec: Number(totalSec.toFixed(2)), realtimeFactor: Number((all / 1000 / totalSec).toFixed(2)) };
    out.textContent = `First sound after ${r.firstSoundMs} ms. Total generation ${r.totalGenMs} ms for ${r.audioSec} s of speech (factor ${r.realtimeFactor}).`;
    setReport('lastSequential', r);
  } catch (e) { out.textContent = 'Error: ' + String(e); }
});

$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(report, null, 2)); $('copy').textContent = 'Copied ✓'; } catch { ($('report') as HTMLTextAreaElement).select(); }
});
