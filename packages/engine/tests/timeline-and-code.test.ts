import type { CatalogAsset } from '@digital-flowers/domain';
import { DEFAULT_CATALOG_ASSETS, DEFAULT_FLOWERS } from '@digital-flowers/domain';
import { describe, expect, it } from 'vitest';
import {
  computeTimelineSchedule,
  evaluateTimeline,
  generateLiveCodeView,
  type GiftSceneInput,
} from '../src/index.js';

function getAsset<K extends CatalogAsset['kind']>(
  kind: K,
  slug: string,
): Extract<CatalogAsset, { kind: K }> {
  const found = DEFAULT_CATALOG_ASSETS.find(
    (asset): asset is Extract<CatalogAsset, { kind: K }> =>
      asset.kind === kind && asset.slug === slug,
  );
  if (!found) {
    throw new Error(`Missing default asset ${kind}:${slug}`);
  }
  return found;
}

function requireItem<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`Missing test fixture: ${label}`);
  }
  return value;
}

function makeSceneInput(overrides: Partial<GiftSceneInput> = {}): GiftSceneInput {
  const rose = requireItem(DEFAULT_FLOWERS.find((f) => f.slug === 'classic-rose'), 'classic-rose');
  const tulip = requireItem(DEFAULT_FLOWERS.find((f) => f.slug === 'velvet-tulip'), 'velvet-tulip');
  const palette = getAsset('palette', 'velvet-crimson').config;

  return {
    title: 'Buquê de Lua Cheia',
    recipientName: 'Camila',
    sceneTemplate: getAsset('scene_template', 'bouquet-with-letter').config,
    flowers: [
      { species: rose, palette, quantity: 5, scale: 1 },
      { species: tulip, palette, quantity: 3, scale: 0.9 },
    ],
    arrangement: 'spiral-classic',
    wrap: getAsset('wrap', 'translucent-veil').config,
    ribbon: getAsset('ribbon', 'cream-satin').config,
    tagText: 'para você',
    letter: {
      envelopeColor: '#251d20',
      sealSlug: 'wax-heart',
      openingLine: 'Flores reais murcham.',
      pages: ['Primeira página cheia de carinho.', 'Segunda página com promessas doces.'],
      closingLine: 'Para sempre.',
      signature: 'Luís',
      typewriterSpeedMs: 40,
    },
    seal: getAsset('seal', 'wax-heart').config,
    visual: {
      renderMode: 'ascii-3d',
      glyphSetSlug: 'matrix-petal',
      paletteSlug: 'velvet-crimson',
      showLiveCode: true,
      aspectPreset: '9:16',
      particleIntensity: 1,
    },
    visualPalette: palette,
    glyphSet: getAsset('glyph_set', 'matrix-petal').config,
    music: {
      provider: 'spotify',
      trackId: '4uLU6hMCjMI75M1A2tKUQC',
      title: 'Nossa Canção',
      artist: 'Banda Exemplo',
    },
    ...overrides,
  };
}

describe('Timeline engine and live code panel', () => {
  it('progresses cleanly across all 3 default scene templates', () => {
    const templates = [
      'letter-to-flower',
      'bouquet-showcase',
      'bouquet-with-letter',
    ] as const;

    for (const slug of templates) {
      const tpl = getAsset('scene_template', slug).config;
      const input = makeSceneInput({ sceneTemplate: tpl });
      const schedule = computeTimelineSchedule(tpl, input.letter);
      expect(schedule.totalDurationSeconds).toBeGreaterThan(0);

      const start = evaluateTimeline({
        elapsedSeconds: 0,
        sceneTemplate: tpl,
        letter: input.letter,
        glyphCount: 2400,
      });
      const end = evaluateTimeline({
        elapsedSeconds: schedule.totalDurationSeconds + 10,
        sceneTemplate: tpl,
        letter: input.letter,
        glyphCount: 2400,
      });

      expect(start.stage).toBe(tpl.stages[0]);
      expect(end.stage).toBe(tpl.stages[tpl.stages.length - 1]);
      expect(end.bloomProgress).toBe(1);
      expect(end.progress).toBe(1);
    }
  });

  it('holds sealed stage when waitForSealInteraction is true until opened', () => {
    const input = makeSceneInput();
    const locked = evaluateTimeline({
      elapsedSeconds: 100,
      sceneTemplate: input.sceneTemplate,
      letter: input.letter,
      glyphCount: 1500,
      waitForSealInteraction: true,
      sealOpenedAtSeconds: null,
    });
    expect(locked.stage).toBe('sealed');
    expect(locked.envelopeOpenProgress).toBe(0);
    expect(locked.bloomProgress).toBe(0);

    const opened = evaluateTimeline({
      elapsedSeconds: 101.2,
      sceneTemplate: input.sceneTemplate,
      letter: input.letter,
      glyphCount: 1500,
      waitForSealInteraction: true,
      sealOpenedAtSeconds: 100,
    });
    expect(opened.stage).toBe('opening');
    expect(opened.envelopeOpenProgress).toBeGreaterThan(0);
  });

  it('reveals multi-page letter text progressively with typewriter effect', () => {
    const input = makeSceneInput();
    const schedule = computeTimelineSchedule(input.sceneTemplate, input.letter);
    const reading = requireItem(
      schedule.intervals.find((i) => i.stage === 'reading'),
      'reading interval',
    );

    const early = evaluateTimeline({
      elapsedSeconds: reading.startSeconds + reading.durationSeconds * 0.12,
      sceneTemplate: input.sceneTemplate,
      letter: input.letter,
      glyphCount: 1500,
    });
    const late = evaluateTimeline({
      elapsedSeconds: reading.startSeconds + reading.durationSeconds * 0.85,
      sceneTemplate: input.sceneTemplate,
      letter: input.letter,
      glyphCount: 1500,
    });

    expect(early.stage).toBe('reading');
    expect(early.activePageIndex).toBe(0);
    expect(early.visiblePageText.length).toBeGreaterThan(0);
    const firstPage = requireItem(input.letter.pages[0], 'pages[0]');
    expect(early.visiblePageText.length).toBeLessThan(firstPage.length);
    expect(late.activePageIndex).toBe(1);
    expect(late.visiblePageText.length).toBeGreaterThan(0);
  });

  it('generates dynamic live code reflecting gift configuration with zero hardcode', () => {
    const inputA = makeSceneInput();
    const snapA = evaluateTimeline({
      elapsedSeconds: 12,
      sceneTemplate: inputA.sceneTemplate,
      letter: inputA.letter,
      glyphCount: 4200,
    });
    const codeA = generateLiveCodeView(inputA, snapA).lines.join('\n');

    expect(codeA).toContain('Camila');
    expect(codeA).toContain('classic-rose');
    expect(codeA).toContain('velvet-tulip');
    expect(codeA).toContain('#c41645');
    expect(codeA).toContain('Nossa Canção');

    const sunflower = requireItem(
      DEFAULT_FLOWERS.find((f) => f.slug === 'golden-sunflower'),
      'golden-sunflower',
    );
    const goldPalette = getAsset('palette', 'sunlit-gold').config;
    const inputB = makeSceneInput({
      recipientName: 'Sofia',
      flowers: [{ species: sunflower, palette: goldPalette, quantity: 9, scale: 1 }],
      visualPalette: goldPalette,
    });
    const codeB = generateLiveCodeView(inputB, snapA).lines.join('\n');

    expect(codeB).toContain('Sofia');
    expect(codeB).toContain('golden-sunflower');
    expect(codeB).toContain('#e09a1e');
    expect(codeB).not.toContain('Camila');
    expect(codeB).not.toContain('classic-rose');
  });
});
