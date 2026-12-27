import type { FlowerGeometrySpec, PaletteConfig } from '@digital-flowers/domain';
import * as THREE from 'three';
import { hexToRgb, lerpRgb, type RgbColor, samplePaletteGradient, scaleRgb } from '../core/color.js';
import { clamp01, createPrng } from '../core/random.js';
import { IndexedMeshBuilder } from './mesh-utils.js';

const GOLDEN_ANGLE = 2.399963229728653;

export interface BuildFlowerMeshOptions {
  readonly spec: FlowerGeometrySpec;
  readonly palette: PaletteConfig;
  readonly scale?: number;
  readonly seed: number;
  readonly stemIncluded?: boolean;
  readonly bloomOrder?: number;
}

export interface BuiltFlowerMesh {
  readonly group: THREE.Group;
  readonly headGroup: THREE.Group;
  readonly stemGroup: THREE.Group;
  readonly bloomOrder: number;
  readonly swayPhase: number;
}

interface PetalSurfaceParams {
  readonly angle: number;
  readonly length: number;
  readonly width: number;
  readonly baseRadius: number;
  readonly baseHeight: number;
  readonly elevation: number; // radians from horizontal plane
  readonly cupDepth: number; // transverse bowl cupping
  readonly archOut: number; // outward tip recurve
  readonly rollEdge: number; // rose-lip outward curl at very tip
  readonly notchDepth: number; // sakura cleft at tip
  readonly ruffleAmp: number; // carnation wavy margin
  readonly ruffleFreq: number;
  readonly widthPower: number; // <1 broad rounded, >1 slender pointed
  readonly keelDepth: number; // raised central rib (lily/ray)
  readonly uSteps: number;
  readonly vSteps: number;
  readonly layerT: number;
  readonly twist: number;
  readonly speckled?: boolean;
  readonly darkThroat?: boolean;
  readonly whiteMargin?: boolean;
}

function addSculptedPetalMesh(
  builder: IndexedMeshBuilder,
  palette: PaletteConfig,
  params: PetalSurfaceParams,
  transform: (lx: number, ly: number, lz: number) => [number, number, number],
  rng: () => number,
): void {
  const cosA = Math.cos(params.angle);
  const sinA = Math.sin(params.angle);
  const cosE = Math.cos(params.elevation);
  const sinE = Math.sin(params.elevation);
  const jitter = (rng() - 0.5) * 0.04;
  const shadowRgb = hexToRgb(palette.shadow);
  const coreRgb = hexToRgb(palette.core);
  const highlightRgb = hexToRgb(palette.highlight);
  const whiteTint: RgbColor = [0.99, 0.96, 0.97];
  const speckleSeed = rng() * 100;

  builder.addSurfaceGrid(params.uSteps, params.vSteps, (u, sv) => {
    const v = sv * 2 - 1; // -1..1
    const absV = Math.abs(v);
    const isOuterRim = u > 0.86 || absV > 0.84;

    // Botanical width profile
    const bell = Math.sin(Math.pow(Math.max(0.015, u), params.widthPower) * Math.PI * 0.94);
    const shape = Math.pow(Math.max(0.02, bell), 0.78);
    const ruffle =
      params.ruffleAmp > 0
        ? 1 + params.ruffleAmp * Math.sin(sv * Math.PI * params.ruffleFreq + speckleSeed) * u * u
        : 1;
    const halfWidth = params.width * 0.5 * Math.max(0.06, shape) * ruffle;

    // Optional heart notch (sakura)
    const notch =
      params.notchDepth > 0 && u > 0.76
        ? -params.notchDepth * Math.exp(-(absV * absV) * 16) * ((u - 0.76) / 0.24)
        : 0;
    const effU = u + notch;

    const along = effU * params.length;
    const across = v * halfWidth;

    // Natural petal curvature: lifts upward, arches gracefully outward, rolls lip at edge
    const u2 = u * u;
    const u3 = u2 * u;
    const waveZ =
      params.ruffleAmp > 0
        ? Math.sin(sv * Math.PI * params.ruffleFreq + speckleSeed) * params.ruffleAmp * 0.14 * u2
        : 0;
    const lipCurl = params.rollEdge * Math.pow(Math.max(0, (u - 0.58) / 0.42), 2.1);

    const radial =
      params.baseRadius +
      along * cosE +
      (params.archOut * u2 * 0.45 + lipCurl * 0.34) * params.length +
      params.cupDepth * (1 - absV * absV) * Math.sin(u * Math.PI) * 0.08 * params.length;

    const cupHeight = params.cupDepth * (absV * absV) * Math.sin(u * Math.PI) * 0.14 * params.length;
    const keelLift = -params.keelDepth * Math.exp(-(absV * absV) * 14) * Math.sin(u * Math.PI) * params.length;

    const height =
      params.baseHeight +
      along * sinE -
      (params.archOut * u3 * 0.32 + lipCurl * 0.22) * params.length +
      cupHeight +
      keelLift +
      waveZ;

    // Slight spiral overlap twist around petal axis so rose petals hug organically
    const localTwist = params.twist * (u * 0.5 + v * 0.25);
    const cosT = Math.cos(localTwist);
    const sinT = Math.sin(localTwist);
    const tx = radial;
    const tz = across * cosT;
    const ty = height + across * sinT * 0.16;

    const lx = tx * cosA - tz * sinA;
    const lz = tx * sinA + tz * cosA;
    const [wx, wy, wz] = transform(lx, ty, lz);

    // Rich botanical shading: dark velvety throat -> saturated mid-petal -> luminous curled rim
    const shadeT = clamp01(
      0.06 +
        params.layerT * 0.28 +
        Math.pow(u, 0.82) * 0.52 +
        (isOuterRim ? 0.18 : 0) +
        jitter,
    );
    let color = samplePaletteGradient(palette, shadeT);

    if (params.darkThroat) {
      const throatBlend = Math.pow(Math.max(0, 1 - u * 2.0), 1.6);
      color = lerpRgb(color, scaleRgb(shadowRgb, 0.85), throatBlend * 0.78);
    }

    if (params.whiteMargin) {
      // Stargazer lily aesthetic: saturated crimson/pink center stripe, crisp light margins + freckles
      const marginBlend = Math.pow(absV, 1.8) * 0.72 + Math.pow(u, 2.2) * 0.25;
      color = lerpRgb(color, lerpRgb(highlightRgb, whiteTint, 0.55), clamp01(marginBlend));

      if (params.speckled && u > 0.16 && u < 0.72 && absV < 0.62) {
        const sHash = Math.sin(u * 48 + speckleSeed) * Math.cos(v * 32 - speckleSeed * 0.7);
        if (sHash > 0.72) {
          color = lerpRgb(color, scaleRgb(coreRgb, 0.52), 0.75);
        }
      }
    } else if (isOuterRim) {
      color = lerpRgb(color, highlightRgb, 0.42);
    }

    return { x: wx, y: wy, z: wz, r: color[0], g: color[1], b: color[2] };
  });
}

