/**
 * Stufe 6: Timer, Kalendertermine (.ics) und lokales Wiki. Alles bleibt auf dem Gerät.
 * Aktionen liefern feste Antworttexte (kein Sprachmodell nötig, daher verlässlich).
 */
import { addTimer, ago, formatRemaining, parseTimers, removeTimers, splitTimers, type Timer } from '../core/timers';
import { addNote, categories, deleteEntry, filterWiki, mergeWiki, saveEntry, WIKI, wikiContext, type WikiEntry } from '../core/wiki';
import { describeNeed, describeTimer, describeWhen, type Action, type ActionMemo } from '../core/actions';
import { buildEventIcs } from '../core/ics';
import { shortcutUrl } from '../core/shortcut';
import { loadWiki, saveWiki } from '../store/wikiStore';

const TKEY = 'companion.timers.v1', HKEY = 'companion.timerHint';
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignorieren */ } };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 8));

export interface ToolsDeps { announce: (text: string) => void; awake: () => boolean; shortcut: () => string | null }
export interface ExecResult { reply: string; memo?: Omit<ActionMemo, 'at'> }

export class Tools {
  private wiki: WikiEntry[] = [];
  private timers: Timer[] = parseTimers(lsGet(TKEY));
  private tick = 0;
  private lock: { release(): Promise<void> } | null = null;
  private pending: { title: string; start: Date } | null = null;
  private saveT = 0;
  constructor(private d: ToolsDeps) {}

