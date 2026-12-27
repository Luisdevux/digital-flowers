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
    float localBloom = clamp((uBloomProgress - aBloomOrder * 0.6) / 0.4, 0.0, 1.0);
    float smoothBloom = localBloom * localBloom * (3.0 - 2.0 * localBloom);

    float morphArc = sin(uMorphProgress * 3.14159265);
    float swirlAngle = morphArc * 2.1 + aPhase;
    vec3 swirlOffset = vec3(
      cos(swirlAngle) * morphArc * 0.48,
      sin(swirlAngle * 0.8 + aPhase) * morphArc * 0.32,
      sin(swirlAngle) * morphArc * 0.38
    );

    vec3 basePos = mix(aMorphOrigin, position, uMorphProgress) + swirlOffset;

    float breathe = sin(uTime * 1.1 + aPhase + position.y * 1.2) * 0.015;
    basePos.x += breathe * uGlobalAlpha;
    basePos.y += cos(uTime * 0.85 + aPhase) * 0.009 * uGlobalAlpha;

    if (uAmbientDrift > 0.5) {
      basePos.y = mod(basePos.y - uTime * 0.24 + 2.4, 4.8) - 2.4;
      basePos.x += sin(uTime * 0.58 + aPhase) * 0.18;
    }

    float scaleFactor = uAmbientDrift > 0.5 ? 1.0 : mix(0.32, 1.0, smoothBloom);
    vec4 mvPosition = modelViewMatrix * vec4(basePos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float dist = max(0.85, -mvPosition.z);
    float minSize = uAmbientDrift > 0.5 ? 2.5 : 5.5;
    float maxSize = uAmbientDrift > 0.5 ? 20.0 : 28.0;
    gl_PointSize = clamp((aSize * uPointScale * scaleFactor) / dist, minSize, maxSize);

    vColor = aColor;
    vShimmer = uAmbientDrift > 0.5
      ? 0.9 + 0.18 * sin(uTime * 2.2 + aPhase * 1.6)
      : 0.94 + 0.1 * sin(uTime * 1.6 + aPhase * 1.3);
    vAlpha = aAlpha * uGlobalAlpha * (uAmbientDrift > 0.5 ? 1.0 : smoothBloom);
    vGlyphIndex = clamp(floor(aGlyphIndex * (uGlyphCount - 0.001)), 0.0, uGlyphCount - 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uAtlasCols;
  uniform float uAtlasRows;
  uniform float uRenderMode; // 0 = ascii-3d, 1 = particles, 2 = hybrid
  uniform float uDepthCut;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlyphIndex;
  varying float vShimmer;

  void main() {
    if (vAlpha <= 0.02) discard;

    vec2 uv = gl_PointCoord;
    float col = mod(vGlyphIndex, uAtlasCols);
    float row = floor(vGlyphIndex / uAtlasCols);
    vec2 cellUv = vec2(
      (col + uv.x) / uAtlasCols,
      1.0 - (row + uv.y) / uAtlasRows
    );

    float glyphMask = texture2D(uAtlas, cellUv).a;
    float radial = length(uv - vec2(0.5));
    float particleMask = smoothstep(0.5, 0.1, radial);

    float finalMask = glyphMask;
    if (uRenderMode > 0.5 && uRenderMode < 1.5) {
      finalMask = particleMask;
    } else if (uRenderMode >= 1.5) {
      finalMask = max(glyphMask, particleMask * 0.45);
    }

    if (finalMask <= uDepthCut) discard;

    // Slight dark-backing boost keeps colors saturated and velvety under NormalBlending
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
  readonly depthOcclude?: boolean;
}

export function createAsciiPointMaterial(options: CreateAsciiMaterialOptions): THREE.ShaderMaterial {
  const isAmbient = options.ambientDrift === true;
  const depthOcclude = options.depthOcclude ?? !isAmbient;

  return new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: depthOcclude,
    blending: depthOcclude ? THREE.NormalBlending : THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uMorphProgress: { value: 1 },
      uBloomProgress: { value: 1 },
      uPointScale: { value: options.pointScale },
      uGlobalAlpha: { value: 1 },
      uAmbientDrift: { value: isAmbient ? 1 : 0 },
      uAtlas: { value: options.atlasTexture },
      uGlyphCount: { value: options.glyphCount },
      uAtlasCols: { value: options.cols },
      uAtlasRows: { value: options.rows },
      uRenderMode: { value: renderModeToFloat(options.renderMode) },
      uDepthCut: { value: depthOcclude ? 0.16 : 0.04 },
    },
  });
}
