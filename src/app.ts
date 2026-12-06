import './app.css';
import { registerSW } from 'virtual:pwa-register';
import { AvatarPlayer } from './avatar/player';
import { buildMessages, contextLine } from './core/persona';
import { occasionsFor, resolveHat, resolveScene, resolveDecor, normalizeMonthDay, monthDayFrom, daysInMonth, dayKey, type Hat, type Scene, type Decor } from './core/occasions';
import { workEndDue, workEndLine, workEndKey } from './core/reminders';
import { TINTS } from './avatar/look';
import { LIGHTS } from './avatar/scenes';
import { Stage } from './ui/stage';
import { needsLowMode } from './core/perf';
import { MUST_BE_TAPPABLE, findBlocked } from './ui/guard';
import { addExchange, applyConsolidation, clearMessages, clearSummary, confirmFact, consolidationMessages, emptyMemory, exportJson, importJson, memoryContext, needsConsolidation, pendingCount, recentHistory, removeFact, type MemoryData } from './core/memory';
import { loadMemory, saveMemory } from './store/memoryStore';
import { parseMoodTag, type Mood } from './core/mood';
import { ChatError, streamChat } from './net/client';
import { loadSettings, saveSettings } from './store/settings';
import { availableOutfits, deleteModel, deleteOutfit, loadOutfit, saveOutfit } from './store/modelStore';
import { OUTFITS, OUTFIT_LABEL, outfitHint, pickOutfit, wantedOutfit, type OutfitId } from './core/outfits';
import { shrinkModel } from './avatar/shrink';
import { deviceTz, disablePush, enablePush, pushState, syncPush, testPush, type PushState } from './platform/push';
import { buildIcs, icsHasEvents } from './core/ics';
import { detectLive, diagnoseLive, resolveLiveFull } from './platform/live';
import { dropRefusals, liveFixedReply, withLiveData, type LiveMemo } from './core/live';
import { detectAction, hasToolTag, parseToolTag, stripToolTags, toolPrompt, type ActionMemo } from './core/actions';
import { exportWithWiki, wikiFromExport } from './core/wiki';
import { Tools } from './ui/tools';
import { cleanShortcutName } from './core/shortcut';
import { RITUAL_TTL_MS, nightKeyOf, ritualDue, ritualHint, ritualLine, weekKeyOf, weeklyNoteTitle, type RitualKind, type RitualSettings } from './core/rituals';
import { APP_VERSION } from './version';
import type { PushPrefs } from './core/pushplan';
import type { GestureName } from './avatar/gestures';
import { Listener } from './voice/listener';
import { Speaker, voiceRank } from './voice/speaker';
import { NeuralSpeaker } from './voice/neural-speaker';
import type { VoiceOut } from './voice/types';
import { daypart, greeting, proactiveDue, proactiveLine } from './core/greeting';
import { decryptText, decryptWithVariants, encryptText, inspectEncrypted, isEncrypted, MIN_PASSWORD } from './core/crypto';
import { addUsage, parseUsage, usageText } from './core/usage';
import { AI_VOICES, DEFAULT_AI_VOICE, isKnownVoice, pickEngine } from './core/voice';
import { isStandalone } from './platform/env';

registerSW({ immediate: true });
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const settings = loadSettings();
const player = new AvatarPlayer($('cv') as HTMLCanvasElement);
if (location.search.includes('debug')) (window as unknown as { __mika?: unknown }).__mika = { player };
let currentOutfit: OutfitId | null = null;
const speaker = new Speaker();
const neural = new NeuralSpeaker();
neural.voice = isKnownVoice(settings.aiVoice) ? settings.aiVoice : DEFAULT_AI_VOICE;
const anySpeaking = () => speaker.speaking || neural.speaking;
const stopSpeech = () => { speaker.cancel(); neural.cancel(); };
const unlockAudio = () => { speaker.unlock(); neural.unlock(); };
const currentVoice = (): VoiceOut => (pickEngine(settings.engine, neural.ready) === 'ai' ? neural : speaker);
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

/** Im Pyjama ruhiger sprechen: etwas langsamer und tiefer. */
function applyVoiceOpts() {
  const sleepy = currentOutfit === 'pajama';
  neural.speed = settings.aiSpeed * (sleepy ? 0.92 : 1);
  speaker.opts = { voiceName: settings.voiceName, pitch: settings.pitch * (sleepy ? 0.96 : 1), rate: settings.rate * (sleepy ? 0.92 : 1) };
}
applyVoiceOpts();

const listener = new Listener({
  onInterim: (t) => { youEl.textContent = t; },
  onFinal: (t) => { if (t) void send(t, true); },
  onState: (on) => { document.body.classList.toggle('listening', on); player.listening = on; if (on) setChip('Listening…'); else if (!anySpeaking() && !abort) idleChip(); },
  onError: (m) => { replyEl.textContent = m; metrics.push({ speechError: m }); if (metrics.length > 10) metrics.shift(); },
});
listener.lang = settings.recLang;

for (const o of [speaker, neural] as VoiceOut[]) {
  o.onStart = () => { player.speaking = true; setChip('Speaking…'); };
  o.onIdle = () => { player.speaking = false; player.mouthOverride = null; if (!abort) { idleChip(); setTimeout(() => { if (!anySpeaking() && !abort) player.setMood('neutral'); }, 1800); } };
}
// Lippenbewegung der KI-Stimme folgt der echten Lautstärke.
const lipLoop = () => { requestAnimationFrame(lipLoop); player.mouthOverride = neural.speaking ? neural.mouthLevel() : null; };
requestAnimationFrame(lipLoop);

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

