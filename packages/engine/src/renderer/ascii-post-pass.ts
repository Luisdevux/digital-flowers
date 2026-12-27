import type { GiftRenderMode } from '@digital-flowers/domain';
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

  varying vec2 vUv;

  float sampleLum(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  // Hue-preserving luminance lift + botanical chroma boost (zero grey/pastel washout!)
  vec3 gradeColor(vec3 linearRgb) {
    vec3 c = clamp(linearRgb, vec3(0.0), vec3(1.0));
    float lum = sampleLum(c);
    if (lum < 0.0005) return vec3(0.0);
    float liftedLum = pow(lum, 0.78);
    vec3 huePreserved = c * (liftedLum / lum);
    vec3 sat = mix(vec3(liftedLum), huePreserved, 1.38);
    return clamp(sat, vec3(0.0), vec3(1.0));
  }

  void main() {
    vec2 px = vUv * uResolution;

    // Cinematic dark obsidian stage with subtle romantic aura
    float distCenter = length((vUv - vec2(0.5, 0.48)) * vec2(1.0, uResolution.y / max(1.0, uResolution.x)));
    vec3 auraBg = vec3(0.012, 0.009, 0.016) + uAuraColor * exp(-distCenter * distCenter * 4.5) * 0.048;

    if (uRenderMode >= 1.5) {
      // HYBRID MODE: silky full-res lit 3D botanical mesh + delicate luminous ASCII lattice
      vec3 direct = gradeColor(texture2D(tDiffuse, vUv).rgb);
      float directLum = sampleLum(direct);
      if (directLum < 0.018) {
        gl_FragColor = vec4(auraBg, 1.0);
        return;
      }

      float cell = max(5.0, uCellSize * 0.92);
      vec2 cellCoord = floor(px / cell);
      vec2 localUv = clamp(fract(px / cell), 0.06, 0.94);
      vec2 cellCenterUv = (cellCoord + 0.5) * cell / uResolution;
      vec3 cellCol = gradeColor(texture2D(tDiffuse, cellCenterUv).rgb);
      float cellLum = sampleLum(cellCol);

      float glyphIdx = floor(clamp(pow(cellLum, 0.85), 0.08, 0.999) * uGlyphCount);
      float col = mod(glyphIdx, uAtlasCols);
      float row = floor(glyphIdx / uAtlasCols);
      vec2 atlasUv = vec2((col + localUv.x) / uAtlasCols, 1.0 - (row + localUv.y) / uAtlasRows);
      float glyphMask = texture2D(uAtlas, atlasUv).a;

      vec3 outCol = direct * 0.84 + cellCol * 0.45 * glyphMask;
      gl_FragColor = vec4(outCol, 1.0);
      return;
    }

    if (uRenderMode > 0.5) {
      // PARTICLES MODE: dense glowing pointillist lattice
      float cell = max(4.0, uCellSize * 0.72);
      vec2 cellCoord = floor(px / cell);
      vec2 localUv = fract(px / cell) - vec2(0.5);
      vec2 cellCenterUv = (cellCoord + 0.5) * cell / uResolution;
      vec3 cellCol = gradeColor(texture2D(tDiffuse, cellCenterUv).rgb);
      float lum = sampleLum(cellCol);
      if (lum < 0.022) {
        gl_FragColor = vec4(auraBg, 1.0);
        return;
      }
      float dotR = mix(0.16, 0.46, clamp(lum, 0.0, 1.0));
      float dotMask = smoothstep(dotR, dotR * 0.25, length(localUv));
      float shimmer = 0.92 + 0.1 * sin(uTime * 2.2 + cellCoord.x * 0.7 + cellCoord.y * 1.1);
      vec3 outCol = auraBg + cellCol * (0.14 + 1.4 * dotMask * shimmer);
      gl_FragColor = vec4(outCol, 1.0);
      return;
    }

    // ASCII-3D MODE: vibrant, glowing, razor-sharp monospace glyphs on velvety black!
    float cell = max(5.0, uCellSize);
    vec2 cellCoord = floor(px / cell);
    vec2 localUv = clamp(fract(px / cell), 0.06, 0.94);
    vec2 stepUv = cell / uResolution;
    vec2 centerUv = (cellCoord + 0.5) * stepUv;

    // 5-tap sub-cell average for smooth anti-aliased shading
    vec3 c0 = texture2D(tDiffuse, centerUv).rgb;
    vec3 c1 = texture2D(tDiffuse, centerUv + vec2(stepUv.x * 0.24, stepUv.y * 0.24)).rgb;
    vec3 c2 = texture2D(tDiffuse, centerUv + vec2(-stepUv.x * 0.24, stepUv.y * 0.24)).rgb;
    vec3 c3 = texture2D(tDiffuse, centerUv + vec2(stepUv.x * 0.24, -stepUv.y * 0.24)).rgb;
    vec3 c4 = texture2D(tDiffuse, centerUv + vec2(-stepUv.x * 0.24, -stepUv.y * 0.24)).rgb;
    vec3 avgLinear = (c0 * 2.0 + c1 + c2 + c3 + c4) / 6.0;
    vec3 cellColor = gradeColor(avgLinear);
    float lum = sampleLum(cellColor);

    if (lum < 0.022) {
      gl_FragColor = vec4(auraBg, 1.0);
      return;
    }

    // Edge gradient boost (Video 4 @walls.ascii) makes every petal lip, crease & bow pop!
    float lumR = sampleLum(gradeColor(texture2D(tDiffuse, centerUv + vec2(stepUv.x, 0.0)).rgb));
    float lumL = sampleLum(gradeColor(texture2D(tDiffuse, centerUv - vec2(stepUv.x, 0.0)).rgb));
    float lumU = sampleLum(gradeColor(texture2D(tDiffuse, centerUv + vec2(0.0, stepUv.y)).rgb));
    float lumD = sampleLum(gradeColor(texture2D(tDiffuse, centerUv - vec2(0.0, stepUv.y)).rgb));
    float edgeMag = length(vec2(lumR - lumL, lumU - lumD));
    float edgeBoost = clamp(edgeMag * 1.35, 0.0, 0.35);

    float tone = clamp(pow(lum + edgeBoost, 0.78), 0.16, 0.999);
    float glyphIdx = floor(tone * uGlyphCount);
    float col = mod(glyphIdx, uAtlasCols);
    float row = floor(glyphIdx / uAtlasCols);
    vec2 atlasUv = vec2(
      (col + localUv.x) / uAtlasCols,
      1.0 - (row + localUv.y) / uAtlasRows
    );

    float glyphMask = texture2D(uAtlas, atlasUv).a;
    float shimmer = 0.96 + 0.06 * sin(uTime * 1.8 + cellCoord.x * 0.2 + cellCoord.y * 0.14);

    // Video 3 / 4 / 6 ASCII compositing: rich saturated color body + luminous monospace glyphs!
    vec3 velvetUnder = cellColor * 0.40;
    vec3 glyphTint = mix(cellColor, min(vec3(1.0), cellColor * 1.28 + vec3(0.12)), 0.45);
    vec3 crispGlyph = glyphTint * (1.15 + edgeBoost * 0.75) * shimmer * glyphMask;
    vec3 finalRgb = max(auraBg, velvetUnder + crispGlyph);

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

export function createAsciiPostPass(options: {
  atlas: GlyphAtlas;
  width: number;
  height: number;
  renderMode: GiftRenderMode;
  auraHex: string;
}): ShaderPass {
  const auraColor = new THREE.Color(options.auraHex);
  const cellSize = computeAsciiCellSize(options.width, options.height);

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
    },
  });
}

export function computeAsciiCellSize(width: number, height: number): number {
  const minSide = Math.min(width, height);
  // Crisp ~90–115 monospace columns: fine enough for rose spirals & clearly readable letters!
  return Math.max(5.0, Math.min(8.0, minSide / 92));
}
