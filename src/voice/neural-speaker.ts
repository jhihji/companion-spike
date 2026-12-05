import { cleanForSpeech } from '../core/mood';
import { clampSpeed, estimateGenSec, mouthFromRms, shouldStartPlayback } from '../core/voice';
import type { VoiceOut } from './types';

export type AiStatus = 'off' | 'loading' | 'ready' | 'error';

/** KI-Stimme (Kokoro) in einem Worker. Sätze werden nacheinander erzeugt und lückenlos abgespielt. */
export class NeuralSpeaker implements VoiceOut {
  onStart = () => {};
  onIdle = () => {};
  onFirstAudio = () => {};
  onStatus: (s: AiStatus, detail: string) => void = () => {};
  status: AiStatus = 'off';
  voice = 'Kiki';
  speed = 1.3;
  private worker: Worker | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private buf: Uint8Array<ArrayBuffer> | null = null;
  private sources = new Set<AudioBufferSourceNode>();
  private nextAt = 0;
  private pending = 0;
  private gen = 0;
  private started = false;
  private firstPending = true;
  private nextId = 1;
  private owned = new Map<number, number>();
  private info = new Map<number, { chars: number; t0: number }>();
  private queue: AudioBuffer[] = [];
  private finished = false;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** Echtzeitfaktor (Rechenzeit / Sprechdauer), gelernt und gespeichert. */
  rtf = Number(localStorage.getItem('companion.aiRtf2')) || 1;
  secPerChar = Number(localStorage.getItem('companion.aiSpc2')) || 0.065;
  lastGaps = 0;
  private loadWaiters: ((ok: boolean) => void)[] = [];

  get ready() { return this.status === 'ready'; }
  get speaking() { return this.pending > 0 || this.sources.size > 0 || this.queue.length > 0; }

  private setStatus(s: AiStatus, detail = '') { this.status = s; this.onStatus(s, detail); }

  /** Lädt das Modell (aus dem Zwischenspeicher oder einmalig aus dem Netz). */
  private cdnTried = false;
  load(): Promise<boolean> {
    if (this.status === 'ready') return Promise.resolve(true);
    return new Promise((resolve) => {
      this.loadWaiters.push(resolve);
      if (this.status === 'loading') return;
      this.setStatus('loading', 'Starting …');
      try {
        this.worker = new Worker(new URL('./tts.worker.ts', import.meta.url), { type: 'module' });
      } catch (e) { this.fail(String(e)); return; }
      this.worker.onerror = (ev) => this.fail(ev.message || 'Worker failed');
      this.worker.onmessage = (ev: MessageEvent) => this.handle(ev.data);
      this.worker.postMessage({ type: 'init', cdn: this.cdnTried });
    });
  }

  private fail(msg: string) {
    this.worker?.terminate(); this.worker = null;
    // Einmal mit den Laufzeitdateien vom CDN erneut versuchen (Rückfall).
    if (!this.cdnTried && this.loadWaiters.length) {
      this.cdnTried = true;
      const w = this.loadWaiters.splice(0);
      this.status = 'off';
      void this.load().then((ok) => w.forEach((r) => r(ok)));
      return;
    }
    this.setStatus('error', msg);
    this.loadWaiters.splice(0).forEach((r) => r(false));
  }

  private handle(m: { type: string; text?: string; id?: number; audio?: Float32Array; rate?: number; message?: string }) {
    if (m.type === 'progress') this.setStatus('loading', m.text ?? 'Loading …');
    else if (m.type === 'ready') { this.setStatus('ready', 'Ready'); this.loadWaiters.splice(0).forEach((r) => r(true)); }
    else if (m.type === 'error') this.fail(m.message ?? 'Could not load');
    else if (m.type === 'audio' && m.id !== undefined && m.audio && m.rate) this.play(m.id, m.audio, m.rate);
    else if (m.type === 'fail' && m.id !== undefined) this.done(m.id);
  }

  private done(id: number) {
    const g = this.owned.get(id);
    this.owned.delete(id);
    if (g === this.gen && this.pending > 0) this.pending--;
    this.checkIdle();
  }