const LIVE_FAILED_TEXT = 'Live data: the lookup service did not answer just now. Say lightly that the weather or rate service did not respond and offer to try again in a moment.';
let liveMemo: LiveMemo | null = null;
let actionMemo: ActionMemo | null = null;
let ritual: { kind: RitualKind; at: number } | null = null;
const tools = new Tools({ awake: () => settings.timerAwake, shortcut: () => (settings.calShortcut ? cleanShortcutName(settings.calShortcutName) : null), announce: (t) => { replyEl.textContent = t; tools.showBanner(t); try { const v = currentVoice(); v.begin(); v.say(t); v.finish?.(); player.setMood('happy'); } catch { /* ignorieren */ } } });
void tools.init();
async function send(text: string, viaSpeech = false) {
  text = text.trim();
  if (!text) return;
  stopSpeech(); abort?.abort();
  const active = currentVoice();
  const my = ++turn;
  const ac = new AbortController(); abort = ac;
  youEl.textContent = text; replyEl.textContent = ''; markSeen(); tools.clearActions();
  const act = detectAction(text, new Date(), actionMemo);
  const rit = !act && ritual && Date.now() - ritual.at < RITUAL_TTL_MS ? ritual : null; if (!act) ritual = null;
  const quiet = !!rit && !settings.ritualSpeak;
  player.setMood('thinking'); setChip('Thinking…');
  const brief = active === neural && neural.rtf > 0.8;
  active.begin();
  const tSend = performance.now();
  let tAudio = 0, first = true, shown = '', moodTag = '';
  speaker.onFirstAudio = () => { tAudio = performance.now(); };
  let mRec: Record<string, number | string> | null = null;
  neural.onFirstAudio = () => { tAudio = performance.now(); if (mRec) mRec.sendToVoiceMs = Math.round(tAudio - tSend); };
  let lookupRaw: string | null = null, allowTag = false;
  const onSentence = (raw0: string) => {
    let raw = raw0;
    if (hasToolTag(raw)) { if (allowTag) { lookupRaw ??= raw; return; } raw = stripToolTags(raw); if (!raw) return; }
    if (lookupRaw !== null) { lookupRaw += ' ' + raw; return; }
    let s = raw;
    if (first) { first = false; const p = parseMoodTag(raw); s = p.text; if (p.mood) { player.setMood(p.mood as Mood); moodTag = p.mood; } else player.setMood('neutral'); }
    shown = (shown + ' ' + s).trim();
    replyEl.textContent = shown;
    if (!quiet) active.say(s);
  };
  try {
    if (!act && settings.workerUrl && !navigator.onLine) { replyEl.textContent = 'You are offline. I cannot think without a connection.'; player.setMood('neutral'); return; }
    let timings: { firstSentenceAt?: number; sentAt: number } = { sentAt: tSend };
    if (act) { actionMemo = null; const r = tools.execute(act); if (r.memo) actionMemo = { ...r.memo, at: Date.now() }; onSentence(r.reply); }
    else if (settings.workerUrl) { const prevMemo = liveMemo; const intent = detectLive(text, new Date(), liveMemo); let liveCtx = ''; if (intent) { setChip(intent.kind === 'weather' ? 'Checking the weather…' : intent.kind === 'rate' ? 'Checking the rate…' : 'Thinking…'); const r = await resolveLiveFull(intent, settings.liveData); liveCtx = r.ctx; if (my !== turn || ac.signal.aborted) return; setChip('Thinking…'); liveMemo = intent.kind !== 'weather' ? null : (intent.candidates && !r.ctx ? prevMemo : { place: r.place ?? intent.place, days: intent.days, at: Date.now() }); }
      const fixed = liveFixedReply(liveCtx);
      if (fixed) onSentence(fixed);
      else {
        const hasData = liveCtx.startsWith('Live data (');
        const tool = !hasData;
        const hist = settings.liveData ? dropRefusals(recentHistory(mem)) : recentHistory(mem);
        const wctx = tools.wikiContext(text);
        const ctx0 = [chatContext(), rit ? ritualHint(rit.kind) : '', hasData ? liveCtx : tool ? toolPrompt(settings.liveData) : '', wctx].filter(Boolean).join('\n\n');
        const msgs = buildMessages(hasData ? hist.slice(-4) : hist, hasData ? withLiveData(text, liveCtx) : text, 12, memoryContext(mem, settings.useMemory), brief, ctx0);
        allowTag = tool;
        recordUsage(msgs.reduce((a, m) => a + m.content.length, 0), 0); timings = await streamChat(settings.workerUrl, msgs, onSentence, ac.signal, fetch, () => performance.now(), brief ? 110 : 200); recordUsage(0, shown.length, false);
        if (lookupRaw !== null && my === turn && !ac.signal.aborted) {
          const call = parseToolTag(lookupRaw, new Date()); lookupRaw = null; allowTag = false;
          if (call?.type === 'action') { const r = tools.execute(call.action); if (r.memo) actionMemo = { ...r.memo, at: Date.now() }; onSentence(r.reply); } else {
          const tagIntent = call?.type === 'lookup' ? call.intent : null;
          const r2 = tagIntent ? (setChip(tagIntent.kind === 'weather' ? 'Checking the weather…' : 'Checking the rate…'), await resolveLiveFull(tagIntent, true)) : { ctx: LIVE_FAILED_TEXT, place: null };
          if (my !== turn || ac.signal.aborted) return;
          if (tagIntent) liveMemo = tagIntent.kind === 'weather' ? { place: r2.place ?? tagIntent.place, days: tagIntent.days, at: Date.now() } : null;
          setChip('Thinking…');
          const fx = liveFixedReply(r2.ctx);
          if (fx || !r2.ctx.startsWith('Live data (')) onSentence(fx ?? '[mood:neutral] Sorry, I could not look that up just now.');
          else {
            const msgs2 = buildMessages(hist.slice(-2), withLiveData(text, r2.ctx), 12, memoryContext(mem, settings.useMemory), brief, chatContext() + '\n\n' + r2.ctx);
            recordUsage(msgs2.reduce((a, m) => a + m.content.length, 0), 0); timings = await streamChat(settings.workerUrl, msgs2, onSentence, ac.signal, fetch, () => performance.now(), brief ? 110 : 200); recordUsage(0, shown.length, false);
          }
          }
        }
      } }
    else await demoStream(onSentence, ac.signal);
    active.finish?.();
    if (my !== turn) return;
    mem = addExchange(mem, text, (moodTag ? `[mood:${moodTag}] ` : '') + shown);
    persistMemory();
    if (rit?.kind === 'weekly' && shown) tools.offerNote({ title: weeklyNoteTitle(new Date()), category: 'Weekly', text });
    if (settings.workerUrl && settings.useMemory) setTimeout(() => void consolidate(), 2500);
    mRec = { turn: my, viaSpeech: String(viaSpeech), mode: settings.workerUrl ? 'worker' : 'demo', sendToFirstSentenceMs: Math.round((timings.firstSentenceAt ?? performance.now()) - tSend), sendToVoiceMs: tAudio ? Math.round(tAudio - tSend) : -1, voice: active === neural ? 'ai' : 'system', ...(active === neural ? { aiRtf: Number(neural.rtf.toFixed(2)), aiGaps: neural.lastGaps } : {}) };
    metrics.push(mRec);
    if (metrics.length > 10) metrics.shift();
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    const code = e instanceof ChatError ? e.code : 'error';
    replyEl.textContent = code === 'model_unavailable' ? 'My language model was retired by the provider. The owner needs to set a new LLM_MODEL in the Worker (see README, section Model change).' : code === 'rate_limited' ? 'Slow down a little, I need a moment.' : code === 'network' ? 'I cannot reach my brain right now. Check the connection or the Worker address in settings.' : 'Something went wrong (' + code + '). Try again.';
    player.setMood('neutral');
  } finally {
    if (my === turn) { abort = null; if (!active.speaking) { idleChip(); player.speaking = false; } }
  }
}