function addCalyxSepals(
  builder: IndexedMeshBuilder,
  palette: PaletteConfig,
  transform: (lx: number, ly: number, lz: number) => [number, number, number],
  sepalCount: number,
  radius: number,
  length: number,
): void {
  const stemRgb = hexToRgb(palette.stem);
  const leafRgb = hexToRgb(palette.leaf);
  for (let i = 0; i < sepalCount; i += 1) {
    const angle = (i / sepalCount) * Math.PI * 2 + 0.25;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    builder.addSurfaceGrid(5, 3, (u, sv) => {
      const v = sv * 2 - 1;
      const halfW = length * 0.22 * (1 - u * 0.88) * Math.sin(Math.pow(Math.max(0.05, u), 0.45) * Math.PI);
      const r = radius + u * length * 0.78;
      const h = -0.05 - Math.pow(u, 1.35) * length * 0.38;
      const across = v * halfW;
      const lx = r * cosA - across * sinA;
      const lz = r * sinA + across * cosA;
      const [wx, wy, wz] = transform(lx, h, lz);
      const col = lerpRgb(stemRgb, leafRgb, clamp01(0.2 + u * 0.65));
      return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
    });
  }
}

export function addLeafMesh(
  builder: IndexedMeshBuilder,
  leafShape: FlowerGeometrySpec['leafShape'],
  palette: PaletteConfig,
  options: {
    originX: number;
    originY: number;
    originZ: number;
    side: -1 | 1;
    yaw: number;
    pitch?: number;
    scale: number;
    droop?: number;
  },
): void {
  const leafDark = scaleRgb(hexToRgb(palette.stem), 0.85);
  const leafMid = hexToRgb(palette.leaf);
  const leafHighlight = lerpRgb(leafMid, [0.62, 0.92, 0.56], 0.32);

  const length = (leafShape === 'needle' ? 0.34 : 0.58) * options.scale;
  const widthFactor =
    leafShape === 'needle'
      ? 0.16
      : leafShape === 'lanceolate'
        ? 0.3
        : leafShape === 'heart'
          ? 0.74
          : 0.52;

  const uSteps = 9;
  const vSteps = leafShape === 'needle' ? 2 : 5;
  const cosYaw = Math.cos(options.yaw);
  const sinYaw = Math.sin(options.yaw);
  const pitch = options.pitch ?? 0.28;
  const droop = options.droop ?? 0.18;

  builder.addSurfaceGrid(uSteps, vSteps, (u, sv) => {
    const v = sv * 2 - 1;
    const absV = Math.abs(v);
    const serration = leafShape === 'serrated' ? 1 + 0.14 * Math.sin(u * Math.PI * 10) : 1;
    const env =
      leafShape === 'heart'
        ? Math.pow(Math.max(0.02, 1 - u * 0.45), 0.75) * Math.sqrt(Math.max(0.02, u))
        : Math.sin(Math.pow(Math.max(0.02, u), 0.72) * Math.PI);
    const halfW = length * widthFactor * 0.5 * env * serration;

    const along = u * length * options.side;
    const across = v * halfW;
    const lift =
      Math.sin(u * Math.PI * 0.78) * pitch * options.scale -
      u * u * droop * options.scale +
      absV * 0.045 * options.scale;

    const wx = options.originX + along * cosYaw - across * sinYaw;
    const wz = options.originZ + along * sinYaw + across * cosYaw;
    const wy = options.originY + lift;

    const isVein = absV < 0.14;
    const isEdge = absV > 0.86;
    const col = isVein
      ? leafHighlight
      : lerpRgb(leafDark, leafMid, clamp01(0.25 + u * 0.55 + (isEdge ? 0.2 : 0)));

    return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
  });
}

