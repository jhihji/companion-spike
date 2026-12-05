import { KittenEngine } from '../kitten/engine';

const ctx = self as unknown as { postMessage(m: unknown, t?: Transferable[]): void; onmessage: ((e: MessageEvent) => void) | null };
const MODEL = 'KittenML/kitten-tts-nano-0.8';
let engine: KittenEngine | null = null;
let chain: Promise<unknown> = Promise.resolve();

ctx.onmessage = (e: MessageEvent) => {
  const m = e.data as { type: string; id?: number; text?: string; voice?: string; speed?: number; cdn?: boolean };
  if (m.type === 'init') {
    void (async () => {
      try {
        const r = await KittenEngine.load(MODEL, (text) => ctx.postMessage({ type: 'progress', text }), m.cdn === true);
        engine = r.engine;
        ctx.postMessage({ type: 'ready' });
      } catch (err) { ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) }); }
    })();
  } else if (m.type === 'generate') {
    // Sätze nacheinander erzeugen (die Inferenz ist nicht parallel nutzbar).
    chain = chain.then(async () => {
      try {
        if (!engine) throw new Error('not ready');
        const data = await engine.generate(m.text ?? '', m.voice ?? 'Kiki', m.speed ?? 1.3);
        ctx.postMessage({ type: 'audio', id: m.id, audio: data, rate: engine.sampleRate }, [data.buffer]);
      } catch (err) { ctx.postMessage({ type: 'fail', id: m.id, message: err instanceof Error ? err.message : String(err) }); }
    });
  }
};