// ---- Gedächtnis: Zusammenfassung und Faktenvorschläge im Hintergrund
async function consolidate() {
  if (consolidating || !needsConsolidation(mem) || abort || anySpeaking() || !navigator.onLine) return;
  consolidating = true;
  try {
    let out = '';
    const cm = consolidationMessages(mem); recordUsage(cm.reduce((a, m) => a + m.content.length, 0), 0);
    await streamChat(settings.workerUrl, cm, (x) => { out += ' ' + x; }, undefined, fetch, () => performance.now(), 320);
    recordUsage(0, out.length, false);
    const before = pendingCount(mem);
    mem = applyConsolidation(mem, out, Date.now(), () => Math.random().toString(36).slice(2, 10));
    persistMemory();
    if (pendingCount(mem) > before) setChip('New memory suggestion');
  } catch { /* beim nächsten Gespräch erneut */ } finally { consolidating = false; }
}

// ---- Eingabe
$('bar').addEventListener('submit', (e) => { e.preventDefault(); greetingPending = ''; unlockAudio(); const i = $('txt') as HTMLInputElement; const t = i.value; i.value = ''; void send(t); });
$('mic').addEventListener('click', () => {
  if (listener.active) { listener.stop(); return; }
  stopSpeech(); abort?.abort(); abort = null; player.speaking = false; // Unterbrechen
  youEl.textContent = ''; replyEl.textContent = '';
  // Spracherkennung muss direkt in der Nutzergeste starten (iOS), nicht verzögert.
  listener.start();
  unlockAudio(); // nach dem Start der Erkennung
});

// ---- Nutzungsanzeige (Schätzung, nur auf diesem Gerät)
function recordUsage(inChars: number, outChars: number, count = true) {
  try { localStorage.setItem('companion.usage', JSON.stringify(addUsage(parseUsage(localStorage.getItem('companion.usage')), new Date(), inChars, outChars, count))); } catch { /* ohne Speicher */ }
}
const showUsage = () => { $('s-usage').textContent = settings.workerUrl ? usageText(parseUsage((() => { try { return localStorage.getItem('companion.usage'); } catch { return null; } })()), new Date()) : ''; };

$('m-pass-show').addEventListener('change', () => { ($('m-pass') as HTMLInputElement).type = ($('m-pass-show') as HTMLInputElement).checked ? 'text' : 'password'; });

// ---- Begrüßung (nur Text; Ton braucht zuerst eine Berührung)
let greeted = false;
let greetingPending = '', greetingAt = 0, userTapped = false;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ls = (k: string): string => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ohne Speicher */ } };
function firstSeen(): number | null { let v = Number(ls('companion.firstSeen')); if (!(v > 0)) { v = Date.now(); lsSet('companion.firstSeen', String(v)); } return v; }
const todaysOccasions = (d = new Date()) => occasionsFor(d, { birthday: settings.birthday, custom: settings.customDates, firstSeen: firstSeen() });
function chatContext() { const d = new Date(); return contextLine(daypart(d), WEEKDAYS[d.getDay()], todaysOccasions(d).map((o) => o.hint), outfitHint(currentOutfit)); }
const occasionSeen = (id: string, d: Date) => ls('companion.occasionSeen') === `${dayKey(d)}|` + id || ls('companion.occasionSeen').split(',').includes(`${dayKey(d)}|${id}`);
function markOccasion(id: string, d: Date) { const keep = ls('companion.occasionSeen').split(',').filter((x) => x.startsWith(dayKey(d) + '|')); lsSet('companion.occasionSeen', [...keep, `${dayKey(d)}|${id}`].join(',')); }

