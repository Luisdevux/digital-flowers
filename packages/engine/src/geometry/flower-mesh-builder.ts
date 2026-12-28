import type {
  FlowerBotanicalForm,
  FlowerGeometrySpec,
  PaletteConfig,
} from '@digital-flowers/domain';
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
  readonly stemBottomY: number;
  readonly headTargetPos: THREE.Vector3;
}

interface PetalSurfaceParams {
  readonly angle: number;
  readonly length: number;
  readonly width: number;
  readonly baseRadius: number;
  readonly baseHeight: number;
  readonly elevation: number; // radians from horizontal plane (PI/2 = vertical upright)
  readonly cupDepth: number; // transverse bowl cupping (>0 wraps inward toward center)
  readonly archOut: number; // smooth outward flare along petal length
  readonly rollEdge: number; // rose-lip gentle backward curl ONLY near top edge
  readonly notchDepth: number; // sakura cleft at tip
  readonly ruffleAmp: number; // carnation/peony wavy margin
  readonly ruffleFreq: number;
  readonly widthPower: number; // <0.65 broad heart-rounded, >0.85 slender pointed
  readonly keelDepth: number; // raised central rib (lily/lotus)
  readonly uSteps: number;
  readonly vSteps: number;
  readonly layerT: number;
  readonly twist: number;
  readonly speckled?: boolean;
  readonly darkThroat?: boolean;
  readonly whiteMargin?: boolean;
  readonly rimGlow?: number;
  readonly heartTip?: boolean;
}

/**
 * Resolves botanical form purely from parametric FlowerGeometrySpec (zero slug hardcode).
 */
export function resolveBotanicalForm(spec: FlowerGeometrySpec): FlowerBotanicalForm {
  if (spec.botanicalForm !== undefined) {
    return spec.botanicalForm;
  }
  const layers = spec.petalLayers;
  const petals = spec.petalsPerLayer;
  const spread = spec.bloomSpread;

  if (layers === 1 && petals === 1) return 'calla';
  if (
    layers === 1 &&
    petals >= 5 &&
    spec.centerStyle === 'stamens' &&
    spec.radialHarmonic >= 10 &&
    spread >= 1.2
  ) {
    return 'spider-lily';
  }
  if (spec.centerStyle === 'button' && petals >= 12) return 'daisy';
  if (spec.cupCurvature >= 1.4 && layers <= 3 && petals <= 4) return 'goblet';
  if (spec.centerStyle === 'trumpets' && petals >= 4) return 'orchid';
  if (layers <= 2 && petals >= 5 && spec.centerStyle === 'stamens' && spread >= 1.2) return 'lily';
  if (spec.headCount >= 14 && petals <= 5 && spread >= 0.9) return 'babys-breath';
  if (spec.headCount >= 16 && petals === 4) return 'hydrangea';
  if (layers <= 2 && petals === 5 && spec.radialHarmonic === 5) return 'blossom-branch';
  if (spec.headCount >= 7 && spread <= 0.6) return 'spike';
  return 'rosette';
}

