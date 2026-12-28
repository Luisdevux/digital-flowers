import type {
  GiftBloomStyle,
  GiftButterflyMode,
  GiftCameraChoreography,
  GiftIntroStyle,
  GiftLetter,
  GiftVisual,
  SceneTemplateConfig,
} from '@digital-flowers/domain';
import { clamp01, easeInOutCubic, easeOutCubic } from '../core/random.js';
import type { SceneStage, TimelineSnapshot } from '../core/types.js';

export interface EffectiveSceneConfig {
  readonly stages: readonly SceneStage[];
  readonly defaultDurationSeconds: number;
  readonly supportsBouquet: boolean;
  readonly supportsLetter: boolean;
  readonly introStyle: GiftIntroStyle;
  readonly bloomStyle: GiftBloomStyle;
  readonly butterflyMode: GiftButterflyMode;
  readonly cameraChoreography: GiftCameraChoreography;
  readonly stemGrowthReveal: boolean;
  readonly wrapEnabled: boolean;
  readonly fallingPetals: boolean;
  readonly fireflies: boolean;
  readonly starfield: boolean;
  readonly heartConstellation: boolean;
  readonly breezeSwirl: boolean;
  readonly animationSpeed: number;
}

/**
 * Merges a SceneTemplateConfig with optional per-gift composable animation overrides.
 */
export function resolveEffectiveSceneConfig(
  sceneTemplate: SceneTemplateConfig,
  visual?: GiftVisual,
): EffectiveSceneConfig {
  const anim = visual?.animations;
  const introStyle: GiftIntroStyle =
    anim?.introStyle ??
    sceneTemplate.introStyle ??
    (sceneTemplate.supportsLetter
      ? 'envelope-letter'
      : sceneTemplate.stemGrowthReveal === true
        ? 'stem-growth'
        : 'none');

  let stages: readonly SceneStage[] = sceneTemplate.stages;
  let supportsLetter = sceneTemplate.supportsLetter;
  let stemGrowthReveal = sceneTemplate.stemGrowthReveal === true;

  if (anim?.introStyle !== undefined) {
    if (introStyle === 'envelope-letter') {
      stages = ['sealed', 'opening', 'reading', 'morphing', 'blooming', 'bloomed'];
      supportsLetter = true;
      stemGrowthReveal = false;
    } else if (introStyle === 'vortex-materialize') {
      stages = ['morphing', 'blooming', 'bloomed'];
      supportsLetter = false;
      stemGrowthReveal = false;
    } else if (introStyle === 'stem-growth') {
      stages = ['blooming', 'bloomed'];
      supportsLetter = false;
      stemGrowthReveal = true;
    } else {
      stages = ['blooming', 'bloomed'];
      supportsLetter = false;
      stemGrowthReveal = false;
    }
  }

  return {
    stages,
    defaultDurationSeconds: sceneTemplate.defaultDurationSeconds,
    supportsBouquet: sceneTemplate.supportsBouquet,
    supportsLetter,
    introStyle,
    bloomStyle: anim?.bloomStyle ?? sceneTemplate.bloomStyle ?? 'sequential',
    butterflyMode: anim?.butterflyMode ?? sceneTemplate.butterflyMode ?? 'none',
    cameraChoreography:
      anim?.cameraChoreography ?? sceneTemplate.cameraChoreography ?? 'gentle-sway',
    stemGrowthReveal,
    wrapEnabled: anim?.wrapEnabled ?? sceneTemplate.wrapEnabled ?? true,
    fallingPetals: anim?.fallingPetals ?? sceneTemplate.fallingPetals ?? false,
    fireflies: anim?.fireflies ?? sceneTemplate.fireflies ?? false,
    starfield: anim?.starfield ?? sceneTemplate.starfield ?? false,
    heartConstellation: anim?.heartConstellation ?? sceneTemplate.heartConstellation ?? false,
    breezeSwirl: anim?.breezeSwirl ?? sceneTemplate.breezeSwirl ?? false,
    animationSpeed: anim?.animationSpeed ?? 1.0,
  };
}

export interface StageInterval {
  readonly stage: SceneStage;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly durationSeconds: number;
}

