import type { GiftAspectPreset } from '@digital-flowers/domain';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import type { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { hexToRgb, lerpRgb } from '../core/color.js';
import { clamp01, createPrng, easeOutCubic, hashStringToSeed } from '../core/random.js';
import type { GiftSceneInput, TimelineSnapshot } from '../core/types.js';
import { buildBouquetMesh, type BouquetFlowerUnit } from '../geometry/bouquet-mesh-builder.js';
import { buildButterflySwarm, type BuiltButterflySwarm } from '../geometry/butterfly-mesh-builder.js';
import { buildEnvelopeMesh, type BuiltEnvelopeMesh } from '../geometry/envelope-mesh-builder.js';
import { buildFlowerMesh } from '../geometry/flower-mesh-builder.js';
import { disposeObjectTree } from '../geometry/mesh-utils.js';
import { evaluateTimeline } from '../timeline/timeline.js';
import { computeAsciiCellSize, createAsciiPostPass } from './ascii-post-pass.js';
import { createGlyphAtlasTexture, type GlyphAtlas } from './glyph-atlas.js';
import { renderSceneOverlay } from './overlay-composer.js';

export interface GiftSceneRendererOptions {
  readonly pixelRatio?: number;
  readonly waitForSealInteraction?: boolean;
}

interface BurstParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
}

const MAX_BURST_PARTICLES = 180;
const MIN_POLAR = -0.82;
const MAX_POLAR = 1.05;
const MIN_ZOOM = 0.42;
const MAX_ZOOM = 2.85;

function createSoftGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx !== null) {
    const g = ctx.createRadialGradient(size * 0.5, size * 0.5, 0, size * 0.5, size * 0.5, size * 0.5);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.32, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.68, 'rgba(255,255,255,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function aspectPresetToRatio(preset: GiftAspectPreset): number {
  switch (preset) {
    case '9:16':
      return 9 / 16;
    case '16:9':
      return 16 / 9;
    case '1:1':
      return 1;
  }
}

export class GiftSceneRenderer {
  private readonly maxPixelRatio: number;
  private readonly waitForSealInteraction: boolean;

  private container: HTMLElement | null = null;
  private outputCanvas: HTMLCanvasElement | null = null;
  private outputCtx: CanvasRenderingContext2D | null = null;
  private webglRenderer: THREE.WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  private asciiPass: ShaderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private scene: THREE.Scene | null = null;
  private overlayScene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private atlas: GlyphAtlas | null = null;
  private rootGroup: THREE.Group | null = null;
  private overlayRoot: THREE.Group | null = null;
  private envelopeBuilt: BuiltEnvelopeMesh | null = null;
  private botanicalGroup: THREE.Group | null = null;
  private flowerUnits: readonly BouquetFlowerUnit[] = [];
  private wrapGroup: THREE.Group | null = null;
  private ribbonGroup: THREE.Group | null = null;
  private butterflies: BuiltButterflySwarm | null = null;
  private vortexPoints: THREE.Points | null = null;
  private vortexBaseAngles = new Float32Array(0);
  private vortexBaseRadii = new Float32Array(0);
  private vortexBaseY = new Float32Array(0);
  private ambientPetals: THREE.Points | null = null;
  private ambientBasePos = new Float32Array(0);
  private ambientPhases = new Float32Array(0);
  private tagAnchorWorld = new THREE.Vector3(0.54, -0.84, 0.32);

  private subjectCenter = new THREE.Vector3(0, 0, 0);
  private subjectSize = new THREE.Vector3(1.6, 2.2, 1.6);
  private autoCameraRadius = 4.2;

  // Interactive petal burst buffer
  private burstParticles: BurstParticle[] = [];
  private burstGeometry: THREE.BufferGeometry | null = null;
  private burstMaterial: THREE.PointsMaterial | null = null;
  private burstPositions = new Float32Array(MAX_BURST_PARTICLES * 3);
  private burstColors = new Float32Array(MAX_BURST_PARTICLES * 3);
  private softGlowTexture: THREE.CanvasTexture | null = null;

  private currentInput: GiftSceneInput | null = null;
  private aspectPreset: GiftAspectPreset = '9:16';
  private elapsedSeconds = 0;
  private sealOpenedAtSeconds: number | null = null;
  private playing = false;
  private lastFrameMs = 0;
  private rafHandle: number | null = null;
  private cameraRafHandle: number | null = null;
  private glyphCount = 0;
  private width = 540;
  private height = 960;

  // Full 360-degree spherical orbit & zoom camera state
  private azimuth = 0;
  private targetAzimuth = 0;
  private polar = 0.24;
  private targetPolar = 0.24;
  private zoom = 1.0;
  private targetZoom = 1.0;
  private autoRotate = false;
  private userInteracted = false;

  private snapshot: TimelineSnapshot | null = null;
  private readonly listeners = new Set<(snapshot: TimelineSnapshot) => void>();

