import { setReport } from '../spike/report';

export function initRecognition() {
  const btn = document.getElementById('sr-btn') as HTMLButtonElement;
  const langSel = document.getElementById('sr-lang') as HTMLSelectElement;
  const live = document.getElementById('sr-live')!;
  const log = document.getElementById('sr-log')!;
  const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const results: Record<string, unknown> = {};
  const write = (m: string) => { log.textContent = `${m}\n${log.textContent}`.slice(0, 1500); };

  if (!Ctor) { btn.disabled = true; live.textContent = 'Spracherkennung hier nicht verfügbar.'; setReport('speechRecognition', 'unavailable'); return; }

  let rec: SpeechRecognitionLike | null = null;
  let t0 = 0, tFirst = 0, gotResult = false;
  const stop = () => rec?.stop();

  btn.addEventListener('click', () => {
    if (rec) { stop(); return; }
    rec = new Ctor();
    const lang = langSel.value;
    rec.lang = lang; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    t0 = performance.now(); tFirst = 0; gotResult = false; live.textContent = '… (noch nichts erkannt)';
    rec.onstart = () => { btn.textContent = 'Zuhören … (tippen zum Stoppen)'; btn.classList.add('on'); write(`start ${lang}`); };
    rec.onresult = (e) => {
      gotResult = true;
      if (!tFirst) tFirst = performance.now() - t0;
      let text = '';
      for (let i = e.resultIndex; i < e.results.length; i++) text += e.results[i][0].transcript;
      live.textContent = text;
      const last = e.results[e.results.length - 1];
      if (last.isFinal) {
        results[lang] = { ok: true, firstResultMs: Math.round(tFirst), totalMs: Math.round(performance.now() - t0), chars: text.length, confidence: Number(last[0].confidence.toFixed(2)) };
        setReport('speechRecognition', results);
        write(`final (${text.length} Zeichen)`);
      }
    };
    rec.onerror = (e) => { write(`Fehler: ${e.error} nach ${Math.round(performance.now() - t0)} ms`); results[lang] = { ok: false, error: e.error }; setReport('speechRecognition', results); };
    rec.onend = () => {
      if (!gotResult) { const l = langSel.value; write(`Ende ohne Ergebnis nach ${Math.round(performance.now() - t0)} ms`); if (!results[l]) { results[l] = { ok: false, error: 'no-result' }; setReport('speechRecognition', results); } }
      btn.textContent = 'Zum Sprechen tippen'; btn.classList.remove('on'); rec = null; write('ende'); };
    try { rec.start(); } catch (err) { write('start fehlgeschlagen: ' + String(err)); rec = null; }
  });
}
