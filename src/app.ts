import './app.css';
import { registerSW } from 'virtual:pwa-register';
import { AvatarPlayer } from './avatar/player';
import { buildMessages } from './core/persona';
import { addExchange, applyConsolidation, clearMessages, clearSummary, confirmFact, consolidationMessages, emptyMemory, exportJson, importJson, memoryBlock, needsConsolidation, pendingCount, recentHistory, removeFact, type MemoryData } from './core/memory';
import { loadMemory, saveMemory } from './store/memoryStore';
import { parseMoodTag, type Mood } from './core/mood';
import { ChatError, streamChat } from './net/client';
import { loadSettings, saveSettings } from './store/settings';
import { deleteModel, loadModel, saveModel } from './store/modelStore';
import { Listener } from './voice/listener';
import { Speaker, voiceRank } from './voice/speaker';
import { isStandalone } from './platform/env';

registerSW({ immediate: true });
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const settings = loadSettings();
const player = new AvatarPlayer($('cv') as HTMLCanvasElement);
const speaker = new Speaker();
let mem: MemoryData = emptyMemory();
let consolidating = false;
let saveTimer = 0;
const persistMemory = () => { clearTimeout(saveTimer); saveTimer = window.setTimeout(() => { void saveMemory(mem).catch(() => {}); }, 300); updateDot(); };
function updateDot() { $('gear').classList.toggle('dot', pendingCount(mem) > 0); }
let abort: AbortController | null = null;
let turn = 0;
const metrics: Record<string, number | string>[] = [];

const chip = $('chip'), youEl = $('you'), replyEl = $('reply');
const setChip = (t: string) => { chip.textContent = t; };
const idleChip = () => setChip(settings.workerUrl ? 'Ready' : 'Demo mode');

speaker.opts = { voiceName: settings.voiceName, pitch: settings.pitch, rate: settings.rate };

const listener = new Listener({
  onInterim: (t) => { youEl.textContent = t; },
  onFinal: (t) => { if (t) void send(t, true); },
  onState: (on) => { document.body.classList.toggle('listening', on); player.listening = on; if (on) setChip('Listening…'); else if (!speaker.speaking && !abort) idleChip(); },
  onError: (m) => { replyEl.textContent = m; metrics.push({ speechError: m }); if (metrics.length > 10) metrics.shift(); },
});
listener.lang = settings.recLang;

speaker.onStart = () => { player.speaking = true; setChip('Speaking…'); };
speaker.onIdle = () => { player.speaking = false; if (!abort) { idleChip(); setTimeout(() => { if (!speaker.speaking && !abort) player.setMood('neutral'); }, 1800); } };

const DEMO = [
  '[mood:cheeky] Oh, so you finally decided to talk to me. I was starting to count pixels. What is on your mind?',
  '[mood:warm] That is kind of you to say. I will pretend I did not blush. Tell me more.',
  '[mood:thinking] Hmm, let me think about that for a second. Honestly, I am not sure yet. What would you do?',
  '[mood:surprised] Wait, really? That is unexpected. I like it, though.',
];
let demoIdx = 0;
async function demoStream(onSentence: (s: string) => void, signal: AbortSignal) {
  const text = DEMO[demoIdx++ % DEMO.length];
  await new Promise((r) => setTimeout(r, 500));
  for (const s of text.match(/[^.!?]+[.!?]+\s*/g) ?? [text]) {
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    onSentence(s.trim());
    await new Promise((r) => setTimeout(r, 350));
  }
}

async function send(text: string, viaSpeech = false) {
  text = text.trim();
  if (!text) return;
  speaker.cancel(); abort?.abort();
  const my = ++turn;
  const ac = new AbortController(); abort = ac;
  youEl.textContent = text; replyEl.textContent = '';
  player.setMood('thinking'); setChip('Thinking…');
  speaker.begin();
  const tSend = performance.now();
  let tAudio = 0, first = true, shown = '', moodTag = '';
  speaker.onFirstAudio = () => { tAudio = performance.now(); };
  const onSentence = (raw: string) => {
    let s = raw;
    if (first) { first = false; const p = parseMoodTag(raw); s = p.text; if (p.mood) { player.setMood(p.mood as Mood); moodTag = p.mood; } else player.setMood('neutral'); }
    shown = (shown + ' ' + s).trim();
    replyEl.textContent = shown;
    speaker.say(s);
  };
  try {
    if (settings.workerUrl && !navigator.onLine) { replyEl.textContent = 'You are offline. I cannot think without a connection.'; player.setMood('neutral'); return; }
    let timings: { firstSentenceAt?: number; sentAt: number } = { sentAt: tSend };
    if (settings.workerUrl) timings = await streamChat(settings.workerUrl, buildMessages(recentHistory(mem), text, 12, settings.useMemory ? memoryBlock(mem) : ''), onSentence, ac.signal);
    else await demoStream(onSentence, ac.signal);
    if (my !== turn) return;
    mem = addExchange(mem, text, (moodTag ? `[mood:${moodTag}] ` : '') + shown);
    persistMemory();
    if (settings.workerUrl && settings.useMemory) setTimeout(() => void consolidate(), 2500);
    metrics.push({ turn: my, viaSpeech: String(viaSpeech), mode: settings.workerUrl ? 'worker' : 'demo', sendToFirstSentenceMs: Math.round((timings.firstSentenceAt ?? performance.now()) - tSend), sendToVoiceMs: tAudio ? Math.round(tAudio - tSend) : -1 });
    if (metrics.length > 10) metrics.shift();
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    const code = e instanceof ChatError ? e.code : 'error';
    replyEl.textContent = code === 'rate_limited' ? 'Slow down a little, I need a moment.' : code === 'network' ? 'I cannot reach my brain right now. Check the connection or the Worker address in settings.' : 'Something went wrong (' + code + '). Try again.';
    player.setMood('neutral');
  } finally {
    if (my === turn) { abort = null; if (!speaker.speaking) { idleChip(); player.speaking = false; } }
  }
}