  private audioCtx(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 512;
      this.analyser.connect(this.ctx.destination);
      this.buf = new Uint8Array(this.analyser.fftSize);
    }
    return this.ctx;
  }
  unlock() { void this.audioCtx().resume(); }

  begin() { this.firstPending = true; this.finished = false; this.lastGaps = 0; }

  /** Die Antwort ist vollständig angekommen. */
  finish() { this.finished = true; this.flush(); }

  say(sentence: string) {
    const text = cleanForSpeech(sentence);
    if (!text || !this.worker || !this.ready) return;
    const id = this.nextId++;
    this.owned.set(id, this.gen);
    this.info.set(id, { chars: text.length, t0: performance.now() });
    this.pending++;
    this.worker.postMessage({ type: 'generate', id, text, voice: this.voice, speed: clampSpeed(this.speed) });
  }

  private play(id: number, audio: Float32Array, rate: number) {
    const g = this.owned.get(id);
    this.owned.delete(id);
    const inf = this.info.get(id); this.info.delete(id);
    if (g !== this.gen) return; // abgebrochen
    const c = this.audioCtx();
    const b = c.createBuffer(1, audio.length, rate);
    b.copyToChannel(audio as Float32Array<ArrayBuffer>, 0);
    if (inf && b.duration > 0.3) {
      const r = (performance.now() - inf.t0) / 1000 / b.duration;
      this.rtf = Math.min(4, Math.max(0.2, this.rtf * 0.6 + r * 0.4));
      this.secPerChar = this.secPerChar * 0.6 + (b.duration / Math.max(1, inf.chars)) * 0.4;
      try { localStorage.setItem('companion.aiRtf2', this.rtf.toFixed(2)); localStorage.setItem('companion.aiSpc2', this.secPerChar.toFixed(4)); } catch { /* ohne Speicher */ }
    }
    if (this.pending > 0) this.pending--;
    this.queue.push(b);
    this.flush();
  }

  private flush() {
    if (this.queue.length === 0) return;
    const c = this.audioCtx();
    if (!this.started) {
      let pendingGen = 0, pendingCount = 0;
      for (const i of this.info.values()) { pendingGen += estimateGenSec(i.chars, this.secPerChar, this.rtf); pendingCount++; }
      const buffered = this.queue.reduce((a, x) => a + x.duration, 0);
      const go = shouldStartPlayback({ finished: this.finished, bufferedSec: buffered, pendingGenSec: pendingGen, pendingCount, rtf: this.rtf });
      if (!go) {
        if (!this.holdTimer) this.holdTimer = setTimeout(() => { this.holdTimer = null; this.finished = true; this.flush(); }, 12000);
        return;
      }
    }
    if (this.holdTimer) { clearTimeout(this.holdTimer); this.holdTimer = null; }
    void c.resume();
    for (const b of this.queue.splice(0)) {
      const src = c.createBufferSource(); src.buffer = b; src.connect(this.analyser!);
      const now = c.currentTime;
      if (this.started && this.nextAt < now) this.lastGaps++;
      const at = Math.max(this.nextAt, now + 0.03);
      src.start(at);
      this.nextAt = at + b.duration;
      this.sources.add(src);
      if (!this.started) { this.started = true; this.onStart(); }
      if (this.firstPending) { this.firstPending = false; this.onFirstAudio(); }
      src.onended = () => { this.sources.delete(src); this.checkIdle(); };
    }
  }

  private checkIdle() {
    if (this.pending === 0 && this.sources.size === 0 && this.queue.length === 0 && this.started) { this.started = false; this.nextAt = 0; this.onIdle(); }
  }

  cancel() {
    this.gen++;
    this.owned.clear(); this.info.clear(); this.queue = [];
    if (this.holdTimer) { clearTimeout(this.holdTimer); this.holdTimer = null; }
    this.pending = 0;
    for (const s of this.sources) { s.onended = null; try { s.stop(); } catch { /* beendet */ } }
    this.sources.clear();
    this.nextAt = 0;
    if (this.started) { this.started = false; }
  }

  /** Aktuelle Mundöffnung 0..1 aus der echten Lautstärke. */
  mouthLevel(): number {
    if (!this.analyser || !this.buf || this.sources.size === 0) return 0;
    this.analyser.getByteTimeDomainData(this.buf);
    let sum = 0;
    for (let i = 0; i < this.buf.length; i++) { const v = (this.buf[i] - 128) / 128; sum += v * v; }
    return mouthFromRms(Math.sqrt(sum / this.buf.length));
  }
}
