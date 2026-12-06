export interface Settings {
  workerUrl: string;
  recLang: string;
  voiceName: string;
  pitch: number;
  rate: number;
  useMemory: boolean;
  engine: 'system' | 'ai';
  aiVoice: string;
  aiSpeed: number;
  workEnd: string; // "HH:MM" oder leer
  birthday: string; // "MM-TT" oder leer
  customDates: string; // Zeilen "MM-TT Name"
  decor: 'auto' | 'off';
  scene: 'auto' | 'dawn' | 'day' | 'sunset' | 'night' | 'cozy' | 'winter' | 'party';
  hat: 'auto' | 'none' | 'santa' | 'party';
  topsTint: string;
  bottomsTint: string;
  effects: 'auto' | 'full' | 'light';
  outfit: 'auto' | 'casual' | 'pajama' | 'festive';
  pushWorkEnd: boolean;
  pushOcc: boolean;
  liveData: boolean;
  timerAwake: boolean;
  calShortcut: boolean;
  calShortcutName: string;
  ritualWeekly: boolean;
  ritualNight: boolean;
  ritualNightTime: string;
  ritualSpeak: boolean;
}
const KEY = 'companion.settings.v1';
export const DEFAULTS: Settings = { workerUrl: '', recLang: 'en-US', voiceName: '', pitch: 1.15, rate: 1.05, useMemory: true, engine: 'system', aiVoice: 'Kiki', aiSpeed: 1.3, workEnd: '', birthday: '', customDates: '', scene: 'auto', decor: 'auto', hat: 'auto', topsTint: 'original', bottomsTint: 'original', effects: 'auto', outfit: 'auto', pushWorkEnd: true, pushOcc: true, liveData: false, timerAwake: true, calShortcut: false, calShortcutName: 'Mika Termin', ritualWeekly: true, ritualNight: true, ritualNightTime: '22:30', ritualSpeak: false };

export function loadSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULTS }; }
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* Speicher voll oder gesperrt */ }
}
