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
}
const KEY = 'companion.settings.v1';
export const DEFAULTS: Settings = { workerUrl: '', recLang: 'en-US', voiceName: '', pitch: 1.15, rate: 1.05, useMemory: true, engine: 'system', aiVoice: 'Kiki', aiSpeed: 1.3 };

export function loadSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULTS }; }
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* Speicher voll oder gesperrt */ }
}
