import { DEFAULT_CATALOG_ASSETS, DEFAULT_FLOWERS } from '@digital-flowers/domain';
import { describe, expect, it } from 'vitest';
import {
  createInitialGiftDraft,
  extractSpotifyTrackId,
  resolveGiftSceneInput,
} from '../src/core/scene-resolver';

describe('@digital-flowers/web scene resolver', () => {
  const catalog = {
    flowers: DEFAULT_FLOWERS,
    assets: DEFAULT_CATALOG_ASSETS,
  };

  it('builds a valid initial draft and resolves all catalog references dynamically', () => {
    const draft = createInitialGiftDraft(catalog);
    const resolved = resolveGiftSceneInput(draft, catalog);

    expect(resolved.flowers.length).toBeGreaterThan(0);
    expect(resolved.sceneTemplate.stages.length).toBeGreaterThan(0);
    expect(resolved.visualPalette.mid).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(resolved.glyphSet.characters.length).toBeGreaterThanOrEqual(4);
  });

  it('extracts valid Spotify track IDs and rejects untrusted URLs', () => {
    expect(extractSpotifyTrackId('4uLU6hMCjMI75M1A2tKUQC')).toBe('4uLU6hMCjMI75M1A2tKUQC');
    expect(
      extractSpotifyTrackId('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=abc'),
    ).toBe('4uLU6hMCjMI75M1A2tKUQC');
    expect(
      extractSpotifyTrackId('https://open.spotify.com/intl-pt/track/4uLU6hMCjMI75M1A2tKUQC'),
    ).toBe('4uLU6hMCjMI75M1A2tKUQC');
    expect(extractSpotifyTrackId('spotify:track:4uLU6hMCjMI75M1A2tKUQC')).toBe(
      '4uLU6hMCjMI75M1A2tKUQC',
    );

    expect(extractSpotifyTrackId('https://evil.example/track/4uLU6hMCjMI75M1A2tKUQC')).toBeNull();
    expect(extractSpotifyTrackId('javascript:alert(1)')).toBeNull();
    expect(extractSpotifyTrackId('not-a-track')).toBeNull();
  });
});