function addStamenCluster(
  builder: IndexedMeshBuilder,
  palette: PaletteConfig,
  transform: (lx: number, ly: number, lz: number) => [number, number, number],
  count: number,
  radius: number,
  height: number,
  darkAnthers: boolean,
): void {
  const coreRgb = hexToRgb(palette.core);
  const hiRgb = hexToRgb(palette.highlight);
  const filamentColor = lerpRgb(hiRgb, [0.98, 0.92, 0.78], 0.55);
  const antherColor: RgbColor = darkAnthers ? [0.42, 0.14, 0.06] : [0.96, 0.74, 0.14];

  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2 + 0.22;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const pts: THREE.Vector3[] = [];
    const radii: number[] = [];
    const steps = 6;
    for (let s = 0; s <= steps; s += 1) {
      const u = s / steps;
      const r = radius * (0.08 + Math.pow(u, 1.15) * 0.92);
      const y = u * height - u * u * height * 0.18;
      const [wx, wy, wz] = transform(cosA * r, y, sinA * r);
      pts.push(new THREE.Vector3(wx, wy, wz));
      radii.push(0.011 * (1 - u * 0.3));
    }
    builder.addTaperedTube(pts, radii, 5, (t) => lerpRgb(coreRgb, filamentColor, t));

    const tip = pts[pts.length - 1];
    if (tip) {
      builder.addSphere(
        tip.x,
        tip.y,
        tip.z,
        0.028,
        0.016,
        0.016,
        5,
        7,
        (u) => lerpRgb(antherColor, [0.95, 0.62, 0.22], u * 0.35),
      );
    }
  }
}