// ---- Look: Szene, Schnee, Kopfbedeckung, Kleidungsfarben
const stage = new Stage($('stage') as HTMLElement, $('bg'), $('fx'));
/** Prüft, ob Zahnrad, Mikrofon, Textfeld und Senden wirklich antippbar sind; sonst wird die Bühne durchlässig gemacht. */
let blockedNow: string[] = [];
function uiGuard() {
  if (!($('setup') as HTMLElement).hidden || document.querySelector('dialog[open]')) return;
  const probe = (id: string) => { const el = document.getElementById(id); if (!el) return 'absent' as const; const r = el.getBoundingClientRect(); if (!r.width || !r.height) return 'absent' as const; const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t && el.contains(t) ? 'ok' as const : 'blocked' as const; };
  blockedNow = findBlocked(MUST_BE_TAPPABLE, probe);
  if (blockedNow.length) document.body.classList.add('ui-safe');
}
function applyLookNow() {
  const now = new Date(), occ = todaysOccasions(now);
  player.applyLook({ tops: settings.topsTint, bottoms: settings.bottomsTint, hat: resolveHat(settings.hat as Hat, occ) });
  const scene = resolveScene(settings.scene as Scene, now, occ);
  void stage.setScene(scene, resolveDecor(settings.decor as Decor, scene, now)); player.setLighting(LIGHTS[scene]); applyEffects();
}

// Sprechen: Begrüßung, Anlass oder Erinnerung. iOS erlaubt Ton erst nach einer Berührung.
function speakGreeting() {
  const text = greetingPending;
  if (!text) return;
  if (Date.now() - greetingAt > 120_000) { greetingPending = ''; return; }
  if (!userTapped || abort || anySpeaking() || listener.active) return;
  const v = currentVoice();
  if (v === speaker && settings.engine === 'ai') return; // KI-Stimme lädt noch: wartet, statt mit fremder Stimme zu sprechen
  greetingPending = '';
  v.begin(); v.say(text); v.finish?.();
}
document.addEventListener('click', (e) => {
  const t = e.target as Element | null;
  if (t?.closest('#mic')) { greetingPending = ''; return; } // wer spricht, braucht keine Begrüßung
  if (t?.closest('dialog, #setup')) return;
  userTapped = true;
  if (greetingPending) { unlockAudio(); speakGreeting(); }
}, true);

function deliver(g: { mood: Mood; text: string }, gesture: GestureName | null = 'wave', speak = true) {
  replyEl.textContent = g.text; player.setMood(g.mood); markSeen();
  if (gesture) player.gesture(gesture);
  greetingAt = Date.now(); if (speak) { greetingPending = g.text; speakGreeting(); }
  setTimeout(() => { if (!anySpeaking() && !abort) player.setMood('neutral'); }, 4000);
}
function reminderDue(now = new Date()) { return workEndDue({ now, workEnd: settings.workEnd, lastDay: ls('companion.workEndDay') }); }
function checkReminder() {
  if (!greeted || abort || anySpeaking() || listener.active || document.hidden || !reminderDue()) return;
  lsSet('companion.workEndDay', workEndKey(new Date()));
  deliver(workEndLine(), 'tease');
}
setInterval(checkReminder, 30_000);
// Ruhige Rituale: Sonntags-Check-in und Tagesabschluss (nur bei offener App, nur Text, wenn nicht anders eingestellt)
const ritualSettings = (): RitualSettings => ({ weeklyOn: settings.ritualWeekly, nightOn: settings.ritualNight, nightTime: settings.ritualNightTime });
const ritualNow = (now = new Date()): RitualKind | null => ritualDue({ now, settings: ritualSettings(), lastWeekly: ls('companion.ritualWeekly'), lastNight: ls('companion.ritualNight') });
function deliverRitual(kind: RitualKind, now = new Date()) {
  if (kind === 'weekly') { lsSet('companion.ritualWeekly', weekKeyOf(now)); if (ritualDue({ now, settings: { ...ritualSettings(), weeklyOn: false }, lastWeekly: '', lastNight: ls('companion.ritualNight') }) === 'night') lsSet('companion.ritualNight', nightKeyOf(now)); }
  else lsSet('companion.ritualNight', nightKeyOf(now));
  ritual = { kind, at: Date.now() };
  deliver(ritualLine(kind), null, settings.ritualSpeak);
}
function checkRitual() {
  if (!greeted || abort || anySpeaking() || listener.active || document.hidden || !currentOutfit || greetingPending) return;
  if (Date.now() - lastActivity < 60_000 || document.querySelector('dialog[open]')) return;
  const k = ritualNow(); if (k) deliverRitual(k);
}
setInterval(checkRitual, 60_000);
setInterval(() => { if (!document.hidden && ($('setup') as HTMLElement).hidden) applyLookNow(); }, 5 * 60_000); // Tageszeit nachführen, auch wenn die App lange im Vordergrund bleibt
// Spontane Rückfrage aus dem Gedächtnis: nur bei offener App und längerer Ruhe, selten (höchstens 3 pro Tag).
let lastActivity = Date.now();
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { lastActivity = Date.now(); }, true);
function checkProactive() {
  if (!greeted || document.hidden || !currentOutfit) return;
  const now = Date.now(), day = dayKey(new Date());
  const [dk, cnt] = (ls('companion.askDay') ?? '').split('|'); const asksToday = dk === day ? Number(cnt) || 0 : 0;
  const busy = !!abort || anySpeaking() || listener.active || !!greetingPending || dlg.open || !($('setup') as HTMLElement).hidden || !!document.querySelector('dialog[open]');
  if (!proactiveDue({ now, idleMs: now - lastActivity, lastAsk: Number(ls('companion.askAt')) || 0, asksToday, greetedAt: greetingAt, busy })) return;
  const line = proactiveLine(mem); if (!line) return;
  lsSet('companion.askAt', String(now)); lsSet('companion.askDay', `${day}|${asksToday + 1}`);
  deliver(line, 'glance'); lastActivity = now;
}
setInterval(checkProactive, 30_000);
// Sparmodus: bleibt die Bildrate über mehrere Sekunden unter 24/s, werden Partikel und Auflösung reduziert.
const effectiveFx = (): 'full' | 'light' => settings.effects === 'auto' ? (ls('companion.lowPerf') === '1' ? 'light' : 'full') : settings.effects;
function applyEffects() { const m = effectiveFx(); stage.setEffects(m); player.setLowQuality(m === 'light'); }
setInterval(() => {
  if (document.hidden || !player.loaded || settings.effects !== 'auto' || stage.mode === 'light') return;
  if (needsLowMode(player.stats.summary())) { lsSet('companion.lowPerf', '1'); applyEffects(); }
}, 6000);
let hiddenAt = 0;
let guardT = 0; window.addEventListener('resize', () => { clearTimeout(guardT); guardT = window.setTimeout(uiGuard, 400); });
document.addEventListener('visibilitychange', () => {
  stage.setPaused(document.hidden);
  if (document.hidden) { hiddenAt = Date.now(); return; }
  applyLookNow(); void ensureOutfit();
  // iOS hält die App im Speicher: nach längerer Pause (oder neuem Tag) wie beim Start begrüßen, damit Anlässe und "schon wieder da?" greifen.
  if (greeted && hiddenAt && !abort && !anySpeaking() && !listener.active && (Date.now() - hiddenAt > 20 * 60_000 || dayKey(new Date(hiddenAt)) !== dayKey(new Date()))) { greeted = false; showGreeting(true); }
  checkReminder();
});

