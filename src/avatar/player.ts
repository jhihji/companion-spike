import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm';
import type { Mood } from '../core/mood';
import { GesturePlayer, pickGesture, type GestureName } from './gestures';

const EXPR = ['happy', 'relaxed', 'surprised'] as const;
const MOOD_TARGET: Record<Mood, Partial<Record<(typeof EXPR)[number], number>>> = {
  neutral: {}, thinking: {}, happy: { happy: 0.7 }, warm: { relaxed: 0.8, happy: 0.2 },
  surprised: { surprised: 0.8 }, cheeky: { happy: 0.55, relaxed: 0.2 },
};

export interface LoadInfo { sizeMB: number; loadMs: number; expressions: string[] }

export class AvatarPlayer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 3 / 4, 0.1, 20);
  private clock = new THREE.Clock();
  private vrm: VRM | null = null;
  private mood: Mood = 'neutral';
  private cur: Record<string, number> = {};
  private mouth = 0; private mouthTarget = 0; private mouthTimer = 0;
  private nextBlink = 2; private blinkT = -1;
  private tilt = { x: 0, z: 0 };
  speaking = false; listening = false;
  /** Wenn gesetzt (0..1), steuert dieser Wert die Mundöffnung statt der Zufallsbewegung. */
  mouthOverride: number | null = null;
  private lookX = 0; private lookTargetX = 0; private lookY = 0; private lookTargetY = 0; private nextGlance = 4;
  private gestures = new GesturePlayer();
  private nextSpeakNod = 2; private nextListenNod = 3;
  /** Wird auf true gesetzt, solange Gesten erlaubt sind (aus bei reduzierter Bewegung). */
  private calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(1, 2, 2); this.scene.add(dl);
    this.camera.position.set(0, 1.3, 1.7); this.camera.lookAt(0, 1.3, 0);
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement ?? canvas);
    this.resize();
    const loop = () => { requestAnimationFrame(loop); this.frame(); };
    requestAnimationFrame(loop);
  }

  get loaded() { return this.vrm !== null; }
  get info() { return { triangles: this.renderer.info.render.triangles, geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures, pixelRatio: this.renderer.getPixelRatio() }; }

  setMood(m: Mood) {
    const changed = m !== this.mood;
    this.mood = m;
    if (changed && !this.calm) { const g = pickGesture(m); if (g) this.gestures.trigger(g); }
  }

  /** Eine Geste von außen auslösen (z. B. Nicken beim Sprechbeginn). */
  gesture(name: GestureName) { if (!this.calm) this.gestures.trigger(name); }

  private resize() {
    const el = this.canvas.parentElement ?? this.canvas;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.renderer.setSize(r.width, r.height, false);
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
    this.frameCamera();
  }

  private frameCamera() {
    const head = this.vrm?.humanoid?.getNormalizedBoneNode('head');
    const hy = head ? head.getWorldPosition(new THREE.Vector3()).y : 1.45;
    // Sichtbare Höhe etwa 0,95 m (Kopf bis Brust), bei schmalen Bildschirmen weiter weg.
    const vfov = (this.camera.fov * Math.PI) / 180;
    const wantH = 1.25, wantW = 0.35;
    const dH = wantH / (2 * Math.tan(vfov / 2));
    const dW = wantW / (2 * Math.tan(vfov / 2) * this.camera.aspect);
    const d = Math.max(dH, dW);
    const ty = hy - 0.28 * wantH;
    this.camera.position.set(0, ty, d);
    this.camera.lookAt(0, ty, 0);
  }

  async loadBlob(blob: Blob): Promise<LoadInfo> {
    const t0 = performance.now();
    const url = URL.createObjectURL(blob);
    try {
      const loader = new GLTFLoader();
      loader.register((p) => new VRMLoaderPlugin(p));
      const gltf = await loader.loadAsync(url);
      const v = gltf.userData.vrm as VRM | undefined;
      if (!v) throw new Error('This file is not a VRM model.');
      if (this.vrm) { this.scene.remove(this.vrm.scene); VRMUtils.deepDispose(this.vrm.scene); }
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.combineSkeletons(gltf.scene);
      if (v.meta && 'metaVersion' in v.meta && v.meta.metaVersion === '0') VRMUtils.rotateVRM0(v);
      this.vrm = v;
      this.scene.add(v.scene);
      this.relaxArms();
      this.frameCamera();
      return { sizeMB: Number((blob.size / 1048576).toFixed(2)), loadMs: Math.round(performance.now() - t0), expressions: v.expressionManager ? Object.keys(v.expressionManager.expressionMap) : [] };
    } finally { URL.revokeObjectURL(url); }
  }

  /** Arme aus der T-Pose nach unten nehmen. */
  private relaxArms() {
    const h = this.vrm?.humanoid; if (!h) return;
    const set = (name: 'leftUpperArm' | 'rightUpperArm', z: number) => { const n = h.getNormalizedBoneNode(name); if (n) n.rotation.z = z; };
    set('leftUpperArm', -1.2); set('rightUpperArm', 1.2);
    const lf = h.getNormalizedBoneNode('leftLowerArm'), rf = h.getNormalizedBoneNode('rightLowerArm');
    if (lf) lf.rotation.z = -0.1; if (rf) rf.rotation.z = 0.1;
  }

  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const t = this.clock.elapsedTime;
    const v = this.vrm;
    if (v) {
      const em = v.expressionManager;
      if (em) {
        const tgt = MOOD_TARGET[this.mood];
        for (const e of EXPR) { const g = tgt[e] ?? 0; this.cur[e] = (this.cur[e] ?? 0) + (g - (this.cur[e] ?? 0)) * Math.min(1, dt * 5); em.setValue(e, this.cur[e]); }
        this.nextBlink -= dt;
        if (this.nextBlink <= 0 && this.blinkT < 0) { this.blinkT = 0; this.nextBlink = 2 + Math.random() * 3.5; }
        if (this.blinkT >= 0) { this.blinkT += dt; const p = this.blinkT / 0.18; em.setValue('blink', p < 1 ? Math.sin(p * Math.PI) : 0); if (p >= 1) this.blinkT = -1; }
        // Lippenbewegung: weiche, zufällige Öffnung, solange gesprochen wird
        this.mouthTimer -= dt;
        if (this.mouthTimer <= 0) { this.mouthTimer = 0.07 + Math.random() * 0.08; this.mouthTarget = this.speaking ? 0.15 + Math.random() * 0.6 : 0; }
        if (this.mouthOverride !== null) this.mouthTarget = this.mouthOverride;
        this.mouth += (this.mouthTarget - this.mouth) * Math.min(1, dt * 18);
        em.setValue('aa', this.mouth);
        em.setValue('oh', this.speaking ? this.mouth * 0.25 : 0);
      }
      const h = v.humanoid;
      const head = h?.getNormalizedBoneNode('head'), chest = h?.getNormalizedBoneNode('chest'), spine = h?.getNormalizedBoneNode('spine');
      const wantZ = this.listening ? 0.09 : this.mood === 'thinking' ? -0.07 : this.mood === 'cheeky' ? 0.05 : 0;
      const wantX = this.listening ? -0.04 : this.mood === 'thinking' ? -0.08 : 0;
      this.tilt.z += (wantZ - this.tilt.z) * Math.min(1, dt * 4);
      this.tilt.x += (wantX - this.tilt.x) * Math.min(1, dt * 4);
      // Blickwechsel: alle paar Sekunden ein neues Ziel, dann wieder zurück zur Mitte
      this.nextGlance -= dt;
      if (this.nextGlance <= 0) {
        const away = this.lookTargetX === 0 && this.lookTargetY === 0 && !this.listening && !this.speaking;
        this.lookTargetX = away ? (Math.random() - 0.5) * 0.4 : 0;
        this.lookTargetY = away ? (Math.random() - 0.4) * 0.12 : 0;
        this.nextGlance = away ? 0.9 + Math.random() * 1.8 : 3 + Math.random() * 6;
      }
      if (this.listening || this.speaking) { this.lookTargetX = 0; this.lookTargetY = 0; }
      this.lookX += (this.lookTargetX - this.lookX) * Math.min(1, dt * 3);
      this.lookY += (this.lookTargetY - this.lookY) * Math.min(1, dt * 3);
      // kleine Nicker: beim Sprechen als Betonung, beim Zuhören als „mhm"
      if (!this.calm) {
        if (this.speaking) { this.nextSpeakNod -= dt; if (this.nextSpeakNod <= 0) { this.gestures.trigger('nodSmall'); this.nextSpeakNod = 2.2 + Math.random() * 3; } }
        if (this.listening) { this.nextListenNod -= dt; if (this.nextListenNod <= 0) { this.gestures.trigger('nodSmall'); this.nextListenNod = 2.8 + Math.random() * 3; } }
      }
      const g = this.calm ? { headX: 0, headY: 0, headZ: 0, chestX: 0, spineZ: 0, shoulderL: 0, shoulderR: 0 } : this.gestures.update(dt);
      if (head) { head.rotation.z = this.tilt.z + g.headZ; head.rotation.x = this.tilt.x + g.headX + this.lookY + (this.speaking ? Math.sin(t * 5) * 0.015 : 0); head.rotation.y = this.lookX + g.headY + Math.sin(t * 0.5) * 0.03; }
      if (chest) chest.rotation.x = Math.sin(t * 1.6) * 0.012 + g.chestX + (this.listening ? 0.04 : 0);
      if (spine) spine.rotation.z = Math.sin(t * 0.6) * 0.01 + g.spineZ;
      const sl = h?.getNormalizedBoneNode('leftShoulder'), sr = h?.getNormalizedBoneNode('rightShoulder');
      if (sl) sl.rotation.z = g.shoulderL;
      if (sr) sr.rotation.z = g.shoulderR;
      v.update(dt);
    }
    this.renderer.render(this.scene, this.camera);
  }
}
