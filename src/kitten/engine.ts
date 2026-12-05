// Kitten TTS Nano (Apache-2.0, KittenML). Verarbeitungsschritte nach kitten-tts-js, siehe NOTICE.txt.
import * as ort from 'onnxruntime-web';
import { TextCleaner, basic_english_tokenize } from './text-cleaner.js';
import { TextPreprocessor } from './preprocess.js';
import { loadNpz } from './npz-loader.js';
import { phonemize } from './phonemizer.js';

export const KITTEN_MODELS: { id: string; label: string }[] = [
  { id: 'KittenML/kitten-tts-nano-0.8', label: 'Nano 0.8 (about 56 MB)' },
  { id: 'KittenML/kitten-tts-nano-0.8-int8', label: 'Nano 0.8 int8 (about 25 MB, may have issues)' },
];
const ALIASES: Record<string, string> = {
  Bella: 'expr-voice-2-f', Jasper: 'expr-voice-2-m', Luna: 'expr-voice-3-f', Bruno: 'expr-voice-3-m',
  Rosie: 'expr-voice-4-f', Hugo: 'expr-voice-4-m', Kiki: 'expr-voice-5-f', Leo: 'expr-voice-5-m',
};
export const KITTEN_VOICES = Object.keys(ALIASES);
const AUDIO_TRIM = 5000;
/** Nur als Rückfall, falls die mitgelieferten Laufzeitdateien nicht starten. */
const ORT_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/';

interface Config { model_file: string; voices?: string; sample_rate?: number; speed_priors?: Record<string, number>; voice_aliases?: Record<string, string> }

async function fetchCached(url: string, key: string, onBytes?: (loaded: number, total: number) => void): Promise<ArrayBuffer> {
  const cache = typeof caches !== 'undefined' ? await caches.open('kitten-voice') : null;
  const hit = cache ? await cache.match('/' + key) : null;
  if (hit) return hit.arrayBuffer();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let buf: ArrayBuffer;
  if (res.body && onBytes) {
    const reader = res.body.getReader(); const parts: Uint8Array[] = []; let loaded = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); loaded += value.length; onBytes(loaded, total); }
    const all = new Uint8Array(loaded); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
    buf = all.buffer;
  } else buf = await res.arrayBuffer();
  if (cache) { try { await cache.put('/' + key, new Response(buf.slice(0))); } catch { /* Speicher voll */ } }
  return buf;
}

export class KittenEngine {
  readonly sampleRate: number;
  private cleaner = new TextCleaner();
  private pre = new TextPreprocessor({ remove_punctuation: false });
  private constructor(private session: ort.InferenceSession, private voices: Record<string, { data: Float32Array; shape: number[] }>, private config: Config) {
    this.sampleRate = config.sample_rate || 24000;
  }

  static async load(repo: string, onProgress: (msg: string, frac: number) => void, useCdn = false): Promise<{ engine: KittenEngine; threads: number; isolated: boolean }> {
    const key = repo.replace('/', '__');
    const base = `https://huggingface.co/${repo}/resolve/main/`;
    const config = JSON.parse(new TextDecoder().decode(await fetchCached(base + 'config.json', key + '__config'))) as Config;
    if (!config.model_file) throw new Error('config.json has no model_file');
    const [model, voicesBuf] = await Promise.all([
      fetchCached(base + config.model_file, key + '__model', (l, t) => onProgress(`Downloading ${(l / 1048576).toFixed(0)}${t ? ' of ' + (t / 1048576).toFixed(0) : ''} MB`, t ? l / t : 0)),
      fetchCached(base + (config.voices || 'voices.npz'), key + '__voices'),
    ]);
    onProgress('Starting engine …', 1);
    if (useCdn) ort.env.wasm.wasmPaths = ORT_CDN;
    const isolated = self.crossOriginIsolated === true;
    ort.env.wasm.numThreads = isolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    const session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
    const voices = await loadNpz(voicesBuf);
    return { engine: new KittenEngine(session, voices, config), threads: ort.env.wasm.numThreads ?? 1, isolated };
  }

  async generate(text: string, voice: string, speed: number): Promise<Float32Array> {
    const t = text.trim();
    const processed = this.pre.process(/[.!?,;:]$/.test(t) ? t : t + ',');
    const phonemes = basic_english_tokenize(await phonemize(processed)).join(' ');
    const ids = this.cleaner.clean(phonemes);
    const name = this.config.voice_aliases?.[voice] ?? ALIASES[voice] ?? voice;
    const entry = this.voices[name];
    if (!entry) throw new Error('Unknown voice ' + voice);
    const [numStyles, styleDim] = entry.shape;
    const refId = Math.min(ids.length, numStyles - 1);
    const style = entry.data.slice(refId * styleDim, (refId + 1) * styleDim);
    const sp = speed * (this.config.speed_priors?.[name] ?? 1);
    const out = await this.session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
      style: new ort.Tensor('float32', new Float32Array(style), [1, styleDim]),
      speed: new ort.Tensor('float32', new Float32Array([sp]), [1]),
    });
    const data = out[Object.keys(out)[0]].data as Float32Array;
    return new Float32Array(data.slice(0, Math.max(0, data.length - AUDIO_TRIM)));
  }
}
