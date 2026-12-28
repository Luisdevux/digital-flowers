import type {
  FlowerSpecies,
  GiftArrangement,
  GiftLetter,
  GiftMusic,
  GiftVisual,
  GlyphSetConfig,
  PaletteConfig,
  RibbonConfig,
  SceneTemplateConfig,
  SealConfig,
  WrapConfig,
} from '@digital-flowers/domain';

export type SceneStage = SceneTemplateConfig['stages'][number];

export interface PointCloudBuffer {
  readonly positions: Float32Array;
  readonly morphOrigins: Float32Array;
  readonly colors: Float32Array;
  readonly glyphIndices: Float32Array;
  readonly sizes: Float32Array;
  readonly alphas: Float32Array;
  readonly phases: Float32Array;
  readonly bloomOrder: Float32Array;
  readonly count: number;
}

export interface ResolvedFlowerSpec {
  readonly species: FlowerSpecies;
  readonly palette: PaletteConfig;
  readonly quantity: number;
  readonly scale: number;
}

export interface GiftSceneInput {
  readonly title: string;
  readonly recipientName?: string;
  readonly sceneTemplate: SceneTemplateConfig;
  readonly flowers: readonly ResolvedFlowerSpec[];
  readonly arrangement: GiftArrangement;
  readonly wrap: WrapConfig;
  readonly ribbon: RibbonConfig;
  readonly tagText?: string;
  readonly letter: GiftLetter;
  readonly seal: SealConfig;
  readonly visual: GiftVisual;
  readonly visualPalette: PaletteConfig;
  readonly glyphSet: GlyphSetConfig;
  readonly music?: GiftMusic | null;
  readonly seed?: number;
}

export interface TimelineSnapshot {
  readonly elapsedSeconds: number;
  readonly totalDurationSeconds: number;
  readonly progress: number;
  readonly stage: SceneStage;
  readonly stageProgress: number;
  readonly sealBreakProgress?: number;
  readonly envelopeOpenProgress: number;
  readonly letterRiseProgress: number;
  readonly letterFadeAlpha?: number;
  readonly activePageIndex: number;
  readonly visiblePageText: string;
  readonly showOpeningLine: boolean;
  readonly showClosingLine: boolean;
  readonly morphProgress: number;
  readonly bloomProgress: number;
  readonly glyphCount: number;
}

export interface MutablePointCloud {
  positions: number[];
  morphOrigins: number[];
  colors: number[];
  glyphIndices: number[];
  sizes: number[];
  alphas: number[];
  phases: number[];
  bloomOrder: number[];
}

export function createMutablePointCloud(): MutablePointCloud {
  return {
    positions: [],
    morphOrigins: [],
    colors: [],
    glyphIndices: [],
    sizes: [],
    alphas: [],
    phases: [],
    bloomOrder: [],
  };
}

export function pushPoint(
  target: MutablePointCloud,
  x: number,
  y: number,
  z: number,
  r: number,
  g: number,
  b: number,
  glyphIndex: number,
  size: number,
  alpha: number,
  phase: number,
  bloomOrder: number,
  ox = x,
  oy = y,
  oz = z,
): void {
  target.positions.push(x, y, z);
  target.morphOrigins.push(ox, oy, oz);
  target.colors.push(r, g, b);
  target.glyphIndices.push(glyphIndex);
  target.sizes.push(size);
  target.alphas.push(alpha);
  target.phases.push(phase);
  target.bloomOrder.push(bloomOrder);
}

export function finalizePointCloud(source: MutablePointCloud): PointCloudBuffer {
  const count = source.glyphIndices.length;
  return {
    positions: new Float32Array(source.positions),
    morphOrigins: new Float32Array(source.morphOrigins),
    colors: new Float32Array(source.colors),
    glyphIndices: new Float32Array(source.glyphIndices),
    sizes: new Float32Array(source.sizes),
    alphas: new Float32Array(source.alphas),
    phases: new Float32Array(source.phases),
    bloomOrder: new Float32Array(source.bloomOrder),
    count,
  };
}