function addTransformedEllipsoid(
  builder: IndexedMeshBuilder,
  transform: (lx: number, ly: number, lz: number) => [number, number, number],
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  latSteps: number,
  lonSteps: number,
  colorFn: (u: number, v: number, nx: number, ny: number, nz: number) => RgbColor,
  bumpFn?: (theta: number, phi: number) => number,
): void {
  builder.addSurfaceGrid(latSteps, lonSteps, (u, v) => {
    const phi = u * Math.PI;
    const theta = v * Math.PI * 2;
    const sinP = Math.sin(phi);
    const nx = sinP * Math.cos(theta);
    const ny = Math.cos(phi);
    const nz = sinP * Math.sin(theta);
    const bump = bumpFn ? bumpFn(theta, phi) : 1;
    const [wx, wy, wz] = transform(cx + nx * rx * bump, cy + ny * ry * bump, cz + nz * rz * bump);
    const col = colorFn(u, v, nx, ny, nz);
    return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
  });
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
  const jitter = (rng() - 0.5) * 0.035;
  const shadowRgb = hexToRgb(palette.shadow);
  const coreRgb = hexToRgb(palette.core);
  const highlightRgb = hexToRgb(palette.highlight);
  const whiteTint: RgbColor = [0.99, 0.97, 0.98];
  const limeThroat: RgbColor = [0.58, 0.78, 0.24];
  const speckleSeed = rng() * 100;
  const rimGlow = params.rimGlow ?? 0.28;

  builder.addSurfaceGrid(params.uSteps, params.vSteps, (u, sv) => {
    const v = sv * 2 - 1; // -1..1
    const absV = Math.abs(v);
    const isOuterRim = u > 0.9 || (u > 0.55 && absV > 0.9);

    // Smooth botanical width envelope — broad rounded rose petal or slender pointed lily petal
    const bell = Math.sin(Math.pow(Math.max(0.012, u), params.widthPower) * Math.PI * 0.95);
    const broadness = params.heartTip === true ? 0.64 : 0.76;
    const shape = Math.pow(Math.max(0.018, bell), broadness);
    const ruffle =
      params.ruffleAmp > 0
        ? 1 + params.ruffleAmp * Math.sin(sv * Math.PI * params.ruffleFreq + speckleSeed) * u * u
        : 1;
    const halfWidth = params.width * 0.5 * Math.max(0.05, shape) * ruffle;

    // Optional heart-cleft tip (sakura / subtle rose lip dimple)
    const notch =
      params.notchDepth > 0 && u > 0.74
        ? -params.notchDepth * Math.exp(-(absV * absV) * 14) * ((u - 0.74) / 0.26)
        : 0;
    const effU = u + notch;

    const along = effU * params.length;
    const across = v * halfWidth;

    const u2 = u * u;
    const u3 = u2 * u;
    const waveZ =
      params.ruffleAmp > 0
        ? Math.sin(sv * Math.PI * params.ruffleFreq + speckleSeed) * params.ruffleAmp * 0.12 * u2
        : 0;

    // Rose lip curl starts high up (u > 0.68) and curls outward softly without turning into flat spikes
    const lipCurl = params.rollEdge * Math.pow(Math.max(0, (u - 0.66) / 0.34), 2.0);
    // Transverse concave bowl cupping: edges (absV=1) curve gently toward flower center (inward!)
    const bowlInward = -params.cupDepth * (absV * absV) * Math.sin(u * Math.PI * 0.92) * 0.19 * params.length;
    const bellyOutward = params.cupDepth * (1 - absV * absV) * Math.sin(u * Math.PI * 0.88) * 0.1 * params.length;

    const radial =
      params.baseRadius +
      along * cosE +
      (params.archOut * u2 * 0.36 + lipCurl * 0.28) * params.length +
      bellyOutward +
      bowlInward;

    const keelLift =
      -params.keelDepth * Math.exp(-(absV * absV) * 12) * Math.sin(u * Math.PI) * params.length;

    const height =
      params.baseHeight +
      along * sinE -
      (params.archOut * u3 * 0.24 + lipCurl * 0.2) * params.length +
      keelLift +
      waveZ;

    // Organic spiral hug overlap around local axis
    const localTwist = params.twist * (u * 0.45 + v * 0.3);
    const cosT = Math.cos(localTwist);
    const sinT = Math.sin(localTwist);
    const tx = radial;
    const tz = across * cosT;
    const ty = height + across * sinT * 0.14;

    const lx = tx * cosA - tz * sinA;
    const lz = tx * sinA + tz * cosA;
    const [wx, wy, wz] = transform(lx, ty, lz);

    // Rich botanical shading: deep velvet inner throat -> saturated mid-petal -> crisp luminous rim!
    const shadeT = clamp01(
      0.08 +
        params.layerT * 0.28 +
        Math.pow(u, 0.9) * 0.44 +
        (isOuterRim ? 0.16 : 0) +
        jitter,
    );
    let color = samplePaletteGradient(palette, shadeT);

    if (params.darkThroat === true) {
      const throatBlend = Math.pow(Math.max(0, 1 - u * 1.9), 1.6);
      color = lerpRgb(color, scaleRgb(shadowRgb, 0.72), throatBlend * 0.82);
    }

    if (params.whiteMargin === true) {
      // Stargazer Lily authentic coloration: lime-green throat, vivid rose-pink midrib, crimson freckles, crisp snow-white margin!
      const greenThroat = Math.pow(Math.max(0, 1 - u * 3.8), 1.8) * (1 - absV * 0.6);
      if (greenThroat > 0.04) {
        color = lerpRgb(color, limeThroat, greenThroat * 0.68);
      }

      const marginBlend = Math.pow(absV, 1.55) * 0.78 + Math.pow(u, 2.5) * 0.22;
      color = lerpRgb(color, lerpRgb(highlightRgb, whiteTint, 0.62), clamp01(marginBlend));

      if (params.speckled === true && u > 0.14 && u < 0.7 && absV < 0.66) {
        const sHash = Math.sin(u * 52 + speckleSeed) * Math.cos(v * 34 - speckleSeed * 0.7);
        if (sHash > 0.7) {
          color = lerpRgb(color, scaleRgb(coreRgb, 0.44), 0.8);
        }
      }
    } else if (isOuterRim) {
      color = lerpRgb(color, highlightRgb, rimGlow);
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
    builder.addSurfaceGrid(6, 3, (u, sv) => {
      const v = sv * 2 - 1;
      const halfW =
        length * 0.24 * (1 - u * 0.88) * Math.sin(Math.pow(Math.max(0.05, u), 0.45) * Math.PI);
      const r = radius + u * length * 0.76;
      const h = -0.04 - Math.pow(u, 1.35) * length * 0.4;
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
  const leafDark = scaleRgb(hexToRgb(palette.stem), 0.8);
  const leafMid = hexToRgb(palette.leaf);
  const leafHighlight = lerpRgb(leafMid, [0.58, 0.94, 0.56], 0.36);

  const length = (leafShape === 'needle' ? 0.36 : 0.62) * options.scale;
  const widthFactor =
    leafShape === 'needle'
      ? 0.16
      : leafShape === 'lanceolate'
        ? 0.28
        : leafShape === 'heart'
          ? 0.76
          : 0.54;

  const uSteps = 10;
  const vSteps = leafShape === 'needle' ? 2 : 5;
  const cosYaw = Math.cos(options.yaw);
  const sinYaw = Math.sin(options.yaw);
  const pitch = options.pitch ?? 0.28;
  const droop = options.droop ?? 0.2;

  builder.addSurfaceGrid(uSteps, vSteps, (u, sv) => {
    const v = sv * 2 - 1;
    const absV = Math.abs(v);
    const serration = leafShape === 'serrated' ? 1 + 0.16 * Math.sin(u * Math.PI * 11) : 1;
    const env =
      leafShape === 'heart'
        ? Math.pow(Math.max(0.02, 1 - u * 0.45), 0.75) * Math.sqrt(Math.max(0.02, u))
        : Math.sin(Math.pow(Math.max(0.02, u), 0.68) * Math.PI);
    const halfW = length * widthFactor * 0.5 * env * serration;

    const along = u * length * options.side;
    const across = v * halfW;
    const lift =
      Math.sin(u * Math.PI * 0.78) * pitch * options.scale -
      u * u * droop * options.scale +
      absV * 0.048 * options.scale;

    const wx = options.originX + along * cosYaw - across * sinYaw;
    const wz = options.originZ + along * sinYaw + across * cosYaw;
    const wy = options.originY + lift;

    const isVein = absV < 0.13;
    const isEdge = absV > 0.86;
    const col = isVein
      ? leafHighlight
      : lerpRgb(leafDark, leafMid, clamp01(0.22 + u * 0.55 + (isEdge ? 0.24 : 0)));

    return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
  });
}

function addCompoundRoseLeaf(
  builder: IndexedMeshBuilder,
  palette: PaletteConfig,
  origin: THREE.Vector3,
  side: -1 | 1,
  yaw: number,
  scale: number,
): void {
  const stemRgb = hexToRgb(palette.stem);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const petioleLen = 0.22 * scale;
  const tipX = origin.x + side * petioleLen * cosY;
  const tipY = origin.y + 0.06 * scale;
  const tipZ = origin.z + side * petioleLen * sinY;

  builder.addTaperedTube(
    [origin.clone(), new THREE.Vector3(tipX, tipY, tipZ)],
    [0.015 * scale, 0.01 * scale],
    4,
    () => stemRgb,
  );

  // Terminal leaflet + 2 lateral leaflets (iconic Video 1 rose sprig!)
  addLeafMesh(builder, 'serrated', palette, {
    originX: tipX,
    originY: tipY,
    originZ: tipZ,
    side,
    yaw,
    pitch: 0.22,
    droop: 0.22,
    scale: scale * 0.86,
  });
  const midX = origin.x + side * petioleLen * 0.58 * cosY;
  const midY = origin.y + 0.04 * scale;
  const midZ = origin.z + side * petioleLen * 0.58 * sinY;
  addLeafMesh(builder, 'serrated', palette, {
    originX: midX,
    originY: midY,
    originZ: midZ,
    side,
    yaw: yaw + 0.82 * side,
    pitch: 0.18,
    droop: 0.2,
    scale: scale * 0.58,
  });
  addLeafMesh(builder, 'serrated', palette, {
    originX: midX,
    originY: midY,
    originZ: midZ,
    side,
    yaw: yaw - 0.82 * side,
    pitch: 0.18,
    droop: 0.2,
    scale: scale * 0.58,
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
  includePistil = false,
): void {
  const coreRgb = hexToRgb(palette.core);
  const hiRgb = hexToRgb(palette.highlight);
  const filamentColor = lerpRgb(hiRgb, [0.98, 0.94, 0.82], 0.62);
  const antherColor: RgbColor = darkAnthers ? [0.46, 0.12, 0.04] : [0.98, 0.78, 0.14];

  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2 + 0.22;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const pts: THREE.Vector3[] = [];
    const radii: number[] = [];
    const steps = 6;
    for (let s = 0; s <= steps; s += 1) {
      const u = s / steps;
      const r = radius * (0.06 + Math.pow(u, 1.15) * 0.94);
      const y = u * height - u * u * height * 0.16;
      const [wx, wy, wz] = transform(cosA * r, y, sinA * r);
      pts.push(new THREE.Vector3(wx, wy, wz));
      radii.push(0.012 * (1 - u * 0.28));
    }
    builder.addTaperedTube(pts, radii, 5, (t) => lerpRgb(coreRgb, filamentColor, t));

    const tip = pts[pts.length - 1];
    if (tip) {
      builder.addSphere(
        tip.x,
        tip.y,
        tip.z,
        0.032,
        0.017,
        0.017,
        5,
        7,
        (u) => lerpRgb(antherColor, [0.96, 0.64, 0.22], u * 0.35),
      );
    }
  }

  if (includePistil) {
    const pistilPts: THREE.Vector3[] = [];
    const pistilRadii: number[] = [];
    for (let s = 0; s <= 5; s += 1) {
      const u = s / 5;
      const [wx, wy, wz] = transform(0, u * height * 1.12, u * 0.04);
      pistilPts.push(new THREE.Vector3(wx, wy, wz));
      pistilRadii.push(0.014 * (1 - u * 0.2));
    }
    builder.addTaperedTube(pistilPts, pistilRadii, 5, (t) =>
      lerpRgb([0.45, 0.72, 0.28], [0.95, 0.96, 0.85], t),
    );
    const tip = pistilPts[pistilPts.length - 1];
    if (tip) {
      builder.addSphere(tip.x, tip.y, tip.z, 0.024, 0.02, 0.024, 5, 6, () => [0.76, 0.88, 0.42]);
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

  const form = resolveBotanicalForm(spec);
  const spread = spec.bloomSpread;
  const layers = spec.petalLayers;
  const petals = spec.petalsPerLayer;

  const coreRgb = hexToRgb(palette.core);
  const shadowRgb = hexToRgb(palette.shadow);
  const midRgb = hexToRgb(palette.mid);
  const outerRgb = hexToRgb(palette.outer);
  const highlightRgb = hexToRgb(palette.highlight);

  // 1. CALLA LILY — Sleek sculptural spiral ivory flute with pointed recurved back hood & glowing golden spadix
  if (form === 'calla') {
    builder.addSurfaceGrid(22, 34, (u, v) => {
      // Spiral wrap overlapping subtly at base and flaring gracefully open near top
      const theta = (v - 0.5) * Math.PI * (1.88 - u * 0.26);
      const waist = 0.045 + Math.pow(u, 1.18) * 0.27 * spread;
      const backHood = Math.pow(Math.max(0, Math.cos(theta)), 1.8) * Math.pow(u, 1.25) * 0.52;
      const frontCleft = Math.pow(Math.max(0, -Math.cos(theta)), 1.25) * u * 0.34;
      const flareOut = Math.pow(Math.max(0, (u - 0.55) / 0.45), 1.9) * 0.16 * spread;
      const backCurlZ = Math.pow(Math.max(0, Math.cos(theta)), 2.2) * Math.pow(u, 2.4) * 0.22;

      const lx = Math.sin(theta) * (waist + flareOut * 0.75);
      const lz = -Math.cos(theta) * (waist * 0.92 + flareOut) - backCurlZ;
      const ly = -0.22 + u * 0.72 + backHood - frontCleft;
      const [wx, wy, wz] = transform(lx, ly, lz);
      const isLip = u > 0.9;
      const col = isLip
        ? lerpRgb(highlightRgb, [1, 1, 1], 0.5)
        : lerpRgb(
            lerpRgb([0.52, 0.62, 0.46], shadowRgb, 0.25),
            lerpRgb(highlightRgb, [0.99, 0.99, 0.97], 0.78),
            clamp01(0.24 + Math.pow(u, 0.72) * 0.76),
          );
      return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
    });

    const spadixPts: THREE.Vector3[] = [];
    const spadixRadii: number[] = [];
    for (let s = 0; s <= 12; s += 1) {
      const t = s / 12;
      const [wx, wy, wz] = transform(0, -0.08 + t * 0.62, 0.04 + Math.sin(t * 1.4) * 0.08);
      spadixPts.push(new THREE.Vector3(wx, wy, wz));
      spadixRadii.push((0.056 * (1 - t * 0.45) + 0.015) * headScale);
    }
    builder.addTaperedTube(
      spadixPts,
      spadixRadii,
      10,
      (t) => lerpRgb([0.86, 0.48, 0.04], [1.0, 0.9, 0.22], t),
      true,
    );
    return;
  }

  // 2. SUNFLOWER / MEADOW DAISY — Properly tilted domed Fibonacci seed disc + broad rounded teardrop rays
  if (form === 'daisy') {
    const discRadius = Math.max(0.24, 0.52 * spread * spec.centerRadiusRatio);
    const isWarmGold = midRgb[0] > 0.72 && midRgb[2] < 0.45;
    const discDark: RgbColor = isWarmGold ? [0.14, 0.06, 0.015] : [0.58, 0.34, 0.04];
    const discWarm: RgbColor = isWarmGold ? [0.54, 0.3, 0.06] : [0.98, 0.78, 0.14];

    addTransformedEllipsoid(
      builder,
      transform,
      0,
      0.06,
      0,
      discRadius,
      discRadius * 0.44,
      discRadius,
      14,
      24,
      (u, v) => {
        const phi = u * Math.PI;
        const theta = v * Math.PI * 2;
        const seedPattern =
          0.5 + 0.5 * Math.sin(theta * 15 + phi * 20) * Math.cos(theta * 13 - phi * 18);
        const rimGlow = Math.sin(phi);
        return lerpRgb(discDark, discWarm, clamp01(rimGlow * 0.42 + seedPattern * 0.48));
      },
      (theta, phi) => 1 + 0.07 * Math.sin(theta * 19 + phi * 21) * Math.cos(theta * 17 - phi * 15),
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
            length: (0.37 + (1 - layerT) * 0.05) * spread,
            width: ((2 * Math.PI * discRadius) / count) * 1.44,
            baseRadius: discRadius * 0.82,
            baseHeight: 0.04 - layerT * 0.03,
            elevation: 0.14 - layerT * 0.18,
            cupDepth: 0.22,
            archOut: 0.2,
            rollEdge: 0.06,
            notchDepth: 0,
            ruffleAmp: 0,
            ruffleFreq: 0,
            widthPower: 0.56,
            keelDepth: 0.05,
            uSteps: 7,
            vSteps: 4,
            layerT,
            twist: 0,
            darkThroat: true,
            heartTip: true,
            rimGlow: 0.18,
          },
          transform,
          rng,
        );
      }
    }
    addCalyxSepals(builder, palette, transform, 8, discRadius * 0.72, 0.26 * spread);
    return;
  }

  // 3. RED SPIDER LILY (Lycoris radiata) — Radiant 5-floret umbel with curled scarlet ribbons + 30 firework stamens
  if (form === 'spider-lily') {
    const scarletCore = lerpRgb(coreRgb, [0.85, 0.04, 0.14], 0.62);
    const scarletBright = lerpRgb(outerRgb, [1.0, 0.2, 0.26], 0.65);
    const goldAnther: RgbColor = [1.0, 0.86, 0.24];

    addCalyxSepals(builder, palette, transform, 5, 0.05, 0.24);

    const floretCount = 5;
    for (let f = 0; f < floretCount; f += 1) {
      const fAngle = (f / floretCount) * Math.PI * 2 + 0.15;
      const cosF = Math.cos(fAngle);
      const sinF = Math.sin(fAngle);
      const ox = cosF * 0.14;
      const oy = 0.04;
      const oz = sinF * 0.14;

      const tiltOut = 0.94;
      const cosT = Math.cos(tiltOut);
      const sinT = Math.sin(tiltOut);
      const floretTransform = (lx: number, ly: number, lz: number): [number, number, number] => {
        const tx = lx * cosT + ly * sinT;
        const ty = -lx * sinT + ly * cosT;
        const tz = lz;
        const rx = tx * cosF - tz * sinF;
        const rz = tx * sinF + tz * cosF;
        return transform(ox + rx, oy + ty, oz + rz);
      };

      const hubPts: THREE.Vector3[] = [];
      const hubRadii: number[] = [];
      for (let s = 0; s <= 3; s += 1) {
        const u = s / 3;
        const [wx, wy, wz] = floretTransform(0, -0.1 + u * 0.16, 0);
        hubPts.push(new THREE.Vector3(wx, wy, wz));
        hubRadii.push((0.022 + u * 0.012) * headScale);
      }
      builder.addTaperedTube(hubPts, hubRadii, 5, (t) => lerpRgb(shadowRgb, scarletCore, t));

      for (let p = 0; p < 6; p += 1) {
        const pAngle = (p / 6) * Math.PI * 2 + f * 0.25;
        const cosP = Math.cos(pAngle);
        const sinP = Math.sin(pAngle);
        const pLen = 0.58 * spread;
        const pWidth = 0.125 * spread;
        const pSeed = rng() * 100;

        builder.addSurfaceGrid(12, 4, (u, sv) => {
          const v = sv * 2 - 1;
          const widthEnv = Math.sin(Math.pow(Math.max(0.02, u), 0.5) * Math.PI);
          const ruffleWave = Math.sin(u * Math.PI * 8 + pSeed) * 0.036 * spread * u;
          const across = v * pWidth * 0.5 * Math.max(0.08, widthEnv);

          const reach = (0.04 + u * 0.92 - Math.pow(u, 2.2) * 0.62) * pLen;
          const dropY = (Math.sin(u * Math.PI * 0.68) * 0.24 - Math.pow(u, 1.85) * 0.58) * pLen;
          const lx = reach * cosP - (across + ruffleWave * 0.5) * sinP;
          const lz = reach * sinP + (across + ruffleWave * 0.5) * cosP;
          const ly = dropY + ruffleWave * v * 0.85;

          const [wx, wy, wz] = floretTransform(lx, ly, lz);
          const col = lerpRgb(
            scarletCore,
            lerpRgb(midRgb, scarletBright, 0.78),
            clamp01(0.2 + u * 0.78 + Math.abs(v) * 0.14),
          );
          return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
        });
      }

      for (let s = 0; s < 6; s += 1) {
        const sAngle = (s / 6) * Math.PI * 2 + 0.26 + f * 0.22;
        const cosS = Math.cos(sAngle);
        const sinS = Math.sin(sAngle);
        const sLen = (0.8 + (s % 2) * 0.12) * spread;
        const pts: THREE.Vector3[] = [];
        const radii: number[] = [];

        for (let k = 0; k <= 9; k += 1) {
          const u = k / 9;
          const r = 0.03 + Math.pow(u, 0.92) * sLen * 0.78;
          const y =
            u * sLen * 0.58 -
            Math.sin(u * Math.PI) * 0.08 * spread +
            Math.pow(u, 2.4) * 0.24 * spread;
          const [wx, wy, wz] = floretTransform(cosS * r, y, sinS * r);
          pts.push(new THREE.Vector3(wx, wy, wz));
          radii.push(0.015 * (1 - u * 0.32) * headScale);
        }

        builder.addTaperedTube(pts, radii, 4, (t) =>
          lerpRgb(scarletCore, scarletBright, clamp01(0.28 + t * 0.72)),
        );

        const tip = pts[pts.length - 1];
        if (tip) {
          builder.addSphere(
            tip.x,
            tip.y,
            tip.z,
            0.03 * headScale,
            0.024 * headScale,
            0.024 * headScale,
            5,
            6,
            () => goldAnther,
          );
        }
      }
    }
    return;
  }

  // 3B. OPEN-CROWN RED SPIDER LILY (Lycoris radiata var. patens) — Airy open hollow center,
  // papery blush-ivory spathe collar, 6 radiating olive-green pedicels, wide-flared wavy ribbon tepals
  // and 36 sweeping upturned J-curved filaments tipped with slender horizontal T-shaped anthers!
  if (form === 'spider-lily-open') {
    const stemRgb = hexToRgb(palette.stem);
    const leafRgb = hexToRgb(palette.leaf);
    const spathePale: RgbColor = [0.8, 0.7, 0.68];
    const spatheBase: RgbColor = [0.6, 0.52, 0.48];
    // Deep saturated velvet ruby-crimson shading (zero coral/pastel washout!)
    const deepCrimson = lerpRgb(shadowRgb, coreRgb, 0.72);
    const richVelvet = lerpRgb(coreRgb, midRgb, 0.85);
    const brightEdge = lerpRgb(midRgb, outerRgb, 0.72);
    const antherCol = lerpRgb(midRgb, outerRgb, 0.92);
    const throatPale = lerpRgb(leafRgb, [0.76, 0.72, 0.58], 0.48);

    // 1. Delicate papery pale blush-cream spathe collar wrapping the stem neck
    builder.addSurfaceGrid(6, 12, (u, v) => {
      const a = v * Math.PI * 2;
      const r = (0.044 + u * 0.014 + Math.sin(a * 3) * 0.004) * (0.92 + spread * 0.08);
      const ly = -0.22 + u * 0.19;
      const [wx, wy, wz] = transform(Math.cos(a) * r, ly, Math.sin(a) * r);
      const col = lerpRgb(spatheBase, spathePale, 0.35 + u * 0.65);
      return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
    });

    // 2. Refined radiating ring of 6 florets leaving an organic OPEN HOLLOW CENTER!
    const floretCount = 6;
    const ringRadius = 0.175 * spread;

    for (let f = 0; f < floretCount; f += 1) {
      const fAngle = (f / floretCount) * Math.PI * 2 + 0.24 + (rng() - 0.5) * 0.1;
      const cosF = Math.cos(fAngle);
      const sinF = Math.sin(fAngle);
      const ox = cosF * ringRadius;
      const oy = (0.04 + (f % 2) * 0.025) * spread;
      const oz = sinF * ringRadius;

      // Distinct olive-green radiating pedicel arching from stem neck out to the open ring
      const pedPts: THREE.Vector3[] = [];
      const pedRadii: number[] = [];
      for (let k = 0; k <= 4; k += 1) {
        const u = k / 4;
        const px = cosF * ringRadius * u;
        const py = -0.04 + u * (oy + 0.04) - Math.sin(u * Math.PI) * 0.02;
        const pz = sinF * ringRadius * u;
        const [wx, wy, wz] = transform(px, py, pz);
        pedPts.push(new THREE.Vector3(wx, wy, wz));
        pedRadii.push((0.026 - u * 0.005) * headScale);
      }
      builder.addTaperedTube(pedPts, pedRadii, 6, (t) => lerpRgb(stemRgb, leafRgb, 0.22 + t * 0.52));

      // Local coordinate frame per floret on the open ring:
      // +X = radially outward from center, +Y = upward, +Z = tangent along crown perimeter
      const floretToWorld = (outR: number, upY: number, tanZ: number): [number, number, number] => {
        const lx = ox + outR * cosF - tanZ * sinF;
        const lz = oz + outR * sinF + tanZ * cosF;
        const ly = oy + upY;
        return transform(lx, ly, lz);
      };

      // 6 sculpted, gracefully recurved wavy crimson ribbon tepals per floret:
      // - Lower tepals arch outward and gracefully DOWNWARD like crimson wings
      // - Lateral & upper tepals curl softly outward & back with crinkled silk margins around the open center
      const tepalSpecs: ReadonlyArray<{
        readonly yaw: number;
        readonly pitch: number;
        readonly drop: number;
        readonly curlBack: number;
        readonly len: number;
        readonly width: number;
      }> = [
        { yaw: -0.42, pitch: -0.18, drop: 0.44, curlBack: 0.26, len: 0.64, width: 0.135 },
        { yaw: 0.44, pitch: -0.14, drop: 0.38, curlBack: 0.24, len: 0.62, width: 0.132 },
        { yaw: -0.85, pitch: 0.18, drop: 0.22, curlBack: 0.3, len: 0.58, width: 0.125 },
        { yaw: 0.85, pitch: 0.22, drop: 0.18, curlBack: 0.28, len: 0.57, width: 0.125 },
        { yaw: -0.26, pitch: 0.62, drop: 0.1, curlBack: 0.34, len: 0.56, width: 0.128 },
        { yaw: 0.28, pitch: 0.72, drop: 0.06, curlBack: 0.32, len: 0.54, width: 0.124 },
      ];

      for (let p = 0; p < tepalSpecs.length; p += 1) {
        const ts = tepalSpecs[p];
        if (!ts) continue;
        const pSeed = rng() * 100 + f * 7.3 + p * 3.1;
        const cosY = Math.cos(ts.yaw);
        const sinY = Math.sin(ts.yaw);
        const pLen = ts.len * spread * (0.94 + rng() * 0.12);
        const pWidth = ts.width * spread;

        builder.addSurfaceGrid(14, 5, (u, sv) => {
          const v = sv * 2 - 1;
          // Graceful tapered ribbon silhouette with ruffled wavy edges
          const widthEnv = Math.pow(Math.sin(Math.pow(Math.max(0.02, u), 0.54) * Math.PI), 0.72);
          const wave = Math.sin(u * Math.PI * 5.8 + pSeed) * 0.032 * spread * u;
          const across = v * pWidth * 0.5 * Math.max(0.07, widthEnv);

          // Smooth outward arch with organic backward recurve near the tip (matching real Lycoris tepals!)
          const along = (0.02 + u * 0.96 - Math.pow(u, 2.35) * ts.curlBack) * pLen;
          const rise =
            (Math.sin(u * Math.PI * 0.78) * (0.16 + ts.pitch * 0.52) +
              u * ts.pitch * 0.34 -
              Math.pow(u, 1.85) * ts.drop) *
            pLen;
          const keel = (1 - Math.abs(v)) * 0.02 * spread * widthEnv;

          const outR = along * cosY - across * sinY * 0.55;
          const tanZ = along * sinY + across * cosY + wave * 0.5;
          const upY = rise + keel + wave * v * 0.95;

          const [wx, wy, wz] = floretToWorld(outR, upY, tanZ);

          // Subtle pale throat touch right at pedicel base -> deep velvet crimson -> luminous scarlet ridge
          const col =
            u < 0.08
              ? lerpRgb(throatPale, deepCrimson, clamp01(u / 0.08))
              : lerpRgb(
                  deepCrimson,
                  lerpRgb(richVelvet, brightEdge, clamp01((1 - Math.abs(v)) * 0.45 + u * 0.55)),
                  clamp01(0.24 + u * 0.76),
                );
          return { x: wx, y: wy, z: wz, r: col[0], g: col[1], b: col[2] };
        });
      }

      // 6 organic sweeping J-curved crimson filaments per floret (36 total!),
      // fanning out in varied graceful arcs around the open hollow center!
      for (let s = 0; s < 6; s += 1) {
        const sSpread = ((s - 2.5) / 2.5) * 0.62 + (rng() - 0.5) * 0.14;
        const cosS = Math.cos(sSpread);
        const sinS = Math.sin(sSpread);
        const heightVar = 0.72 + rng() * 0.48;
        const sReach = (0.62 + (s % 3) * 0.09 + rng() * 0.1) * spread;
        const sLift = (0.46 + ((s + f) % 3) * 0.14) * heightVar * spread;
        const dip = (0.14 + (s % 2) * 0.06 + rng() * 0.04) * spread;

        const pts: THREE.Vector3[] = [];
        const radii: number[] = [];
        const steps = 11;
        for (let k = 0; k <= steps; k += 1) {
          const u = k / steps;
          // Sweep gracefully outward with deep organic elbow dip, then curl high UPWARD & slightly inward!
          const radialDist = sReach * Math.sin(u * Math.PI * 0.65) + sReach * 0.12 * u;
          const upY = -Math.sin(u * Math.PI * 0.78) * dip + Math.pow(u, 2.05) * sLift;
          const outR = radialDist * cosS;
          const tanZ = radialDist * sinS;
          const [wx, wy, wz] = floretToWorld(outR, upY, tanZ);
          pts.push(new THREE.Vector3(wx, wy, wz));
          radii.push(0.013 * (1 - u * 0.34) * headScale);
        }

        builder.addTaperedTube(pts, radii, 5, (t) =>
          lerpRgb(deepCrimson, brightEdge, clamp01(0.2 + t * 0.8)),
        );

        // Slender flat horizontal T-shaped crimson anther bar perched cleanly at the tip!
        const tip = pts[pts.length - 1];
        if (tip) {
          const halfBar = 0.044 * headScale;
          const tx = -sinF * halfBar;
          const tz = cosF * halfBar;
          builder.addTaperedTube(
            [
              new THREE.Vector3(tip.x - tx, tip.y - 0.005 * headScale, tip.z - tz),
              new THREE.Vector3(tip.x, tip.y + 0.006 * headScale, tip.z),
              new THREE.Vector3(tip.x + tx, tip.y - 0.005 * headScale, tip.z + tz),
            ],
            [0.008 * headScale, 0.015 * headScale, 0.008 * headScale],
            5,
            () => antherCol,
            true,
          );
        }
      }
    }
    return;
  }

  // 4. STARGAZER LILY (Videos 4 & 6) — 6 sculpted speckled recurved petals + 6 dark-anther stamens + pistil
  if (form === 'lily') {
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
            length: (0.68 - layer * 0.04) * spread,
            width: (layer === 0 ? 0.36 : 0.31) * spread,
            baseRadius: 0.03,
            baseHeight: 0.04 - layer * 0.02,
            elevation: layer === 0 ? 0.54 : 0.4,
            cupDepth: 0.38,
            archOut: 0.88,
            rollEdge: 0.46,
            notchDepth: 0,
            ruffleAmp: 0.075,
            ruffleFreq: 6,
            widthPower: 0.64,
            keelDepth: 0.08,
            uSteps: 12,
            vSteps: 8,
            layerT: layer * 0.45,
            twist: 0.04,
            speckled: true,
            darkThroat: false,
            whiteMargin: true,
          },
          transform,
          rng,
        );
      }
    }
    addStamenCluster(builder, palette, transform, 6, 0.36 * spread, 0.58 * spread, true, true);
    addCalyxSepals(builder, palette, transform, 3, 0.06, 0.26);
    return;
  }

  // 5. MOON ORCHID (Phalaenopsis) — Sculpted moth orchid bloom with 2 broad lateral wings + speckled magenta-gold lip
  if (form === 'orchid') {
    const oScale = spread * 0.78;
    for (let s = 0; s < 3; s += 1) {
      const angle = (s / 3) * Math.PI * 2 - Math.PI * 0.5;
      addSculptedPetalMesh(
        builder,
        palette,
        {
          angle,
          length: 0.44 * oScale,
          width: 0.28 * oScale,
          baseRadius: 0.02,
          baseHeight: 0.0,
          elevation: 0.16,
          cupDepth: 0.3,
          archOut: 0.2,
          rollEdge: 0.1,
          notchDepth: 0,
          ruffleAmp: 0,
          ruffleFreq: 0,
          widthPower: 0.66,
          keelDepth: 0.04,
          uSteps: 8,
          vSteps: 5,
          layerT: 0.42,
          twist: 0,
          darkThroat: true,
        },
        transform,
        rng,
      );
    }
    for (const angle of [0.12, Math.PI - 0.12]) {
      addSculptedPetalMesh(
        builder,
        palette,
        {
          angle,
          length: 0.52 * oScale,
          width: 0.54 * oScale,
          baseRadius: 0.02,
          baseHeight: 0.04,
          elevation: 0.2,
          cupDepth: 0.26,
          archOut: 0.18,
          rollEdge: 0.14,
          notchDepth: 0,
          ruffleAmp: 0.05,
          ruffleFreq: 4,
          widthPower: 0.54,
          keelDepth: 0,
          uSteps: 9,
          vSteps: 6,
          layerT: 0.88,
          twist: 0.02,
          heartTip: true,
        },
        transform,
        rng,
      );
    }
    // 3-lobed speckled magenta-gold labellum lip (tilted cleanly with bloom!)
    const lipRgb: RgbColor = [0.88, 0.16, 0.46];
    const goldRgb: RgbColor = [1.0, 0.78, 0.16];
    addTransformedEllipsoid(
      builder,
      transform,
      0,
      0.08,
      0.08 * oScale,
      0.11 * oScale,
      0.085 * oScale,
      0.12 * oScale,
      8,
      10,
      (u) => lerpRgb(lipRgb, goldRgb, clamp01(u * 0.58)),
    );
    for (const side of [-1, 1] as const) {
      addTransformedEllipsoid(
        builder,
        transform,
        side * 0.095 * oScale,
        0.09,
        0.09 * oScale,
        0.065 * oScale,
        0.048 * oScale,
        0.055 * oScale,
        6,
        8,
        () => lerpRgb(lipRgb, highlightRgb, 0.25),
      );
    }
    return;
  }

  // 6. VELVET TULIP — Classic smooth egg-cup goblet with incurved silky rim
  if (form === 'goblet') {
    for (let layer = 0; layer < 2; layer += 1) {
      const offset = layer * (Math.PI / 3);
      for (let p = 0; p < 3; p += 1) {
        const angle = offset + (p / 3) * Math.PI * 2;
        addSculptedPetalMesh(
          builder,
          palette,
          {
            angle,
            length: (0.72 + layer * 0.04) * spread,
            width: 0.56 * spread,
            baseRadius: 0.05 + layer * 0.04,
            baseHeight: 0.0,
            elevation: 1.36 - layer * 0.14,
            cupDepth: 1.68,
            archOut: -0.26,
            rollEdge: 0.06,
            notchDepth: 0,
            ruffleAmp: 0,
            ruffleFreq: 0,
            widthPower: 0.6,
            keelDepth: 0.05,
            uSteps: 11,
            vSteps: 7,
            layerT: layer * 0.62,
            twist: 0,
            darkThroat: true,
            heartTip: true,
          },
          transform,
          rng,
        );
      }
    }
    addStamenCluster(builder, palette, transform, 5, 0.12 * spread, 0.34 * spread, false);
    addCalyxSepals(builder, palette, transform, 3, 0.07, 0.22);
    return;
  }

  // 7. SAKURA / CHERRY BLOSSOM — 5 broad heart-notched blush petals + crimson eye + golden stamens
  if (form === 'blossom-branch') {
    for (let p = 0; p < 5; p += 1) {
      const angle = (p / 5) * Math.PI * 2;
      addSculptedPetalMesh(
        builder,
        palette,
        {
          angle,
          length: 0.46 * spread,
          width: 0.36 * spread,
          baseRadius: 0.03,
          baseHeight: 0.02,
          elevation: 0.3,
          cupDepth: 0.34,
          archOut: 0.22,
          rollEdge: 0.06,
          notchDepth: 0.22,
          ruffleAmp: 0,
          ruffleFreq: 0,
          widthPower: 0.66,
          keelDepth: 0,
          uSteps: 9,
          vSteps: 6,
          layerT: 0.78,
          twist: 0.03,
          darkThroat: true,
        },
        transform,
        rng,
      );
    }
    addStamenCluster(builder, palette, transform, 10, 0.18 * spread, 0.22 * spread, false);
    addCalyxSepals(builder, palette, transform, 5, 0.05, 0.16);
    return;
  }

  // 8. PROVENCE LAVENDER — Dense conical tiered aromatic calyx spire
  if (form === 'spike') {
    for (let tier = 0; tier < 4; tier += 1) {
      const tierT = tier / 3;
      const y = tierT * 0.19;
      const r = 0.098 * (1 - tierT * 0.25);
      for (let f = 0; f < 6; f += 1) {
        const a = (f / 6) * Math.PI * 2 + tier * 0.55;
        const [wx, wy, wz] = transform(Math.cos(a) * r, y, Math.sin(a) * r);
        builder.addSphere(
          wx,
          wy,
          wz,
          0.062 * headScale,
          0.078 * headScale,
          0.062 * headScale,
          5,
          6,
          (u) => samplePaletteGradient(palette, clamp01(0.32 + tierT * 0.34 + u * 0.32)),
        );
      }
    }
    return;
  }

  // 9. BABY'S BREATH (Gypsophila paniculata — Video 5 bridal cloud!) — Delicate branching spray with tiny glowing 5-petal starlets
  if (form === 'babys-breath') {
    const pearlCore = lerpRgb(highlightRgb, [1.0, 0.99, 0.95], 0.72);
    const warmCenter: RgbColor = [1.0, 0.9, 0.56];
    const petalCount = 5;
    for (let p = 0; p < petalCount; p += 1) {
      const angle = (p / petalCount) * Math.PI * 2 + rng() * 0.2;
      addSculptedPetalMesh(
        builder,
        palette,
        {
          angle,
          length: 0.24 * spread,
          width: 0.16 * spread,
          baseRadius: 0.015,
          baseHeight: 0.01,
          elevation: 0.35,
          cupDepth: 0.38,
          archOut: 0.24,
          rollEdge: 0.05,
          notchDepth: 0.08,
          ruffleAmp: 0,
          ruffleFreq: 0,
          widthPower: 0.62,
          keelDepth: 0,
          uSteps: 5,
          vSteps: 4,
          layerT: 0.88,
          twist: 0,
          rimGlow: 0.65,
        },
        transform,
        rng,
      );
    }
    builder.addSphere(
      ...transform(0, 0.04, 0),
      0.048 * headScale * spread,
      0.042 * headScale * spread,
      0.048 * headScale * spread,
      5,
      6,
      (u) => lerpRgb(warmCenter, pearlCore, u * 0.5),
    );
    return;
  }

  // 10. BLUE HYDRANGEA (Hydrangea macrophylla) — Mophead spherical dome of 24 clustered 4-petal cupped florets!
  if (form === 'hydrangea') {
    const floretCount = Math.max(18, Math.min(28, spec.headCount + 4));
    const domeR = 0.38 * spread;
    for (let i = 0; i < floretCount; i += 1) {
      // Fibonacci hemisphere dome distribution
      const frac = (i + 0.5) / floretCount;
      const phi = Math.acos(1 - frac * 0.92); // upper hemisphere + slight equator wrap
      const theta = i * GOLDEN_ANGLE;
      const nx = Math.sin(phi) * Math.cos(theta);
      const ny = Math.cos(phi);
      const nz = Math.sin(phi) * Math.sin(theta);

      const fx = nx * domeR;
      const fy = ny * domeR * 0.82 + 0.16 * spread;
      const fz = nz * domeR;

      // Local orthonormal basis oriented outward along (nx, ny, nz)
      const normal = new THREE.Vector3(nx, ny, nz).normalize();
      const ref = Math.abs(normal.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const tangA = new THREE.Vector3().crossVectors(ref, normal).normalize();
      const tangB = new THREE.Vector3().crossVectors(normal, tangA).normalize();

      const fTransform = (lx: number, ly: number, lz: number): [number, number, number] => {
        const px = fx + tangA.x * lx + normal.x * ly + tangB.x * lz;
        const py = fy + tangA.y * lx + normal.y * ly + tangB.y * lz;
        const pz = fz + tangA.z * lx + normal.z * ly + tangB.z * lz;
        return transform(px, py, pz);
      };

      const floretLayerT = clamp01(0.28 + (1 - frac) * 0.45 + (rng() - 0.5) * 0.22);
      const rotOff = rng() * Math.PI * 0.5;
      for (let p = 0; p < 4; p += 1) {
        const pAngle = rotOff + (p / 4) * Math.PI * 2;
        addSculptedPetalMesh(
          builder,
          palette,
          {
            angle: pAngle,
            length: 0.175 * spread,
            width: 0.165 * spread,
            baseRadius: 0.012,
            baseHeight: 0,
            elevation: 0.22,
            cupDepth: 0.42,
            archOut: 0.14,
            rollEdge: 0.06,
            notchDepth: 0,
            ruffleAmp: 0,
            ruffleFreq: 0,
            widthPower: 0.56,
            keelDepth: 0,
            uSteps: 5,
            vSteps: 4,
            layerT: floretLayerT,
            twist: 0,
            darkThroat: true,
            heartTip: true,
          },
          fTransform,
          rng,
        );
      }
      // Bright pearl bead center of each hydrangea floret
      builder.addSphere(
        ...fTransform(0, 0.025, 0),
        0.026 * headScale * spread,
        0.024 * headScale * spread,
        0.026 * headScale * spread,
        4,
        6,
        () => highlightRgb,
      );
    }
    addCalyxSepals(builder, palette, transform, 6, 0.24 * spread, 0.34 * spread);
    return;
  }

  // 11. SACRED LOTUS (Nelumbo nucifera) — 4 ascending tiers of boat-shaped pointed petals + golden seed receptacle!
  if (form === 'lotus') {
    const podJade: RgbColor = [0.62, 0.78, 0.32];
    const podGold: RgbColor = [0.98, 0.84, 0.24];
    addTransformedEllipsoid(
      builder,
      transform,
      0,
      0.14 * spread,
      0,
      0.16 * spread,
      0.11 * spread,
      0.16 * spread,
      8,
      14,
      (u) => lerpRgb(podJade, podGold, clamp01(0.35 + (1 - u) * 0.55)),
    );
    addStamenCluster(builder, palette, transform, 14, 0.22 * spread, 0.28 * spread, false);

    const tierCount = Math.max(3, Math.min(5, layers));
    for (let t = 0; t < tierCount; t += 1) {
      const tierT = t / Math.max(1, tierCount - 1);
      const count = Math.max(6, Math.round(petals * (0.78 + tierT * 0.35)));
      const offset = t * (Math.PI / count);
      for (let p = 0; p < count; p += 1) {
        const angle = offset + (p / count) * Math.PI * 2;
        addSculptedPetalMesh(
          builder,
          palette,
          {
            angle,
            length: (0.42 + tierT * 0.22) * spread,
            width: (0.24 + tierT * 0.05) * spread,
            baseRadius: (0.14 + tierT * 0.08) * spread,
            baseHeight: (0.08 - tierT * 0.07) * spread,
            elevation: 1.24 - tierT * 0.88,
            cupDepth: 1.05 - tierT * 0.25,
            archOut: 0.12 + tierT * 0.22,
            rollEdge: 0.08,
            notchDepth: 0,
            ruffleAmp: 0,
            ruffleFreq: 0,
            widthPower: 0.74,
            keelDepth: 0.07,
            uSteps: 9,
            vSteps: 6,
            layerT: 0.35 + tierT * 0.55,
            twist: 0,
            darkThroat: false,
            rimGlow: 0.58,
          },
          transform,
          rng,
        );
      }
    }
    addCalyxSepals(builder, palette, transform, 6, 0.16 * spread, 0.3 * spread);
    return;
  }

  // 12. SCULPTURAL ROSETTES — Classic Rose, Blush Peony, Crimson Dahlia, Velvet Carnation
  // Continuous Fibonacci golden-angle spiral so silhouettes are lush, plush & rounded (ZERO spiky star edges!)
  const isDahlia = layers >= 8 && petals >= 14;
  const isCarnation = spec.radialHarmonic >= 12 && layers >= 5;
  const isPeony = layers >= 7 && !isDahlia && !isCarnation;

  const totalPetals = isDahlia
    ? Math.min(64, Math.max(44, Math.round(layers * petals * 0.4)))
    : isPeony
      ? Math.min(54, Math.max(40, Math.round(layers * petals * 0.56)))
      : isCarnation
        ? Math.min(48, Math.max(36, Math.round(layers * petals * 0.5)))
        : Math.min(44, Math.max(34, layers * petals));

  const uSteps = totalPetals > 50 ? 6 : 8;
  const vSteps = totalPetals > 50 ? 5 : 6;

  // Velvet spiral bud heart cone — gives rich dark crimson swirl depth at the very center!
  addTransformedEllipsoid(
    builder,
    transform,
    0,
    0.2 * spread,
    0,
    0.105 * spread,
    0.18 * spread,
    0.105 * spread,
    8,
    12,
    (u) => lerpRgb(scaleRgb(shadowRgb, 0.55), coreRgb, clamp01(u * 0.72)),
  );

  for (let i = 0; i < totalPetals; i += 1) {
    const t = totalPetals <= 1 ? 0.5 : i / (totalPetals - 1); // 0 = innermost heart -> 1 = outer velvet guard petals
    const angle = i * GOLDEN_ANGLE + t * spec.spiralTwist * 0.45 + (rng() - 0.5) * 0.04;

    if (isDahlia) {
      // Sculptural geometric dahlia with crisp cupped quill petals
      const whorlR = (0.04 + Math.pow(t, 0.85) * 0.24) * spread;
      const pLen = (0.24 + Math.pow(t, 0.75) * 0.34) * spread;
      const pWidth = pLen * 0.44;
      const elevation = 1.32 - Math.pow(t, 0.92) * 1.08;
      const baseH = (1 - t) * 0.16 * spread;

      addSculptedPetalMesh(
        builder,
        palette,
        {
          angle,
          length: pLen,
          width: pWidth,
          baseRadius: whorlR,
          baseHeight: baseH,
          elevation,
          cupDepth: 1.05,
          archOut: 0.16 + t * 0.18,
          rollEdge: 0.06,
          notchDepth: 0,
          ruffleAmp: 0,
          ruffleFreq: 0,
          widthPower: 0.82,
          keelDepth: 0.08,
          uSteps,
          vSteps,
          layerT: t,
          twist: 0,
          darkThroat: true,
          rimGlow: 0.5,
        },
        transform,
        rng,
      );
      continue;
    }

    // Classic Rose / Blush Peony / Velvet Carnation Fibonacci spiral rosette!
    // Plush rounded globe silhouette: inner petals wrap tightly upright (1.50 rad),
    // outer petals cup softly upward (0.90 rad) with velvety rounded lip curl — ZERO flat spiky corners!
    const whorlR = (0.028 + Math.pow(t, 1.18) * 0.155) * spread;
    const pLen = (isPeony ? 0.25 + Math.pow(t, 0.72) * 0.31 : 0.24 + Math.pow(t, 0.78) * 0.33) * spread;
    const widthRatio = isCarnation ? 0.94 : isPeony ? 1.18 : 1.14;
    const pWidth = pLen * widthRatio * (0.95 + rng() * 0.08);

    const minElev = isPeony ? 0.84 : isCarnation ? 0.74 : 0.9;
    const maxElev = isPeony ? 1.48 : 1.5;
    const elevation = maxElev - Math.pow(t, 0.96) * (maxElev - minElev);
    const baseH = (1 - t) * 0.11 * Math.min(1.2, Math.max(0.55, spec.cupCurvature)) * spread;

    // Deep velvet cupping at center, plush rounded cup on outer guard petals; subtle rolled lip ONLY at top edge
    const cupDepth = (isPeony ? 1.38 : 1.5) - t * 0.36;
    const archOut = 0.04 + Math.pow(t, 1.35) * 0.22;
    const rollEdge = isCarnation ? 0.12 : 0.12 + Math.pow(t, 1.25) * 0.42;

    addSculptedPetalMesh(
      builder,
      palette,
      {
        angle,
        length: pLen * (0.96 + rng() * 0.08),
        width: pWidth,
        baseRadius: whorlR,
        baseHeight: baseH,
        elevation: elevation + (rng() - 0.5) * 0.03,
        cupDepth,
        archOut,
        rollEdge,
        notchDepth: 0,
        ruffleAmp: isCarnation ? 0.24 : isPeony ? 0.09 : 0.02,
        ruffleFreq: isCarnation ? 11 : isPeony ? 7 : 4,
        widthPower: isCarnation ? 0.6 : 0.48,
        keelDepth: 0.012,
        uSteps,
        vSteps,
        layerT: t,
        twist: (isPeony ? 0.18 : 0.28) * (1 - t * 0.35),
        darkThroat: true,
        heartTip: !isCarnation,
        rimGlow: 0.24,
      },
      transform,
      rng,
    );
  }

  addCalyxSepals(builder, palette, transform, 5, 0.11 * spread, 0.32 * spread);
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
    roughness: options.roughness ?? 0.58,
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
  const form = resolveBotanicalForm(spec);

  const group = new THREE.Group();
  const stemGroup = new THREE.Group();
  const headGroup = new THREE.Group();
  group.add(stemGroup);
  group.add(headGroup);

  const stemHeight = spec.stemHeight * scale;
  const stemBottomY = -stemHeight * 0.62;
  const stemTopY = stemHeight * 0.34;

  const stemPoint = (t: number): THREE.Vector3 => {
    const curveX = Math.sin(t * Math.PI) * spec.stemCurvature * 0.42 * scale;
    const curveZ = Math.sin(t * Math.PI * 0.65) * spec.stemCurvature * 0.16 * scale;
    const y = stemBottomY + t * (stemTopY - stemBottomY);
    return new THREE.Vector3(curveX, y, curveZ);
  };

  // Anchor stemGroup at exact ground base (stemBottomY) so stem-growth rises strictly upward from the ground!
  stemGroup.position.set(0, stemBottomY, 0);

  if (stemIncluded) {
    const stemBuilder = new IndexedMeshBuilder();
    const isWoody = form === 'blossom-branch';
    const stemRgb: RgbColor = isWoody ? [0.24, 0.14, 0.1] : hexToRgb(palette.stem);
    const leafRgb: RgbColor = isWoody ? [0.36, 0.22, 0.16] : hexToRgb(palette.leaf);
    const pts: THREE.Vector3[] = [];
    const radii: number[] = [];
    const segs = 14;
    for (let i = 0; i <= segs; i += 1) {
      const t = i / segs;
      const p = stemPoint(t);
      pts.push(new THREE.Vector3(p.x, p.y - stemBottomY, p.z));
      radii.push(((isWoody ? 0.042 : 0.036) - t * 0.009) * scale);
    }
    stemBuilder.addTaperedTube(
      pts,
      radii,
      7,
      (t, theta) => lerpRgb(stemRgb, leafRgb, clamp01(0.18 + t * 0.45 + Math.cos(theta) * 0.12)),
      true,
    );

    if (spec.hasThorns) {
      for (const t of [0.24, 0.44, 0.64, 0.78]) {
        const sp = stemPoint(t);
        const side = t === 0.44 || t === 0.78 ? -1 : 1;
        const thornPts = [
          new THREE.Vector3(sp.x, sp.y - stemBottomY, sp.z),
          new THREE.Vector3(sp.x + side * 0.088 * scale, sp.y - stemBottomY - 0.035 * scale, sp.z),
        ];
        stemBuilder.addTaperedTube(
          thornPts,
          [0.022 * scale, 0.004 * scale],
          5,
          () => lerpRgb(stemRgb, [0.56, 0.14, 0.18], 0.55),
          true,
        );
      }
    }

    for (let pair = 0; pair < spec.leafPairs; pair += 1) {
      const t = 0.22 + (pair / Math.max(1, spec.leafPairs)) * 0.48;
      const rawOrigin = stemPoint(t);
      const origin = new THREE.Vector3(rawOrigin.x, rawOrigin.y - stemBottomY, rawOrigin.z);
      const yaw = pair * 1.15 + 0.28;
      if (form === 'rosette' && spec.leafShape === 'serrated') {
        addCompoundRoseLeaf(stemBuilder, palette, origin, -1, yaw, scale * (0.95 - pair * 0.08));
        addCompoundRoseLeaf(
          stemBuilder,
          palette,
          origin,
          1,
          yaw + 0.32,
          scale * (0.95 - pair * 0.08),
        );
      } else {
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

  // Camera-facing graceful tilt by botanical form so EVERY species shows its unmistakable face!
  const singleTiltX =
    form === 'daisy'
      ? 1.08
      : form === 'lily' || form === 'orchid'
        ? 0.96
        : form === 'spider-lily-open'
          ? 0.18
          : form === 'spider-lily'
            ? 0.58
            : form === 'rosette' || form === 'lotus' || form === 'hydrangea'
              ? 0.82
              : form === 'calla'
                ? 0.68
                : 0.56;

  if (form === 'babys-breath') {
    // True 3D fluffy bridal cloud of 32+ glowing pearl starlets across varied vertical & radial layers (Video 5!)
    const twigBuilder = new IndexedMeshBuilder();
    const stemRgb = hexToRgb(palette.stem);
    const leafRgb = hexToRgb(palette.leaf);
    const starCount = Math.max(24, Math.min(38, spec.headCount + 14));

    for (let i = 0; i < starCount; i += 1) {
      const frac = (i + 0.5) / starCount;
      const phi = Math.acos(1 - frac * 1.18); // lush rounded cloud dome!
      const theta = i * GOLDEN_ANGLE;
      const r = (0.2 + Math.pow(rng(), 0.45) * 0.44) * scale * spec.bloomSpread;
      const tipX = Math.sin(phi) * Math.cos(theta) * r;
      const tipY = (Math.cos(phi) * 0.72 + 0.18) * r;
      const tipZ = Math.sin(phi) * Math.sin(theta) * r;

      const midX = tipX * 0.48;
      const midY = tipY * 0.38 - 0.16 * scale;
      const midZ = tipZ * 0.48;

      twigBuilder.addTaperedTube(
        [
          new THREE.Vector3(0, -0.24 * scale, 0),
          new THREE.Vector3(midX, midY, midZ),
          new THREE.Vector3(tipX, tipY, tipZ),
        ],
        [0.01 * scale, 0.007 * scale, 0.005 * scale],
        4,
        (t) => lerpRgb(stemRgb, leafRgb, t * 0.7),
      );

      const subBuilder = new IndexedMeshBuilder();
      buildHeadGeometry(
        subBuilder,
        spec,
        palette,
        scale * (0.42 + (rng() - 0.5) * 0.12),
        0.65 + (rng() - 0.5) * 0.55,
        Math.cos(theta) * 0.42,
        rng,
      );
      const subMesh = new THREE.Mesh(
        subBuilder.toBufferGeometry(),
        createBotanicalMaterial({ roughness: 0.4 }),
      );
      subMesh.position.set(tipX, tipY, tipZ);
      headGroup.add(subMesh);
    }

    headGroup.add(
      new THREE.Mesh(
        twigBuilder.toBufferGeometry(),
        createBotanicalMaterial({ roughness: 0.72 }),
      ),
    );
  } else if (form === 'hydrangea' || spec.headCount <= 1) {
    // Single focal bloom (or unified hydrangea mophead globe!)
    buildHeadGeometry(
      headBuilder,
      spec,
      palette,
      scale * 1.15,
      singleTiltX,
      -spec.stemCurvature * 0.18,
      rng,
    );
  } else {
    // Multi-bloom stem (Orchid arching spike, Sakura branch, Lavender spire)
    // Place blooms gently in front (+Z) of the branch so the stem never cuts through a flower face!
    for (let h = 0; h < spec.headCount; h += 1) {
      const frac = h / Math.max(1, spec.headCount - 1);
      const stemT = form === 'spike' ? 0.55 + frac * 0.45 : 0.44 + frac * 0.56;
      const bp = stemPoint(stemT).sub(headAnchor);
      const angle = form === 'orchid' ? (h % 2 === 0 ? -0.52 : 0.52) : h * GOLDEN_ANGLE;
      const offsetR =
        form === 'spike'
          ? 0.02 * scale
          : (0.16 + 0.18 * (1 - frac * 0.35)) * scale;
      const frontPush = form === 'spike' ? 0 : 0.13 * scale;
      const subScale =
        form === 'orchid'
          ? scale * (0.74 - frac * 0.1)
          : form === 'blossom-branch'
            ? scale * (0.56 + 0.16 * (1 - frac * 0.35))
            : scale * (0.62 - frac * 0.22);

      const subBuilder = new IndexedMeshBuilder();
      buildHeadGeometry(
        subBuilder,
        spec,
        palette,
        subScale,
        form === 'spike' ? 0.12 : 0.96 + (rng() - 0.5) * 0.14,
        Math.cos(angle) * 0.22,
        rng,
      );
      const subMesh = new THREE.Mesh(
        subBuilder.toBufferGeometry(),
        createBotanicalMaterial({ roughness: 0.52 }),
      );
      subMesh.position.set(
        bp.x + Math.cos(angle) * offsetR,
        bp.y,
        bp.z + Math.sin(angle) * offsetR * 0.45 + frontPush,
      );
      headGroup.add(subMesh);
    }
  }

  if (headBuilder.triangleCount > 0) {
    const headMesh = new THREE.Mesh(
      headBuilder.toBufferGeometry(),
      createBotanicalMaterial({ roughness: 0.54 }),
    );
    headGroup.add(headMesh);
  }

  return {
    group,
    headGroup,
    stemGroup,
    bloomOrder,
    swayPhase: rng() * Math.PI * 2,
    stemBottomY,
    headTargetPos: headAnchor.clone(),
  };
}
