import type { GiftRenderMode } from '@digital-flowers/domain';
import * as THREE from 'three';

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aMorphOrigin;
  attribute vec3 aColor;
  attribute float aGlyphIndex;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aPhase;
  attribute float aBloomOrder;

  uniform float uTime;
  uniform float uMorphProgress;
  uniform float uBloomProgress;
  uniform float uPointScale;
  uniform float uGlobalAlpha;
  uniform float uAmbientDrift;
  uniform float uGlyphCount;
  uniform float uAtlasCols;
  uniform float uAtlasRows;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlyphIndex;
  varying float vShimmer;

  void main() {
    // Staggered bloom reveal per glyph
    float localBloom = clamp((uBloomProgress - aBloomOrder * 0.65) / 0.35, 0.0, 1.0);
    float smoothBloom = localBloom * localBloom * (3.0 - 2.0 * localBloom);

    // Organic swirl during morph transition
    float morphArc = sin(uMorphProgress * 3.14159265);
    float swirlAngle = morphArc * 2.2 + aPhase;
    vec3 swirlOffset = vec3(
      cos(swirlAngle) * morphArc * 0.52,
      sin(swirlAngle * 0.8 + aPhase) * morphArc * 0.35,
      sin(swirlAngle) * morphArc * 0.42
    );

    vec3 basePos = mix(aMorphOrigin, position, uMorphProgress) + swirlOffset;

    // Gentle breathing sway once bloomed
    float breathe = sin(uTime * 1.15 + aPhase + position.y * 1.3) * 0.022;
    basePos.x += breathe * uGlobalAlpha;
    basePos.y += cos(uTime * 0.9 + aPhase) * 0.012 * uGlobalAlpha;

    // Falling petals drift mode
    if (uAmbientDrift > 0.5) {
      basePos.y = mod(basePos.y - uTime * 0.22 + 2.3, 4.6) - 2.3;
      basePos.x += sin(uTime * 0.6 + aPhase) * 0.18;
    }

    // Scale gently from stem upward when blooming
    float scaleFactor = uAmbientDrift > 0.5 ? 1.0 : mix(0.25, 1.0, smoothBloom);
    vec4 mvPosition = modelViewMatrix * vec4(basePos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float dist = max(0.8, -mvPosition.z);
    gl_PointSize = clamp((aSize * uPointScale * scaleFactor) / dist, 2.0, 48.0);

    vColor = aColor;
    vShimmer = 0.88 + 0.16 * sin(uTime * 2.1 + aPhase * 1.7);
    vAlpha = aAlpha * uGlobalAlpha * (uAmbientDrift > 0.5 ? 1.0 : mix(0.0, 1.0, smoothBloom));
    vGlyphIndex = clamp(floor(aGlyphIndex * (uGlyphCount - 0.001)), 0.0, uGlyphCount - 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uAtlasCols;
  uniform float uAtlasRows;
  uniform float uRenderMode; // 0 = ascii-3d, 1 = particles, 2 = hybrid

  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlyphIndex;
  varying float vShimmer;

  void main() {
    if (vAlpha <= 0.01) discard;

    vec2 uv = gl_PointCoord;
    float col = mod(vGlyphIndex, uAtlasCols);
    float row = floor(vGlyphIndex / uAtlasCols);
    vec2 cellUv = vec2(
      (col + uv.x) / uAtlasCols,
      1.0 - (row + uv.y) / uAtlasRows
    );

    float glyphMask = texture2D(uAtlas, cellUv).a;
    float radial = length(uv - vec2(0.5));
    float particleMask = smoothstep(0.5, 0.08, radial);

    float finalMask = glyphMask;
    if (uRenderMode > 0.5 && uRenderMode < 1.5) {
      finalMask = particleMask;
    } else if (uRenderMode >= 1.5) {
      finalMask = max(glyphMask, particleMask * 0.42);
    }

    if (finalMask <= 0.04) discard;
    gl_FragColor = vec4(vColor * vShimmer, finalMask * vAlpha);
  }
`;

function renderModeToFloat(mode: GiftRenderMode): number {
  switch (mode) {
    case 'ascii-3d':
      return 0;
    case 'particles':
      return 1;
    case 'hybrid':
      return 2;
  }
}

export interface CreateAsciiMaterialOptions {
  readonly atlasTexture: THREE.Texture;
  readonly glyphCount: number;
  readonly cols: number;
  readonly rows: number;
  readonly renderMode: GiftRenderMode;
  readonly pointScale: number;
  readonly ambientDrift?: boolean;
}

export function createAsciiPointMaterial(options: CreateAsciiMaterialOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uMorphProgress: { value: 1 },
      uBloomProgress: { value: 1 },
      uPointScale: { value: options.pointScale },
      uGlobalAlpha: { value: 1 },
      uAmbientDrift: { value: options.ambientDrift === true ? 1 : 0 },
      uAtlas: { value: options.atlasTexture },
      uGlyphCount: { value: options.glyphCount },
      uAtlasCols: { value: options.cols },
      uAtlasRows: { value: options.rows },
      uRenderMode: { value: renderModeToFloat(options.renderMode) },
    },
  });
}
