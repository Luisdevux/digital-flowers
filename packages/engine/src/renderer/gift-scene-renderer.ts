import type { GiftAspectPreset } from '@digital-flowers/domain';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import type { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { hexToRgb, lerpRgb } from '../core/color.js';
import {
  clamp01,
  createPrng,
  easeInOutCubic,
  easeOutCubic,
  hashStringToSeed,
} from '../core/random.js';
import type { GiftSceneInput, TimelineSnapshot } from '../core/types.js';
import {
  buildFallingPetalsMesh,
  buildFirefliesMesh,
  buildHeartConstellationMesh,
  buildStarfieldMesh,
  type BuiltAtmosphereLayer,
} from '../geometry/atmosphere-builder.js';
import {
  buildBouquetMesh,
  type BouquetFlowerUnit,
  type WrapMaterialEntry,
} from '../geometry/bouquet-mesh-builder.js';
import { buildButterflySwarm, type BuiltButterflySwarm } from '../geometry/butterfly-mesh-builder.js';
import { buildEnvelopeMesh, type BuiltEnvelopeMesh } from '../geometry/envelope-mesh-builder.js';
import { buildFlowerMesh } from '../geometry/flower-mesh-builder.js';
import { disposeObjectTree } from '../geometry/mesh-utils.js';
import {
  computeTimelineSchedule,
  evaluateTimeline,
  resolveEffectiveSceneConfig,
  type EffectiveSceneConfig,
} from '../timeline/timeline.js';
import {
  computeAsciiCellSize,
  createAsciiPostPass,
  resolveBackgroundHex,
} from './ascii-post-pass.js';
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
    const g = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      0,
      size * 0.5,
      size * 0.5,
      size * 0.5,
    );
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
  private waitForSealInteraction: boolean;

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
  private stemsGroup: THREE.Group | null = null;
  private foliageGroup: THREE.Group | null = null;
  private foliageMaterials: readonly THREE.MeshStandardMaterial[] = [];
  private wrapGroup: THREE.Group | null = null;
  private wrapMaterials: readonly WrapMaterialEntry[] = [];
  private ribbonGroup: THREE.Group | null = null;
  private ribbonMaterials: readonly THREE.MeshStandardMaterial[] = [];
  private butterflies: BuiltButterflySwarm | null = null;
  private fallingPetalsLayer: BuiltAtmosphereLayer | null = null;
  private firefliesLayer: BuiltAtmosphereLayer | null = null;
  private starfieldLayer: BuiltAtmosphereLayer | null = null;
  private heartConstellationLayer: BuiltAtmosphereLayer | null = null;
  private vortexPoints: THREE.Points | null = null;
  private vortexOriginX = new Float32Array(0);
  private vortexOriginY = new Float32Array(0);
  private vortexBaseAngles = new Float32Array(0);
  private vortexBaseRadii = new Float32Array(0);
  private vortexBaseY = new Float32Array(0);
  private ambientPetals: THREE.Points | null = null;
  private ambientBasePos = new Float32Array(0);
  private ambientPhases = new Float32Array(0);
  private tagAnchorWorld = new THREE.Vector3(0.58, -0.9, 0.34);

  private subjectCenter = new THREE.Vector3(0, 0, 0);
  private subjectSize = new THREE.Vector3(1.6, 2.2, 1.6);
  private autoCameraRadius = 4.2;

  private burstParticles: BurstParticle[] = [];
  private burstGeometry: THREE.BufferGeometry | null = null;
  private burstMaterial: THREE.PointsMaterial | null = null;
  private burstPositions = new Float32Array(MAX_BURST_PARTICLES * 3);
  private burstColors = new Float32Array(MAX_BURST_PARTICLES * 3);
  private softGlowTexture: THREE.CanvasTexture | null = null;

  private currentInput: GiftSceneInput | null = null;
  private effectiveConfig: EffectiveSceneConfig | null = null;
  private aspectPreset: GiftAspectPreset = '9:16';
  private elapsedSeconds = 0;
  /** Unclamped living world clock so butterflies, falling petals, fireflies, breeze & camera NEVER freeze! */
  private ambientTimeSeconds = 0;
  private sealOpened = false;
  private playing = false;
  private lastFrameMs = 0;
  private rafHandle: number | null = null;
  private cameraRafHandle: number | null = null;
  private glyphCount = 0;
  private width = 540;
  private height = 960;

  private azimuth = 0;
  private targetAzimuth = 0;
  private polar = 0.22;
  private targetPolar = 0.22;
  private zoom = 1.0;
  private targetZoom = 1.0;
  private autoRotate = false;
  private userInteracted = false;

  private snapshot: TimelineSnapshot | null = null;
  private readonly listeners = new Set<(snapshot: TimelineSnapshot) => void>();

  constructor(options: GiftSceneRendererOptions = {}) {
    const dpr = options.pixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1);
    // Support up to 3x Super Retina XDR (iPhone 12/13/14/15) & 2x Retina (iPhone 11) cleanly!
    this.maxPixelRatio = Math.min(3, Math.max(1, dpr));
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
    webglRenderer.setPixelRatio(this.maxPixelRatio);
    webglRenderer.setClearColor(0x000000, 1);
    webglRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    webglRenderer.toneMappingExposure = 1.06;

    const scene = new THREE.Scene();

    const hemi = new THREE.HemisphereLight(0xfff4f8, 0x100509, 0.52);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7f2, 1.98);
    keyLight.position.set(-2.6, 4.2, 4.1);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xffdce8, 0.62);
    fillLight.position.set(2.5, 1.0, 4.4);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 1.32);
    rimLight.position.set(0.4, 3.8, -3.6);
    scene.add(rimLight);

    const overlayScene = new THREE.Scene();
    overlayScene.add(new THREE.HemisphereLight(0xffffff, 0x160b14, 0.78));
    const oKey = new THREE.DirectionalLight(0xfff7ee, 1.75);
    oKey.position.set(-2.2, 4.0, 3.6);
    overlayScene.add(oKey);
    const oRim = new THREE.DirectionalLight(0xffffff, 1.15);
    oRim.position.set(1.2, 3.0, -3.0);
    overlayScene.add(oRim);

    const camera = new THREE.PerspectiveCamera(40, aspectPresetToRatio(this.aspectPreset), 0.08, 100);
    camera.position.set(0, 0.55, 4.2);

    // Hardware 4x MSAA WebGL2 render target + full Retina pixel ratio eliminates mobile blur & grain!
    const msaaTarget = new THREE.WebGLRenderTarget(540, 960, {
      type: THREE.UnsignedByteType,
      samples: webglRenderer.capabilities.isWebGL2 ? 4 : 0,
    });
    const composer = new EffectComposer(webglRenderer, msaaTarget);
    composer.setPixelRatio(this.maxPixelRatio);
    composer.addPass(new RenderPass(scene, camera));

    const bloomPass = new UnrealBloomPass(new THREE.Vector2(540, 960), 0.16, 0.28, 0.62);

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

  /** Toggle interactive seal-hold mode without destroying WebGL context (fixes Atelier Simular black screen!) */
  setWaitForSealInteraction(enabled: boolean): void {
    if (this.waitForSealInteraction === enabled) return;
    this.waitForSealInteraction = enabled;
    this.elapsedSeconds = 0;
    this.ambientTimeSeconds = 0;
    this.sealOpened = false;
    if (this.currentInput !== null) {
      this.emitAndRender();
    }
  }

  setScene(input: GiftSceneInput): void {
    this.currentInput = input;
    this.effectiveConfig = resolveEffectiveSceneConfig(input.sceneTemplate, input.visual);
    this.aspectPreset = input.visual.aspectPreset;
    this.elapsedSeconds = 0;
    this.ambientTimeSeconds = 0;
    this.sealOpened = false;

    if (this.scene !== null) {
      this.handleResize();
      this.rebuildSceneGraph(input);
      this.emitAndRender();
    }
  }

  setAspectPreset(preset: GiftAspectPreset): void {
    this.aspectPreset = preset;
    this.handleResize();
    this.renderFrame();
  }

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
    this.targetPolar = 0.22;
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

  setPointerOrbit(nx: number, ny: number): void {
    if (this.userInteracted) return;
    this.targetAzimuth = Math.max(-1, Math.min(1, nx)) * 0.35;
    this.targetPolar = 0.22 + Math.max(-1, Math.min(1, ny)) * 0.16;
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
    if (this.currentInput === null) return;
    if (!this.sealOpened) {
      this.sealOpened = true;
      const schedule = computeTimelineSchedule(
        this.currentInput.sceneTemplate,
        this.currentInput.letter,
        this.currentInput.visual,
      );
      const sealedEnd = schedule.intervals.find((i) => i.stage === 'sealed')?.endSeconds ?? 0;
      if (this.elapsedSeconds < sealedEnd) {
        this.elapsedSeconds = sealedEnd;
      }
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
    this.ambientTimeSeconds = 0;
    this.sealOpened = false;
    this.emitAndRender();
  }

  /**
   * Direct deterministic timeline scrubbing — NEVER freezes before or after opening the letter seal!
   */
  seek(seconds: number): void {
    const safeSec = Math.max(0, seconds);
    this.elapsedSeconds = safeSec;
    this.ambientTimeSeconds = safeSec;
    if (this.currentInput !== null) {
      const schedule = computeTimelineSchedule(
        this.currentInput.sceneTemplate,
        this.currentInput.letter,
        this.currentInput.visual,
      );
      const sealedEnd = schedule.intervals.find((i) => i.stage === 'sealed')?.endSeconds ?? 0;
      if (safeSec >= sealedEnd && sealedEnd > 0) {
        this.sealOpened = true;
      } else if (safeSec <= 0.02) {
        this.sealOpened = false;
      }
    }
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
        sealBreakProgress: 0,
        envelopeOpenProgress: 0,
        letterRiseProgress: 0,
        letterFadeAlpha: 0,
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
    const physW = Math.round(w * dpr);
    const physH = Math.round(h * dpr);
    this.outputCanvas.width = physW;
    this.outputCanvas.height = physH;
    this.webglRenderer.setPixelRatio(dpr);
    this.webglRenderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(physW, physH);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.recomputeAutoCameraRadius();

    if (this.asciiPass !== null) {
      const density = this.currentInput?.visual.asciiDensity ?? 'balanced';
      const uRes = this.asciiPass.uniforms['uResolution'];
      const uCell = this.asciiPass.uniforms['uCellSize'];
      if (uRes && uRes.value instanceof THREE.Vector2) {
        uRes.value.set(physW, physH);
      }
      if (uCell) {
        uCell.value = computeAsciiCellSize(w, h, density) * dpr;
      }
    }

    this.recomputeGlyphCount();
  }

  private recomputeAutoCameraRadius(): void {
    const aspect = Math.max(0.45, this.camera?.aspect ?? 9 / 16);
    const vFov = THREE.MathUtils.degToRad(this.camera?.fov ?? 40);
    const hFov = 2 * Math.atan(Math.tan(vFov * 0.5) * aspect);
    const distY = (this.subjectSize.y * 0.65) / Math.tan(vFov * 0.5);
    const horizSpan = Math.max(this.subjectSize.x, this.subjectSize.z) * 0.65;
    const distX = horizSpan / Math.tan(hFov * 0.5);
    this.autoCameraRadius = Math.max(3.0, Math.max(distY, distX));
  }

  private recomputeGlyphCount(): void {
    const density = this.currentInput?.visual.asciiDensity ?? 'balanced';
    const cell = computeAsciiCellSize(this.width, this.height, density);
    const cols = Math.max(1, Math.floor(this.width / cell));
    const rows = Math.max(1, Math.floor(this.height / cell));
    this.glyphCount = Math.round(cols * rows * 0.48);
  }

  private rebuildPostPasses(atlas: GlyphAtlas, input: GiftSceneInput): void {
    if (
      this.composer === null ||
      this.scene === null ||
      this.camera === null ||
      this.bloomPass === null ||
      this.webglRenderer === null
    ) {
      return;
    }

    const dpr = this.maxPixelRatio;
    const physW = Math.round(this.width * dpr);
    const physH = Math.round(this.height * dpr);
    const density = input.visual.asciiDensity ?? 'balanced';
    const bgPreset = input.visual.backgroundPreset ?? input.sceneTemplate.backgroundPreset;
    const bgHex = resolveBackgroundHex(bgPreset, input.visual.customBackgroundColor);

    this.webglRenderer.toneMappingExposure = input.visual.ambientExposure ?? 1.06;
    this.bloomPass.strength = 0.16 * (input.visual.bloomStrength ?? 1.0);

    const asciiPass = createAsciiPostPass({
      atlas,
      width: physW,
      height: physH,
      renderMode: input.visual.renderMode,
      auraHex: input.visualPalette.aura,
      bgHex,
      asciiDensity: density,
    });
    const uCell = asciiPass.uniforms['uCellSize'];
    if (uCell) {
      uCell.value = computeAsciiCellSize(this.width, this.height, density) * dpr;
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
    this.stemsGroup = null;
    this.foliageGroup = null;
    this.foliageMaterials = [];
    this.wrapGroup = null;
    this.wrapMaterials = [];
    this.ribbonGroup = null;
    this.ribbonMaterials = [];
    this.butterflies = null;
    this.fallingPetalsLayer = null;
    this.firefliesLayer = null;
    this.starfieldLayer = null;
    this.heartConstellationLayer = null;
    this.vortexPoints = null;
    this.ambientPetals = null;
  }

  /**
   * 680 glowing embers spawning from the EXACT envelope rectangle silhouette and swirling into
   * a tapered helical rose-petal vortex funnel shaped like the emerging bouquet (Videos 1 & 2!).
   */
  private buildVortexParticles(input: GiftSceneInput, seed: number): THREE.Points {
    const rng = createPrng(seed + 911);
    const count = 680;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const originX = new Float32Array(count);
    const originY = new Float32Array(count);
    const angles = new Float32Array(count);
    const radii = new Float32Array(count);
    const baseY = new Float32Array(count);

    const cCore = hexToRgb(input.visualPalette.mid);
    const cOuter = hexToRgb(input.visualPalette.outer);
    const cHi = hexToRgb(input.visualPalette.highlight);
    const envOffsetY = input.visual.showLiveCode ? 0.22 : 0.0;

    for (let i = 0; i < count; i += 1) {
      // Spawn distributed across envelope body + letter sheet rectangle
      const ox = (rng() * 2 - 1) * 1.24;
      const oy = (rng() * 2 - 1) * 0.92 + envOffsetY;

      // 4 graceful golden helical spiral arms tapering from slender bouquet waist to glowing blossom crown
      const hNorm = Math.pow(rng(), 0.85); // 0 = bottom stem waist, 1 = wide blossom crown
      const armIndex = i % 4;
      const armOffset = (armIndex / 4) * Math.PI * 2;
      const a = armOffset + hNorm * Math.PI * 3.1 + (rng() - 0.5) * 0.55;
      const funnelProfile = 0.14 + Math.pow(hNorm, 0.88) * 0.92;
      const r = funnelProfile * (0.68 + rng() * 0.45);
      const y = -1.18 + hNorm * 2.28 + envOffsetY;

      originX[i] = ox;
      originY[i] = oy;
      angles[i] = a;
      radii[i] = r;
      baseY[i] = y;
      positions[i * 3] = ox;
      positions[i * 3 + 1] = oy;
      positions[i * 3 + 2] = 0.04;

      const mix = clamp01(hNorm * 0.6 + rng() * 0.4);
      const col = mix < 0.45 ? lerpRgb(cCore, cOuter, mix / 0.45) : lerpRgb(cOuter, cHi, (mix - 0.45) / 0.55);
      colors[i * 3] = col[0];
      colors[i * 3 + 1] = col[1];
      colors[i * 3 + 2] = col[2];
    }

    this.vortexOriginX = originX;
    this.vortexOriginY = originY;
    this.vortexBaseAngles = angles;
    this.vortexBaseRadii = radii;
    this.vortexBaseY = baseY;

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.15,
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
    const count = Math.max(18, Math.round(44 * input.visual.particleIntensity));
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
      size: 0.095,
      ...(this.softGlowTexture ? { map: this.softGlowTexture } : {}),
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    return new THREE.Points(geom, mat);
  }

  private rebuildSceneGraph(input: GiftSceneInput): void {
    if (this.scene === null) return;
    this.clearSceneGraph();

    const effective = resolveEffectiveSceneConfig(input.sceneTemplate, input.visual);
    this.effectiveConfig = effective;

    const seed = input.seed ?? hashStringToSeed(`${input.title}:${input.recipientName ?? ''}`);
    const atlas = createGlyphAtlasTexture(input.glyphSet, input.visual.customGlyphText);
    this.atlas = atlas;
    this.rebuildPostPasses(atlas, input);

    const rootGroup = new THREE.Group();

    // 1. Solid 3D Envelope + Split 3D Wax Seal
    const envelopeBuilt = buildEnvelopeMesh({
      envelopeColor: input.letter.envelopeColor,
      seal: input.seal,
      seed,
    });
    envelopeBuilt.group.position.y = input.visual.showLiveCode ? 0.22 : 0.0;
    rootGroup.add(envelopeBuilt.group);
    this.envelopeBuilt = envelopeBuilt;

    // 2. Sculpted 3D Flower or Full Bouquet
    const useBouquet = effective.supportsBouquet && input.flowers.length > 0;
    const botanicalGroup = new THREE.Group();

    if (useBouquet) {
      const builtBouquet = buildBouquetMesh({
        flowers: input.flowers,
        arrangement: input.arrangement,
        wrap: input.wrap,
        ribbon: input.ribbon,
        wrapEnabled: effective.wrapEnabled,
        seed,
      });
      botanicalGroup.add(builtBouquet.group);
      this.flowerUnits = builtBouquet.flowerUnits;
      this.stemsGroup = builtBouquet.stemsGroup;
      this.foliageGroup = builtBouquet.foliageGroup;
      this.foliageMaterials = builtBouquet.foliageMaterials;
      this.wrapGroup = builtBouquet.wrapGroup;
      this.wrapMaterials = builtBouquet.wrapMaterials;
      this.ribbonGroup = builtBouquet.ribbonGroup;
      this.ribbonMaterials = builtBouquet.ribbonMaterials;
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
            stemBottomY: built.stemBottomY,
            headTargetPos: built.headTargetPos,
          },
        ];
      } else {
        this.flowerUnits = [];
      }
      this.stemsGroup = null;
      this.foliageGroup = null;
      this.foliageMaterials = [];
      this.wrapGroup = null;
      this.wrapMaterials = [];
      this.ribbonGroup = null;
      this.ribbonMaterials = [];
      this.tagAnchorWorld.set(0.32, -0.5, 0.2);
    }

    botanicalGroup.position.y = input.visual.showLiveCode ? 0.34 : 0.04;
    rootGroup.add(botanicalGroup);
    this.botanicalGroup = botanicalGroup;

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

    // 3. Composable Atmosphere Layers
    if (effective.butterflyMode !== 'none') {
      const swarm = buildButterflySwarm({
        mode: effective.butterflyMode,
        palette: input.visualPalette,
        seed,
      });
      swarm.group.position.copy(botanicalGroup.position);
      overlayRoot.add(swarm.group);
      this.butterflies = swarm;
    }

    if (effective.fallingPetals) {
      const petalsLayer = buildFallingPetalsMesh({
        palette: input.visualPalette,
        count: Math.round(24 * input.visual.particleIntensity),
        seed,
      });
      overlayRoot.add(petalsLayer.group);
      this.fallingPetalsLayer = petalsLayer;
    }

    if (effective.fireflies) {
      const firefliesLayer = buildFirefliesMesh({
        palette: input.visualPalette,
        count: Math.round(32 * input.visual.particleIntensity),
        seed,
        spriteTexture: this.softGlowTexture,
      });
      overlayRoot.add(firefliesLayer.group);
      this.firefliesLayer = firefliesLayer;
    }

    if (effective.starfield) {
      const starfieldLayer = buildStarfieldMesh({
        count: Math.round(95 * Math.max(0.6, input.visual.particleIntensity)),
        seed,
        spriteTexture: this.softGlowTexture,
      });
      overlayRoot.add(starfieldLayer.group);
      this.starfieldLayer = starfieldLayer;
    }

    if (effective.heartConstellation) {
      const heartLayer = buildHeartConstellationMesh({
        palette: input.visualPalette,
        seed,
        spriteTexture: this.softGlowTexture,
      });
      heartLayer.group.position.copy(botanicalGroup.position);
      overlayRoot.add(heartLayer.group);
      this.heartConstellationLayer = heartLayer;
    }

    // 4. Morphing Spark Vortex + Ambient Shimmer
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
      visual: this.currentInput.visual,
      glyphCount: this.glyphCount,
      waitForSealInteraction: this.waitForSealInteraction,
      sealOpenedAtSeconds: this.sealOpened ? 0 : null,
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
      const speed = this.effectiveConfig?.animationSpeed ?? 1.0;

      // Living world clock ALWAYS ticks smoothly while playing so butterflies, petals, fireflies,
      // starfield, flower breeze & camera NEVER freeze even long after the story reaches 'bloomed'!
      this.ambientTimeSeconds += dt * speed;

      // Hold story timeline on sealed envelope while waiting for tap; otherwise advance smoothly
      const holdingSeal =
        this.waitForSealInteraction &&
        !this.sealOpened &&
        (this.effectiveConfig?.stages.includes('sealed') ?? false);
      if (holdingSeal) {
        this.elapsedSeconds += dt * 0.4;
      } else {
        this.elapsedSeconds += dt * speed;
      }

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

    const effective =
      this.effectiveConfig ??
      resolveEffectiveSceneConfig(this.currentInput.sceneTemplate, this.currentInput.visual);
    const snapshot = this.snapshot ?? this.computeSnapshot();
    this.snapshot = snapshot;
    // Use unclamped living clock for all continuous motion (butterflies, petals, fireflies, breeze, camera, shimmer)
    const t = Math.max(snapshot.elapsedSeconds, this.ambientTimeSeconds);

    this.azimuth += (this.targetAzimuth - this.azimuth) * 0.14;
    this.polar += (this.targetPolar - this.polar) * 0.14;
    this.zoom += (this.targetZoom - this.zoom) * 0.14;

    // Envelope dissolves completely by morphProgress = 0.44 BEFORE the bouquet begins emerging at 0.68!
    const showEnvelope =
      effective.supportsLetter &&
      (snapshot.stage === 'sealed' ||
        snapshot.stage === 'opening' ||
        snapshot.stage === 'reading' ||
        (snapshot.stage === 'morphing' && snapshot.morphProgress < 0.46));

    const liveCodeFactor = this.currentInput.visual.showLiveCode ? 1.24 : 1.02;
    let camAz = this.azimuth;
    let camPol = this.polar;
    let radius = (this.autoCameraRadius * liveCodeFactor) / Math.max(MIN_ZOOM, this.zoom);

    // Smooth camera blend from envelope framing -> bouquet framing across morphing!
    const envTargetY = this.currentInput.visual.showLiveCode ? 0.22 : 0.0;
    const botTargetY = this.subjectCenter.y - (this.currentInput.visual.showLiveCode ? 0.22 : 0.0);
    const camBlend =
      !effective.supportsLetter
        ? 1
        : snapshot.stage === 'sealed' || snapshot.stage === 'opening' || snapshot.stage === 'reading'
          ? 0
          : snapshot.stage === 'morphing'
            ? easeInOutCubic(snapshot.morphProgress)
            : 1;

    const target = new THREE.Vector3(
      this.subjectCenter.x * camBlend,
      envTargetY + (botTargetY - envTargetY) * camBlend,
      this.subjectCenter.z * camBlend,
    );

    const choreography = effective.cameraChoreography;
    if (!this.userInteracted && camBlend > 0.5 && !this.autoRotate) {
      if (choreography === 'macro-closeup' && snapshot.stage === 'bloomed') {
        // Continuous breathing macro dolly-in/out using live clock t so it never freezes after bloomed!
        const macroWave = 0.5 + 0.5 * Math.sin(t * 0.52 - Math.PI * 0.5);
        radius *= 1.0 - macroWave * 0.34;
        camAz += Math.sin(t * 0.45) * 0.28;
        camPol += macroWave * 0.18;
        target.y += macroWave * 0.42;
      } else if (choreography === 'turntable-360') {
        camAz += t * 0.34;
      } else if (choreography === 'dramatic-rise') {
        const riseT = clamp01(snapshot.bloomProgress);
        camPol = -0.22 + riseT * 0.48 + (snapshot.stage === 'bloomed' ? Math.sin(t * 0.35) * 0.04 : 0);
        radius *= 1.18 - riseT * 0.18;
        camAz += Math.sin(t * 0.32) * 0.22;
      } else if (choreography === 'gentle-sway') {
        camAz += Math.sin(t * 0.38) * 0.14;
      }
    } else if (!this.userInteracted && camBlend <= 0.5) {
      // Gentle living float on the sealed/open envelope (Videos 1 & 2)
      camAz += Math.sin(t * 0.45) * 0.04;
      camPol = 0.08 + Math.sin(t * 0.35) * 0.02;
    }

    const horizR = Math.cos(camPol) * radius;
    this.camera.position.set(
      target.x + Math.sin(camAz) * horizR,
      target.y + Math.sin(camPol) * radius,
      target.z + Math.cos(camAz) * horizR,
    );
    this.camera.lookAt(target);

    // 1. Update 3D Envelope + Splitting Wax Seal (Videos 1 & 2!)
    if (this.envelopeBuilt !== null) {
      this.envelopeBuilt.group.visible = showEnvelope;
      if (showEnvelope) {
        const breakT = snapshot.sealBreakProgress ?? 0;
        const envAlpha =
          snapshot.stage === 'morphing'
            ? 1 - easeOutCubic(clamp01(snapshot.morphProgress / 0.44))
            : 1;
        const envScale =
          snapshot.stage === 'morphing'
            ? 1 - clamp01(snapshot.morphProgress / 0.44) * 0.12
            : 1;

        // Slight gentle downward shift during reading so the rising letter has airy headroom!
        const readShiftY =
          snapshot.stage === 'reading'
            ? -0.22 * snapshot.letterRiseProgress
            : snapshot.stage === 'morphing'
              ? -0.22
              : 0;
        const baseY = this.currentInput.visual.showLiveCode ? 0.22 : 0.0;
        this.envelopeBuilt.group.position.y = baseY + readShiftY;
        this.envelopeBuilt.group.scale.setScalar(envScale);

        // Hinged flap opens smoothly upward ONLY AFTER seal splits!
        this.envelopeBuilt.flapPivot.rotation.x = -snapshot.envelopeOpenProgress * Math.PI * 0.94;
        // Inner paper peeks cleanly out as flap finishes opening
        const peek =
          snapshot.stage === 'opening'
            ? clamp01((snapshot.envelopeOpenProgress - 0.65) / 0.35) * 0.28
            : snapshot.letterRiseProgress * 0.72;
        this.envelopeBuilt.paperMesh.position.y = 0.02 + peek;

        for (const mat of this.envelopeBuilt.materials) {
          mat.opacity = envAlpha;
        }

        // Split 3D wax seal: pulses gently while sealed, cracks cleanly into two visible red halves & drifts apart!
        const sealVisible = breakT < 0.99 && snapshot.stage !== 'reading' && snapshot.stage !== 'morphing';
        this.envelopeBuilt.sealMesh.visible = sealVisible;
        if (sealVisible) {
          const pulse = snapshot.stage === 'sealed' ? 1 + Math.sin(t * 2.8) * 0.045 : 1;
          const splitEase = easeOutCubic(breakT);
          this.envelopeBuilt.sealMesh.scale.setScalar(pulse);
          this.envelopeBuilt.sealLeft.position.set(
            -splitEase * 0.54,
            -splitEase * splitEase * 0.18,
            splitEase * 0.08,
          );
          this.envelopeBuilt.sealLeft.rotation.set(0, 0, splitEase * 0.34);
          this.envelopeBuilt.sealRight.position.set(
            splitEase * 0.54,
            -splitEase * splitEase * 0.18,
            splitEase * 0.08,
          );
          this.envelopeBuilt.sealRight.rotation.set(0, 0, -splitEase * 0.34);
          // Keep both cracked heart halves brightly visible through breakT = 0.62, then fade smoothly!
          const sealAlpha = (1 - easeOutCubic(clamp01((breakT - 0.62) / 0.38))) * envAlpha;
          for (const smat of this.envelopeBuilt.sealMaterials) {
            smat.opacity = sealAlpha;
            smat.emissiveIntensity =
              (0.32 + (snapshot.stage === 'sealed' ? Math.sin(t * 2.8) * 0.14 : 0.1)) *
              this.currentInput.seal.glowStrength;
          }
        }
      }
    }

    // 2. Update Botanical Bouquet / Flower — NEVER visible while letter/envelope is still dissolving!
    const bouquetRevealStart = effective.supportsLetter ? 0.66 : 0.0;
    const showBotanical =
      snapshot.stage === 'blooming' ||
      snapshot.stage === 'bloomed' ||
      (snapshot.stage === 'morphing' && snapshot.morphProgress > bouquetRevealStart);

    const globalBloom =
      snapshot.stage === 'morphing'
        ? clamp01((snapshot.morphProgress - bouquetRevealStart) / Math.max(0.01, 1 - bouquetRevealStart)) * 0.14
        : snapshot.stage === 'blooming'
          ? effective.supportsLetter
            ? 0.14 + snapshot.bloomProgress * 0.86
            : snapshot.bloomProgress
          : snapshot.stage === 'bloomed'
            ? 1
            : 0;

    if (this.botanicalGroup !== null) {
      this.botanicalGroup.visible = showBotanical;
      if (showBotanical) {
        const swayStrength = effective.breezeSwirl ? 0.072 : 0.042;
        const wrapGroup = this.wrapGroup;
        const isWrappedBouquet = wrapGroup !== null;

        // A. Wrapped bouquet stems + foliage + silk wrap + satin ribbon (ZERO wrap slicing through flowers!)
        if (wrapGroup !== null) {
          if (this.stemsGroup !== null) {
            const stemT = easeOutCubic(clamp01(globalBloom / 0.28));
            this.stemsGroup.visible = stemT > 0.02;
            this.stemsGroup.scale.set(1, Math.max(0.02, stemT), 1);
          }

          if (this.foliageGroup !== null) {
            const folT = easeOutCubic(clamp01((globalBloom - 0.12) / 0.26));
            this.foliageGroup.visible = folT > 0.02;
            this.foliageGroup.scale.setScalar(0.78 + 0.22 * folT);
            for (const fmat of this.foliageMaterials) {
              fmat.opacity = folT;
            }
          }

          // Wrap paper materializes IN PLACE at scale = 1.0 via smooth veil opacity + gentle upward settle!
          const wrapT = easeOutCubic(clamp01((globalBloom - 0.18) / 0.28));
          wrapGroup.visible = wrapT > 0.02;
          wrapGroup.scale.setScalar(1);
          wrapGroup.position.y = (1 - wrapT) * -0.14;
          for (const entry of this.wrapMaterials) {
            entry.material.opacity = entry.baseOpacity * wrapT;
          }

          // Satin ribbon bow unfurls right AT the waist pivot (WAIST_Y = -0.62)!
          if (this.ribbonGroup !== null) {
            const ribT = easeOutCubic(clamp01((globalBloom - 0.34) / 0.24));
            this.ribbonGroup.visible = ribT > 0.02;
            this.ribbonGroup.scale.set(0.25 + 0.75 * ribT, 0.55 + 0.45 * ribT, 0.4 + 0.6 * ribT);
            for (const rmat of this.ribbonMaterials) {
              rmat.opacity = ribT;
            }
          }
        }

        // B. Individual Flowers Bloom Choreography
        for (let idx = 0; idx < this.flowerUnits.length; idx += 1) {
          const unit = this.flowerUnits[idx];
          if (!unit) continue;

          if (effective.stemGrowthReveal && !isWrappedBouquet) {
            // Video 4 (@walls.ascii): slender stems rise gracefully UPWARD first (0..0.54),
            // then closed buds riding the exact growing tip unfurl into full luminous blooms (0.36..0.96)!
            const stagger = unit.bloomOrder * 0.22;
            const stemT = easeOutCubic(clamp01((globalBloom - stagger) / 0.46));
            const headT = easeOutCubic(clamp01((globalBloom - stagger - 0.34) / 0.44));
            unit.group.visible = stemT > 0.02;
            if (!unit.group.visible) continue;

            unit.group.scale.setScalar(1);
            unit.stemGroup.scale.set(1, Math.max(0.02, stemT), 1);

            // Flower bud rides the exact growing stem tip before unfurling!
            const tipY =
              unit.stemBottomY + stemT * (unit.headTargetPos.y - unit.stemBottomY);
            unit.headGroup.position.set(
              unit.headTargetPos.x * stemT,
              tipY,
              unit.headTargetPos.z * stemT,
            );
            unit.headGroup.visible = headT > 0.015;
            unit.headGroup.scale.setScalar(Math.max(0.05, headT));
            unit.headGroup.rotation.y = (1 - headT) * 0.5;
          } else {
            // Video 3 & 6: flowers open gracefully in spiral wave ABOVE the wrap collar!
            const flowerStart = isWrappedBouquet ? 0.36 : 0.04;
            const flowerSpan = 1 - flowerStart;
            const normalizedBloom = clamp01((globalBloom - flowerStart) / flowerSpan);

            let localT = normalizedBloom;
            if (effective.bloomStyle === 'sequential') {
              localT = clamp01((normalizedBloom - unit.bloomOrder * 0.56) / 0.44);
            } else if (effective.bloomStyle === 'spiral-wave') {
              const order =
                this.flowerUnits.length <= 1 ? 0 : idx / Math.max(1, this.flowerUnits.length - 1);
              localT = clamp01((normalizedBloom - order * 0.58) / 0.42);
            }

            const eased = easeOutCubic(localT);
            unit.group.visible = eased > 0.02;
            if (!unit.group.visible) continue;

            if (!isWrappedBouquet) {
              // Solo stem without stem-growth: smooth upward stem emergence + flower unfurl
              const soloStemT = easeOutCubic(clamp01(globalBloom / 0.42));
              const soloHeadT = easeOutCubic(clamp01((globalBloom - 0.24) / 0.68));
              unit.group.scale.setScalar(1);
              unit.stemGroup.scale.set(1, Math.max(0.02, soloStemT), 1);
              const tipY =
                unit.stemBottomY + soloStemT * (unit.headTargetPos.y - unit.stemBottomY);
              unit.headGroup.position.set(
                unit.headTargetPos.x * soloStemT,
                tipY,
                unit.headTargetPos.z * soloStemT,
              );
              unit.headGroup.visible = soloHeadT > 0.02;
              unit.headGroup.scale.setScalar(Math.max(0.04, soloHeadT));
              unit.headGroup.rotation.y = (1 - soloHeadT) * 0.52;
            } else {
              unit.group.scale.setScalar(Math.max(0.04, eased));
              unit.headGroup.rotation.y = (1 - eased) * 0.42;
            }
          }

          const slow = Math.sin(t * 0.52 + unit.swayPhase) * 0.62;
          const quick = Math.sin(t * 1.35 + unit.swayPhase * 1.7) * 0.28;
          const sway = (slow + quick) * swayStrength;
          unit.group.rotation.x = unit.baseRotX + sway * 0.6;
          unit.group.rotation.z = unit.baseRotZ + sway;
        }
      }
    }

    const atmosphereVis = showBotanical ? Math.max(0.25, globalBloom) : 0.35;
    this.butterflies?.update(t, showBotanical ? globalBloom : 0);
    this.fallingPetalsLayer?.update(t, showBotanical ? globalBloom : 0.25);
    this.firefliesLayer?.update(t, atmosphereVis);
    this.starfieldLayer?.update(t, 1);
    this.heartConstellationLayer?.update(t, showBotanical ? globalBloom : 0.2);

    // 3. Seamless Envelope-to-Vortex-to-Bouquet Particle Morphing (Videos 1 & 2!)
    if (this.vortexPoints !== null) {
      const mat = this.vortexPoints.material as THREE.PointsMaterial;
      const m = snapshot.morphProgress;
      const vortexAlpha =
        snapshot.stage === 'morphing'
          ? Math.sin(clamp01(m) * Math.PI)
          : 0;
      this.vortexPoints.visible = vortexAlpha > 0.02;
      if (this.vortexPoints.visible) {
        mat.opacity = clamp01(vortexAlpha * 1.25) * 0.96;
        const posAttr = this.vortexPoints.geometry.getAttribute('position');
        const arr = posAttr.array as Float32Array;
        const count = this.vortexBaseAngles.length;
        // Phase 1 (0..0.45): erupt from envelope rectangle into swirling funnel
        // Phase 2 (0.45..1.0): tighten smoothly into emerging bouquet/rose column!
        const liftT = easeInOutCubic(clamp01(m / 0.55));
        const gatherT = easeInOutCubic(clamp01((m - 0.55) / 0.45));
        const funnelRadiusScale = (1 - gatherT * 0.72) * (0.35 + 0.65 * vortexAlpha);

        for (let i = 0; i < count; i += 1) {
          const ox = this.vortexOriginX[i] ?? 0;
          const oy = this.vortexOriginY[i] ?? 0;
          const baseA = this.vortexBaseAngles[i] ?? 0;
          const baseR = this.vortexBaseRadii[i] ?? 0.5;
          const baseY = this.vortexBaseY[i] ?? 0;

          const swirl = baseA + t * 2.2 + m * 6.4;
          const vx = Math.cos(swirl) * baseR * funnelRadiusScale;
          const vy = baseY + Math.sin(t * 2.1 + baseA) * 0.14;
          const vz = Math.sin(swirl) * baseR * funnelRadiusScale;

          arr[i * 3] = ox + (vx - ox) * liftT;
          arr[i * 3 + 1] = oy + (vy - oy) * liftT;
          arr[i * 3 + 2] = 0.04 + (vz - 0.04) * liftT;
        }
        posAttr.needsUpdate = true;
      }
    }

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
        arr[i * 3 + 1] = (((by - t * 0.2 + 2.1) % 4.2) + 4.2) % 4.2 - 2.1;
        arr[i * 3 + 2] = bz;
      }
      posAttr.needsUpdate = true;
    }

    if (this.asciiPass !== null) {
      const uTime = this.asciiPass.uniforms['uTime'];
      if (uTime) uTime.value = t;
    }

    this.composer.render();

    const ctx = this.outputCtx;
    const cw = this.outputCanvas.width;
    const ch = this.outputCanvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.webglRenderer.domElement, 0, 0, cw, ch);

    const projectedTag = this.tagAnchorWorld
      .clone()
      .add(new THREE.Vector3(0, this.currentInput.visual.showLiveCode ? 0.34 : 0.04, 0))
      .project(this.camera);
    const tagScreenPos: readonly [number, number] = [
      (projectedTag.x * 0.5 + 0.5) * this.width,
      (-projectedTag.y * 0.5 + 0.5) * this.height,
    ];

    let envelopeLipScreenY: number | null = null;
    if (this.envelopeBuilt !== null && showEnvelope) {
      const lipWorld = new THREE.Vector3(
        0,
        this.envelopeBuilt.group.position.y + this.envelopeBuilt.envelopeLipLocalY * this.envelopeBuilt.group.scale.y,
        0.05,
      ).project(this.camera);
      envelopeLipScreenY = (-lipWorld.y * 0.5 + 0.5) * this.height;
    }

    ctx.setTransform(this.maxPixelRatio, 0, 0, this.maxPixelRatio, 0, 0);
    renderSceneOverlay({
      ctx,
      width: this.width,
      height: this.height,
      input: this.currentInput,
      snapshot,
      tagScreenPos,
      envelopeLipScreenY,
    });
  }
}