function showGreeting(force = false) {
  if (greeted || abort || anySpeaking() || (!force && replyEl.textContent)) return;
  greeted = true;
  const now = new Date();
  const occ = todaysOccasions(now).find((o) => !occasionSeen(o.id, now));
  if (occ) { markOccasion(occ.id, now); deliver({ mood: occ.mood, text: occ.text }, occ.mood === 'happy' ? 'bounce' : 'wave'); return; }
  if (reminderDue(now)) { lsSet('companion.workEndDay', workEndKey(now)); deliver(workEndLine(), 'tease'); return; }
  const rk = ritualNow(now); if (rk) { deliverRitual(rk, now); return; }
  const g = greeting({ now, lastSeen: lastSeen(), mem });
  deliver(g, g.text.startsWith('Back already') || g.text.startsWith('Oh, you came back') ? null : 'wave');
}
function lastSeen(): number | null { const v = Number(ls('companion.lastSeen')); return v > 0 ? v : null; }
function markSeen() { lsSet('companion.lastSeen', String(Date.now())); }

// ---- Modell und Outfits
let outfitLoading = false;
const cvEl = $('cv') as HTMLCanvasElement;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Lädt ein Outfit-Modell in den Player (mit kurzem Überblenden, wenn schon eines steht). */
async function applyModel(blob: Blob, outfit: OutfitId) {
  const first = currentOutfit === null;
  if (first) setChip('Loading model…'); else { cvEl.style.opacity = '0'; await sleep(320); }
  $('setup-msg').textContent = '';
  try {
    const info = await player.loadBlob(blob);
    currentOutfit = outfit; player.sleepy = outfit === 'pajama'; applyVoiceOpts();
    ($('setup') as HTMLElement).hidden = true;
    metrics.push({ model: info.sizeMB + ' MB', loadMs: info.loadMs, outfit });
    applyLookNow(); setTimeout(uiGuard, 600);
    if (first) { idleChip(); showGreeting(); }
  } catch (e) {
    if (first) { ($('setup') as HTMLElement).hidden = false; $('setup-msg').textContent = e instanceof Error ? e.message : 'Could not load the model.'; setChip('No model'); }
    else console.warn('outfit load failed', e);
    throw e;
  } finally { cvEl.style.opacity = '1'; }
}

/** Wählt das passende Outfit (Einstellung, Tageszeit, Anlass, Rückfall) und lädt es. Wechselt nie mitten im Gespräch. */
async function ensureOutfit(force = false) {
  if (outfitLoading) return;
  if (!force && currentOutfit && (abort || anySpeaking() || listener.active)) return;
  outfitLoading = true;
  try {
    const now = new Date();
    const avail = await availableOutfits();
    const want = pickOutfit(wantedOutfit(settings.outfit, now, todaysOccasions(now)), avail);
    if (!want) { ($('setup') as HTMLElement).hidden = false; if (!currentOutfit) setChip('No model'); return; }
    if (want === currentOutfit) return;
    const blob = await loadOutfit(want);
    if (blob) await applyModel(blob, want);
  } catch { /* Fehler sind bereits behandelt; das alte Outfit bleibt */ } finally { outfitLoading = false; refreshSlots(); }
}

/** Datei in einen Platz importieren: Texturen auf 1024 px verkleinern, speichern, gegebenenfalls sofort anzeigen. */
async function importOutfit(o: OutfitId, f: File) {
  const st = document.getElementById('slot-' + o); if (st) st.textContent = 'Shrinking textures… (may take up to a minute)';
  try {
    const small = await shrinkModel(f, 1024);
    await saveOutfit(o, small);
    ($('setup') as HTMLElement).hidden = true;
    if (currentOutfit === null || currentOutfit === o) await applyModelFromSlot(o); else await ensureOutfit(true);
  } catch (e) { if (st) st.textContent = e instanceof Error ? e.message : 'Could not import.'; return; }
  refreshSlots();
}
async function applyModelFromSlot(o: OutfitId) { const b = await loadOutfit(o); if (b) { try { await applyModel(b, o); } catch { /* Meldung steht im Setup-Dialog */ } } }

