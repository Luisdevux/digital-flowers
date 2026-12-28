import type { GlyphSetConfig } from '@digital-flowers/domain';
import * as THREE from 'three';

export interface GlyphAtlas {
  readonly texture: THREE.CanvasTexture;
  readonly glyphCount: number;
  readonly cols: number;
  readonly rows: number;
}

function buildCharacterList(glyphSet: GlyphSetConfig, customGlyphText?: string): string[] {
  const baseChars = Array.from(glyphSet.characters).filter((ch) => ch !== '\n' && ch !== '\r');
  if (customGlyphText !== undefined && customGlyphText.trim().length > 0) {
    const uniqueCustom = Array.from(new Set(Array.from(customGlyphText.trim())));
    // Blend custom characters in the mid-to-high density band while keeping blank/low tones
    const prefix = baseChars.slice(0, Math.min(4, baseChars.length));
    const suffix = baseChars.slice(-Math.min(3, baseChars.length));
    return [...prefix, ...uniqueCustom, ...suffix];
  }
  return baseChars.length >= 2 ? baseChars : ['.', '*'];
}

export function createGlyphAtlasTexture(
  glyphSet: GlyphSetConfig,
  customGlyphText?: string,
): GlyphAtlas {
  const chars = buildCharacterList(glyphSet, customGlyphText);
  const glyphCount = chars.length;
  const cols = Math.ceil(Math.sqrt(glyphCount));
  const rows = Math.ceil(glyphCount / cols);
  // 96px oversampled padded cells + trilinear mipmaps prevent salt-and-pepper aliasing ("farinha") on small mobile screens!
  const cellSize = 96;

  const canvas = document.createElement('canvas');
  canvas.width = cols * cellSize;
  canvas.height = rows * cellSize;
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    throw new Error('Could not initialize 2D context for glyph atlas');
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(cellSize * 0.68)}px "${glyphSet.fontFamily}", ui-monospace, monospace`;

  for (let i = 0; i < glyphCount; i += 1) {
    const ch = chars[i] ?? '*';
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = col * cellSize + cellSize * 0.5;
    const cy = row * cellSize + cellSize * 0.52;
    ctx.fillText(ch, cx, cy);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;

  return { texture, glyphCount, cols, rows };
}
