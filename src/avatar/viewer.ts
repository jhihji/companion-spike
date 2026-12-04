import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm';
import { setReport } from '../spike/report';

const EXPRESSIONS = ['neutral', 'happy', 'surprised', 'relaxed', 'sad'] as const;

export function initViewer() {
  const canvas = document.getElementById('cv') as HTMLCanvasElement;
  const hint = document.getElementById('stage-hint')!;
  const out = document.getElementById('vrm-out')!;
  const fpsBtn = document.getElementById('fps-btn') as HTMLButtonElement;
  const fileIn = document.getElementById('vrm-file') as HTMLInputElement;
  const exprBox = document.getElementById('expr')!;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 3 / 4, 0.1, 20);
  camera.position.set(0, 1.35, 2.2);
  camera.lookAt(0, 1.3, 0);
  scene.add(new THREE.AmbientLight(0xffffff, 1.1));
  const dl = new THREE.DirectionalLight(0xffffff, 1.6);
  dl.position.set(1, 2, 2);
  scene.add(dl);

  let vrm: VRM | null = null;
  let target: Record<string, number> = {};
  const cur: Record<string, number> = {};
  let nextBlink = 2, blinkT = -1;
  const clock = new THREE.Clock();
  let frames = 0, measuring = false, mStart = 0, mFrames = 0, worst = 0, last = performance.now();
  const dts: number[] = [];

  const resize = () => {
    const r = canvas.parentElement!.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / r.height;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(canvas.parentElement!);
  resize();

  const setExpr = (n: string) => { target = { [n]: n === 'neutral' ? 0 : 1 }; for (const e of EXPRESSIONS) if (e !== 'neutral' && !(e in target)) target[e] = 0; };
  for (const e of EXPRESSIONS) {
    const b = document.createElement('button');
    b.className = 'btn ghost'; b.textContent = e;
    b.addEventListener('click', () => setExpr(e));
    exprBox.append(b);
  }

  const tick = () => {
    requestAnimationFrame(tick);
    const now = performance.now(); const dtMs = now - last; last = now;
    const dt = Math.min(clock.getDelta(), 0.1);
    frames++;
    if (measuring) { mFrames++; dts.push(dtMs); worst = Math.max(worst, dtMs); }
    if (vrm) {
      const t = clock.elapsedTime;
      const em = vrm.expressionManager;
      if (em) {
        for (const e of EXPRESSIONS) { // weiches Überblenden
          if (e === 'neutral') continue;
          const goal = target[e] ?? 0;
          cur[e] = (cur[e] ?? 0) + (goal - (cur[e] ?? 0)) * Math.min(1, dt * 6);
          em.setValue(e, cur[e]);
        }
        nextBlink -= dt;
        if (nextBlink <= 0 && blinkT < 0) { blinkT = 0; nextBlink = 2 + Math.random() * 3.5; }
        if (blinkT >= 0) { blinkT += dt; const p = blinkT / 0.18; em.setValue('blink', p < 1 ? Math.sin(p * Math.PI) : 0); if (p >= 1) blinkT = -1; }
      }
      const chest = vrm.humanoid?.getNormalizedBoneNode('chest');
      if (chest) chest.rotation.x = Math.sin(t * 1.6) * 0.012; // Atmen
      const head = vrm.humanoid?.getNormalizedBoneNode('head');
      if (head) head.rotation.y = Math.sin(t * 0.5) * 0.05;
      vrm.update(dt);
    }
    renderer.render(scene, camera);
    if (measuring && now - mStart >= 5000) finishMeasure(now);
  };
  requestAnimationFrame(tick);

  function finishMeasure(now: number) {
    measuring = false; fpsBtn.disabled = false; fpsBtn.textContent = '5 s Bildrate messen';
    const secs = (now - mStart) / 1000;
    const sorted = [...dts].sort((a, b) => a - b);
    const res = { fpsAvg: Number((mFrames / secs).toFixed(1)), frameMsP95: Number((sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(1)), frameMsWorst: Number(worst.toFixed(1)), pixelRatio: renderer.getPixelRatio() };
    out.textContent += `\nBildrate: ${res.fpsAvg} fps (P95 ${res.frameMsP95} ms, schlechtester ${res.frameMsWorst} ms)`;
    setReport('fps', res);
  }

  fpsBtn.addEventListener('click', () => {
    measuring = true; mStart = performance.now(); mFrames = 0; worst = 0; dts.length = 0;
    fpsBtn.disabled = true; fpsBtn.textContent = 'Messe …';
  });

  fileIn.addEventListener('change', async () => {
    const f = fileIn.files?.[0]; if (!f) return;
    out.textContent = 'Lade …'; hint.style.display = 'none';
    const t0 = performance.now();
    try {
      const url = URL.createObjectURL(f);
      const loader = new GLTFLoader();
      loader.register((p) => new VRMLoaderPlugin(p));
      const gltf = await loader.loadAsync(url);
      URL.revokeObjectURL(url);
      const loaded = gltf.userData.vrm as VRM | undefined;
      if (!loaded) throw new Error('Keine VRM-Daten in der Datei');
      if (vrm) { scene.remove(vrm.scene); VRMUtils.deepDispose(vrm.scene); }
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.combineSkeletons(gltf.scene);
      vrm = loaded;
      if (vrm.meta && 'metaVersion' in vrm.meta && vrm.meta.metaVersion === '0') VRMUtils.rotateVRM0(vrm);
      scene.add(vrm.scene);
      const ms = Math.round(performance.now() - t0);
      const avail = vrm.expressionManager ? Object.keys(vrm.expressionManager.expressionMap) : [];
      const info = renderer.info;
      const res = { sizeMB: Number((f.size / 1048576).toFixed(2)), loadMs: ms, triangles: info.render.triangles, meshes: info.memory.geometries, textures: info.memory.textures, expressions: avail };
      out.textContent = `Geladen: ${res.sizeMB} MB in ${ms} ms\nAusdrücke: ${avail.join(', ') || '–'}\nTextur(en): ${res.textures}, Geometrien: ${res.meshes}`;
      setReport('vrm', res);
      fpsBtn.disabled = false;
    } catch (err) {
      out.textContent = 'Fehler: ' + (err instanceof Error ? err.message : String(err));
      setReport('vrm', { error: String(err) });
      hint.style.display = '';
    }
  });
  return { get frames() { return frames; } };
}