function buildHeadGeometry(
  builder: IndexedMeshBuilder,
  spec: FlowerGeometrySpec,
  palette: PaletteConfig,
  headScale: number,
  tiltX: number,
  tiltZ: number,
  rng: () => number,
): void {
  const cosX = Math.cos(tiltX);
  const sinX = Math.sin(tiltX);
  const cosZ = Math.cos(tiltZ);
  const sinZ = Math.sin(tiltZ);

  const transform = (lx: number, ly: number, lz: number): [number, number, number] => {
    const sx = lx * headScale;
    const sy = ly * headScale;
    const sz = lz * headScale;
    const rzX = sx * cosZ - sy * sinZ;
    const rzY = sx * sinZ + sy * cosZ;
    const rxY = rzY * cosX - sz * sinX;
    const rxZ = rzY * sinX + sz * cosX;
    return [rzX, rxY, rxZ];
  };

  const spread = spec.bloomSpread;
  const layers = spec.petalLayers;
  const petals = spec.petalsPerLayer;

  // Detect botanical archetypes strictly from parametric FlowerGeometrySpec (zero hardcoded slugs)
  const isSingleSpathe = layers === 1 && petals === 1;
  const isSpiderLily =
    layers === 1 &&
    petals >= 5 &&
    spec.centerStyle === 'stamens' &&
    spec.radialHarmonic >= 10 &&
    spread >= 1.2;
  const isRadialRay = spec.centerStyle === 'button' && petals >= 12;
  const isCuppedGoblet = spec.cupCurvature >= 1.4 && layers <= 3 && petals <= 4;
  const isOrchid = spec.centerStyle === 'trumpets' && petals >= 4;
  const isStarLily = layers <= 2 && petals >= 5 && spec.centerStyle === 'stamens' && spread >= 1.2;
  const isNotchedBlossom = layers <= 2 && petals === 5 && spec.radialHarmonic === 5;
  const isClusterSpike = spec.headCount >= 7 && spread <= 0.6;
  const isDahlia = layers >= 8 && petals >= 14;
  const isCarnation = spec.radialHarmonic >= 12 && layers >= 5;

  const coreRgb = hexToRgb(palette.core);
  const shadowRgb = hexToRgb(palette.shadow);
  const highlightRgb = hexToRgb(palette.highlight);

  if (isSingleSpathe) {
    // Sculpted Calla Lily trumpet spathe rotated open toward camera + prominent golden spadix
    builder.addSurfaceGrid(18, 28, (u, v) => {
      const theta = (v - 0.5) * Math.PI * 1.58; // open front cleft reveals glowing golden spadix
      const coneR = 0.065 + Math.pow(u, 1.08) * 0.42 * spread;
      const backPeak = Math.pow(Math.max(0, Math.cos(theta)), 1.6) * u * 0.48;
      const frontCut = Math.pow(Math.max(0, -Math.cos(theta)), 1.4) * u * 0.24;
      const lx = Math.sin(theta) * coneR;
      const lz = -Math.cos(theta) * coneR * 0.85; // back peak rises behind spadix!
      const ly = u * 0.58 + backPeak - frontCut - 0.16;
      const [wx, wy, wz] = transform(lx, ly, lz);
      const isLip = u > 0.88;
      const col = isLip
        ? highlightRgb
        : lerpRgb(
            lerpRgb(shadowRgb, [0.76, 0.78, 0.72], 0.45),
            lerpRgb(highlightRgb, [0.99, 0.99, 0.97], 0.65),
            clamp01(0.42 + u * 0.58),
          );
      return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
    });

    const spadixPts: THREE.Vector3[] = [];
    const spadixRadii: number[] = [];
    for (let s = 0; s <= 10; s += 1) {
      const t = s / 10;
      const [wx, wy, wz] = transform(0, -0.02 + t * 0.58, 0.06 + t * 0.14);
      spadixPts.push(new THREE.Vector3(wx, wy, wz));
      spadixRadii.push((0.068 * (1 - t * 0.42) + 0.016) * headScale);
    }
    builder.addTaperedTube(
      spadixPts,
      spadixRadii,
      10,
      (t) => lerpRgb([0.82, 0.5, 0.04], [1.0, 0.86, 0.18], t),
      true,
    );
    return;
  }

  if (isRadialRay) {
    // Sunflower / Daisy: bold domed dark Fibonacci seed disc + crisp golden ray petals
    const discRadius = Math.max(0.24, 0.54 * spread * spec.centerRadiusRatio);
    const isWarmGold = hexToRgb(palette.mid)[0] > 0.72 && hexToRgb(palette.mid)[2] < 0.45;
    const discDark: RgbColor = isWarmGold ? [0.12, 0.05, 0.015] : [0.52, 0.28, 0.04];
    const discWarm: RgbColor = isWarmGold ? [0.46, 0.24, 0.04] : [0.95, 0.72, 0.1];

    builder.addSphere(
      ...transform(0, 0.05, 0),
      discRadius * headScale,
      discRadius * 0.48 * headScale,
      discRadius * headScale,
      14,
      22,
      (u, v) => {
        const phi = u * Math.PI;
        const theta = v * Math.PI * 2;
        const seedPattern = 0.5 + 0.5 * Math.sin(theta * 13 + phi * 18) * Math.cos(theta * 11 - phi * 16);
        const rimGlow = Math.sin(phi);
        return lerpRgb(discDark, discWarm, clamp01(rimGlow * 0.45 + seedPattern * 0.42));
      },
      (theta, phi) => 1 + 0.08 * Math.sin(theta * 19 + phi * 21) * Math.cos(theta * 17 - phi * 15),
    );

    const rayLayers = Math.max(2, Math.min(3, layers));
    for (let l = 0; l < rayLayers; l += 1) {
      const layerT = l / Math.max(1, rayLayers - 1);
      const count = petals;
      const offset = l * (Math.PI / count);
      for (let p = 0; p < count; p += 1) {
        const angle = offset + (p / count) * Math.PI * 2;
        addSculptedPetalMesh(
          builder,
          palette,
          {
            angle,
            length: (0.34 + (1 - layerT) * 0.06) * spread,
            width: ((2 * Math.PI * discRadius) / count) * 1.32,
            baseRadius: discRadius * 0.88,
            baseHeight: 0.04 - layerT * 0.04,
            elevation: 0.14 - layerT * 0.2,
            cupDepth: 0.22,
            archOut: 0.26,
            rollEdge: 0.08,
            notchDepth: 0,
            ruffleAmp: 0,
            ruffleFreq: 0,
            widthPower: 0.68,
            keelDepth: 0.06,
            uSteps: 7,
            vSteps: 4,
            layerT,
            twist: 0,
            darkThroat: true,
          },
          transform,
          rng,
        );
      }
    }
    addCalyxSepals(builder, palette, transform, 7, discRadius * 0.72, 0.26 * spread);
    return;
  }

  if (isSpiderLily) {
    // Red Spider Lily (Lycoris radiata): umbel crown of 5 florets with slender ruffled recurved
    // ribbon petals & dramatic long sweeping spider-leg stamens tipped with golden pollen!
    const midRgb = hexToRgb(palette.mid);
    const outerRgb = hexToRgb(palette.outer);
    const scarletCore = lerpRgb(coreRgb, [0.82, 0.04, 0.14], 0.65);
    const scarletBright = lerpRgb(outerRgb, [1.0, 0.18, 0.24], 0.62);
    const goldAnther: RgbColor = [1.0, 0.84, 0.22];

    // Compact green-crimson bract collar at top of the bare scape
    addCalyxSepals(builder, palette, transform, 5, 0.05, 0.24);

    const floretCount = 5;
    for (let f = 0; f < floretCount; f += 1) {
      const fAngle = (f / floretCount) * Math.PI * 2 + 0.15;
      const cosF = Math.cos(fAngle);
      const sinF = Math.sin(fAngle);
      // Outward/slightly-upward local basis for each floret radiating from the umbel center
      const ox = cosF * 0.14;
      const oy = 0.04;
      const oz = sinF * 0.14;

      // Local-to-head transform rotating floret axis outward by ~55 degrees from vertical
      const tiltOut = 0.92;
      const cosT = Math.cos(tiltOut);
      const sinT = Math.sin(tiltOut);
      const floretTransform = (lx: number, ly: number, lz: number): [number, number, number] => {
        // Tilt local +Y outward along local +X
        const tx = lx * cosT + ly * sinT;
        const ty = -lx * sinT + ly * cosT;
        const tz = lz;
        // Rotate around global Y by floret azimuth
        const rx = tx * cosF - tz * sinF;
        const rz = tx * sinF + tz * cosF;
        return transform(ox + rx, oy + ty, oz + rz);
      };

      // Small tubular floral base connecting floret to the umbel hub
      const hubPts: THREE.Vector3[] = [];
      const hubRadii: number[] = [];
      for (let s = 0; s <= 3; s += 1) {
        const u = s / 3;
        const [wx, wy, wz] = floretTransform(0, -0.1 + u * 0.16, 0);
        hubPts.push(new THREE.Vector3(wx, wy, wz));
        hubRadii.push((0.02 + u * 0.012) * headScale);
      }
      builder.addTaperedTube(hubPts, hubRadii, 5, (t) => lerpRgb(shadowRgb, scarletCore, t));

      // 6 slender, wavy/ruffled ribbon tepals curling dramatically backward!
      for (let p = 0; p < 6; p += 1) {
        const pAngle = (p / 6) * Math.PI * 2 + f * 0.25;
        const cosP = Math.cos(pAngle);
        const sinP = Math.sin(pAngle);
        const pLen = 0.44 * spread;
        const pWidth = 0.088 * spread;
        const pSeed = rng() * 100;

        builder.addSurfaceGrid(12, 4, (u, sv) => {
          const v = sv * 2 - 1;
          // Slender lance-ribbon profile tapering gracefully to a sharp tip
          const widthEnv = Math.sin(Math.pow(Math.max(0.02, u), 0.52) * Math.PI);
          const ruffleWave = Math.sin(u * Math.PI * 8 + pSeed) * 0.032 * spread * u;
          const across = v * pWidth * 0.5 * Math.max(0.08, widthEnv);

          // Strong backward hook curl like iconic Lycoris radiata ribbons!
          const reach = (0.04 + u * 0.92 - Math.pow(u, 2.2) * 0.62) * pLen;
          const dropY = (Math.sin(u * Math.PI * 0.68) * 0.22 - Math.pow(u, 1.85) * 0.58) * pLen;
          const lx = reach * cosP - (across + ruffleWave * 0.5) * sinP;
          const lz = reach * sinP + (across + ruffleWave * 0.5) * cosP;
          const ly = dropY + ruffleWave * v * 0.85;

          const [wx, wy, wz] = floretTransform(lx, ly, lz);
          const col = lerpRgb(
            scarletCore,
            lerpRgb(midRgb, scarletBright, 0.72),
            clamp01(0.18 + u * 0.78 + Math.abs(v) * 0.14),
          );
          return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
        });
      }

      // 6 extra-long graceful sweeping crimson spider-leg stamens + golden pollen anthers!
      for (let s = 0; s < 6; s += 1) {
        const sAngle = (s / 6) * Math.PI * 2 + 0.26 + f * 0.22;
        const cosS = Math.cos(sAngle);
        const sinS = Math.sin(sAngle);
        const sLen = (0.76 + (s % 2) * 0.12) * spread;
        const pts: THREE.Vector3[] = [];
        const radii: number[] = [];

        for (let k = 0; k <= 9; k += 1) {
          const u = k / 9;
          const r = 0.03 + Math.pow(u, 0.92) * sLen * 0.76;
          // Swoops outward gracefully then curls gently UP at the golden anther tip!
          const y = u * sLen * 0.56 - Math.sin(u * Math.PI) * 0.08 * spread + Math.pow(u, 2.4) * 0.22 * spread;
          const [wx, wy, wz] = floretTransform(cosS * r, y, sinS * r);
          pts.push(new THREE.Vector3(wx, wy, wz));
          radii.push((0.014 * (1 - u * 0.35)) * headScale);
        }

        builder.addTaperedTube(pts, radii, 4, (t) =>
          lerpRgb(scarletCore, scarletBright, clamp01(0.25 + t * 0.75)),
        );

        const tip = pts[pts.length - 1];
        if (tip) {
          builder.addSphere(
            tip.x,
            tip.y,
            tip.z,
            0.028 * headScale,
            0.022 * headScale,
            0.022 * headScale,
            5,
            6,
            () => goldAnther,
          );
        }
      }
    }

    return;
  }

  if (isStarLily) {
    // Dramatic 6-petal Stargazer Lily (Videos 4 & 6) with speckles, crisp margins & dark-anther stamens
    for (let layer = 0; layer < 2; layer += 1) {
      const innerCount = 3;
      const offset = layer * (Math.PI / 3);
      for (let p = 0; p < innerCount; p += 1) {
        const angle = offset + (p / innerCount) * Math.PI * 2;
        addSculptedPetalMesh(
          builder,
          palette,
          {
            angle,
            length: (0.64 - layer * 0.04) * spread,
            width: 0.34 * spread,
            baseRadius: 0.03,
            baseHeight: 0.04 - layer * 0.02,
            elevation: layer === 0 ? 0.52 : 0.38,
            cupDepth: 0.42,
            archOut: 0.85,
            rollEdge: 0.42,
            notchDepth: 0,
            ruffleAmp: 0.08,
            ruffleFreq: 7,
            widthPower: 0.65,
            keelDepth: 0.08,
            uSteps: 11,
            vSteps: 7,
            layerT: layer * 0.5,
            twist: 0.06,
            speckled: true,
            darkThroat: true,
            whiteMargin: true,
          },
          transform,
          rng,
        );
      }
    }
    addStamenCluster(builder, palette, transform, 6, 0.36 * spread, 0.56 * spread, true);
    addCalyxSepals(builder, palette, transform, 3, 0.06, 0.26);
    return;
  }

  if (isOrchid) {
    // Sculpted Moth Orchid: tight 3 pointed sepals + 2 rounded moth wings + contrasting magenta lip
    const oScale = spread * 0.72;
    for (let s = 0; s < 3; s += 1) {
      const angle = (s / 3) * Math.PI * 2 - Math.PI * 0.5;
      addSculptedPetalMesh(
        builder,
        palette,
        {
          angle,
          length: 0.42 * oScale,
          width: 0.26 * oScale,
          baseRadius: 0.02,
          baseHeight: 0.0,
          elevation: 0.18,
          cupDepth: 0.34,
          archOut: 0.22,
          rollEdge: 0.1,
          notchDepth: 0,
          ruffleAmp: 0,
          ruffleFreq: 0,
          widthPower: 0.68,
          keelDepth: 0.04,
          uSteps: 8,
          vSteps: 5,
          layerT: 0.35,
          twist: 0,
          darkThroat: true,
        },
        transform,
        rng,
      );
    }
    for (const angle of [0.1, Math.PI - 0.1]) {
      addSculptedPetalMesh(
        builder,
        palette,
        {
          angle,
          length: 0.48 * oScale,
          width: 0.48 * oScale,
          baseRadius: 0.02,
          baseHeight: 0.04,
          elevation: 0.22,
          cupDepth: 0.28,
          archOut: 0.18,
          rollEdge: 0.14,
          notchDepth: 0,
          ruffleAmp: 0.05,
          ruffleFreq: 4,
          widthPower: 0.58,
          keelDepth: 0,
          uSteps: 9,
          vSteps: 6,
          layerT: 0.85,
          twist: 0.02,
        },
        transform,
        rng,
      );
    }
    const lipRgb: RgbColor = [0.82, 0.18, 0.44];
    builder.addSphere(
      ...transform(0, 0.08, 0.08 * oScale),
      0.13 * headScale * oScale,
      0.095 * headScale * oScale,
      0.14 * headScale * oScale,
      7,
      10,
      (u) => lerpRgb(lipRgb, [0.98, 0.72, 0.18], clamp01(u * 0.55)),
    );
    return;
  }

  if (isCuppedGoblet) {
    // Classic Velvet Tulip goblet: 2 staggered whorls of 3 deeply cupped upright petals
    for (let layer = 0; layer < 2; layer += 1) {
      const offset = layer * (Math.PI / 3);
      for (let p = 0; p < 3; p += 1) {
        const angle = offset + (p / 3) * Math.PI * 2;
        addSculptedPetalMesh(
          builder,
          palette,
          {
            angle,
            length: (0.68 + layer * 0.04) * spread,
            width: 0.52 * spread,
            baseRadius: 0.05 + layer * 0.04,
            baseHeight: 0.0,
            elevation: 1.32 - layer * 0.16,
            cupDepth: 1.55,
            archOut: -0.22,
            rollEdge: 0.1,
            notchDepth: 0,
            ruffleAmp: 0,
            ruffleFreq: 0,
            widthPower: 0.64,
            keelDepth: 0.05,
            uSteps: 10,
            vSteps: 7,
            layerT: layer * 0.65,
            twist: 0,
            darkThroat: true,
          },
          transform,
          rng,
        );
      }
    }
    addStamenCluster(builder, palette, transform, 5, 0.14 * spread, 0.34 * spread, false);
    addCalyxSepals(builder, palette, transform, 3, 0.07, 0.22);
    return;
  }

  if (isNotchedBlossom) {
    // Sakura / Cherry Blossom: 5 broad rounded petals with heart tip notch + golden stamens
    for (let p = 0; p < 5; p += 1) {
      const angle = (p / 5) * Math.PI * 2;
      addSculptedPetalMesh(
        builder,
        palette,
        {
          angle,
          length: 0.44 * spread,
          width: 0.34 * spread,
          baseRadius: 0.03,
          baseHeight: 0.02,
          elevation: 0.32,
          cupDepth: 0.34,
          archOut: 0.22,
          rollEdge: 0.06,
          notchDepth: 0.2,
          ruffleAmp: 0,
          ruffleFreq: 0,
          widthPower: 0.68,
          keelDepth: 0,
          uSteps: 8,
          vSteps: 6,
          layerT: 0.72,
          twist: 0.03,
          darkThroat: true,
        },
        transform,
        rng,
      );
    }
    addStamenCluster(builder, palette, transform, 8, 0.18 * spread, 0.22 * spread, false);
    addCalyxSepals(builder, palette, transform, 5, 0.05, 0.16);
    return;
  }

  if (isClusterSpike) {
    // Lavender floret cluster: tight conical whorl of tiny velvety florets
    for (let tier = 0; tier < 3; tier += 1) {
      const tierT = tier / 2;
      const y = tierT * 0.16;
      const r = 0.095 * (1 - tierT * 0.28);
      for (let f = 0; f < 6; f += 1) {
        const a = (f / 6) * Math.PI * 2 + tier * 0.55;
        const [wx, wy, wz] = transform(Math.cos(a) * r, y, Math.sin(a) * r);
        builder.addSphere(
          wx,
          wy,
          wz,
          0.058 * headScale,
          0.072 * headScale,
          0.058 * headScale,
          5,
          6,
          (u) => samplePaletteGradient(palette, clamp01(0.28 + tierT * 0.35 + u * 0.3)),
        );
      }
    }
    return;
  }

  // Default sculptural multi-whorl rosette: Classic Rose, Blush Peony, Crimson Dahlia, Velvet Carnation
  const totalPetals = layers * petals;
  const uSteps = totalPetals > 60 ? 5 : totalPetals > 35 ? 6 : 8;
  const vSteps = totalPetals > 60 ? 4 : totalPetals > 35 ? 5 : 6;

  // Tight inner rosebud core cone so there is NEVER a hollow black hole in the center
  builder.addSphere(
    ...transform(0, 0.14 * spread, 0),
    0.1 * headScale * spread,
    0.16 * headScale * spread,
    0.1 * headScale * spread,
    6,
    10,
    (u) => lerpRgb(scaleRgb(shadowRgb, 0.72), coreRgb, clamp01(u * 0.85)),
  );

  for (let layer = 0; layer < layers; layer += 1) {
    const layerT = layers <= 1 ? 0.8 : layer / (layers - 1);
    const layerCount = isDahlia
      ? Math.max(8, Math.round(petals * (0.65 + layerT * 0.45)))
      : Math.max(4, Math.round(petals * (0.72 + layerT * 0.34)));

    const whorlRadius = (0.045 + Math.pow(layerT, 1.1) * 0.17) * spread;
    const petalLength = (isDahlia ? 0.28 + layerT * 0.36 : 0.25 + layerT * 0.38) * spread;
    const petalWidth = isDahlia
      ? petalLength * 0.42
      : Math.min(
          petalLength * 1.18,
          ((2 * Math.PI * (whorlRadius + petalLength * 0.52)) / layerCount) * 1.48,
        );

    const elevation = isDahlia
      ? 1.18 - layerT * 1.02
      : 1.38 - Math.pow(layerT, 0.92) * 0.98;

    const baseHeight = (1 - layerT) * 0.14 * Math.min(1.25, Math.max(0.45, spec.cupCurvature));
    const archOut = isDahlia ? 0.16 + layerT * 0.25 : 0.18 + layerT * 0.52;
    const rollEdge = isDahlia ? 0.08 : 0.18 + layerT * 0.58;
    const azimuthOffset = layer * GOLDEN_ANGLE * 0.62 + layerT * spec.spiralTwist;

    for (let p = 0; p < layerCount; p += 1) {
      const angle = azimuthOffset + (p / layerCount) * Math.PI * 2 + (rng() - 0.5) * 0.05;
      addSculptedPetalMesh(
        builder,
        palette,
        {
          angle,
          length: petalLength * (0.94 + rng() * 0.12),
          width: petalWidth * (0.94 + rng() * 0.12),
          baseRadius: whorlRadius,
          baseHeight,
          elevation: elevation + (rng() - 0.5) * 0.05,
          cupDepth: isDahlia ? 0.85 : 0.95 - layerT * 0.28,
          archOut,
          rollEdge,
          notchDepth: 0,
          ruffleAmp: isCarnation ? 0.22 : layers >= 7 ? 0.06 : 0.025,
          ruffleFreq: isCarnation ? 11 : 5,
          widthPower: isDahlia ? 0.85 : 0.58,
          keelDepth: isDahlia ? 0.08 : 0.02,
          uSteps,
          vSteps,
          layerT,
          twist: isDahlia ? 0 : 0.22 * (1 - layerT * 0.4),
          darkThroat: true,
        },
        transform,
        rng,
      );
    }
  }

  addCalyxSepals(builder, palette, transform, 5, 0.1 * spread, 0.34 * spread);
}

