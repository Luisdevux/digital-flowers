import type { GiftAspectPreset } from '@digital-flowers/domain';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { hexToRgb } from '../core/color.js';
import { clamp01, hashStringToSeed } from '../core/random.js';
import type { GiftSceneInput, PointCloudBuffer, TimelineSnapshot } from '../core/types.js';
import { generateBouquetPoints } from '../geometry/bouquet-generator.js';
import { generateEnvelopePoints } from '../geometry/envelope-generator.js';
import { generateFlowerPoints } from '../geometry/flower-generator.js';
import {
  assignMorphOrigins,
  generateAmbientPetals,
  mergePointClouds,
} from '../geometry/particles-generator.js';
import { evaluateTimeline } from '../timeline/timeline.js';
import { createAsciiPointMaterial } from './ascii-shader.js';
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

function buildBufferGeometry(cloud: PointCloudBuffer): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(cloud.positions, 3));
  geometry.setAttribute('aMorphOrigin', new THREE.BufferAttribute(cloud.morphOrigins, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(cloud.colors, 3));
  geometry.setAttribute('aGlyphIndex', new THREE.BufferAttribute(cloud.glyphIndices, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(cloud.sizes, 1));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(cloud.alphas, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(cloud.phases, 1));
  geometry.setAttribute('aBloomOrder', new THREE.BufferAttribute(cloud.bloomOrder, 1));
  return geometry;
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
  private bloomPass: UnrealBloomPass | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private atlas: GlyphAtlas | null = null;
  private rootGroup: THREE.Group | null = null;
  private envelopeGroup: THREE.Group | null = null;
  private envelopeFlapPivot: THREE.Group | null = null;
  private envelopeMaterials: THREE.ShaderMaterial[] = [];
  private flowerMaterial: THREE.ShaderMaterial | null = null;
  private ambientMaterial: THREE.ShaderMaterial | null = null;
  private tagAnchorWorld = new THREE.Vector3(0.46, -0.78, 0.3);
  private subjectCenterY = 0;
  private autoCameraRadius = 3.9;

  // Interactive petal burst buffer
  private burstParticles: BurstParticle[] = [];
  private burstGeometry: THREE.BufferGeometry | null = null;
  private burstMaterial: THREE.PointsMaterial | null = null;
  private burstPositions = new Float32Array(MAX_BURST_PARTICLES * 3);
  private burstColors = new Float32Array(MAX_BURST_PARTICLES * 3);

  private currentInput: GiftSceneInput | null = null;
  private aspectPreset: GiftAspectPreset = '9:16';
  private elapsedSeconds = 0;
  private sealOpenedAtSeconds: number | null = null;
  private playing = false;
  private lastFrameMs = 0;
  private rafHandle: number | null = null;
  private glyphCount = 0;
  private width = 540;
  private height = 960;

  private targetOrbitX = 0;
  private targetOrbitY = 0;
  private orbitX = 0;
  private orbitY = 0;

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
    webglRenderer.setClearColor(0x040305, 1);
    webglRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    webglRenderer.toneMappingExposure = 1.08;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, aspectPresetToRatio(this.aspectPreset), 0.1, 100);
    camera.position.set(0, 0.1, 3.8);

    const composer = new EffectComposer(webglRenderer);
    composer.addPass(new RenderPass(scene, camera));
    // Tuned velvety bloom so ASCII glyphs stay sharp & glowing without washing out
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(540, 960), 0.36, 0.42, 0.44);
    composer.addPass(bloomPass);

    const burstGeometry = new THREE.BufferGeometry();
    burstGeometry.setAttribute('position', new THREE.BufferAttribute(this.burstPositions, 3));
    burstGeometry.setAttribute('color', new THREE.BufferAttribute(this.burstColors, 3));
    burstGeometry.setDrawRange(0, 0);
    const burstMaterial = new THREE.PointsMaterial({
      size: 0.085,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const burstPoints = new THREE.Points(burstGeometry, burstMaterial);
    scene.add(burstPoints);

    this.webglRenderer = webglRenderer;
    this.composer = composer;
    this.bloomPass = bloomPass;
    this.scene = scene;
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

  setPointerOrbit(nx: number, ny: number): void {
    this.targetOrbitX = Math.max(-1, Math.min(1, nx)) * 0.5;
    this.targetOrbitY = Math.max(-1, Math.min(1, ny)) * 0.24;
  }

  triggerPetalBurst(nx: number, ny: number): void {
    if (this.currentInput === null) return;
    const palette = this.currentInput.visualPalette;
    const c1 = hexToRgb(palette.outer);
    const c2 = hexToRgb(palette.highlight);
    const originX = Math.max(-1, Math.min(1, nx)) * 1.4;
    const originY = Math.max(-1, Math.min(1, -ny)) * 1.4;

    for (let i = 0; i < 22; i += 1) {
      if (this.burstParticles.length >= MAX_BURST_PARTICLES) {
        this.burstParticles.shift();
      }
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.35 + Math.random() * 0.9;
      const mix = Math.random();
      this.burstParticles.push({
        x: originX,
        y: originY,
        z: 0.4 + Math.random() * 0.5,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * 0.8 + 0.35,
        vz: (Math.random() - 0.5) * 0.5,
        life: 0,
        maxLife: 1.5 + Math.random() * 1.4,
        r: c1[0] + (c2[0] - c1[0]) * mix,
        g: c1[1] + (c2[1] - c1[1]) * mix,
        b: c1[2] + (c2[2] - c1[2]) * mix,
      });
    }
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
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.clearSceneGraph();
    this.burstGeometry?.dispose();
    this.burstMaterial?.dispose();
    this.burstGeometry = null;
    this.burstMaterial = null;
    this.composer?.dispose();
    this.composer = null;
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

    // Rescale point sizes smoothly so ASCII glyphs always look bold & legible
    const nextPointScale = Math.min(w, h) * 1.42 * dpr;
    for (const mat of this.envelopeMaterials) {
      const uScale = mat.uniforms['uPointScale'];
      if (uScale) uScale.value = nextPointScale;
    }
    if (this.flowerMaterial?.uniforms['uPointScale']) {
      this.flowerMaterial.uniforms['uPointScale'].value = nextPointScale;
    }
    if (this.ambientMaterial?.uniforms['uPointScale']) {
      this.ambientMaterial.uniforms['uPointScale'].value = nextPointScale * 0.9;
    }
  }

  private clearSceneGraph(): void {
    if (this.scene !== null && this.rootGroup !== null) {
      this.scene.remove(this.rootGroup);
      this.rootGroup.traverse((obj) => {
        if (obj instanceof THREE.Points) {
          const geometry: unknown = obj.geometry;
          if (geometry instanceof THREE.BufferGeometry) {
            geometry.dispose();
          }
          if (obj.material instanceof THREE.Material) {
            obj.material.dispose();
          }
        }
      });
    }
    this.atlas?.texture.dispose();
    this.atlas = null;
    this.rootGroup = null;
    this.envelopeGroup = null;
    this.envelopeFlapPivot = null;
    this.envelopeMaterials = [];
    this.flowerMaterial = null;
    this.ambientMaterial = null;
  }

  private rebuildSceneGraph(input: GiftSceneInput): void {
    if (this.scene === null) return;
    this.clearSceneGraph();

    const seed = input.seed ?? hashStringToSeed(`${input.title}:${input.recipientName ?? ''}`);
    const atlas = createGlyphAtlasTexture(input.glyphSet, input.visual.customGlyphText);
    this.atlas = atlas;

    const rootGroup = new THREE.Group();
    const envelopeGroup = new THREE.Group();
    const flapPivot = new THREE.Group();
    const pointScale = Math.min(this.width, this.height) * 1.42 * this.maxPixelRatio;

    const envClouds = generateEnvelopePoints({
      envelopeColor: input.letter.envelopeColor,
      seal: input.seal,
      seed,
      density: 1.0,
    });

    flapPivot.position.set(0, envClouds.flapPivotY, 0);

    const makeEnvMat = (): THREE.ShaderMaterial =>
      createAsciiPointMaterial({
        atlasTexture: atlas.texture,
        glyphCount: atlas.glyphCount,
        cols: atlas.cols,
        rows: atlas.rows,
        renderMode: input.visual.renderMode,
        pointScale,
        depthOcclude: true,
      });

    const bodyMat = makeEnvMat();
    const flapMat = makeEnvMat();
    const sealMat = makeEnvMat();
    this.envelopeMaterials = [bodyMat, flapMat, sealMat];

    envelopeGroup.add(new THREE.Points(buildBufferGeometry(envClouds.body), bodyMat));
    flapPivot.add(new THREE.Points(buildBufferGeometry(envClouds.flap), flapMat));
    envelopeGroup.add(flapPivot);
    envelopeGroup.add(new THREE.Points(buildBufferGeometry(envClouds.seal), sealMat));
    rootGroup.add(envelopeGroup);

    // Flower / Bouquet geometry
    const useBouquet = input.sceneTemplate.supportsBouquet && input.flowers.length > 0;
    let botanicalCloud: PointCloudBuffer;
    if (useBouquet) {
      const bouquet = generateBouquetPoints({
        flowers: input.flowers,
        arrangement: input.arrangement,
        wrap: input.wrap,
        ribbon: input.ribbon,
        seed,
        density: 1.0,
      });
      botanicalCloud = bouquet.cloud;
      this.tagAnchorWorld.set(
        bouquet.tagAnchor[0],
        bouquet.tagAnchor[1],
        bouquet.tagAnchor[2],
      );
    } else {
      const primary = input.flowers[0];
      botanicalCloud = primary
        ? generateFlowerPoints({
            spec: primary.species.geometrySpec,
            palette: primary.palette,
            scale: primary.scale * 1.15,
            seed,
            density: 1.1,
          })
        : mergePointClouds([]);
      this.tagAnchorWorld.set(0.32, -0.5, 0.2);
    }

    // Auto-frame camera distance from real bounding box of botanical cloud
    let minY = Infinity;
    let maxY = -Infinity;
    let maxR = 0.5;
    for (let i = 0; i < botanicalCloud.count; i += 1) {
      const ix = i * 3;
      const x = botanicalCloud.positions[ix] ?? 0;
      const y = botanicalCloud.positions[ix + 1] ?? 0;
      const z = botanicalCloud.positions[ix + 2] ?? 0;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const r = Math.hypot(x, z);
      if (r > maxR) maxR = r;
    }
    if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
      minY = -1.1;
      maxY = 1.1;
    }
    this.subjectCenterY = (minY + maxY) * 0.5;
    const spanY = Math.max(1.2, maxY - minY);
    this.autoCameraRadius = Math.max(2.9, Math.max(spanY * 1.25, maxR * 2.55));

    const morphedCloud = input.sceneTemplate.supportsLetter
      ? assignMorphOrigins(botanicalCloud, envClouds.body, seed)
      : botanicalCloud;

    const flowerMaterial = createAsciiPointMaterial({
      atlasTexture: atlas.texture,
      glyphCount: atlas.glyphCount,
      cols: atlas.cols,
      rows: atlas.rows,
      renderMode: input.visual.renderMode,
      pointScale,
      depthOcclude: true,
    });
    const flowerPoints = new THREE.Points(buildBufferGeometry(morphedCloud), flowerMaterial);
    flowerPoints.position.y = input.visual.showLiveCode ? 0.28 : 0.04;
    rootGroup.add(flowerPoints);

    // Ambient falling petals (additive stardust)
    const ambientCloud = generateAmbientPetals({
      palette: input.visualPalette,
      intensity: input.visual.particleIntensity,
      seed,
    });
    const ambientMaterial = createAsciiPointMaterial({
      atlasTexture: atlas.texture,
      glyphCount: atlas.glyphCount,
      cols: atlas.cols,
      rows: atlas.rows,
      renderMode: 'particles',
      pointScale: pointScale * 0.9,
      ambientDrift: true,
      depthOcclude: false,
    });
    rootGroup.add(new THREE.Points(buildBufferGeometry(ambientCloud), ambientMaterial));

    this.scene.add(rootGroup);
    this.rootGroup = rootGroup;
    this.envelopeGroup = envelopeGroup;
    this.envelopeFlapPivot = flapPivot;
    this.flowerMaterial = flowerMaterial;
    this.ambientMaterial = ambientMaterial;
    this.glyphCount = morphedCloud.count + envClouds.body.count + envClouds.flap.count + envClouds.seal.count;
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
      p.vy -= 0.55 * dt;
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
    const posAttr = this.burstGeometry.getAttribute('position');
    const colAttr = this.burstGeometry.getAttribute('color');
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.burstGeometry.setDrawRange(0, alive.length);
  }

  private scheduleNextFrame(): void {
    if (!this.playing) return;
    this.rafHandle = requestAnimationFrame((now) => {
      const dt = Math.min(0.1, Math.max(0, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      this.elapsedSeconds += dt;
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

    // Smooth camera parallax + auto-framed distance respecting live aspect ratio
    this.orbitX += (this.targetOrbitX - this.orbitX) * 0.08;
    this.orbitY += (this.targetOrbitY - this.orbitY) * 0.08;
    const aspectScale = this.camera.aspect < 0.72 ? 1.18 : 1.0;
    const liveCodeScale = this.currentInput.visual.showLiveCode ? 1.16 : 0.96;
    const radius = this.autoCameraRadius * aspectScale * liveCodeScale;
    const lookY = this.subjectCenterY + (this.currentInput.visual.showLiveCode ? -0.14 : 0.02);

    this.camera.position.set(
      Math.sin(this.orbitX) * radius,
      lookY + 0.16 + this.orbitY * 0.9,
      Math.cos(this.orbitX) * radius,
    );
    this.camera.lookAt(0, lookY, 0);

    // Envelope state
    const showEnvelope =
      this.currentInput.sceneTemplate.supportsLetter &&
      (snapshot.stage === 'sealed' ||
        snapshot.stage === 'opening' ||
        snapshot.stage === 'reading' ||
        (snapshot.stage === 'morphing' && snapshot.morphProgress < 0.72));

    if (this.envelopeGroup !== null && this.envelopeFlapPivot !== null) {
      this.envelopeGroup.visible = showEnvelope;
      this.envelopeGroup.position.y = this.currentInput.visual.showLiveCode ? 0.2 : 0;
      this.envelopeFlapPivot.rotation.x = -snapshot.envelopeOpenProgress * Math.PI * 0.92;
      const envAlpha =
        snapshot.stage === 'morphing'
          ? 1 - clamp01(snapshot.morphProgress / 0.72)
          : snapshot.stage === 'reading'
            ? 0.45
            : 1;
      for (const mat of this.envelopeMaterials) {
        const uTime = mat.uniforms['uTime'];
        const uAlpha = mat.uniforms['uGlobalAlpha'];
        if (uTime) uTime.value = snapshot.elapsedSeconds;
        if (uAlpha) uAlpha.value = envAlpha;
      }
    }

    // Flower / Bouquet state
    if (this.flowerMaterial !== null) {
      const uTime = this.flowerMaterial.uniforms['uTime'];
      const uMorph = this.flowerMaterial.uniforms['uMorphProgress'];
      const uBloom = this.flowerMaterial.uniforms['uBloomProgress'];
      const uAlpha = this.flowerMaterial.uniforms['uGlobalAlpha'];
      if (uTime) uTime.value = snapshot.elapsedSeconds;
      if (uMorph) uMorph.value = snapshot.morphProgress;
      if (uBloom) uBloom.value = snapshot.stage === 'morphing' ? 0.3 + snapshot.morphProgress * 0.4 : snapshot.bloomProgress;
      if (uAlpha) {
        uAlpha.value =
          snapshot.stage === 'sealed' || snapshot.stage === 'opening' || snapshot.stage === 'reading'
            ? 0
            : snapshot.stage === 'morphing'
              ? clamp01(snapshot.morphProgress * 1.45)
              : 1;
      }
    }

    if (this.ambientMaterial !== null) {
      const uTime = this.ambientMaterial.uniforms['uTime'];
      if (uTime) uTime.value = snapshot.elapsedSeconds;
    }

    this.composer.render();

    // Composite WebGL frame + radial aura + 2D overlay onto outputCanvas
    const ctx = this.outputCtx;
    const cw = this.outputCanvas.width;
    const ch = this.outputCanvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#040305';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(this.webglRenderer.domElement, 0, 0, cw, ch);

    const aura = ctx.createRadialGradient(cw * 0.5, ch * 0.42, cw * 0.04, cw * 0.5, ch * 0.42, cw * 0.55);
    aura.addColorStop(0, `${this.currentInput.visualPalette.aura}1c`);
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, cw, ch);

    const projected = this.tagAnchorWorld
      .clone()
      .add(new THREE.Vector3(0, this.currentInput.visual.showLiveCode ? 0.28 : 0.04, 0))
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
