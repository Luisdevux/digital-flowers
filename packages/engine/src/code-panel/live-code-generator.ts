import type { GiftSceneInput, TimelineSnapshot } from '../core/types.js';

export interface LiveCodeView {
  readonly fileName: string;
  readonly statusLine: string;
  readonly lines: readonly string[];
  readonly activeLineIndex: number;
  readonly scrollOffset: number;
}

function sanitizeFileSlug(title: string): string {
  const cleaned = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 28) : 'bouquet';
}

export function generateLiveCodeView(
  input: GiftSceneInput,
  snapshot: TimelineSnapshot,
): LiveCodeView {
  const fileName = `${sanitizeFileSlug(input.title)}.ts`;
  const palette = input.visualPalette;
  const lines: string[] = [
    `// digital-flowers · scene: ${input.title}`,
    `const recipient = ${JSON.stringify(input.recipientName ?? 'for you')};`,
    `const renderMode = ${JSON.stringify(input.visual.renderMode)};`,
    `const palette = {`,
    `  shadow: ${JSON.stringify(palette.shadow)},`,
    `  core: ${JSON.stringify(palette.core)},`,
    `  mid: ${JSON.stringify(palette.mid)},`,
    `  highlight: ${JSON.stringify(palette.highlight)},`,
    `};`,
    `const arrangement = ${JSON.stringify(input.arrangement)};`,
    `const flowers = [`,
  ];

  for (const item of input.flowers) {
    lines.push(
      `  { species: ${JSON.stringify(item.species.slug)}, qty: ${item.quantity}, layers: ${item.species.geometrySpec.petalLayers} },`,
    );
  }
  lines.push(`];`);
  lines.push(`const wrap = ${JSON.stringify(input.wrap.style)};`);
  lines.push(`const ribbon = ${JSON.stringify(input.ribbon.style)};`);

  if (input.tagText !== undefined && input.tagText.length > 0) {
    lines.push(`const tag = ${JSON.stringify(input.tagText)};`);
  }

  lines.push(`function bloom(t: number, stage: string) {`);
  lines.push(`  const morph = ${snapshot.morphProgress.toFixed(3)};`);
  lines.push(`  const open = ${snapshot.bloomProgress.toFixed(3)};`);
  lines.push(`  return { stage, morph, open, glyphs: ${snapshot.glyphCount} };`);
  lines.push(`}`);

  if (input.letter.openingLine !== undefined && input.letter.openingLine.length > 0) {
    lines.push(`const opening = ${JSON.stringify(input.letter.openingLine)};`);
  }
  if (input.letter.closingLine !== undefined && input.letter.closingLine.length > 0) {
    lines.push(`const closing = ${JSON.stringify(input.letter.closingLine)};`);
  }
  if (input.music !== null && input.music !== undefined) {
    lines.push(`// soundtrack: ${input.music.title} — ${input.music.artist}`);
  }
  lines.push(
    `renderFrame({ t: ${snapshot.elapsedSeconds.toFixed(2)}, stage: ${JSON.stringify(snapshot.stage)} });`,
  );

  const activeLineIndex = Math.min(
    lines.length - 1,
    Math.floor(snapshot.progress * lines.length),
  );
  const visibleWindow = 7;
  const scrollOffset = Math.max(0, Math.min(lines.length - visibleWindow, activeLineIndex - 3));

  return {
    fileName,
    statusLine: `${snapshot.stage} · glyphs ${snapshot.glyphCount.toLocaleString('en-US')}`,
    lines,
    activeLineIndex,
    scrollOffset,
  };
}