export interface TimelineSchedule {
  readonly totalDurationSeconds: number;
  readonly intervals: readonly StageInterval[];
}

export function computeTimelineSchedule(
  sceneTemplate: SceneTemplateConfig,
  letter: GiftLetter,
  visual?: GiftVisual,
): TimelineSchedule {
  const effective = resolveEffectiveSceneConfig(sceneTemplate, visual);
  const stages = effective.stages;
  const totalChars = letter.pages.reduce((sum, page) => sum + page.length, 0);
  const minReadingSeconds = Math.max(
    4.0,
    (totalChars * letter.typewriterSpeedMs) / 1000 + letter.pages.length * 1.4,
  );

  const weights: Record<SceneStage, number> = {
    sealed: 2.2,
    opening: 2.0,
    reading: minReadingSeconds,
    morphing: 2.4,
    blooming: 5.5,
    bloomed: 4.5,
  };

  const rawTotal = stages.reduce((sum, stage) => sum + weights[stage], 0);
  const targetTotal = Math.max(effective.defaultDurationSeconds, rawTotal * 0.9);
  const scaleFactor = rawTotal > 0 ? targetTotal / rawTotal : 1;

  const intervals: StageInterval[] = [];
  let cursor = 0;
  for (const stage of stages) {
    const duration = Math.max(0.8, weights[stage] * scaleFactor);
    intervals.push({
      stage,
      startSeconds: cursor,
      endSeconds: cursor + duration,
      durationSeconds: duration,
    });
    cursor += duration;
  }

  return {
    totalDurationSeconds: cursor,
    intervals,
  };
}

export interface EvaluateTimelineOptions {
  readonly elapsedSeconds: number;
  readonly sceneTemplate: SceneTemplateConfig;
  readonly letter: GiftLetter;
  readonly glyphCount: number;
  readonly visual?: GiftVisual;
  readonly waitForSealInteraction?: boolean;
  readonly sealOpenedAtSeconds?: number | null;
}

