import { recognitionErrorMessage, shouldRetryEmptyEnd, shouldRetryRecognition } from '../core/retry';

export interface ListenerEvents {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onState: (listening: boolean) => void;
  onError: (message: string) => void;
}

/** Push-to-talk mit automatischem zweiten Versuch bei Startfehlern. */
export class Listener {
  private rec: SpeechRecognitionLike | null = null;
  private userStopped = false;
  lang = 'en-US';
  readonly available = !!(window.SpeechRecognition ?? window.webkitSpeechRecognition);
  constructor(private ev: ListenerEvents) {}

  get active() { return this.rec !== null; }

  start(attempt = 0) {
    const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Ctor) { this.ev.onError('Speech recognition is not available here. You can type instead.'); return; }
    this.userStopped = false;
    const rec = new Ctor();
    this.rec = rec;
    rec.lang = this.lang; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    let gotFinal = false, gotAny = false, errored = false;
    const startedAt = Date.now();
    rec.onstart = () => this.ev.onState(true);
    rec.onresult = (e) => {
      gotAny = true;
      let text = '';
      for (let i = e.resultIndex; i < e.results.length; i++) text += e.results[i][0].transcript;
      const last = e.results[e.results.length - 1];
      if (last.isFinal) { gotFinal = true; this.ev.onFinal(text.trim()); } else this.ev.onInterim(text);
    };
    rec.onerror = (e) => {
      errored = true;
      this.rec = null;
      if (shouldRetryRecognition(e.error, attempt, this.userStopped)) { setTimeout(() => this.start(attempt + 1), 400); return; }
      this.ev.onState(false);
      if (!(this.userStopped && e.error === 'aborted')) this.ev.onError(`${recognitionErrorMessage(e.error)} [${e.error}]`);
    };
    rec.onend = () => {
      if (this.rec === rec) this.rec = null;
      if (errored) return;
      // Beim ersten Start (Berechtigungsfenster, Audio-Umschaltung) endet die Erkennung oft sofort ohne Ergebnis: einmal automatisch neu starten.
      if (shouldRetryEmptyEnd(gotAny, attempt, this.userStopped, Date.now() - startedAt)) { setTimeout(() => this.start(attempt + 1), 300); return; }
      this.ev.onState(false);
      if (!gotFinal && gotAny && !this.userStopped) { /* Zwischenstand ohne Ende: nichts senden */ }
    };
    try { rec.start(); } catch { this.rec = null; this.ev.onState(false); this.ev.onError('Could not start the microphone. Tap and try again.'); }
  }

  stop() { this.userStopped = true; try { this.rec?.stop(); } catch { /* egal */ } }
  abort() { this.userStopped = true; try { this.rec?.abort(); } catch { /* egal */ } this.rec = null; }
}