// ---- Gedächtnis: Zusammenfassung und Faktenvorschläge im Hintergrund
async function consolidate() {
  if (consolidating || !needsConsolidation(mem) || abort || speaker.speaking || !navigator.onLine) return;
  consolidating = true;
  try {
    let out = '';
    await streamChat(settings.workerUrl, consolidationMessages(mem), (x) => { out += ' ' + x; }, undefined, fetch, () => performance.now(), 320);
    const before = pendingCount(mem);
    mem = applyConsolidation(mem, out, Date.now(), () => Math.random().toString(36).slice(2, 10));
    persistMemory();
    if (pendingCount(mem) > before) setChip('New memory suggestion');
  } catch { /* beim nächsten Gespräch erneut */ } finally { consolidating = false; }
}

// ---- Eingabe
$('bar').addEventListener('submit', (e) => { e.preventDefault(); speaker.unlock(); const i = $('txt') as HTMLInputElement; const t = i.value; i.value = ''; void send(t); });
$('mic').addEventListener('click', () => {
  if (listener.active) { listener.stop(); return; }
  speaker.cancel(); abort?.abort(); abort = null; player.speaking = false; // Unterbrechen
  youEl.textContent = ''; replyEl.textContent = '';
  // Spracherkennung muss direkt in der Nutzergeste starten (iOS), nicht verzögert.
  listener.start();
  speaker.unlock(); // einmalig, nach dem Start der Erkennung
});

// ---- Modell
async function applyModel(blob: Blob, persist: boolean) {
  setChip('Loading model…'); $('setup-msg').textContent = '';
  try {
    const info = await player.loadBlob(blob);
    if (persist) await saveModel(blob);
    ($('setup') as HTMLElement).hidden = true;
    metrics.push({ model: info.sizeMB + ' MB', loadMs: info.loadMs });
    idleChip();
  } catch (e) {
    ($('setup') as HTMLElement).hidden = false;
    $('setup-msg').textContent = e instanceof Error ? e.message : 'Could not load the model.';
    setChip('No model');
  }
}
$('model-file').addEventListener('change', (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void applyModel(f, true); });

// ---- Einstellungen
const dlg = $('settings') as HTMLDialogElement;
const sWorker = $('s-worker') as HTMLInputElement, sLang = $('s-lang') as HTMLSelectElement, sVoice = $('s-voice') as HTMLSelectElement;
const sPitch = $('s-pitch') as HTMLInputElement, sRate = $('s-rate') as HTMLInputElement;
function fillVoices() {
  const vs = speaker.voices();
  const en = vs.filter((v) => v.lang.toLowerCase().startsWith('en')).sort((a, b) => voiceRank(b) - voiceRank(a)), rest = vs.filter((v) => !v.lang.toLowerCase().startsWith('en'));
  sVoice.replaceChildren(...[...en, ...rest].map((v) => { const o = document.createElement('option'); o.value = v.name; o.textContent = `${voiceRank(v) >= 2 ? '★ ' : ''}${v.name} (${v.lang})`; return o; }));
  if (!sVoice.options.length) { const o = document.createElement('option'); o.textContent = 'No voices found'; sVoice.append(o); }
  sVoice.value = settings.voiceName || ([...en][0]?.name ?? '');
}
if (speaker.available) window.speechSynthesis.addEventListener('voiceschanged', fillVoices);
const persist = () => { saveSettings(settings); speaker.opts = { voiceName: settings.voiceName, pitch: settings.pitch, rate: settings.rate }; listener.lang = settings.recLang; idleChip(); };
function diag() {
  const i = player.info;
  return JSON.stringify({ standalone: isStandalone(), mode: settings.workerUrl ? 'worker' : 'demo', render: i, last: metrics.slice(-5) }, null, 1);
}
$('gear').addEventListener('click', () => {
  sWorker.value = settings.workerUrl; sLang.value = settings.recLang; sPitch.value = String(settings.pitch); sRate.value = String(settings.rate); ($('s-usemem') as HTMLInputElement).checked = settings.useMemory; $('s-memory').textContent = pendingCount(mem) ? `Memory (${pendingCount(mem)} new)` : 'Memory'; fillVoices();
  $('s-diag').textContent = diag(); dlg.showModal();
});
sWorker.addEventListener('change', () => { settings.workerUrl = sWorker.value.trim(); persist(); });
sLang.addEventListener('change', () => { settings.recLang = sLang.value; persist(); });
sVoice.addEventListener('change', () => { settings.voiceName = sVoice.value; persist(); });
sPitch.addEventListener('input', () => { settings.pitch = Number(sPitch.value); persist(); });
sRate.addEventListener('input', () => { settings.rate = Number(sRate.value); persist(); });