export function evaluateTimeline(options: EvaluateTimelineOptions): TimelineSnapshot {
  const schedule = computeTimelineSchedule(
    options.sceneTemplate,
    options.letter,
    options.visual,
  );
  const firstStage = schedule.intervals[0]?.stage ?? 'bloomed';
  const lastInterval = schedule.intervals[schedule.intervals.length - 1];

  let effectiveElapsed = Math.max(0, options.elapsedSeconds);
  const hasSealedStage = schedule.intervals.some((item) => item.stage === 'sealed');

  if (options.waitForSealInteraction === true && hasSealedStage) {
    if (options.sealOpenedAtSeconds === null || options.sealOpenedAtSeconds === undefined) {
      const sealedInterval = schedule.intervals.find((item) => item.stage === 'sealed');
      const holdPoint = sealedInterval
        ? Math.min(sealedInterval.durationSeconds * 0.65, effectiveElapsed)
        : 0;
      return {
        elapsedSeconds: effectiveElapsed,
        totalDurationSeconds: schedule.totalDurationSeconds,
        progress:
          schedule.totalDurationSeconds > 0 ? clamp01(holdPoint / schedule.totalDurationSeconds) : 0,
        stage: 'sealed',
        stageProgress: sealedInterval ? clamp01(holdPoint / sealedInterval.durationSeconds) : 0,
        envelopeOpenProgress: 0,
        letterRiseProgress: 0,
        activePageIndex: 0,
        visiblePageText: '',
        showOpeningLine: true,
        showClosingLine: false,
        morphProgress: 0,
        bloomProgress: 0,
        glyphCount: options.glyphCount,
      };
    }
    const sealedEnd = schedule.intervals.find((item) => item.stage === 'sealed')?.endSeconds ?? 0;
    effectiveElapsed = sealedEnd + Math.max(0, effectiveElapsed - options.sealOpenedAtSeconds);
  }

  const clampedElapsed = Math.min(effectiveElapsed, schedule.totalDurationSeconds);
  const activeInterval =
    schedule.intervals.find(
      (item) => clampedElapsed >= item.startSeconds && clampedElapsed < item.endSeconds,
    ) ??
    lastInterval ?? {
      stage: firstStage,
      startSeconds: 0,
      endSeconds: schedule.totalDurationSeconds,
      durationSeconds: Math.max(1, schedule.totalDurationSeconds),
    };

  const stageProgress = clamp01(
    (clampedElapsed - activeInterval.startSeconds) / Math.max(0.001, activeInterval.durationSeconds),
  );

  const stageIndex = schedule.intervals.findIndex((item) => item.stage === activeInterval.stage);
  const indexOf = (stage: SceneStage): number =>
    schedule.intervals.findIndex((item) => item.stage === stage);

  const openingIdx = indexOf('opening');
  const readingIdx = indexOf('reading');
  const morphIdx = indexOf('morphing');
  const bloomIdx = indexOf('blooming');
  const bloomedIdx = indexOf('bloomed');

  let envelopeOpenProgress = 0;
  if (openingIdx !== -1) {
    if (stageIndex > openingIdx) {
      envelopeOpenProgress = 1;
    } else if (stageIndex === openingIdx) {
      envelopeOpenProgress = easeInOutCubic(stageProgress);
    }
  }

  let letterRiseProgress = 0;
  if (readingIdx !== -1) {
    if (stageIndex === readingIdx) {
      letterRiseProgress = easeOutCubic(clamp01(stageProgress / 0.22));
    } else if (stageIndex > readingIdx) {
      letterRiseProgress = 1;
    }
  }

  let activePageIndex = 0;
  let visiblePageText = '';
  const pages = options.letter.pages;
  if (pages.length > 0 && readingIdx !== -1 && stageIndex >= readingIdx) {
    if (stageIndex > readingIdx) {
      activePageIndex = pages.length - 1;
      visiblePageText = pages[activePageIndex] ?? '';
    } else {
      const pageCount = pages.length;
      const typingWindow = Math.max(
        0.01,
        clampedElapsed - (schedule.intervals[readingIdx]?.startSeconds ?? 0),
      );
      const readingDuration = Math.max(0.01, schedule.intervals[readingIdx]?.durationSeconds ?? 1);
      const perPageDuration = readingDuration / pageCount;
      activePageIndex = Math.min(pageCount - 1, Math.floor(typingWindow / perPageDuration));
      const pageText = pages[activePageIndex] ?? '';
      const pageLocalProgress = clamp01(
        (typingWindow - activePageIndex * perPageDuration) / (perPageDuration * 0.78),
      );
      const visibleChars = Math.round(pageText.length * pageLocalProgress);
      visiblePageText = pageText.slice(0, visibleChars);
    }
  }

  let morphProgress = 1;
  if (morphIdx !== -1) {
    if (stageIndex < morphIdx) {
      morphProgress = 0;
    } else if (stageIndex === morphIdx) {
      morphProgress = easeInOutCubic(stageProgress);
    }
  }

  let bloomProgress = 1;
  if (bloomIdx !== -1) {
    if (stageIndex < bloomIdx) {
      bloomProgress = 0;
    } else if (stageIndex === bloomIdx) {
      bloomProgress = easeOutCubic(stageProgress);
    } else if (bloomedIdx !== -1 && stageIndex >= bloomedIdx) {
      bloomProgress = 1;
    }
  }

  const showOpeningLine =
    (options.letter.openingLine ?? '').length > 0 &&
    (activeInterval.stage === 'sealed' ||
      activeInterval.stage === 'opening' ||
      (activeInterval.stage === 'blooming' && stageProgress < 0.65));

  const showClosingLine =
    (options.letter.closingLine ?? '').length > 0 &&
    (activeInterval.stage === 'bloomed' ||
      (activeInterval.stage === 'blooming' && stageProgress >= 0.7));

  return {
    elapsedSeconds: effectiveElapsed,
    totalDurationSeconds: schedule.totalDurationSeconds,
    progress:
      schedule.totalDurationSeconds > 0
        ? clamp01(clampedElapsed / schedule.totalDurationSeconds)
        : 1,
    stage: activeInterval.stage,
    stageProgress,
    envelopeOpenProgress,
    letterRiseProgress,
    activePageIndex,
    visiblePageText,
    showOpeningLine,
    showClosingLine,
    morphProgress,
    bloomProgress,
    glyphCount: options.glyphCount,
  };
}