export function createBotanicalMaterial(options: {
  roughness?: number;
  metalness?: number;
  emissiveIntensity?: number;
  opacity?: number;
} = {}): THREE.MeshStandardMaterial {
  const transparent = (options.opacity ?? 1) < 0.99;
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: options.roughness ?? 0.62,
    metalness: options.metalness ?? 0.04,
    side: THREE.DoubleSide,
    transparent,
    opacity: options.opacity ?? 1,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: options.emissiveIntensity ?? 0,
  });
}

export function buildFlowerMesh(options: BuildFlowerMeshOptions): BuiltFlowerMesh {
  const scale = options.scale ?? 1;
  const stemIncluded = options.stemIncluded ?? true;
  const bloomOrder = options.bloomOrder ?? 0;
  const rng = createPrng(options.seed);
  const { spec, palette } = options;

  const group = new THREE.Group();
  const stemGroup = new THREE.Group();
  const headGroup = new THREE.Group();
  group.add(stemGroup);
  group.add(headGroup);

  const stemHeight = spec.stemHeight * scale;
  const stemBottomY = -stemHeight * 0.62;
  const stemTopY = stemHeight * 0.34;

  const stemPoint = (t: number): THREE.Vector3 => {
    const curveX = Math.sin(t * Math.PI) * spec.stemCurvature * 0.38 * scale;
    const curveZ = Math.sin(t * Math.PI * 0.65) * spec.stemCurvature * 0.16 * scale;
    const y = stemBottomY + t * (stemTopY - stemBottomY);
    return new THREE.Vector3(curveX, y, curveZ);
  };

  if (stemIncluded) {
    const stemBuilder = new IndexedMeshBuilder();
    const stemRgb = hexToRgb(palette.stem);
    const leafRgb = hexToRgb(palette.leaf);
    const pts: THREE.Vector3[] = [];
    const radii: number[] = [];
    const segs = 14;
    for (let i = 0; i <= segs; i += 1) {
      const t = i / segs;
      pts.push(stemPoint(t));
      radii.push((0.036 - t * 0.008) * scale);
    }
    stemBuilder.addTaperedTube(
      pts,
      radii,
      7,
      (t, theta) => lerpRgb(stemRgb, leafRgb, clamp01(0.18 + t * 0.45 + Math.cos(theta) * 0.12)),
      true,
    );

    if (spec.hasThorns) {
      for (const t of [0.28, 0.52, 0.72]) {
        const sp = stemPoint(t);
        const side = t === 0.52 ? -1 : 1;
        const thornPts = [
          new THREE.Vector3(sp.x, sp.y, sp.z),
          new THREE.Vector3(sp.x + side * 0.085 * scale, sp.y - 0.03 * scale, sp.z),
        ];
        stemBuilder.addTaperedTube(
          thornPts,
          [0.022 * scale, 0.004 * scale],
          5,
          () => lerpRgb(stemRgb, [0.48, 0.14, 0.16], 0.55),
          true,
        );
      }
    }

    for (let pair = 0; pair < spec.leafPairs; pair += 1) {
      const t = 0.22 + (pair / Math.max(1, spec.leafPairs)) * 0.48;
      const origin = stemPoint(t);
      const yaw = pair * 1.1 + 0.25;
      addLeafMesh(stemBuilder, spec.leafShape, palette, {
        originX: origin.x,
        originY: origin.y,
        originZ: origin.z,
        side: -1,
        yaw,
        scale: scale * (1.0 - pair * 0.08),
      });
      addLeafMesh(stemBuilder, spec.leafShape, palette, {
        originX: origin.x,
        originY: origin.y,
        originZ: origin.z,
        side: 1,
        yaw: yaw + 0.28,
        scale: scale * (1.0 - pair * 0.08),
      });
    }

    const stemMesh = new THREE.Mesh(
      stemBuilder.toBufferGeometry(),
      createBotanicalMaterial({ roughness: 0.72 }),
    );
    stemGroup.add(stemMesh);
  }

  const headAnchor = stemPoint(1);
  headGroup.position.copy(headAnchor);

  const headBuilder = new IndexedMeshBuilder();
  const singleTiltX = spec.petalLayers === 1 && spec.petalsPerLayer === 1 ? 0.68 : 0.48;
  if (spec.headCount <= 1) {
    buildHeadGeometry(headBuilder, spec, palette, scale * 1.12, singleTiltX, -spec.stemCurvature * 0.2, rng);
  } else {
    for (let h = 0; h < spec.headCount; h += 1) {
      const frac = h / Math.max(1, spec.headCount - 1);
      const stemT = 0.48 + frac * 0.52;
      const bp = stemPoint(stemT).sub(headAnchor);
      const angle = h * GOLDEN_ANGLE;
      const offsetR = (0.14 + 0.16 * (1 - frac * 0.45)) * scale;
      const subBuilder = new IndexedMeshBuilder();
      buildHeadGeometry(
        subBuilder,
        spec,
        palette,
        scale * (0.48 + 0.18 * (1 - frac * 0.3)),
        0.72 + (rng() - 0.5) * 0.16,
        Math.cos(angle) * 0.22,
        rng,
      );
      const subGeom = subBuilder.toBufferGeometry();
      const subMesh = new THREE.Mesh(subGeom, createBotanicalMaterial({ roughness: 0.55 }));
      subMesh.position.set(
        bp.x + Math.cos(angle) * offsetR,
        bp.y,
        bp.z + Math.sin(angle) * offsetR,
      );
      headGroup.add(subMesh);
    }
  }

  if (headBuilder.triangleCount > 0) {
    const headMesh = new THREE.Mesh(
      headBuilder.toBufferGeometry(),
      createBotanicalMaterial({ roughness: 0.56 }),
    );
    headGroup.add(headMesh);
  }

  return {
    group,
    headGroup,
    stemGroup,
    bloomOrder,
    swayPhase: rng() * Math.PI * 2,
  };
}