  constructor(options: GiftSceneRendererOptions = {}) {
    const dpr = options.pixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1);
    this.maxPixelRatio = Math.min(2, Math.max(1, dpr));
    this.waitForSealInteraction = options.waitForSealInteraction ?? false;
  }

  mount(container: HTMLElement): void {
    if (this.container !== null) {
      this.dispose();
    }
    this.container = container;

    const outputCanvas = document.createElement('canvas');
    outputCanvas.style.width = '100%';
    outputCanvas.style.height = '100%';
    outputCanvas.style.display = 'block';
    const outputCtx = outputCanvas.getContext('2d');
    if (outputCtx === null) {
      throw new Error('Could not initialize 2D composite canvas context');
    }

    container.appendChild(outputCanvas);
    this.outputCanvas = outputCanvas;
    this.outputCtx = outputCtx;

    const webglRenderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    webglRenderer.setClearColor(0x000000, 1);
    webglRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    webglRenderer.toneMappingExposure = 1.02;

    const scene = new THREE.Scene();

    // Balanced dark-studio 3-point + rim lighting (vibrant blooms + deep velvet crevices!)
    const hemi = new THREE.HemisphereLight(0xfff2f6, 0x110509, 0.48);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6f0, 1.92);
    keyLight.position.set(-2.8, 4.4, 3.8);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xffd6e4, 0.56);
    fillLight.position.set(2.4, 0.8, 4.2);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 1.28);
    rimLight.position.set(0.4, 3.6, -3.8);
    scene.add(rimLight);

    // Crisp non-ASCII overlay scene for floating petals, vortex sparks & butterflies!
    const overlayScene = new THREE.Scene();
    overlayScene.add(new THREE.HemisphereLight(0xffffff, 0x160b14, 0.72));
    const oKey = new THREE.DirectionalLight(0xfff7ee, 1.65);
    oKey.position.set(-2.2, 4.0, 3.6);
    overlayScene.add(oKey);
    const oRim = new THREE.DirectionalLight(0xffffff, 1.1);
    oRim.position.set(1.2, 3.0, -3.0);
    overlayScene.add(oRim);

    const camera = new THREE.PerspectiveCamera(40, aspectPresetToRatio(this.aspectPreset), 0.08, 100);
    camera.position.set(0, 0.6, 4.2);

    const composer = new EffectComposer(webglRenderer);
    composer.addPass(new RenderPass(scene, camera));

    const bloomPass = new UnrealBloomPass(new THREE.Vector2(540, 960), 0.16, 0.32, 0.62);

    const burstGeometry = new THREE.BufferGeometry();
    burstGeometry.setAttribute('position', new THREE.BufferAttribute(this.burstPositions, 3));
    burstGeometry.setAttribute('color', new THREE.BufferAttribute(this.burstColors, 3));
    burstGeometry.setDrawRange(0, 0);
    const softGlowTexture = createSoftGlowSpriteTexture();
    const burstMaterial = new THREE.PointsMaterial({
      size: 0.14,
      map: softGlowTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    overlayScene.add(new THREE.Points(burstGeometry, burstMaterial));
    this.softGlowTexture = softGlowTexture;

    this.webglRenderer = webglRenderer;
    this.composer = composer;
    this.bloomPass = bloomPass;
    this.scene = scene;
    this.overlayScene = overlayScene;
    this.camera = camera;
    this.burstGeometry = burstGeometry;
    this.burstMaterial = burstMaterial;

    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
      this.renderFrame();
    });
    this.resizeObserver.observe(container);
    this.handleResize();

    if (this.currentInput !== null) {
      this.rebuildSceneGraph(this.currentInput);
      this.renderFrame();
    }
  }

  setScene(input: GiftSceneInput): void {
    this.currentInput = input;
    this.aspectPreset = input.visual.aspectPreset;
    this.elapsedSeconds = 0;
    this.sealOpenedAtSeconds = null;

    if (this.scene !== null) {
      this.handleResize();
      this.rebuildSceneGraph(input);
      this.renderFrame();
    }
  }

  setAspectPreset(preset: GiftAspectPreset): void {
    this.aspectPreset = preset;
    this.handleResize();
    this.renderFrame();
  }

  /** Smooth 360-degree relative camera rotation */
  orbitBy(deltaAzimuthRad: number, deltaPolarRad: number): void {
    this.userInteracted = true;
    this.targetAzimuth += deltaAzimuthRad;
    this.targetPolar = Math.max(MIN_POLAR, Math.min(MAX_POLAR, this.targetPolar + deltaPolarRad));
    this.ensureCameraDampingLoop();
  }

  zoomBy(multiplier: number): void {
    this.userInteracted = true;
    this.targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.targetZoom * multiplier));
    this.ensureCameraDampingLoop();
  }

  setZoom(zoom: number): void {
    this.userInteracted = true;
    this.targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.ensureCameraDampingLoop();
  }

  getZoom(): number {
    return this.targetZoom;
  }

  resetCamera(): void {
    this.userInteracted = false;
    this.targetAzimuth = 0;
    this.targetPolar = 0.24;
    this.targetZoom = 1.0;
    this.ensureCameraDampingLoop();
  }

  setAutoRotate(enabled: boolean): void {
    this.autoRotate = enabled;
    if (enabled) {
      this.ensureCameraDampingLoop();
    }
  }

  getAutoRotate(): boolean {
    return this.autoRotate;
  }

  /** Immediately snap camera (useful for deterministic screenshot verification) */
  setCameraImmediate(azimuth: number, polar: number, zoom: number): void {
    this.userInteracted = true;
    this.azimuth = azimuth;
    this.targetAzimuth = azimuth;
    const clampedPolar = Math.max(MIN_POLAR, Math.min(MAX_POLAR, polar));
    this.polar = clampedPolar;
    this.targetPolar = clampedPolar;
    const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.zoom = clampedZoom;
    this.targetZoom = clampedZoom;
    this.renderFrame();
  }

  /** Back-compat gentle pointer parallax */
  setPointerOrbit(nx: number, ny: number): void {
    if (this.userInteracted) return;
    this.targetAzimuth = Math.max(-1, Math.min(1, nx)) * 0.35;
    this.targetPolar = 0.24 + Math.max(-1, Math.min(1, ny)) * 0.16;
    this.ensureCameraDampingLoop();
  }

  triggerPetalBurst(nx: number, ny: number): void {
    if (this.currentInput === null) return;
    const palette = this.currentInput.visualPalette;
    const c1 = hexToRgb(palette.outer);
    const c2 = hexToRgb(palette.highlight);
    const originX = Math.max(-1, Math.min(1, nx)) * 1.4;
    const originY = Math.max(-1, Math.min(1, -ny)) * 1.4 + this.subjectCenter.y;

    for (let i = 0; i < 24; i += 1) {
      if (this.burstParticles.length >= MAX_BURST_PARTICLES) {
        this.burstParticles.shift();
      }
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.38 + Math.random() * 0.95;
      const mix = Math.random();
      this.burstParticles.push({
        x: originX,
        y: originY,
        z: 0.4 + Math.random() * 0.5,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * 0.85 + 0.38,
        vz: (Math.random() - 0.5) * 0.5,
        life: 0,
        maxLife: 1.5 + Math.random() * 1.4,
        r: c1[0] + (c2[0] - c1[0]) * mix,
        g: c1[1] + (c2[1] - c1[1]) * mix,
        b: c1[2] + (c2[2] - c1[2]) * mix,
      });
    }
    this.ensureCameraDampingLoop();
  }

  triggerSealOpen(): void {
    if (this.sealOpenedAtSeconds === null) {
      this.sealOpenedAtSeconds = this.elapsedSeconds;
      this.emitAndRender();
    }
  }

  play(): void {
    if (this.playing) return;
    this.playing = true;
    this.lastFrameMs = performance.now();
    this.scheduleNextFrame();
  }

  pause(): void {
    this.playing = false;
    if (this.rafHandle !== null) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = null;
    }
  }

  reset(): void {
    this.elapsedSeconds = 0;
    this.sealOpenedAtSeconds = null;
    this.emitAndRender();
  }

  seek(seconds: number): void {
    this.elapsedSeconds = Math.max(0, seconds);
    this.emitAndRender();
  }

  getOutputCanvas(): HTMLCanvasElement | null {
    return this.outputCanvas;
  }

  getSnapshot(): TimelineSnapshot {
    if (this.snapshot !== null) {
      return this.snapshot;
    }
    if (this.currentInput === null) {
      return {
        elapsedSeconds: 0,
        totalDurationSeconds: 18,
        progress: 0,
        stage: 'sealed',
        stageProgress: 0,
        envelopeOpenProgress: 0,
        letterRiseProgress: 0,
        activePageIndex: 0,
        visiblePageText: '',
        showOpeningLine: false,
        showClosingLine: false,
        morphProgress: 0,
        bloomProgress: 0,
        glyphCount: 0,
      };
    }
    return this.computeSnapshot();
  }

  onStateChange(listener: (snapshot: TimelineSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.pause();
    if (this.cameraRafHandle !== null) {
      cancelAnimationFrame(this.cameraRafHandle);
      this.cameraRafHandle = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.clearSceneGraph();
    this.burstGeometry?.dispose();
    this.burstMaterial?.dispose();
    this.softGlowTexture?.dispose();
    this.softGlowTexture = null;
    this.burstGeometry = null;
    this.burstMaterial = null;
    this.composer?.dispose();
    this.composer = null;
    this.asciiPass = null;
    this.bloomPass = null;
    this.webglRenderer?.dispose();
    this.webglRenderer = null;
    if (this.outputCanvas !== null && this.container !== null) {
      this.container.removeChild(this.outputCanvas);
    }
    this.outputCanvas = null;
    this.outputCtx = null;
    this.container = null;
    this.scene = null;
    this.overlayScene = null;
    this.camera = null;
  }

  private handleResize(): void {
    if (
      this.container === null ||
      this.outputCanvas === null ||
      this.webglRenderer === null ||
      this.composer === null ||
      this.camera === null ||
      this.bloomPass === null
    ) {
      return;
    }
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(180, Math.round(rect.width || 540));
    const h = Math.max(180, Math.round(rect.height || 960));
    this.width = w;
    this.height = h;

    const dpr = this.maxPixelRatio;
    this.outputCanvas.width = Math.round(w * dpr);
    this.outputCanvas.height = Math.round(h * dpr);
    this.webglRenderer.setPixelRatio(dpr);
    this.webglRenderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.recomputeAutoCameraRadius();

    if (this.asciiPass !== null) {
      const uRes = this.asciiPass.uniforms['uResolution'];
      const uCell = this.asciiPass.uniforms['uCellSize'];
      if (uRes && uRes.value instanceof THREE.Vector2) {
        uRes.value.set(w * dpr, h * dpr);
      }
      if (uCell) {
        uCell.value = computeAsciiCellSize(w, h) * dpr;
      }
    }

    this.recomputeGlyphCount();
  }

  private recomputeAutoCameraRadius(): void {
    const aspect = Math.max(0.45, this.camera?.aspect ?? 9 / 16);
    const vFov = THREE.MathUtils.degToRad(this.camera?.fov ?? 40);
    const hFov = 2 * Math.atan(Math.tan(vFov * 0.5) * aspect);
    const distY = (this.subjectSize.y * 0.66) / Math.tan(vFov * 0.5);
    const horizSpan = Math.max(this.subjectSize.x, this.subjectSize.z) * 0.66;
    const distX = horizSpan / Math.tan(hFov * 0.5);
    this.autoCameraRadius = Math.max(3.2, Math.max(distY, distX));
  }

  private recomputeGlyphCount(): void {
    const cell = computeAsciiCellSize(this.width, this.height);
    const cols = Math.max(1, Math.floor(this.width / cell));
    const rows = Math.max(1, Math.floor(this.height / cell));
    this.glyphCount = Math.round(cols * rows * 0.48);
  }

  private rebuildPostPasses(atlas: GlyphAtlas, input: GiftSceneInput): void {
    if (this.composer === null || this.scene === null || this.camera === null || this.bloomPass === null) {
      return;
    }

    const dpr = this.maxPixelRatio;
    const asciiPass = createAsciiPostPass({
      atlas,
      width: this.width * dpr,
      height: this.height * dpr,
      renderMode: input.visual.renderMode,
      auraHex: input.visualPalette.aura,
    });
    const uCell = asciiPass.uniforms['uCellSize'];
    if (uCell) {
      uCell.value = computeAsciiCellSize(this.width, this.height) * dpr;
    }

    const overlayRenderPass =
      this.overlayScene !== null
        ? (() => {
            const p = new RenderPass(this.overlayScene, this.camera);
            p.clear = false;
            p.clearDepth = true;
            return p;
          })()
        : null;

    this.composer.passes =
      overlayRenderPass !== null
        ? [new RenderPass(this.scene, this.camera), asciiPass, overlayRenderPass, this.bloomPass]
        : [new RenderPass(this.scene, this.camera), asciiPass, this.bloomPass];
    this.asciiPass = asciiPass;
  }

  private clearSceneGraph(): void {
    if (this.scene !== null && this.rootGroup !== null) {
      this.scene.remove(this.rootGroup);
      disposeObjectTree(this.rootGroup);
    }
    if (this.overlayScene !== null && this.overlayRoot !== null) {
      this.overlayScene.remove(this.overlayRoot);
      disposeObjectTree(this.overlayRoot);
    }
    this.atlas?.texture.dispose();
    this.atlas = null;
    this.rootGroup = null;
    this.overlayRoot = null;
    this.envelopeBuilt = null;
    this.botanicalGroup = null;
    this.flowerUnits = [];
    this.wrapGroup = null;
    this.ribbonGroup = null;
    this.butterflies = null;
    this.vortexPoints = null;
    this.ambientPetals = null;
  }

  private buildVortexParticles(input: GiftSceneInput, seed: number): THREE.Points {
    const rng = createPrng(seed + 911);
    const count = 420;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const angles = new Float32Array(count);
    const radii = new Float32Array(count);
    const baseY = new Float32Array(count);

    const cMid = hexToRgb(input.visualPalette.mid);
    const cHi = hexToRgb(input.visualPalette.highlight);

    for (let i = 0; i < count; i += 1) {
      const a = rng() * Math.PI * 2;
      const r = 0.08 + Math.pow(rng(), 0.7) * 0.92;
      const y = (rng() - 0.5) * 2.1;
      angles[i] = a;
      radii[i] = r;
      baseY[i] = y;
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(a) * r;
      const col = lerpRgb(cMid, cHi, rng());
      colors[i * 3] = col[0];
      colors[i * 3 + 1] = col[1];
      colors[i * 3 + 2] = col[2];
    }

    this.vortexBaseAngles = angles;
    this.vortexBaseRadii = radii;
    this.vortexBaseY = baseY;

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.13,
      ...(this.softGlowTexture ? { map: this.softGlowTexture } : {}),
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    return new THREE.Points(geom, mat);
  }

  private buildAmbientParticles(input: GiftSceneInput, seed: number): THREE.Points {
    const rng = createPrng(seed + 1301);
    const count = Math.max(24, Math.round(58 * input.visual.particleIntensity));
    const positions = new Float32Array(count * 3);
    const basePos = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const phases = new Float32Array(count);

    const cOuter = hexToRgb(input.visualPalette.outer);
    const cHi = hexToRgb(input.visualPalette.highlight);

    for (let i = 0; i < count; i += 1) {
      const bx = (rng() - 0.5) * 4.4;
      const by = (rng() - 0.5) * 4.2;
      const bz = (rng() - 0.5) * 2.8;
      basePos[i * 3] = bx;
      basePos[i * 3 + 1] = by;
      basePos[i * 3 + 2] = bz;
      positions[i * 3] = bx;
      positions[i * 3 + 1] = by;
      positions[i * 3 + 2] = bz;
      phases[i] = rng() * Math.PI * 2;
      const col = lerpRgb(cOuter, cHi, rng() * 0.8);
      colors[i * 3] = col[0];
      colors[i * 3 + 1] = col[1];
      colors[i * 3 + 2] = col[2];
    }

    this.ambientBasePos = basePos;
    this.ambientPhases = phases;

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.11,
      ...(this.softGlowTexture ? { map: this.softGlowTexture } : {}),
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    return new THREE.Points(geom, mat);
  }

  private rebuildSceneGraph(input: GiftSceneInput): void {
    if (this.scene === null) return;
    this.clearSceneGraph();

    const seed = input.seed ?? hashStringToSeed(`${input.title}:${input.recipientName ?? ''}`);
    const atlas = createGlyphAtlasTexture(input.glyphSet, input.visual.customGlyphText);
    this.atlas = atlas;
    this.rebuildPostPasses(atlas, input);

    const rootGroup = new THREE.Group();

    // 1. Solid 3D Envelope + Raised Wax Seal
    const envelopeBuilt = buildEnvelopeMesh({
      envelopeColor: input.letter.envelopeColor,
      seal: input.seal,
      seed,
    });
    envelopeBuilt.group.position.y = input.visual.showLiveCode ? 0.22 : 0.0;
    rootGroup.add(envelopeBuilt.group);
    this.envelopeBuilt = envelopeBuilt;

    // 2. Sculpted 3D Flower or Full Bouquet
    const useBouquet = input.sceneTemplate.supportsBouquet && input.flowers.length > 0;
    const wrapEnabled = input.sceneTemplate.wrapEnabled ?? true;
    const botanicalGroup = new THREE.Group();

    if (useBouquet) {
      const builtBouquet = buildBouquetMesh({
        flowers: input.flowers,
        arrangement: input.arrangement,
        wrap: input.wrap,
        ribbon: input.ribbon,
        wrapEnabled,
        seed,
      });
      botanicalGroup.add(builtBouquet.group);
      this.flowerUnits = builtBouquet.flowerUnits;
      this.wrapGroup = builtBouquet.wrapGroup;
      this.ribbonGroup = builtBouquet.ribbonGroup;
      this.tagAnchorWorld.set(
        builtBouquet.tagAnchor[0],
        builtBouquet.tagAnchor[1],
        builtBouquet.tagAnchor[2],
      );
    } else {
      const primary = input.flowers[0];
      if (primary) {
        const built = buildFlowerMesh({
          spec: primary.species.geometrySpec,
          palette: primary.palette,
          scale: primary.scale * 1.15,
          seed,
          stemIncluded: true,
          bloomOrder: 0,
        });
        botanicalGroup.add(built.group);
        this.flowerUnits = [
          {
            group: built.group,
            headGroup: built.headGroup,
            stemGroup: built.stemGroup,
            bloomOrder: 0,
            swayPhase: built.swayPhase,
            baseRotX: 0,
            baseRotZ: 0,
          },
        ];
      } else {
        this.flowerUnits = [];
      }
      this.wrapGroup = null;
      this.ribbonGroup = null;
      this.tagAnchorWorld.set(0.32, -0.5, 0.2);
    }

    botanicalGroup.position.y = input.visual.showLiveCode ? 0.34 : 0.04;
    rootGroup.add(botanicalGroup);
    this.botanicalGroup = botanicalGroup;

    // Auto-frame camera generously around true 3D bounding box (never clips left/right petals!)
    const box = new THREE.Box3().setFromObject(botanicalGroup);
    if (box.isEmpty()) {
      this.subjectCenter.set(0, 0, 0);
      this.subjectSize.set(1.6, 2.2, 1.6);
    } else {
      box.getCenter(this.subjectCenter);
      box.getSize(this.subjectSize);
    }
    this.recomputeAutoCameraRadius();

    const overlayRoot = new THREE.Group();

    // 3. Optional 3D Flapping Butterfly Swarm (Videos 5 & 6) rendered crisp over ASCII!
    const butterflyMode = input.sceneTemplate.butterflyMode ?? 'none';
    if (butterflyMode !== 'none') {
      const swarm = buildButterflySwarm({
        mode: butterflyMode,
        palette: input.visualPalette,
        seed,
      });
      swarm.group.position.copy(botanicalGroup.position);
      overlayRoot.add(swarm.group);
      this.butterflies = swarm;
    } else {
      this.butterflies = null;
    }

    // 4. Morphing Spark Vortex + Floating Ambient Petals (crisp additive glow over ASCII!)
    const vortex = this.buildVortexParticles(input, seed);
    overlayRoot.add(vortex);
    this.vortexPoints = vortex;

    const ambient = this.buildAmbientParticles(input, seed);
    overlayRoot.add(ambient);
    this.ambientPetals = ambient;

    this.scene.add(rootGroup);
    this.overlayScene?.add(overlayRoot);
    this.rootGroup = rootGroup;
    this.overlayRoot = overlayRoot;
    this.recomputeGlyphCount();
  }

  private computeSnapshot(): TimelineSnapshot {
    if (this.currentInput === null) {
      throw new Error('Scene not set');
    }
    return evaluateTimeline({
      elapsedSeconds: this.elapsedSeconds,
      sceneTemplate: this.currentInput.sceneTemplate,
      letter: this.currentInput.letter,
      glyphCount: this.glyphCount,
      waitForSealInteraction: this.waitForSealInteraction,
      sealOpenedAtSeconds: this.sealOpenedAtSeconds,
    });
  }

  private stepBurstParticles(dt: number): void {
    if (this.burstGeometry === null) return;
    if (this.burstParticles.length === 0) {
      this.burstGeometry.setDrawRange(0, 0);
      return;
    }

    const alive: BurstParticle[] = [];
    for (const p of this.burstParticles) {
      p.life += dt;
      if (p.life >= p.maxLife) continue;
      p.vy -= 0.52 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      alive.push(p);
    }
    this.burstParticles = alive;

    for (let i = 0; i < alive.length; i += 1) {
      const p = alive[i];
      if (!p) continue;
      const fade = 1 - p.life / p.maxLife;
      const idx = i * 3;
      this.burstPositions[idx] = p.x;
      this.burstPositions[idx + 1] = p.y;
      this.burstPositions[idx + 2] = p.z;
      this.burstColors[idx] = p.r * fade;
      this.burstColors[idx + 1] = p.g * fade;
      this.burstColors[idx + 2] = p.b * fade;
    }
    this.burstGeometry.getAttribute('position').needsUpdate = true;
    this.burstGeometry.getAttribute('color').needsUpdate = true;
    this.burstGeometry.setDrawRange(0, alive.length);
  }

  private ensureCameraDampingLoop(): void {
    if (this.playing || this.cameraRafHandle !== null) return;
    let lastMs = performance.now();
    const tick = (now: number): void => {
      const dt = Math.min(0.1, Math.max(0, (now - lastMs) / 1000));
      lastMs = now;
      if (this.autoRotate) {
        this.targetAzimuth += dt * 0.42;
      }
      this.stepBurstParticles(dt);
      const settled =
        !this.autoRotate &&
        this.burstParticles.length === 0 &&
        Math.abs(this.targetAzimuth - this.azimuth) < 0.0008 &&
        Math.abs(this.targetPolar - this.polar) < 0.0008 &&
        Math.abs(this.targetZoom - this.zoom) < 0.0008;

      this.renderFrame();
      if (!settled && !this.playing) {
        this.cameraRafHandle = requestAnimationFrame(tick);
      } else {
        this.cameraRafHandle = null;
      }
    };
    this.cameraRafHandle = requestAnimationFrame(tick);
  }

  private scheduleNextFrame(): void {
    if (!this.playing) return;
    this.rafHandle = requestAnimationFrame((now) => {
      const dt = Math.min(0.1, Math.max(0, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      this.elapsedSeconds += dt;
      if (this.autoRotate) {
        this.targetAzimuth += dt * 0.42;
      }
      this.stepBurstParticles(dt);
      this.emitAndRender();
      this.scheduleNextFrame();
    });
  }

  private emitAndRender(): void {
    if (this.currentInput === null) return;
    this.snapshot = this.computeSnapshot();
    this.renderFrame();
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private renderFrame(): void {
    if (
      this.currentInput === null ||
      this.webglRenderer === null ||
      this.composer === null ||
      this.scene === null ||
      this.camera === null ||
      this.outputCanvas === null ||
      this.outputCtx === null
    ) {
      return;
    }

    const snapshot = this.snapshot ?? this.computeSnapshot();
    this.snapshot = snapshot;
    const t = snapshot.elapsedSeconds;

    // Smoothly damp spherical orbit & zoom
    this.azimuth += (this.targetAzimuth - this.azimuth) * 0.14;
    this.polar += (this.targetPolar - this.polar) * 0.14;
    this.zoom += (this.targetZoom - this.zoom) * 0.14;

    const showEnvelope =
      this.currentInput.sceneTemplate.supportsLetter &&
      (snapshot.stage === 'sealed' ||
        snapshot.stage === 'opening' ||
        snapshot.stage === 'reading' ||
        (snapshot.stage === 'morphing' && snapshot.morphProgress < 0.72));

    const liveCodeFactor = this.currentInput.visual.showLiveCode ? 1.24 : 1.04;
    let camAz = this.azimuth;
    let camPol = this.polar;
    let radius = (this.autoCameraRadius * liveCodeFactor) / Math.max(MIN_ZOOM, this.zoom);
    const target = showEnvelope
      ? new THREE.Vector3(0, this.currentInput.visual.showLiveCode ? 0.22 : 0.0, 0)
      : new THREE.Vector3(
          this.subjectCenter.x,
          this.subjectCenter.y - (this.currentInput.visual.showLiveCode ? 0.22 : 0.0),
          this.subjectCenter.z,
        );

    // Subtle cinematic choreography when user isn't dragging/zooming
    const choreography = this.currentInput.sceneTemplate.cameraChoreography ?? 'gentle-sway';
    if (!this.userInteracted && !showEnvelope && !this.autoRotate) {
      if (choreography === 'macro-closeup' && snapshot.stage === 'bloomed') {
        // Video 6: gentle sweep zooming closer into petals then pulling back
        const macroWave = 0.5 + 0.5 * Math.sin(snapshot.stageProgress * Math.PI * 2 - Math.PI * 0.5);
        radius *= 1.0 - macroWave * 0.34;
        camAz += Math.sin(t * 0.45) * 0.28;
        camPol += macroWave * 0.18;
        target.y += macroWave * 0.48;
      } else if (choreography === 'gentle-sway') {
        camAz += Math.sin(t * 0.38) * 0.14;
      }
    }

    const horizR = Math.cos(camPol) * radius;
    this.camera.position.set(
      target.x + Math.sin(camAz) * horizR,
      target.y + Math.sin(camPol) * radius,
      target.z + Math.cos(camAz) * horizR,
    );
    this.camera.lookAt(target);

    // Update envelope animation
    if (this.envelopeBuilt !== null) {
      this.envelopeBuilt.group.visible = showEnvelope;
      this.envelopeBuilt.flapPivot.rotation.x = -snapshot.envelopeOpenProgress * Math.PI * 0.96;
      this.envelopeBuilt.paperMesh.position.y = 0.04 + snapshot.letterRiseProgress * 0.85;
      this.envelopeBuilt.sealMesh.visible = snapshot.envelopeOpenProgress < 0.35;
      const envAlpha =
        snapshot.stage === 'morphing'
          ? 1 - clamp01(snapshot.morphProgress / 0.72)
          : snapshot.stage === 'reading'
            ? 0.55
            : 1;
      for (const mat of this.envelopeBuilt.materials) {
        mat.opacity = envAlpha;
      }
    }

    // Update botanical bouquet / flower animation (sequential bloom + stem growth + breeze sway)
    const showBotanical =
      snapshot.stage === 'morphing' ||
      snapshot.stage === 'blooming' ||
      snapshot.stage === 'bloomed';

    if (this.botanicalGroup !== null) {
      this.botanicalGroup.visible = showBotanical;
      const stemGrowth = this.currentInput.sceneTemplate.stemGrowthReveal === true;
      const globalBloom =
        snapshot.stage === 'morphing'
          ? clamp01((snapshot.morphProgress - 0.35) / 0.65) * 0.35
          : snapshot.bloomProgress;

      for (const unit of this.flowerUnits) {
        const localT = clamp01((globalBloom - unit.bloomOrder * 0.58) / 0.42);
        const eased = easeOutCubic(localT);
        unit.group.visible = eased > 0.02;
        if (!unit.group.visible) continue;

        if (stemGrowth) {
          unit.stemGroup.scale.set(1, Math.max(0.05, eased), 1);
          const headT = easeOutCubic(clamp01((localT - 0.32) / 0.68));
          unit.headGroup.scale.setScalar(Math.max(0.05, headT));
        } else {
          unit.group.scale.setScalar(Math.max(0.05, eased));
        }

        // Organic multi-frequency wind breeze (Video 4 @walls.ascii)
        const slow = Math.sin(t * 0.48 + unit.swayPhase) * 0.6;
        const quick = Math.sin(t * 1.28 + unit.swayPhase * 1.7) * 0.25;
        const sway = (slow + quick) * 0.045;
        unit.group.rotation.x = unit.baseRotX + sway * 0.6;
        unit.group.rotation.z = unit.baseRotZ + sway;
      }

      if (this.wrapGroup !== null) {
        const wrapS = easeOutCubic(clamp01(globalBloom * 1.5));
        this.wrapGroup.visible = wrapS > 0.02;
        this.wrapGroup.scale.setScalar(Math.max(0.05, wrapS));
      }
      if (this.ribbonGroup !== null) {
        const ribS = easeOutCubic(clamp01((globalBloom - 0.1) * 1.6));
        this.ribbonGroup.visible = ribS > 0.02;
        this.ribbonGroup.scale.setScalar(Math.max(0.05, ribS));
      }

      if (this.butterflies !== null) {
        this.butterflies.update(t, showBotanical ? globalBloom : 0);
      }
    }

    // Update morphing vortex sparks (Videos 1 & 2 transition)
    if (this.vortexPoints !== null) {
      const mat = this.vortexPoints.material as THREE.PointsMaterial;
      const vortexAlpha =
        snapshot.stage === 'morphing' ? Math.sin(snapshot.morphProgress * Math.PI) : 0;
      this.vortexPoints.visible = vortexAlpha > 0.02;
      if (this.vortexPoints.visible) {
        mat.opacity = vortexAlpha * 0.95;
        const posAttr = this.vortexPoints.geometry.getAttribute('position');
        const arr = posAttr.array as Float32Array;
        const count = this.vortexBaseAngles.length;
        for (let i = 0; i < count; i += 1) {
          const baseA = this.vortexBaseAngles[i] ?? 0;
          const baseR = this.vortexBaseRadii[i] ?? 0.5;
          const baseY = this.vortexBaseY[i] ?? 0;
          const swirl = baseA + t * 2.4 + snapshot.morphProgress * 5.2;
          const pinch = 0.28 + 0.72 * vortexAlpha;
          arr[i * 3] = Math.cos(swirl) * baseR * pinch;
          arr[i * 3 + 1] = baseY + Math.sin(t * 2 + baseA) * 0.15;
          arr[i * 3 + 2] = Math.sin(swirl) * baseR * pinch;
        }
        posAttr.needsUpdate = true;
      }
    }

    // Drift ambient floating petals gently
    if (this.ambientPetals !== null) {
      const posAttr = this.ambientPetals.geometry.getAttribute('position');
      const arr = posAttr.array as Float32Array;
      const count = this.ambientPhases.length;
      for (let i = 0; i < count; i += 1) {
        const phase = this.ambientPhases[i] ?? 0;
        const bx = this.ambientBasePos[i * 3] ?? 0;
        const by = this.ambientBasePos[i * 3 + 1] ?? 0;
        const bz = this.ambientBasePos[i * 3 + 2] ?? 0;
        arr[i * 3] = bx + Math.sin(t * 0.55 + phase) * 0.22;
        arr[i * 3 + 1] = ((by - t * 0.22 + 2.1) % 4.2 + 4.2) % 4.2 - 2.1;
        arr[i * 3 + 2] = bz;
      }
      posAttr.needsUpdate = true;
    }

    if (this.asciiPass !== null) {
      const uTime = this.asciiPass.uniforms['uTime'];
      if (uTime) uTime.value = t;
    }

    this.composer.render();

    // Composite WebGL output + 2D overlay onto outputCanvas
    const ctx = this.outputCtx;
    const cw = this.outputCanvas.width;
    const ch = this.outputCanvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.webglRenderer.domElement, 0, 0, cw, ch);

    const projected = this.tagAnchorWorld
      .clone()
      .add(new THREE.Vector3(0, this.currentInput.visual.showLiveCode ? 0.34 : 0.04, 0))
      .project(this.camera);
    const tagScreenPos: readonly [number, number] = [
      (projected.x * 0.5 + 0.5) * this.width,
      (-projected.y * 0.5 + 0.5) * this.height,
    ];

    ctx.setTransform(this.maxPixelRatio, 0, 0, this.maxPixelRatio, 0, 0);
    renderSceneOverlay({
      ctx,
      width: this.width,
      height: this.height,
      input: this.currentInput,
      snapshot,
      tagScreenPos,
    });
  }
}
