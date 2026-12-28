import { generateLiveCodeView } from '../code-panel/live-code-generator.js';
import { clamp01 } from '../core/random.js';
import type { GiftSceneInput, TimelineSnapshot } from '../core/types.js';

export interface OverlayRenderOptions {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly input: GiftSceneInput;
  readonly snapshot: TimelineSnapshot;
  readonly tagScreenPos: readonly [number, number] | null;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0] ?? '';
    for (let i = 1; i < words.length; i += 1) {
      const word = words[i] ?? '';
      const candidate = `${current} ${word}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    lines.push(current);
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function renderSceneOverlay(options: OverlayRenderOptions): void {
  const { ctx, width, height, input, snapshot, tagScreenPos } = options;
  const minSide = Math.min(width, height);
  const textColor = input.visualPalette.text;
  const accentColor = input.visualPalette.highlight;

  ctx.save();

  // Top opening / closing caption
  const captionText = snapshot.showClosingLine
    ? input.letter.closingLine
    : snapshot.showOpeningLine
      ? input.letter.openingLine
      : undefined;

  if (captionText !== undefined && captionText.length > 0) {
    const fadeIn =
      snapshot.stage === 'bloomed'
        ? 1
        : snapshot.showClosingLine
          ? clamp01((snapshot.stageProgress - 0.7) / 0.25)
          : snapshot.stage === 'sealed'
            ? 0.92
            : 1 - clamp01((snapshot.stageProgress - 0.35) / 0.3);

    const fontSize = Math.max(13, Math.round(minSide * 0.036));
    ctx.globalAlpha = fadeIn;
    ctx.fillStyle = textColor;
    ctx.font = `400 ${fontSize}px "${input.glyphSet.fontFamily}", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = input.visualPalette.aura;
    ctx.shadowBlur = 12;
    const captionY = Math.max(64, height * 0.105);
    ctx.fillText(captionText, width * 0.5, captionY, width * 0.86);
    ctx.shadowBlur = 0;
  }

  // Hanging gift tag anchored to ribbon only on wrapped bouquets
  const tagText = input.tagText;
  const wrapActive =
    (input.visual.animations?.wrapEnabled ?? input.sceneTemplate.wrapEnabled ?? true) &&
    input.sceneTemplate.supportsBouquet;
  const showTag =
    wrapActive &&
    input.ribbon.hasTag &&
    tagText !== undefined &&
    tagText.length > 0 &&
    tagScreenPos !== null &&
    (snapshot.stage === 'blooming' || snapshot.stage === 'bloomed') &&
    snapshot.bloomProgress > 0.25;

  if (showTag) {
    const [tx, ty] = tagScreenPos;
    const tagAlpha = clamp01((snapshot.bloomProgress - 0.25) / 0.35);
    const fontSize = Math.max(10, Math.round(minSide * 0.024));
    ctx.save();
    ctx.globalAlpha = tagAlpha;
    ctx.translate(tx, ty);
    ctx.rotate(0.18);
    ctx.font = `500 ${fontSize}px "${input.glyphSet.fontFamily}", ui-monospace, monospace`;
    const padX = fontSize * 0.9;
    const tagW = Math.max(fontSize * 4.5, ctx.measureText(tagText).width + padX * 2);
    const tagH = fontSize * 2.1;
    drawRoundedRect(ctx, 0, -tagH * 0.5, tagW, tagH, 4);
    ctx.fillStyle = 'rgba(20, 14, 18, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(245, 236, 232, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Small tag eyelet
    ctx.beginPath();
    ctx.arc(fontSize * 0.55, 0, fontSize * 0.18, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(245, 236, 232, 0.7)';
    ctx.stroke();

    ctx.fillStyle = '#f8f0f2';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, fontSize * 1.05, 0);
    ctx.restore();
  }

  // Cream letter card sliding up during reading stage
  if (snapshot.stage === 'reading' && snapshot.letterRiseProgress > 0.02) {
    const cardW =
      width < 480 ? width * 0.88 : Math.min(width * 0.76, minSide * 0.78);
    const cardH = Math.min(height * 0.42, Math.max(180, minSide * 0.52));
    const cardX = (width - cardW) * 0.5;
    const targetY = input.visual.showLiveCode ? height * 0.22 : height * 0.27;
    const cardY = targetY + (1 - snapshot.letterRiseProgress) * height * 0.14;

    ctx.save();
    ctx.globalAlpha = clamp01(snapshot.letterRiseProgress * 1.2);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 24;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 8);
    ctx.fillStyle = '#f4ede1';
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = '#d8cbb7';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const padding = cardW * 0.08;
    const fontSize = Math.max(14, Math.round(minSide * 0.038));
    ctx.font = `400 ${fontSize}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = '#2c2224';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    const showCursor = Math.floor(snapshot.elapsedSeconds * 2.4) % 2 === 0;
    const displayText = snapshot.visiblePageText + (showCursor ? '|' : '');
    const wrapped = wrapText(ctx, displayText, cardW - padding * 2);
    const lineHeight = fontSize * 1.48;
    const maxLines = Math.max(1, Math.floor((cardH - padding * 2.4) / lineHeight));

    for (let i = 0; i < Math.min(wrapped.length, maxLines); i += 1) {
      ctx.fillText(wrapped[i] ?? '', cardX + padding, cardY + padding + i * lineHeight);
    }

    // Signature on last page once fully typed
    const isLastPage = snapshot.activePageIndex >= input.letter.pages.length - 1;
    if (
      isLastPage &&
      input.letter.signature !== undefined &&
      input.letter.signature.length > 0 &&
      snapshot.stageProgress > 0.72
    ) {
      ctx.textAlign = 'right';
      ctx.font = `italic ${Math.round(fontSize * 0.92)}px Georgia, "Times New Roman", serif`;
      ctx.fillStyle = '#6e4c54';
      ctx.fillText(
        `— ${input.letter.signature}`,
        cardX + cardW - padding,
        cardY + cardH - padding * 0.95,
      );
    }
    ctx.restore();
  }

  // Optional bottom "Live Code" terminal panel
  if (input.visual.showLiveCode) {
    const codeView = generateLiveCodeView(input, snapshot);
    const panelH = Math.min(180, Math.max(96, height * 0.21));
    const panelY = height - panelH;
    const padX = Math.max(14, width * 0.05);

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(6, 5, 8, 0.88)';
    ctx.fillRect(0, panelY, width, panelH);

    // Top divider
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, panelY);
    ctx.lineTo(width, panelY);
    ctx.stroke();

    const headerFont = Math.max(10, Math.round(minSide * 0.02));
    ctx.font = `500 ${headerFont}px "${input.glyphSet.fontFamily}", ui-monospace, monospace`;
    ctx.textBaseline = 'middle';

    const statusText =
      width < 440
        ? `● ${snapshot.stage}`
        : `● running · ${codeView.statusLine}`;
    const statusWidth = ctx.measureText(statusText).width;
    const maxFileWidth = Math.max(60, width - padX * 2 - statusWidth - 14);

    let fileLabel = `ts  ${codeView.fileName}`;
    if (ctx.measureText(fileLabel).width > maxFileWidth) {
      while (fileLabel.length > 6 && ctx.measureText(`${fileLabel}…`).width > maxFileWidth) {
        fileLabel = fileLabel.slice(0, -1);
      }
      fileLabel = `${fileLabel}…`;
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(240, 232, 236, 0.78)';
    ctx.fillText(fileLabel, padX, panelY + headerFont * 1.15, maxFileWidth);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#4ad48f';
    ctx.fillText(statusText, width - padX, panelY + headerFont * 1.15);

    const codeFont = Math.max(9, Math.round(minSide * 0.019));
    ctx.font = `400 ${codeFont}px "${input.glyphSet.fontFamily}", ui-monospace, monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const startY = panelY + headerFont * 2.1;
    const lineH = codeFont * 1.48;
    const maxCodeLines = Math.max(3, Math.floor((panelH - headerFont * 2.5) / lineH));

    for (let i = 0; i < maxCodeLines; i += 1) {
      const lineIdx = codeView.scrollOffset + i;
      if (lineIdx >= codeView.lines.length) break;
      const lineText = codeView.lines[lineIdx] ?? '';
      const y = startY + i * lineH;
      const isActive = lineIdx === codeView.activeLineIndex;

      if (isActive) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
        ctx.fillRect(padX * 0.6, y - 1, width - padX * 1.2, lineH);
      }

      ctx.fillStyle = 'rgba(180, 170, 176, 0.4)';
      ctx.fillText(String(lineIdx + 1).padStart(2, ' '), padX, y);

      const trimmed = lineText.trimStart();
      if (trimmed.startsWith('//')) {
        ctx.fillStyle = 'rgba(150, 145, 160, 0.72)';
      } else if (isActive) {
        ctx.fillStyle = accentColor;
      } else {
        ctx.fillStyle = 'rgba(235, 224, 230, 0.85)';
      }
      ctx.fillText(lineText, padX + codeFont * 2.4, y, width - padX * 2 - codeFont * 2.4);
    }
    ctx.restore();
  }

  ctx.restore();
}
