import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { describeEnv } from './platform/env';
import { initRecognition } from './voice/recognition';
import { initVoices } from './voice/voices';
import { initViewer } from './avatar/viewer';
import { report, setReport } from './spike/report';

registerSW({ immediate: true });

const env = describeEnv();
document.getElementById('env')!.textContent = Object.entries(env).map(([k, v]) => `${k}: ${v}`).join('\n');
setReport('env', env);

initRecognition();
initVoices();
initViewer();

document.getElementById('report-btn')!.addEventListener('click', async () => {
  const text = JSON.stringify(report, null, 2);
  const btn = document.getElementById('report-btn')!;
  try { await navigator.clipboard.writeText(text); btn.textContent = 'Kopiert ✓'; }
  catch { (document.getElementById('report') as HTMLTextAreaElement).select(); btn.textContent = 'Text markieren und kopieren'; }
});
