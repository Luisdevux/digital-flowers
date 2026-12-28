import type {
  GiftAsciiDensity,
  GiftBackgroundPreset,
  GiftRenderMode,
} from '@digital-flowers/domain';
import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { GlyphAtlas } from './glyph-atlas.js';

const ASCII_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ASCII_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D uAtlas;
  uniform vec2 uResolution;
  uniform float uGlyphCount;
  uniform float uAtlasCols;
  uniform float uAtlasRows;
  uniform float uCellSize;
  uniform float uRenderMode; // 0 = ascii-3d, 1 = particles, 2 = hybrid
  uniform float uTime;
  uniform vec3 uAuraColor;
  uniform vec3 uBgColor;

  varying vec2 vUv;

  float sampleLum(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  // Hue-preserving luminance lift + botanical chroma boost (zero grey/pastel washout!)
  vec3 gradeColor(vec3 linearRgb) {
    vec3 c = clamp(linearRgb, vec3(0.0), vec3(1.0));
    float lum = sampleLum(c);
    if (lum < 0.0005) return vec3(0.0);
    float liftedLum = pow(lum, 0.8);
    vec3 huePreserved = c * (liftedLum / lum);
    vec3 sat = mix(vec3(liftedLum), huePreserved, 1.32);
    return clamp(sat, vec3(0.0), vec3(1.0));
  }

  void main() {
    vec2 px = vUv * uResolution;

    // Cinematic dark stage with customizable background tint + OLED-smooth dithered radial aura (zero 8-bit banding!)
    float distCenter = length((vUv - vec2(0.5, 0.48)) * vec2(1.0, uResolution.y / max(1.0, uResolution.x)));
    float igd = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 oledDither = vec3((igd - 0.5) / 255.0);
    vec3 auraBg = max(vec3(0.0), uBgColor + uAuraColor * exp(-distCenter * distCenter * 4.2) * 0.055 + oledDither);

    // Full-resolution smooth lit 3D botanical sample — eliminates blocky pixel-art stair-stepping!
    vec3 directColor = gradeColor(texture2D(tDiffuse, vUv).rgb);
    float directLum = sampleLum(directColor);

    if (uRenderMode >= 1.5) {
      // HYBRID MODE: silky full-res Retina MSAA 3D botanical mesh + delicate luminous ASCII weave (zero grain!)
      if (directLum < 0.014) {
        gl_FragColor = vec4(auraBg, 1.0);
        return;
      }

      float cell = max(6.0, uCellSize * 0.95);
      vec2 cellCoord = floor(px / cell);
      vec2 localUv = mix(vec2(0.08), vec2(0.92), fract(px / cell));
      vec2 cellCenterUv = (cellCoord + 0.5) * cell / uResolution;
      vec3 cellCol = gradeColor(texture2D(tDiffuse, cellCenterUv).rgb);
      float cellLum = sampleLum(cellCol);

      float glyphIdx = floor(clamp(pow(max(directLum, cellLum), 0.86), 0.1, 0.999) * uGlyphCount);
      float col = mod(glyphIdx, uAtlasCols);
      float row = floor(glyphIdx / uAtlasCols);
      vec2 atlasUv = vec2((col + localUv.x) / uAtlasCols, 1.0 - (row + localUv.y) / uAtlasRows);
      float glyphMask = smoothstep(0.12, 0.88, texture2D(uAtlas, atlasUv).a);

      vec3 outCol = mix(auraBg, directColor * 0.92 + directColor * 0.26 * glyphMask, smoothstep(0.014, 0.042, directLum));
      gl_FragColor = vec4(outCol, 1.0);
      return;
    }

    if (uRenderMode > 0.5) {
      // PARTICLES MODE: lush glowing Retina pointillist lattice over soft velvet silhouette (zero sandy noise!)
      float cell = max(5.0, uCellSize * 0.72);
      vec2 cellCoord = floor(px / cell);
      vec2 localUv = fract(px / cell) - vec2(0.5);
      vec2 cellCenterUv = (cellCoord + 0.5) * cell / uResolution;
      vec3 cellCol = gradeColor(texture2D(tDiffuse, cellCenterUv).rgb);
      float lum = sampleLum(cellCol);
      float sil = smoothstep(0.014, 0.044, max(directLum, lum * 0.65));
      if (sil < 0.01) {
        gl_FragColor = vec4(auraBg, 1.0);
        return;
      }
      float dotR = mix(0.2, 0.44, clamp(lum, 0.0, 1.0));
      float dotMask = smoothstep(dotR, dotR * 0.34, length(localUv));
      float shimmer = 0.94 + 0.07 * sin(uTime * 2.0 + cellCoord.x * 0.65 + cellCoord.y * 0.95);
      vec3 dotBody = directColor * 0.34 + mix(cellCol, directColor, 0.45) * (0.95 * dotMask * shimmer);
      vec3 outCol = mix(auraBg, max(auraBg, dotBody), sil);
      gl_FragColor = vec4(outCol, 1.0);
      return;
    }

    // ASCII-3D MODE: silky Retina MSAA velvet botanical body + crisp, legible, anti-aliased monospace glyphs (zero "farinha"!)
    float cell = max(6.0, uCellSize);
    vec2 cellCoord = floor(px / cell);
    vec2 localUv = mix(vec2(0.08), vec2(0.92), fract(px / cell));
    vec2 stepUv = cell / uResolution;
    vec2 centerUv = (cellCoord + 0.5) * stepUv;

    // 5-tap sub-cell average for stable anti-aliased glyph luminance choice
    vec3 c0 = texture2D(tDiffuse, centerUv).rgb;
    vec3 c1 = texture2D(tDiffuse, centerUv + vec2(stepUv.x * 0.24, stepUv.y * 0.24)).rgb;
    vec3 c2 = texture2D(tDiffuse, centerUv + vec2(-stepUv.x * 0.24, stepUv.y * 0.24)).rgb;
    vec3 c3 = texture2D(tDiffuse, centerUv + vec2(stepUv.x * 0.24, -stepUv.y * 0.24)).rgb;
    vec3 c4 = texture2D(tDiffuse, centerUv + vec2(-stepUv.x * 0.24, -stepUv.y * 0.24)).rgb;
    vec3 avgLinear = (c0 * 2.0 + c1 + c2 + c3 + c4) / 6.0;
    vec3 cellColor = gradeColor(avgLinear);
    float cellLum = sampleLum(cellColor);

    // Smooth silhouette alpha prevents jagged square blocks around petals & thin stems!
    float silhouetteMask = smoothstep(0.013, 0.044, max(directLum, cellLum * 0.4));
    if (silhouetteMask < 0.01) {
      gl_FragColor = vec4(auraBg, 1.0);
      return;
    }

    // High-resolution edge gradient highlights every sculpted petal lip, crease & satin fold!
    vec2 fineStep = vec2(1.5) / uResolution;
    float lumR = sampleLum(gradeColor(texture2D(tDiffuse, vUv + vec2(fineStep.x, 0.0)).rgb));
    float lumL = sampleLum(gradeColor(texture2D(tDiffuse, vUv - vec2(fineStep.x, 0.0)).rgb));
    float lumU = sampleLum(gradeColor(texture2D(tDiffuse, vUv + vec2(0.0, fineStep.y)).rgb));
    float lumD = sampleLum(gradeColor(texture2D(tDiffuse, vUv - vec2(0.0, fineStep.y)).rgb));
    float edgeMag = length(vec2(lumR - lumL, lumU - lumD));
    float edgeBoost = clamp(edgeMag * 1.2, 0.0, 0.3);

    float tone = clamp(pow(max(cellLum, directLum * 0.88) + edgeBoost * 0.7, 0.8), 0.14, 0.999);
    float glyphIdx = floor(tone * uGlyphCount);
    float col = mod(glyphIdx, uAtlasCols);
    float row = floor(glyphIdx / uAtlasCols);
    vec2 atlasUv = vec2(
      (col + localUv.x) / uAtlasCols,
      1.0 - (row + localUv.y) / uAtlasRows
    );

    float glyphMask = smoothstep(0.1, 0.88, texture2D(uAtlas, atlasUv).a);
    float shimmer = 0.97 + 0.04 * sin(uTime * 1.6 + cellCoord.x * 0.18 + cellCoord.y * 0.12);

    // Rich silky full-res velvet body + clean harmonious monospace ASCII characters (eliminates harsh white salt-grain!)
    vec3 velvetUnder = directColor * 0.66;
    vec3 baseTint = mix(cellColor, directColor, 0.65);
    vec3 glyphTint = mix(baseTint, min(vec3(1.0), baseTint * 1.18 + vec3(0.07)), 0.42);
    float glyphClip = smoothstep(0.012, 0.04, directLum);
    vec3 crispGlyph = glyphTint * (0.58 + edgeBoost * 0.45) * shimmer * glyphMask * glyphClip;
    vec3 composed = velvetUnder + crispGlyph;
    vec3 finalRgb = mix(auraBg, max(auraBg, composed), silhouetteMask);

    gl_FragColor = vec4(finalRgb, 1.0);
  }
`;

export function renderModeToUniform(mode: GiftRenderMode): number {
  switch (mode) {
    case 'ascii-3d':
      return 0;
    case 'particles':
      return 1;
    case 'hybrid':
      return 2;
  }
}

export function resolveBackgroundHex(
  preset: GiftBackgroundPreset | undefined,
  customHex: string | undefined,
): string {
  if (preset === 'custom' && customHex !== undefined) {
    return customHex;
  }
  switch (preset) {
    case 'velvet-midnight':
      return '#050814';
    case 'rose-noir':
      return '#11040b';
    case 'starlit-indigo':
      return '#08061a';
    case 'warm-espresso':
      return '#120a07';
    case 'obsidian-night':
    default:
      return '#050307';
  }
}

/**
 * Returns crisp, legible ASCII glyph cell size in CSS pixels.
 * On narrow Retina phones (375-430px CSS like iPhone 11/12/13), keeps glyphs large enough
 * to render clean crisp letterforms (~18-26 physical Retina px) instead of sub-pixel sandy dust!
 */
export function computeAsciiCellSize(
  width: number,
  height: number,
  density: GiftAsciiDensity = 'balanced',
): number {
  const minSide = Math.min(width, height);
  const isCompactMobile = minSide <= 460;
  if (density === 'fine') {
    return isCompactMobile
      ? Math.max(6.2, Math.min(7.2, minSide / 60))
      : Math.max(5.6, Math.min(7.2, minSide / 104));
  }
  if (density === 'bold') {
    return isCompactMobile
      ? Math.max(8.8, Math.min(10.5, minSide / 42))
      : Math.max(7.6, Math.min(10.6, minSide / 66));
  }
  return isCompactMobile
    ? Math.max(7.2, Math.min(8.6, minSide / 52))
    : Math.max(6.4, Math.min(8.6, minSide / 86));
}

export function createAsciiPostPass(options: {
  atlas: GlyphAtlas;
  width: number;
  height: number;
  renderMode: GiftRenderMode;
  auraHex: string;
  bgHex?: string;
  asciiDensity?: GiftAsciiDensity;
}): ShaderPass {
  const auraColor = new THREE.Color(options.auraHex);
  const bgColor = new THREE.Color(options.bgHex ?? '#050307');
  const cellSize = computeAsciiCellSize(
    options.width,
    options.height,
    options.asciiDensity ?? 'balanced',
  );

  return new ShaderPass({
    vertexShader: ASCII_VERTEX_SHADER,
    fragmentShader: ASCII_FRAGMENT_SHADER,
    uniforms: {
      tDiffuse: { value: null },
      uAtlas: { value: options.atlas.texture },
      uResolution: { value: new THREE.Vector2(options.width, options.height) },
      uGlyphCount: { value: options.atlas.glyphCount },
      uAtlasCols: { value: options.atlas.cols },
      uAtlasRows: { value: options.atlas.rows },
      uCellSize: { value: cellSize },
      uRenderMode: { value: renderModeToUniform(options.renderMode) },
      uTime: { value: 0 },
      uAuraColor: { value: new THREE.Vector3(auraColor.r, auraColor.g, auraColor.b) },
      uBgColor: { value: new THREE.Vector3(bgColor.r, bgColor.g, bgColor.b) },
    },
  });
}
