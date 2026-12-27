import type { GiftAspectPreset } from '@digital-flowers/domain';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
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
  private tagAnchorWorld = new THREE.Vector3(0.46, -0.84, 0.3);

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
    webglRenderer.toneMappingExposure = 1.05;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, aspectPresetToRatio(this.aspectPreset), 0.1, 100);
    camera.position.set(0, 0.1, 4.4);

    const composer = new EffectComposer(webglRenderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(540, 960), 0.58, 0.55, 0.18);
    composer.addPass(bloomPass);

    this.webglRenderer = webglRenderer;
    this.composer = composer;
    this.bloomPass = bloomPass;
    this.scene = scene;
    this.camera = camera;

    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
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
    this.targetOrbitX = Math.max(-1, Math.min(1, nx)) * 0.45;
    this.targetOrbitY = Math.max(-1, Math.min(1, ny)) * 0.22;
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
    const pointScale = Math.min(this.width, this.height) * 0.85 * this.maxPixelRatio;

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
    });
    const flowerPoints = new THREE.Points(buildBufferGeometry(morphedCloud), flowerMaterial);
    flowerPoints.position.y = input.visual.showLiveCode ? 0.22 : 0.05;
    rootGroup.add(flowerPoints);

    // Ambient falling petals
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
      pointScale: pointScale * 1.1,
      ambientDrift: true,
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

  private scheduleNextFrame(): void {
    if (!this.playing) return;
    this.rafHandle = requestAnimationFrame((now) => {
      const dt = Math.min(0.1, Math.max(0, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      this.elapsedSeconds += dt;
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

    // Smooth camera orbit
    this.orbitX += (this.targetOrbitX - this.orbitX) * 0.08;
    this.orbitY += (this.targetOrbitY - this.orbitY) * 0.08;
    const radius = this.currentInput.visual.showLiveCode ? 4.85 : 4.25;
    this.camera.position.set(
      Math.sin(this.orbitX) * radius,
      0.16 + this.orbitY * 1.1,
      Math.cos(this.orbitX) * radius,
    );
    this.camera.lookAt(0, this.currentInput.visual.showLiveCode ? -0.18 : 0.02, 0);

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
            ? 0.55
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
      if (uBloom) uBloom.value = snapshot.stage === 'morphing' ? 0.25 + snapshot.morphProgress * 0.4 : snapshot.bloomProgress;
      if (uAlpha) {
        uAlpha.value =
          snapshot.stage === 'sealed' || snapshot.stage === 'opening' || snapshot.stage === 'reading'
            ? 0
            : snapshot.stage === 'morphing'
              ? clamp01(snapshot.morphProgress * 1.4)
              : 1;
      }
    }

    if (this.ambientMaterial !== null) {
      const uTime = this.ambientMaterial.uniforms['uTime'];
      if (uTime) uTime.value = snapshot.elapsedSeconds;
    }

    // Render WebGL + Bloom
    this.composer.render();

    // Composite WebGL frame + 2D overlay onto outputCanvas
    const ctx = this.outputCtx;
    const cw = this.outputCanvas.width;
    const ch = this.outputCanvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#040305';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(this.webglRenderer.domElement, 0, 0, cw, ch);

    // Subtle radial aura behind the flower
    const aura = ctx.createRadialGradient(cw * 0.5, ch * 0.4, cw * 0.05, cw * 0.5, ch * 0.4, cw * 0.6);
    aura.addColorStop(0, `${this.currentInput.visualPalette.aura}22`);
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, cw, ch);

    // Project tag anchor to CSS pixels for overlay composer
    const projected = this.tagAnchorWorld
      .clone()
      .add(new THREE.Vector3(0, this.currentInput.visual.showLiveCode ? 0.22 : 0.05, 0))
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
