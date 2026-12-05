import { cleanForSpeech } from '../core/mood';
import type { VoiceOut } from './types';

/** Bessere iOS-Stimmen tragen "Premium" oder "Enhanced" im Namen. */
export function voiceRank(v: { name: string; localService: boolean }): number {
  if (/premium/i.test(v.name)) return 3;
  if (/enhanced/i.test(v.name)) return 2;
  return v.localService ? 1 : 0;
}

export interface SpeakerOptions { voiceName: string; pitch: number; rate: number }

/** Satz-Warteschlange für die Browser-Sprachausgabe. Läuft ohne Stimmen weiter (Zeitschätzung). */
export class Speaker implements VoiceOut {
  private queue: string[] = [];
  private busy = false;
  private gen = 0;
  opts: SpeakerOptions = { voiceName: '', pitch: 1.15, rate: 1.05 };
  onStart: () => void = () => {};
  onIdle: () => void = () => {};
  onFirstAudio: () => void = () => {};
  private firstPending = true;
  readonly available = 'speechSynthesis' in window;

  get speaking() { return this.busy || this.queue.length > 0; }

  /** Muss einmal in einer Nutzergeste laufen, sonst blockiert iOS spätere Ausgabe. */
  private unlocked = false;
  unlock() {
    if (!this.available || this.unlocked) return;
    this.unlocked = true;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    window.speechSynthesis.speak(u);
  }

  voices(): SpeechSynthesisVoice[] { return this.available ? window.speechSynthesis.getVoices() : []; }

  private pick(): SpeechSynthesisVoice | undefined {
    const vs = this.voices();
    const en = vs.filter((v) => v.lang.toLowerCase().startsWith('en'));
    return vs.find((v) => v.name === this.opts.voiceName) ?? [...en].sort((a, b) => voiceRank(b) - voiceRank(a))[0];
  }

  begin() { this.firstPending = true; }

  say(sentence: string) {
    const t = cleanForSpeech(sentence);
    if (!t) return;
    this.queue.push(t);
    if (!this.busy) this.next();
  }

  cancel() {
    this.gen++;
    this.queue = [];
    this.busy = false;
    if (this.available) window.speechSynthesis.cancel();
  }

  private next() {
    const text = this.queue.shift();
    if (text === undefined) { this.busy = false; this.onIdle(); return; }
    this.busy = true;
    const g = this.gen;
    this.onStart();
    let finished = false;
    const finish = () => { if (finished || g !== this.gen) return; finished = true; this.next(); };
    const estimate = Math.max(700, text.length * 65);
    if (!this.available || this.voices().length === 0) {
      if (this.firstPending) { this.firstPending = false; this.onFirstAudio(); }
      setTimeout(finish, estimate);
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    const v = this.pick();
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
    u.pitch = this.opts.pitch; u.rate = this.opts.rate;
    let started = false;
    u.onstart = () => { started = true; if (this.firstPending) { this.firstPending = false; this.onFirstAudio(); } };
    u.onend = finish;
    u.onerror = finish;
    window.speechSynthesis.speak(u);
    // Sicherung: startet die Ausgabe nicht (z. B. blockiert), nach kurzer Zeit weitermachen.
    setTimeout(() => { if (!started && g === this.gen) { window.speechSynthesis.cancel(); setTimeout(finish, estimate); } }, 3000);
  }
}