let slotTok = 0;
function refreshSlots() {
  const tok = ++slotTok;
  void availableOutfits().then(async (avail) => {
    for (const o of OUTFITS) {
      if (tok !== slotTok) return;
      const st = document.getElementById('slot-' + o); if (!st) continue;
      let txt = 'empty';
      if (avail.includes(o)) { const b = await loadOutfit(o); txt = (b ? (b.size / 1048576).toFixed(1) + ' MB' : 'stored') + (currentOutfit === o ? ' · wearing' : ''); }
      st.textContent = txt;
    }
  });
}
const slotFile = document.createElement('input'); slotFile.type = 'file'; slotFile.hidden = true; document.body.append(slotFile);
let slotTarget: OutfitId = 'casual';
slotFile.addEventListener('change', () => { const f = slotFile.files?.[0]; slotFile.value = ''; if (f) void importOutfit(slotTarget, f); });
(() => {
  const ul = $('outfit-slots');
  ul.replaceChildren(...OUTFITS.map((o) => {
    const li = document.createElement('li'); const lab = document.createElement('span'); lab.append(OUTFIT_LABEL[o] + ': ');
    const st = document.createElement('em'); st.id = 'slot-' + o; st.textContent = '…'; lab.append(st);
    const pick = document.createElement('button'); pick.type = 'button'; pick.textContent = 'Choose file'; pick.addEventListener('click', () => { slotTarget = o; slotFile.click(); });
    const del = document.createElement('button'); del.type = 'button'; del.textContent = 'Remove';
    del.addEventListener('click', async () => { await deleteOutfit(o); refreshSlots(); void ensureOutfit(true); });
    li.append(lab, pick, del); return li;
  }));
})();
$('model-file').addEventListener('change', (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) { $('setup-msg').textContent = 'Preparing…'; void importOutfit('casual', f); } });
setInterval(() => { if (!document.hidden) void ensureOutfit(); }, 5 * 60_000);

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
const persist = () => { neural.voice = isKnownVoice(settings.aiVoice) ? settings.aiVoice : DEFAULT_AI_VOICE; saveSettings(settings); applyVoiceOpts(); listener.lang = settings.recLang; idleChip(); pushSyncSoon(); };
const prefsNow = (): PushPrefs => ({ tz: deviceTz(), workEnd: settings.workEnd, workEndOn: settings.pushWorkEnd, occasionsOn: settings.pushOcc });
let pushT = 0; const pushSyncSoon = () => { clearTimeout(pushT); pushT = window.setTimeout(() => { void syncPush(settings.workerUrl, prefsNow()); }, 1200); };
function diag() {
  const i = player.info;
  return JSON.stringify({ standalone: isStandalone(), mode: settings.workerUrl ? 'worker' : 'demo', render: i, uiBlocked: blockedNow, effects: stage.mode, lowPerf: ls('companion.lowPerf') === '1', last: metrics.slice(-5) }, null, 1);
}
$('gear').addEventListener('click', () => {
  showUsage(); sWorker.value = settings.workerUrl; sLang.value = settings.recLang; sPitch.value = String(settings.pitch); sRate.value = String(settings.rate); ($('s-usemem') as HTMLInputElement).checked = settings.useMemory; sEngine.value = settings.engine; sAi.value = neural.voice; sAiSpeed.value = String(settings.aiSpeed); $('s-aispeed-v').textContent = sAiSpeed.value; showAi(); $('s-memory').textContent = pendingCount(mem) ? `Memory (${pendingCount(mem)} new)` : 'Memory'; fillVoices(); syncMoments();
  $('s-diag').textContent = diag(); dlg.showModal();
});
sWorker.addEventListener('change', () => { settings.workerUrl = sWorker.value.trim(); persist(); });
sLang.addEventListener('change', () => { settings.recLang = sLang.value; persist(); });
sVoice.addEventListener('change', () => { settings.voiceName = sVoice.value; persist(); });
sPitch.addEventListener('input', () => { settings.pitch = Number(sPitch.value); persist(); });
sRate.addEventListener('input', () => { settings.rate = Number(sRate.value); persist(); });

// Look und Momente
const sOutfit = $('s-outfit') as HTMLSelectElement, sFx = $('s-fx') as HTMLSelectElement, sScene = $('s-scene') as HTMLSelectElement, sDecor = $('s-decor') as HTMLSelectElement, sHat = $('s-hat') as HTMLSelectElement, sTops = $('s-tops') as HTMLSelectElement, sBottoms = $('s-bottoms') as HTMLSelectElement;
const sWorkEnd = $('s-workend') as HTMLInputElement, sBdM = $('s-bd-m') as HTMLSelectElement, sBdD = $('s-bd-d') as HTMLSelectElement, sCustom = $('s-custom') as HTMLTextAreaElement;
for (const sel of [sTops, sBottoms]) sel.replaceChildren(...TINTS.map((t) => { const o = document.createElement('option'); o.value = t.id; o.textContent = t.label; return o; }));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const opt = (v: string, t: string) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; };
sBdM.replaceChildren(opt('', 'Month'), ...MONTHS.map((m, i) => opt(String(i + 1), m)));
function fillDays(month: number, keep: number) { sBdD.replaceChildren(opt('', 'Day'), ...Array.from({ length: month ? daysInMonth(month) : 31 }, (_, i) => opt(String(i + 1), String(i + 1)))); sBdD.value = keep && keep <= (month ? daysInMonth(month) : 31) ? String(keep) : ''; }
fillDays(0, 0);
const commitBirthday = () => { const m = Number(sBdM.value), d = Number(sBdD.value); fillDays(m, d); settings.birthday = m && d ? (monthDayFrom(m, Number(sBdD.value)) ?? '') : ''; persist(); applyLookNow(); };
sBdM.addEventListener('change', commitBirthday); sBdD.addEventListener('change', commitBirthday);
const syncMoments = () => { liveOn.checked = settings.liveData; pWe.checked = settings.pushWorkEnd; pOcc.checked = settings.pushOcc; void refreshPushUi(); sOutfit.value = settings.outfit; refreshSlots(); sFx.value = settings.effects; sScene.value = settings.scene; sDecor.value = settings.decor; sHat.value = settings.hat; sTops.value = settings.topsTint; sBottoms.value = settings.bottomsTint; sWorkEnd.value = settings.workEnd; const bd = normalizeMonthDay(settings.birthday); const [bm, bdd] = bd ? bd.split('-').map(Number) : [0, 0]; sBdM.value = bm ? String(bm) : ''; fillDays(bm, bdd); sCustom.value = settings.customDates; };
sOutfit.addEventListener('change', () => { settings.outfit = sOutfit.value as typeof settings.outfit; persist(); void ensureOutfit(true); });
sFx.addEventListener('change', () => { settings.effects = sFx.value as typeof settings.effects; if (settings.effects === 'auto') lsSet('companion.lowPerf', ''); persist(); applyEffects(); });
sScene.addEventListener('change', () => { settings.scene = sScene.value as Scene; persist(); applyLookNow(); });
sDecor.addEventListener('change', () => { settings.decor = sDecor.value as Decor; persist(); applyLookNow(); });
sHat.addEventListener('change', () => { settings.hat = sHat.value as Hat; persist(); applyLookNow(); });
sTops.addEventListener('change', () => { settings.topsTint = sTops.value; persist(); applyLookNow(); });
sBottoms.addEventListener('change', () => { settings.bottomsTint = sBottoms.value; persist(); applyLookNow(); });
// iOS löst "change" bei Textfeldern oft erst spät oder gar nicht aus, wenn man direkt auf "Done" tippt: bei jeder Eingabe und beim Schließen übernehmen.
const commitText = () => { settings.workEnd = sWorkEnd.value; settings.customDates = sCustom.value.slice(0, 400); persist(); applyLookNow(); };
sCustom.addEventListener('input', commitText); sWorkEnd.addEventListener('input', commitText); dlg.addEventListener('close', commitText);

