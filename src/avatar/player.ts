import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm';
import type { Mood } from '../core/mood';
import { GesturePlayer, ZERO, idleGestureDelay, pickGesture, pickIdleGesture, pickSpeakGesture, type GestureName, type Pose } from './gestures';

import { EXPR, EXPR_RATE, MOUTH_RATE, blinkDuration, blinkGap, blinkScale, exprTarget, isDoubleBlink, mouthShape } from './expression';
import { computeFraming } from './framing';
import { applyTints, buildHat } from './look';
import { LIGHTS, hueShift, mixProfile, profilesClose, type LightProfile } from './scenes';
import { FrameStats } from '../core/perf';


/** Drehrichtungen der Arme am VRM (am Modell geprüft). */
const ARM_SWING = 1; const FORE_DIR = 1; const UP_DIR = -1;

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
  private topY = 1.6; private hipsBase = 0; private insetProbe: HTMLElement | null = null;
  debugPose: Partial<Pose> | null = null;
  private look = { tops: 'original', bottoms: 'original', hat: 'none' as 'none' | 'santa' | 'party' };
  private headY = 1.4;
  private hatExtra = 0;
  readonly stats = new FrameStats();
  private amb!: THREE.AmbientLight; private key!: THREE.DirectionalLight; private rim!: THREE.DirectionalLight;
  private lightCur: LightProfile = LIGHTS.day; private lightTarget: LightProfile = LIGHTS.day; private hueT = 0;
  private shiftZ = 0; private shiftTarget = 0; private nextShift = 5; private nextMoodGesture = 3;
  private nextSpeakNod = 2; private nextListenNod = 3;
  /** Wird auf true gesetzt, solange Gesten erlaubt sind (aus bei reduzierter Bewegung). */
  private calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.amb = new THREE.AmbientLight(0xffffff, 1.1); this.scene.add(this.amb);
    this.key = new THREE.DirectionalLight(0xffffff, 1.6); this.key.position.set(1, 2, 2); this.scene.add(this.key);
    this.rim = new THREE.DirectionalLight(0xffffff, 0); this.rim.position.set(-1.2, 1.6, -2); this.scene.add(this.rim);
    this.applyLights(this.lightCur);
    this.camera.position.set(0, 1.3, 1.7); this.camera.lookAt(0, 1.3, 0);
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement ?? canvas);
    this.resize();
    // Im Leerlauf (kein Sprechen, Zuhören oder Geste) reichen 30 Bilder pro Sekunde: weniger Last, mehr Luft für Eingaben.
    let last = 0;
    const loop = (ts: number) => { requestAnimationFrame(loop); if (this.idle && ts - last < 31) return; last = ts; this.frame(); };
    requestAnimationFrame(loop);
  }

  /** Lichtstimmung der Szene; wird weich überblendet. */
  setLighting(p: LightProfile, instant = false) { this.lightTarget = p; if (instant) { this.lightCur = p; this.applyLights(p); } }
  private applyLights(p: LightProfile, hue = 0) {
    this.amb.color.setHex(p.ambient.color); this.amb.intensity = p.ambient.intensity;
    this.key.color.setHex(p.key.color); this.key.intensity = p.key.intensity; this.key.position.set(...p.key.dir);
    this.rim.color.setHex(p.cycle ? hueShift(p.rim.color, hue) : p.rim.color); this.rim.intensity = p.rim.intensity;
  }
  /** Sparmodus: niedrigere Auflösung. */
  sleepy = false;
  private idleT = 0; private idleNext = idleGestureDelay();
  private lowQ = false;
  setLowQuality(low: boolean) { if (low === this.lowQ) return; this.lowQ = low; this.renderer.setPixelRatio(low ? Math.min(devicePixelRatio, 1.5) : Math.min(devicePixelRatio, 2)); this.resize(); }
  private get idle() { return !this.speaking && !this.listening && !this.gestures.busy && this.mouthOverride === null && this.mouth < 0.02; }
  get loaded() { return this.vrm !== null; }
  get info() { return { triangles: this.renderer.info.render.triangles, geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures, pixelRatio: this.renderer.getPixelRatio(), ...this.stats.summary() }; }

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

  /** Kleidungsfarben und Kopfbedeckung setzen (wirkt sofort und bleibt beim Modellwechsel erhalten). */
  applyLook(l: { tops: string; bottoms: string; hat: 'none' | 'santa' | 'party' }) {
    this.look = l;
    const v = this.vrm; if (!v) return;
    applyTints(v.scene, l.tops, l.bottoms);
    const head = v.humanoid?.getNormalizedBoneNode('head'); if (!head) return;
    head.getObjectByName('mika-hat')?.removeFromParent();
    const h = Math.max(0.12, this.topY - this.headY);
    this.hatExtra = l.hat === 'none' ? 0 : (l.hat === 'santa' ? 0.24 : 0.2) * (h / 0.26) - h * 0.04;
    if (l.hat !== 'none') {
      const hat = buildHat(l.hat, h / 0.26);
      hat.position.y += h * 0.76; hat.position.z -= 0.005;
      head.add(hat);
    }
    this.frameCamera();
  }

  /** Sicherheitsabstand oben (Notch, Dynamic Island) in Pixeln. */
  private insetTop(): number {
    if (typeof document === 'undefined') return 0;
    if (!this.insetProbe) {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;padding-top:max(env(safe-area-inset-top),var(--test-inset,0px))';
      document.body.append(d); this.insetProbe = d;
    }
    return parseFloat(getComputedStyle(this.insetProbe).paddingTop) || 0;
  }

  private frameCamera() {
    const h = Math.max(1, (this.canvas.parentElement ?? this.canvas).getBoundingClientRect().height);
    // Oben bleibt Platz für Notch und Kopfleiste (ca. 56 px) plus etwas Luft; die Ohren sind Teil des Scheitels.
    const f = computeFraming({ topY: this.topY + this.hatExtra, aspect: this.camera.aspect, fovDeg: this.camera.fov, viewportH: h, topMarginPx: this.insetTop() + 72 });
    this.camera.position.set(0, f.targetY, f.distance);
    this.camera.lookAt(0, f.targetY, 0);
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
      v.scene.updateMatrixWorld(true);
      this.topY = new THREE.Box3().setFromObject(v.scene).max.y;
      this.hipsBase = v.humanoid?.getNormalizedBoneNode('hips')?.position.y ?? 0;
      this.headY = v.humanoid?.getNormalizedBoneNode('head')?.getWorldPosition(new THREE.Vector3()).y ?? 1.4;
      this.applyLook(this.look);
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
    const rawDt = this.clock.getDelta();
    this.stats.push(rawDt * 1000);
    const dt = Math.min(rawDt, 0.1);
    if (this.lightCur !== this.lightTarget || this.lightTarget.cycle) {
      this.lightCur = mixProfile(this.lightCur, this.lightTarget, 1 - Math.exp(-dt * 1.6));
      if (profilesClose(this.lightCur, this.lightTarget)) this.lightCur = this.lightTarget;
      this.hueT += dt * 0.04; this.applyLights(this.lightCur, this.hueT);
    }
    const t = this.clock.elapsedTime;
    const v = this.vrm;
    if (v) {
      const em = v.expressionManager;
      if (em) {
        for (const e of EXPR) { const g = exprTarget(this.mood, e, this.sleepy); this.cur[e] = (this.cur[e] ?? 0) + (g - (this.cur[e] ?? 0)) * Math.min(1, dt * EXPR_RATE); em.setValue(e, this.cur[e]); }
        const happy = this.cur.happy ?? 0;
        this.nextBlink -= dt;
        if (this.nextBlink <= 0 && this.blinkT < 0) { this.blinkT = 0; this.nextBlink = blinkGap(Math.random, this.sleepy); }
        if (this.blinkT >= 0) { this.blinkT += dt; const p = this.blinkT / blinkDuration(this.sleepy); em.setValue('blink', (p < 1 ? Math.sin(p * Math.PI) : 0) * blinkScale(happy)); if (p >= 1) { this.blinkT = -1; if (!this.sleepy && isDoubleBlink(Math.random)) this.nextBlink = 0.14; } }
        // Lippenbewegung: weiche Öffnung mit fester Obergrenze, beim Lächeln weniger weit
        this.mouthTimer -= dt;
        if (this.mouthTimer <= 0) { this.mouthTimer = 0.08 + Math.random() * 0.09; this.mouthTarget = this.speaking ? 0.2 + Math.random() * 0.55 : 0; }
        if (this.mouthOverride !== null) this.mouthTarget = this.mouthOverride;
        this.mouth += (this.mouthTarget - this.mouth) * Math.min(1, dt * MOUTH_RATE);
        const m = mouthShape(this.mouth, happy);
        em.setValue('aa', m.aa);
        em.setValue('oh', this.speaking ? m.oh : 0);
      }
      const h = v.humanoid;
      const head = h?.getNormalizedBoneNode('head'), chest = h?.getNormalizedBoneNode('chest'), spine = h?.getNormalizedBoneNode('spine'), hips = h?.getNormalizedBoneNode('hips');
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
      if (!this.calm) {
        // kleine Nicker beim Sprechen (Betonung) und Zuhören („mhm"); beim Sprechen öfter eine zur Stimmung passende Geste
        if (this.speaking) {
          this.nextSpeakNod -= dt;
          if (this.nextSpeakNod <= 0) { if (this.gestures.busy) this.nextSpeakNod = 0.8; else { this.gestures.trigger('nodSmall'); this.nextSpeakNod = 3.5 + Math.random() * 3.5; } }
          this.nextMoodGesture -= dt;
          if (this.nextMoodGesture <= 0) { if (this.gestures.busy) this.nextMoodGesture = 0.8; else { const g = pickSpeakGesture(this.mood); if (g) this.gestures.trigger(g); this.nextMoodGesture = (this.mood === 'cheeky' || this.mood === 'laughing' ? 3.4 : 4.2) + Math.random() * 3; } }
        }
        if (this.listening) { this.nextListenNod -= dt; if (this.nextListenNod <= 0) { this.gestures.trigger('nodSmall'); this.nextListenNod = 2.8 + Math.random() * 3; } }
        // Ruhe-Geste nach längerer Stille (nicht beim Sprechen, Zuhören oder während einer anderen Geste)
        if (this.speaking || this.listening || this.gestures.busy) this.idleT = 0;
        else { this.idleT += dt; if (this.idleT >= this.idleNext) { this.gestures.trigger(pickIdleGesture(this.sleepy)); this.idleT = 0; this.idleNext = idleGestureDelay(); } }
        // Gewichtsverlagerung: alle paar Sekunden ein neues, sanftes Ziel
        this.nextShift -= dt;
        if (this.nextShift <= 0) { this.shiftTarget = (Math.random() - 0.5) * (this.mood === 'cheeky' ? 0.08 : 0.055); this.nextShift = 5 + Math.random() * 6; }
        this.shiftZ += (this.shiftTarget - this.shiftZ) * Math.min(1, dt * 0.9);
      }
      const g = this.calm ? { ...ZERO } : this.gestures.update(dt);
      if (this.debugPose) for (const k of Object.keys(this.debugPose) as (keyof Pose)[]) g[k] += this.debugPose[k] ?? 0;
      const live = this.calm ? 0 : 1;
      const breath = Math.sin(t * 1.5);
      // Kopf: Grundhaltung, Geste, Blick und ein ruhiges, nie ganz gleiches Treiben (Summe mehrerer Sinuswellen)
      if (head) {
        head.rotation.z = this.tilt.z + g.headZ + live * (Math.sin(t * 0.53 + 2) * 0.02 - this.shiftZ * 0.5);
        head.rotation.x = this.tilt.x + g.headX + this.lookY + live * Math.sin(t * 0.71) * 0.012 + (this.speaking ? Math.sin(t * 3) * 0.008 : 0);
        head.rotation.y = this.lookX + g.headY + live * (Math.sin(t * 0.37) * 0.025 + Math.sin(t * 0.91 + 1) * 0.012);
      }
      if (chest) chest.rotation.x = breath * 0.02 * live + g.chestX + (this.listening ? 0.04 : 0);
      if (spine) { spine.rotation.z = Math.sin(t * 0.6) * 0.012 * live + g.spineZ - this.shiftZ * 0.6; spine.rotation.x = Math.sin(t * 1.5 - 0.4) * 0.008 * live; }
      if (hips) {
        hips.rotation.z = g.hipsZ + this.shiftZ;
        hips.position.y = this.hipsBase + g.hipsY + (this.speaking && live ? Math.sin(t * 2.6) * 0.0012 : 0);
      }
      const sl = h?.getNormalizedBoneNode('leftShoulder'), sr = h?.getNormalizedBoneNode('rightShoulder');
      if (sl) sl.rotation.z = g.shoulderL + breath * 0.012 * live;
      if (sr) sr.rotation.z = g.shoulderR - breath * 0.012 * live;
      // Arme: leichtes Mitschwingen mit Atmung, beim Sprechen etwas mehr
      const amp = (this.speaking ? 0.02 : 0.012) * live;
      const lu = h?.getNormalizedBoneNode('leftUpperArm'), ru = h?.getNormalizedBoneNode('rightUpperArm');
      const lf = h?.getNormalizedBoneNode('leftLowerArm'), rf = h?.getNormalizedBoneNode('rightLowerArm');
      if (lu) { lu.rotation.z = -1.2 + g.armL + Math.sin(t * 1.5 + 0.3) * 0.012 * live + Math.sin(t * 1.4) * amp; lu.rotation.x = ARM_SWING * g.swingL; }
      if (ru) { ru.rotation.z = 1.2 - g.armR - Math.sin(t * 1.5 + 0.3) * 0.012 * live - Math.sin(t * 1.3 + 1) * amp; ru.rotation.x = ARM_SWING * g.swingR; }
      if (lf) { lf.rotation.y = FORE_DIR * g.foreL; lf.rotation.z = -0.1 - UP_DIR * g.wristL; }
      if (rf) { rf.rotation.y = FORE_DIR * g.foreR; rf.rotation.z = 0.1 + UP_DIR * g.wristR; }
      v.update(dt);
    }
    this.renderer.render(this.scene, this.camera);
  }
}
