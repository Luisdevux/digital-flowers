import { describe, expect, it } from 'vitest';
import {
  assertSafeMongoInput,
  CatalogAssetSchema,
  CreateGiftInputSchema,
  DEFAULT_CATALOG_ASSETS,
  DEFAULT_FLOWERS,
  FlowerSpeciesSchema,
  GiftMusicSchema,
  hasUnsafeMongoKey,
  spotifyTrackIdSchema,
} from '../src/index.js';

describe('@digital-flowers/domain', () => {
  describe('NoSQL injection guard', () => {
    it('accepts clean nested objects and arrays', () => {
      const payload = {
        title: 'Para meu amor',
        bouquet: {
          items: [{ flowerSlug: 'classic-rose', quantity: 7 }],
        },
      };
      expect(hasUnsafeMongoKey(payload)).toBe(false);
      expect(() => {
        assertSafeMongoInput(payload);
      }).not.toThrow();
    });

    it('rejects MongoDB operator keys recursively', () => {
      expect(hasUnsafeMongoKey({ email: { $ne: null } })).toBe(true);
      expect(hasUnsafeMongoKey({ nested: [{ $where: '1 == 1' }] })).toBe(true);
      expect(hasUnsafeMongoKey({ 'user.role': 'admin' })).toBe(true);
      expect(hasUnsafeMongoKey({ 'bad\0key': 'x' })).toBe(true);
      expect(hasUnsafeMongoKey({ 'kind[$ne]': 'palette' })).toBe(true);
    });

    it('rejects prototype pollution keys', () => {
      const parsed = JSON.parse('{"__proto__":{"isAdmin":true}}') as unknown;
      expect(hasUnsafeMongoKey(parsed)).toBe(true);
      expect(hasUnsafeMongoKey({ constructor: { prototype: {} } })).toBe(true);
    });
  });

  describe('Spotify ID validation', () => {
    it('accepts valid 22-character alphanumeric track IDs', () => {
      expect(spotifyTrackIdSchema.safeParse('4uLU6hMCjMI75M1A2tKUQC').success).toBe(true);
    });

    it('rejects URLs, scripts, and wrong lengths', () => {
      expect(spotifyTrackIdSchema.safeParse('https://open.spotify.com/track/123').success).toBe(
        false,
      );
      expect(spotifyTrackIdSchema.safeParse('short').success).toBe(false);
      expect(spotifyTrackIdSchema.safeParse('4uLU6hMCjMI75M1A2tKUQ!').success).toBe(false);
    });

    it('validates optional Spotify startAtSeconds bounds', () => {
      const base = {
        provider: 'spotify' as const,
        trackId: '4uLU6hMCjMI75M1A2tKUQC',
        title: 'Track',
        artist: 'Artist',
      };
      expect(GiftMusicSchema.safeParse({ ...base, startAtSeconds: 0 }).success).toBe(true);
      expect(GiftMusicSchema.safeParse({ ...base, startAtSeconds: 95 }).success).toBe(true);
      expect(GiftMusicSchema.safeParse({ ...base, startAtSeconds: 3600 }).success).toBe(true);
      expect(GiftMusicSchema.safeParse({ ...base, startAtSeconds: -1 }).success).toBe(false);
      expect(GiftMusicSchema.safeParse({ ...base, startAtSeconds: 3601 }).success).toBe(false);
      expect(GiftMusicSchema.safeParse({ ...base, startAtSeconds: 12.5 }).success).toBe(false);
    });
  });

  describe('Default catalog dataset', () => {
    it('validates all 12 parametric flower species with unique slugs', () => {
      expect(DEFAULT_FLOWERS).toHaveLength(12);
      const slugs = new Set<string>();
      for (const flower of DEFAULT_FLOWERS) {
        const result = FlowerSpeciesSchema.safeParse(flower);
        expect(result.success, `Failed flower ${flower.slug}`).toBe(true);
        expect(slugs.has(flower.slug)).toBe(false);
        slugs.add(flower.slug);
      }
    });

    it('validates all default catalog assets with unique (kind, slug) keys', () => {
      const keys = new Set<string>();
      for (const asset of DEFAULT_CATALOG_ASSETS) {
        const result = CatalogAssetSchema.safeParse(asset);
        expect(result.success, `Failed asset ${asset.kind}:${asset.slug}`).toBe(true);
        const key = `${asset.kind}:${asset.slug}`;
        expect(keys.has(key)).toBe(false);
        keys.add(key);
      }
    });
  });

  describe('Gift input validation', () => {
    it('rejects unexpected extra fields due to strict schema', () => {
      const result = CreateGiftInputSchema.safeParse({
        title: 'Buquê Especial',
        sceneTemplateSlug: 'bouquet-with-letter',
        bouquet: {
          items: [{ flowerSlug: 'classic-rose', quantity: 5, paletteSlug: 'velvet-crimson' }],
          arrangement: 'spiral-classic',
          wrapSlug: 'translucent-veil',
          ribbonSlug: 'cream-satin',
          tagText: 'Para você',
        },
        letter: {
          envelopeColor: '#2a2226',
          sealSlug: 'wax-heart',
          pages: ['Você ilumina meus dias.'],
          typewriterSpeedMs: 45,
        },
        visual: {
          renderMode: 'ascii-3d',
          glyphSetSlug: 'classic-ascii',
          paletteSlug: 'velvet-crimson',
          showLiveCode: true,
          aspectPreset: '9:16',
          particleIntensity: 1,
        },
        accessControl: { mode: 'link_only' },
        ownerId: 'attacker-injected-id',
      });
      expect(result.success).toBe(false);
    });
  });
});