function sayTest() { unlockAudio(); stopSpeech(); const v = currentVoice(); v.begin(); v.say("Hello, I'm Mika. Nice to finally meet you."); v.finish?.(); }
const PRESETS: Record<string, [number, number]> = { calm: [1.0, 0.95], cheeky: [1.2, 1.1], bright: [1.35, 1.15] };
document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.addEventListener('click', () => {
  const [pitch, rate] = PRESETS[b.dataset.preset ?? 'calm'];
  settings.pitch = pitch; settings.rate = rate; sPitch.value = String(pitch); sRate.value = String(rate); persist();
  sayTest();
}));
$('s-test').addEventListener('click', () => sayTest());
$('s-clear').addEventListener('click', () => { mem = clearMessages(mem); persistMemory(); youEl.textContent = ''; replyEl.textContent = ''; });
$('s-model').addEventListener('click', () => { dlg.close(); ($('setup') as HTMLElement).hidden = false; });
$('s-del').addEventListener('click', async () => { await deleteModel(); currentOutfit = null; dlg.close(); ($('setup') as HTMLElement).hidden = false; });
$('s-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(diag()); $('s-copy').textContent = 'Copied ✓'; } catch { $('s-diag').textContent = diag(); } });



// ---- KI-Stimme (auf dem Gerät)
const sEngine = $('s-engine') as HTMLSelectElement, sAi = $('s-aivoice') as HTMLSelectElement;
sAi.replaceChildren(...AI_VOICES.map((v) => { const o = document.createElement('option'); o.value = v.id; o.textContent = v.label; return o; }));
function showAi() {
  const t: Record<string, string> = { off: 'Not downloaded yet.', loading: neural.status === 'loading' ? aiDetail : '', ready: 'Ready. Runs on this device.', error: 'Could not load: ' + aiDetail + ' Using the system voice.' };
  $('s-ai-status').textContent = t[neural.status] ?? '';
  ($('s-ai-dl') as HTMLButtonElement).disabled = neural.status === 'loading' || neural.status === 'ready';
  ($('s-ai-dl') as HTMLButtonElement).textContent = neural.status === 'ready' ? 'Downloaded' : 'Download AI voice (about 56 MB)';
}
let aiDetail = '';
neural.onStatus = (s, d) => { aiDetail = d; showAi(); if (s === 'ready') speakGreeting(); };
sEngine.addEventListener('change', () => { settings.engine = sEngine.value === 'ai' ? 'ai' : 'system'; persist(); if (settings.engine === 'ai') void neural.load(); showAi(); });
sAi.addEventListener('change', () => { settings.aiVoice = sAi.value; persist(); });
const sAiSpeed = $('s-aispeed') as HTMLInputElement;
sAiSpeed.addEventListener('input', () => { settings.aiSpeed = Number(sAiSpeed.value); $('s-aispeed-v').textContent = sAiSpeed.value; persist(); });
$('s-ai-dl').addEventListener('click', () => { void neural.load(); });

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
  const pass = ($('m-pass') as HTMLInputElement).value;
  if (pass && pass.length < MIN_PASSWORD) { $('m-msg').textContent = `Use at least ${MIN_PASSWORD} characters for the password, or leave it empty.`; return; }
  let text = exportWithWiki(exportJson(mem), tools.wikiList());
  try {
    if (pass) {
      text = await encryptText(text, pass);
      // Gegenprobe: die Datei muss sich mit demselben Passwort wieder öffnen lassen
      if ((await decryptText(text, pass)) === null) { $('m-msg').textContent = 'Encryption self-check failed. Nothing was saved.'; return; }
    }
  } catch { $('m-msg').textContent = 'Encryption is not available here.'; return; }
  try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = pass ? 'mika-memory-encrypted.json' : 'mika-memory.json'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); $('m-msg').textContent = pass ? `Exported, encrypted (password with ${pass.length} characters, checked).` : 'Exported (not encrypted).'; }
  catch { try { await navigator.clipboard.writeText(text); } catch { /* ignorieren */ } }
});
$('m-import').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0]; if (!f) return;
  let text = await f.text();
  if (isEncrypted(text)) {
    const pass = ($('m-pass') as HTMLInputElement).value;
    if (!pass) { $('m-msg').textContent = 'This file is encrypted. Enter the password above, then choose the file again.'; input.value = ''; return; }
    if (inspectEncrypted(text) === 'damaged') { $('m-msg').textContent = `This file is damaged or incomplete (${text.length} characters read). Export it again.`; input.value = ''; return; }
    $('m-msg').textContent = 'Checking password …';
    const plain = await decryptWithVariants(text, pass);
    if (plain === null) { $('m-msg').textContent = `Wrong password. You typed ${pass.length} characters. Tap "Show password" to check capital letters and spaces.`; input.value = ''; return; }
    text = plain;
  }
  const m = importJson(text);
  $('m-msg').textContent = m ? 'Imported.' : 'That file is not a valid memory export.';
  if (m) { mem = m; persistMemory(); renderMemory(); const w = wikiFromExport(text); if (w.length) tools.mergeImported(w); }
  input.value = '';
});
$('m-wipe').addEventListener('click', () => { if ($('m-wipe').dataset.armed !== '1') { $('m-wipe').dataset.armed = '1'; $('m-wipe').textContent = 'Tap again to delete everything'; setTimeout(() => { $('m-wipe').dataset.armed = ''; $('m-wipe').textContent = 'Delete all memory'; }, 4000); return; } mem = emptyMemory(); persistMemory(); renderMemory(); $('m-wipe').dataset.armed = ''; $('m-wipe').textContent = 'Delete all memory'; });

