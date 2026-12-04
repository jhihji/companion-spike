import { setReport } from '../spike/report';

export function initVoices() {
  const list = document.getElementById('voices')!;
  const filter = document.getElementById('tts-filter') as HTMLSelectElement;
  const reload = document.getElementById('tts-reload')!;
  if (!('speechSynthesis' in window)) { list.textContent = 'Sprachausgabe nicht verfügbar.'; setReport('voices', 'unavailable'); return; }
  const synth = window.speechSynthesis;
  const sample: Record<string, string> = { de: 'Hallo! Schön, dass du da bist. Wie war dein Tag?', en: 'Hello! It is nice to see you. How was your day?' };
  const tested: Record<string, number> = {};

  const render = () => {
    const prefix = filter.value;
    const all = synth.getVoices();
    setReport('voices', { total: all.length, de: all.filter((v) => v.lang.toLowerCase().startsWith('de')).length, en: all.filter((v) => v.lang.toLowerCase().startsWith('en')).length, tested });
    list.replaceChildren();
    const vs = all.filter((v) => v.lang.toLowerCase().startsWith(prefix));
    if (!vs.length) { list.textContent = 'Keine Stimmen gefunden (ggf. „Neu laden“ tippen).'; return; }
    for (const v of vs) {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.innerHTML = '';
      label.textContent = v.name;
      const small = document.createElement('small');
      small.textContent = ` ${v.lang}${v.localService ? ' · lokal' : ' · online'}`;
      label.append(small);
      const b = document.createElement('button');
      b.className = 'btn ghost'; b.textContent = 'Anhören';
      b.addEventListener('click', () => {
        synth.cancel();
        const u = new SpeechSynthesisUtterance(sample[prefix]);
        u.voice = v; u.lang = v.lang;
        const t0 = performance.now();
        u.onstart = () => { tested[v.name] = Math.round(performance.now() - t0); setReport('voices', { ...JSON.parse(JSON.stringify({ tested })), total: all.length }); };
        synth.speak(u);
      });
      li.append(label, b); list.append(li);
    }
  };
  synth.addEventListener('voiceschanged', render);
  filter.addEventListener('change', render);
  reload.addEventListener('click', render);
  render();
}