  async init() {
    this.wiki = await loadWiki();
    this.initWikiUi();
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.flush(); else this.check(true); void this.syncLock(); });
    window.addEventListener('pagehide', () => this.flush());
    window.addEventListener('pageshow', () => this.check(true));
    this.check(true); this.render();
  }

  // ---- Wiki
  wikiList = (): WikiEntry[] => this.wiki;
  wikiContext = (text: string): string => wikiContext(this.wiki, text);
  mergeImported(list: WikiEntry[]) { this.wiki = mergeWiki(this.wiki, list); this.persistWiki(); this.renderWiki(); }
  private persistWiki() { this.flush(); }
  private flush() { clearTimeout(this.saveT); void saveWiki(this.wiki).catch(() => {}); }

  // ---- Aktionen
  execute(a: Action): ExecResult {
    switch (a.kind) {
      case 'need': return { reply: describeNeed(a), memo: { what: a.what, title: a.title } };
      case 'timer': return { reply: this.startTimer(a.seconds, a.name) };
      case 'timer-cancel': return { reply: this.cancelTimer(a.name) };
      case 'wiki-open': this.openWiki(); return { reply: '[mood:happy] Here is your wiki.' };
      case 'remind': {
        if (a.past) return { reply: '[mood:thinking] That time has already passed. When should I remind you?', memo: { what: 'time', title: a.title } };
        const title = a.title[0].toUpperCase() + a.title.slice(1);
        this.pending = { title, start: a.when }; this.renderActions();
        return { reply: `[mood:happy] Okay: ${describeWhen(a.when)}, ${title}. Tap Add to Calendar to save it.${a.hadTime ? '' : ' I used 09:00 because you gave no time.'}` };
      }
      case 'note': {
        const r = addNote(this.wiki, { title: a.title, category: a.category, text: a.text }, Date.now(), uid);
        if (r.status === 'empty') return { reply: '[mood:thinking] What should I write down?' };
        if (r.status === 'full') return { reply: `[mood:neutral] Your wiki is full (${WIKI.maxEntries} notes). Please delete some first.` };
        if (r.status === 'exists') return { reply: `[mood:neutral] That is already in “${r.entry?.title ?? a.title}”.` };
        this.wiki = r.list; this.persistWiki(); this.renderWiki();
        return { reply: r.status === 'appended' ? `[mood:happy] Added to “${r.entry!.title}” in your wiki.` : `[mood:happy] Saved “${r.entry!.title}” in your wiki under ${r.entry!.category}.` };
      }
    }
  }

  // ---- Timer
  private startTimer(seconds: number, name: string): string {
    const r = addTimer(this.timers, seconds, name, Date.now(), uid());
    if (!r.ok) return r.reason === 'too_short' ? '[mood:neutral] That is too short. The minimum is 5 seconds.' : r.reason === 'too_long' ? '[mood:neutral] That is longer than 24 hours. Please use a calendar entry for that.' : '[mood:neutral] You already have 5 timers running. Cancel one first.';
    this.timers = r.list; this.saveTimers(); this.render(); void this.syncLock();
    let t = `[mood:happy] Timer set: ${describeTimer(seconds, name)}.`;
    if (!lsGet(HKEY)) { lsSet(HKEY, '1'); t += ' I can only ring while the app is open. If your iPhone pauses me in the background, I will tell you when you come back.'; }
    return t;
  }
  private cancelTimer(name: string): string {
    const run = splitTimers(this.timers, Date.now()).running;
    if (!run.length) return '[mood:neutral] No timer is running.';
    const n = name.toLowerCase().trim();
    const hit = n ? run.filter((t) => t.name.toLowerCase().includes(n) || n.includes(t.name.toLowerCase() || '\u0000')) : [];
    if (n && !hit.length && run.length > 1) return `[mood:neutral] I have no timer called ${name}.`;
    const gone = hit.length ? hit : run;
    this.timers = removeTimers(this.timers, (t) => gone.includes(t)); this.saveTimers(); this.render(); void this.syncLock();
    return gone.length === 1 ? `[mood:neutral] Cancelled the ${gone[0].name || describeTimer(gone[0].seconds, '')} timer.` : '[mood:neutral] Cancelled all timers.';
  }
  private saveTimers() { lsSet(TKEY, JSON.stringify(this.timers)); }
  private check(returning: boolean) {
    const now = Date.now(); const { running, expired } = splitTimers(this.timers, now);
    if (!expired.length) return;
    this.timers = running; this.saveTimers(); this.render(); void this.syncLock();
    for (const t of expired) {
      const late = now - t.endsAt;
      const label = t.name ? `Your ${t.name} timer` : `Your ${formatRemaining(t.seconds * 1000).replace(/^0:/, '')} timer`;
      const msg = returning && late > 20000 ? `${label} ended ${ago(late)}.` : `${label} is done.`;
      this.beep(); this.notify(msg); this.d.announce(msg);
    }
  }
  private beep() {
    try {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; const c = new C(); const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = 880; g.gain.setValueAtTime(0.0001, c.currentTime); g.gain.exponentialRampToValueAtTime(0.25, c.currentTime + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.6);
      o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.65); setTimeout(() => void c.close(), 900);
    } catch { /* kein Ton möglich */ }
  }
  private notify(msg: string) {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
      if (navigator.serviceWorker) void navigator.serviceWorker.ready.then((r) => r.showNotification('Mika', { body: msg })).catch(() => {});
    } catch { /* ignorieren */ }
  }
  private async syncLock() {
    try {
      const want = this.d.awake() && !document.hidden && splitTimers(this.timers, Date.now()).running.length > 0;
      if (!want && this.lock) { await this.lock.release().catch(() => {}); this.lock = null; return; }
      if (want && !this.lock && 'wakeLock' in navigator) { this.lock = await (navigator as unknown as { wakeLock: { request(t: 'screen'): Promise<{ release(): Promise<void>; addEventListener(e: string, f: () => void): void }> } }).wakeLock.request('screen'); (this.lock as unknown as { addEventListener(e: string, f: () => void): void }).addEventListener('release', () => { this.lock = null; }); }
    } catch { this.lock = null; }
  }
  private render() {
    const box = $('timers'); box.replaceChildren();
    const now = Date.now(); const run = splitTimers(this.timers, now).running;
    for (const t of run) {
      const p = document.createElement('span'); p.className = 'pill';
      const label = document.createElement('span'); label.textContent = (t.name ? t.name + ' ' : '') + formatRemaining(t.endsAt - now); label.dataset.end = String(t.endsAt); label.dataset.name = t.name;
      const x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'Cancel timer ' + (t.name || formatRemaining(t.seconds * 1000)));
      x.addEventListener('click', () => { this.timers = removeTimers(this.timers, (q) => q.id === t.id); this.saveTimers(); this.render(); void this.syncLock(); });
      p.append(label, x); box.append(p);
    }
    clearInterval(this.tick);
    if (run.length) this.tick = window.setInterval(() => {
      this.check(false);
      const n = Date.now();
      box.querySelectorAll<HTMLElement>('[data-end]').forEach((el) => { el.textContent = (el.dataset.name ? el.dataset.name + ' ' : '') + formatRemaining(Number(el.dataset.end) - n); });
    }, 1000);
  }

  // ---- Termin-Button
  clearActions() { this.pending = null; this.offer = null; this.renderActions(); }
  showBanner(text: string) { this.banner = text; this.bannerLabel = 'Got it'; this.renderActions(); }
  private banner = '';
  private bannerLabel = 'Got it';
  private offer: { title: string; category: string; text: string } | null = null;
  /** Bietet an, den Text als Notiz im Wiki zu speichern (ein Tipp, nie automatisch). */
  offerNote(n: { title: string; category: string; text: string }) { this.offer = n; this.renderActions(); }
  private renderActions() {
    const box = $('actions'); box.replaceChildren();
    if (this.banner) { const b = document.createElement('button'); b.type = 'button'; b.className = 'soft'; b.textContent = this.bannerLabel || this.banner; b.addEventListener('click', () => { this.banner = ''; this.renderActions(); }); box.append(b); }
    if (this.offer) {
      const o = this.offer; const b = document.createElement('button'); b.type = 'button'; b.className = 'soft'; b.id = 'act-note'; b.textContent = 'Save to wiki';
      b.addEventListener('click', () => { const r = addNote(this.wiki, o, Date.now(), uid); this.offer = null; if (r.status === 'added' || r.status === 'appended') { this.wiki = r.list; this.persistWiki(); this.renderWiki(); this.banner = 'Saved to your wiki'; } else this.banner = r.status === 'exists' ? 'Already in your wiki' : r.status === 'full' ? 'Your wiki is full' : 'Nothing to save'; this.bannerLabel = ''; this.renderActions(); });
      box.append(b);
    }
    if (this.pending) {
      const sc = this.d.shortcut();
      const b = document.createElement('button'); b.type = 'button'; b.className = 'cta'; b.textContent = 'Add to Calendar'; b.id = 'act-ics';
      b.addEventListener('click', () => { if (sc) this.runShortcut(sc); else void this.saveIcs(); });
      box.append(b);
      if (sc) { const f = document.createElement('button'); f.type = 'button'; f.className = 'soft'; f.id = 'act-file'; f.textContent = 'Save as file (.ics)'; f.addEventListener('click', () => void this.saveIcs()); box.append(f); }
    }
  }
  /** Öffnet den Kurzbefehl; der Termin bleibt sichtbar, bis der Nutzer ihn bestätigt oder die nächste Nachricht sendet. */
  private runShortcut(name: string) {
    const p = this.pending; if (!p) return;
    window.location.href = shortcutUrl(name, { title: p.title, start: p.start });
  }
  private async saveIcs() {
    const p = this.pending; if (!p) return;
    const text = buildEventIcs({ title: p.title, start: p.start, uid: uid(), description: 'Created by Mika' });
    const file = new File([text], 'mika-event.ics', { type: 'text/calendar' });
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: p.title });
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = 'mika-event.ics'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
      this.pending = null; this.renderActions();
    } catch (e) { if ((e as Error).name !== 'AbortError') { this.pending = null; this.banner = 'Could not open the calendar file. Try again.'; this.bannerLabel = ''; this.pending = p; this.renderActions(); } }
  }

  // ---- Wiki-Oberfläche
  private editing: string | null = null;
  openWiki() { const dlg = $('wiki') as HTMLDialogElement; (document.getElementById('settings') as HTMLDialogElement | null)?.close(); this.editing = null; this.renderWiki(); if (!dlg.open) dlg.showModal(); }
  private initWikiUi() {
    $('s-wiki').addEventListener('click', () => this.openWiki());
    ($('w-q') as HTMLInputElement).addEventListener('input', () => this.renderWiki());
    $('w-new').addEventListener('click', () => this.edit({ id: '', title: '', category: 'Notes', text: '', createdAt: 0, updatedAt: 0 }));
    $('w-cancel').addEventListener('click', () => { this.editing = null; this.renderWiki(); });
    $('w-save').addEventListener('click', () => {
      const title = ($('w-title') as HTMLInputElement).value, category = ($('w-cat') as HTMLInputElement).value, text = ($('w-text') as HTMLTextAreaElement).value;
      if (!title.trim()) { $('w-msg').textContent = 'Please give the note a title.'; return; }
      const old = this.wiki.find((e) => e.id === this.editing);
      if (!old && this.wiki.length >= WIKI.maxEntries) { $('w-msg').textContent = `The wiki is full (${WIKI.maxEntries} notes).`; return; }
      const e: WikiEntry = { id: old?.id ?? uid(), title, category, text, createdAt: old?.createdAt ?? Date.now(), updatedAt: Date.now() };
      this.wiki = saveEntry(this.wiki, e, Date.now()); this.persistWiki(); this.editing = null; this.renderWiki(); $('w-msg').textContent = 'Saved on this device.';
    });
    $('w-del').addEventListener('click', () => {
      const b = $('w-del'); if (!this.editing) return;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to delete'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Delete'; }, 3500); return; }
      this.wiki = deleteEntry(this.wiki, this.editing); this.persistWiki(); this.editing = null; b.dataset.armed = ''; b.textContent = 'Delete'; this.renderWiki(); $('w-msg').textContent = 'Deleted.';
    });
  }
  private edit(e: WikiEntry) {
    this.editing = e.id || '__new';
    ($('w-title') as HTMLInputElement).value = e.title; ($('w-cat') as HTMLInputElement).value = e.category; ($('w-text') as HTMLTextAreaElement).value = e.text;
    $('w-del').hidden = !e.id; this.renderWiki(); ($('w-title') as HTMLInputElement).focus();
  }
  private renderWiki(_?: unknown) {
    if (!$('wiki')) return;
    const editing = this.editing !== null;
    $('w-list-view').hidden = editing; $('w-edit-view').hidden = !editing;
    $('w-cats').replaceChildren(...categories(this.wiki).map((c) => { const o = document.createElement('option'); o.value = c; return o; }));
    if (editing) return;
    const q = ($('w-q') as HTMLInputElement).value;
    const items = filterWiki(this.wiki, q); const ul = $('w-list'); ul.replaceChildren();
    if (!this.wiki.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'No notes yet. Say “note down …” or tap New note.'; ul.append(li); return; }
    if (!items.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'No notes match your search.'; ul.append(li); return; }
    for (const e of items) {
      const li = document.createElement('li'); const b = document.createElement('button'); b.type = 'button'; b.className = 'wrow';
      const t = document.createElement('strong'); t.textContent = e.title; const c = document.createElement('small'); c.textContent = e.category + ' · ' + e.text.replace(/\s+/g, ' ').slice(0, 60);
      b.append(t, c); b.addEventListener('click', () => this.edit(e)); li.append(b); ul.append(li);
    }
  }
}