// ---- Benachrichtigungen (Push) und Kalender-Absicherung
const pStatus = $('push-status'), pOn = $('push-on') as HTMLButtonElement, pOff = $('push-off') as HTMLButtonElement, pTest = $('push-test') as HTMLButtonElement;
const liveOn = $('live-on') as HTMLInputElement;
$('app-version').textContent = 'Stufe ' + APP_VERSION;
const awakeOn = $('timer-awake') as HTMLInputElement; awakeOn.checked = settings.timerAwake; awakeOn.addEventListener('change', () => { settings.timerAwake = awakeOn.checked; persist(); });
const rW = $('rit-weekly') as HTMLInputElement, rN = $('rit-night') as HTMLInputElement, rT = $('rit-time') as HTMLInputElement, rS = $('rit-speak') as HTMLInputElement;
rW.checked = settings.ritualWeekly; rN.checked = settings.ritualNight; rT.value = settings.ritualNightTime; rS.checked = settings.ritualSpeak;
rW.addEventListener('change', () => { settings.ritualWeekly = rW.checked; persist(); }); rN.addEventListener('change', () => { settings.ritualNight = rN.checked; persist(); });
rT.addEventListener('change', () => { settings.ritualNightTime = /^\d{2}:\d{2}$/.test(rT.value) ? rT.value : '22:30'; rT.value = settings.ritualNightTime; persist(); }); rS.addEventListener('change', () => { settings.ritualSpeak = rS.checked; persist(); });
const scOn = $('cal-shortcut') as HTMLInputElement, scName = $('cal-shortcut-name') as HTMLInputElement; scOn.checked = settings.calShortcut; scName.value = settings.calShortcutName; scOn.addEventListener('change', () => { settings.calShortcut = scOn.checked; persist(); }); scName.addEventListener('change', () => { settings.calShortcutName = cleanShortcutName(scName.value); scName.value = settings.calShortcutName; persist(); });
liveOn.addEventListener('change', () => { settings.liveData = liveOn.checked; persist(); });
$('live-test').addEventListener('click', async () => { const el = $('live-status'); el.textContent = 'Testing…'; el.textContent = await diagnoseLive(); });
const pWe = $('push-workend') as HTMLInputElement, pOcc = $('push-occ') as HTMLInputElement;
const PUSH_TEXT: Record<PushState, string> = {
  unsupported: 'This browser cannot receive push notifications. The calendar backup below still works.',
  'needs-install': 'Notifications only work in the installed app: open Mika from the Home Screen icon (Safari → Share → Add to Home Screen).',
  denied: 'Notifications are blocked. Allow them in iPhone Settings → Notifications → Mika, then come back.',
  off: 'Notifications are off.', on: 'Notifications are on.',
};
async function refreshPushUi(extra = '') {
  const st = await pushState();
  pStatus.textContent = extra || PUSH_TEXT[st];
  pOn.hidden = st === 'on'; pOff.hidden = st !== 'on'; pTest.hidden = st !== 'on';
  pOn.disabled = st === 'unsupported' || st === 'needs-install' || st === 'denied';
}
pWe.addEventListener('change', () => { settings.pushWorkEnd = pWe.checked; persist(); });
pOcc.addEventListener('change', () => { settings.pushOcc = pOcc.checked; persist(); });
pOn.addEventListener('click', async () => {
  pOn.disabled = true; pStatus.textContent = 'Turning on…';
  const r = await enablePush(settings.workerUrl, prefsNow());
  await refreshPushUi(r.ok ? 'Notifications are on. Tap "Send test" to try it.' : r.error);
});
pOff.addEventListener('click', async () => { await disablePush(settings.workerUrl); await refreshPushUi(); });
pTest.addEventListener('click', async () => {
  const r = await testPush(settings.workerUrl, 10);
  pStatus.textContent = r.ok ? 'Test sent. Lock your phone now: it should arrive within about 10 seconds.' : (r.error ?? 'Test failed.');
});
$('ics-btn').addEventListener('click', async () => {
  const ics = buildIcs({ birthday: settings.birthday, custom: settings.customDates, workEnd: settings.workEnd });
  if (!icsHasEvents(ics)) { pStatus.textContent = 'Nothing to add yet: set a birthday, own dates or a closing time under Moments first.'; return; }
  const file = new File([ics], 'mika.ics', { type: 'text/calendar' });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) { if ((e as Error).name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = 'mika.ics'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});

// ---- Start
(async () => {
  idleChip();
  mem = await loadMemory(); updateDot();
  if (settings.engine === 'ai') setTimeout(() => void neural.load(), 1500);
  try { await ensureOutfit(true); } catch { ($('setup') as HTMLElement).hidden = false; setChip('No model'); }
})();