const PRESETS: Record<string, [number, number]> = { calm: [1.0, 0.95], cheeky: [1.2, 1.1], bright: [1.35, 1.15] };
document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.addEventListener('click', () => {
  const [pitch, rate] = PRESETS[b.dataset.preset ?? 'calm'];
  settings.pitch = pitch; settings.rate = rate; sPitch.value = String(pitch); sRate.value = String(rate); persist();
  speaker.unlock(); speaker.cancel(); speaker.begin(); speaker.say("Hello, I'm Mika. Nice to finally meet you.");
}));
$('s-test').addEventListener('click', () => { speaker.unlock(); speaker.cancel(); speaker.begin(); speaker.say("Hello, I'm Mika. Nice to finally meet you."); });
$('s-clear').addEventListener('click', () => { mem = clearMessages(mem); persistMemory(); youEl.textContent = ''; replyEl.textContent = ''; });
$('s-model').addEventListener('click', () => { dlg.close(); ($('setup') as HTMLElement).hidden = false; });
$('s-del').addEventListener('click', async () => { await deleteModel(); dlg.close(); ($('setup') as HTMLElement).hidden = false; });
$('s-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(diag()); $('s-copy').textContent = 'Copied ✓'; } catch { $('s-diag').textContent = diag(); } });


// ---- Memory-Ansicht
const memDlg = $('memory') as HTMLDialogElement;
($('s-usemem') as HTMLInputElement).addEventListener('change', (e) => { settings.useMemory = (e.target as HTMLInputElement).checked; persist(); });
function btn(label: string, fn: () => void, cls = ''): HTMLButtonElement { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (cls) b.className = cls; b.addEventListener('click', fn); return b; }
function renderMemory() {
  const pend = $('m-pending'), conf = $('m-facts'), sum = $('m-summary');
  pend.replaceChildren(); conf.replaceChildren();
  const p = mem.facts.filter((f) => f.status === 'pending'), c = mem.facts.filter((f) => f.status === 'confirmed');
  $('m-pending-h').hidden = p.length === 0;
  for (const f of p) { const li = document.createElement('li'); const t = document.createElement('span'); t.textContent = f.text; li.append(t, btn('Keep', () => { mem = confirmFact(mem, f.id); persistMemory(); renderMemory(); }, 'ok'), btn('Dismiss', () => { mem = removeFact(mem, f.id); persistMemory(); renderMemory(); })); pend.append(li); }
  if (!c.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'Nothing yet. I will suggest things worth remembering as we talk, and you decide.'; conf.append(li); }
  for (const f of c) { const li = document.createElement('li'); const t = document.createElement('span'); t.textContent = f.text; li.append(t, btn('Forget', () => { mem = removeFact(mem, f.id); persistMemory(); renderMemory(); })); conf.append(li); }
  sum.textContent = mem.summary?.text ?? 'No summary yet. It is written after about 20 messages.';
  ($('m-sum-del') as HTMLButtonElement).hidden = !mem.summary;
}
$('s-memory').addEventListener('click', () => { dlg.close(); renderMemory(); memDlg.showModal(); });
$('m-sum-del').addEventListener('click', () => { mem = clearSummary(mem); persistMemory(); renderMemory(); });
$('m-export').addEventListener('click', async () => {
  const text = exportJson(mem);
  try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = 'mika-memory.json'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  catch { try { await navigator.clipboard.writeText(text); } catch { /* ignorieren */ } }
});
$('m-import').addEventListener('change', async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
  const m = importJson(await f.text());
  $('m-msg').textContent = m ? 'Imported.' : 'That file is not a valid memory export.';
  if (m) { mem = m; persistMemory(); renderMemory(); }
  (e.target as HTMLInputElement).value = '';
});
$('m-wipe').addEventListener('click', () => { if ($('m-wipe').dataset.armed !== '1') { $('m-wipe').dataset.armed = '1'; $('m-wipe').textContent = 'Tap again to delete everything'; setTimeout(() => { $('m-wipe').dataset.armed = ''; $('m-wipe').textContent = 'Delete all memory'; }, 4000); return; } mem = emptyMemory(); persistMemory(); renderMemory(); $('m-wipe').dataset.armed = ''; $('m-wipe').textContent = 'Delete all memory'; });

// ---- Start
(async () => {
  idleChip();
  mem = await loadMemory(); updateDot();
  try {
    const blob = await loadModel();
    if (blob) await applyModel(blob, false); else { ($('setup') as HTMLElement).hidden = false; setChip('No model'); }
  } catch { ($('setup') as HTMLElement).hidden = false; setChip('No model'); }
})();
