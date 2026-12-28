import { GiftMusicSchema, type GiftMusic } from '@digital-flowers/domain';
import type { AppEnv } from '../config/env.js';
import { AppError, NotFoundError } from './errors.js';

const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_SEARCH_URL = 'https://api.spotify.com/v1/search';
const SPOTIFY_TRACK_URL = 'https://api.spotify.com/v1/tracks';
const SPOTIFY_EMBED_URL = 'https://open.spotify.com/embed/track';
const SPOTIFY_OEMBED_URL = 'https://open.spotify.com/oembed';
const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';
const DEEZER_SEARCH_URL = 'https://api.deezer.com/search';
const REQUEST_TIMEOUT_MS = 5000;
const PREVIEW_TIMEOUT_MS = 2800;
const TOKEN_SAFETY_BUFFER_MS = 60_000;
const PREVIEW_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_PREVIEW_CACHE = 300;

const VARIANT_MODIFIER_KEYWORDS: readonly string[] = [
  'sped up',
  'speed up',
  'slowed',
  'reverb',
  'remix',
  'nightcore',
  'karaoke',
  'instrumental',
  'cover',
  'tribute',
  'lullaby',
  'piano version',
  'music box',
  'acoustic',
  'live',
  '8d',
  'lo-fi',
  'lofi',
  'mashup',
  'medley',
  'bootleg',
  'parody',
  'ringtone',
  'orchestral',
  'symphonic',
  '8-bit',
  '8bit',
];

interface CachedToken {
  readonly accessToken: string;
  readonly expiresAtMs: number;
}

interface CachedPreview {
  readonly url: string | null;
  readonly durationSeconds?: number;
  readonly expiresAtMs: number;
}

interface SpotifyTokenResponse {
  access_token?: unknown;
  expires_in?: unknown;
}

interface SpotifyTrackImage {
  url?: unknown;
}

interface SpotifyArtist {
  name?: unknown;
}

interface SpotifyTrackItem {
  id?: unknown;
  name?: unknown;
  duration_ms?: unknown;
  preview_url?: unknown;
  artists?: unknown;
  album?: {
    images?: unknown;
  };
}

interface SpotifySearchResponse {
  tracks?: {
    items?: unknown;
  };
}

interface SpotifyOEmbedResponse {
  title?: unknown;
  thumbnail_url?: unknown;
}

interface ITunesResultItem {
  trackName?: unknown;
  artistName?: unknown;
  previewUrl?: unknown;
  trackTimeMillis?: unknown;
}

interface ITunesSearchResponse {
  results?: unknown;
}

interface DeezerResultItem {
  title?: unknown;
  preview?: unknown;
  duration?: unknown;
  artist?: {
    name?: unknown;
  };
}

interface DeezerSearchResponse {
  data?: unknown;
}

function isAllowedAudioPreviewUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 1024) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'audio-ssl.itunes.apple.com' ||
      host.endsWith('.mzstatic.com') ||
      host === 'p.scdn.co' ||
      host.endsWith('.dzcdn.net')
    );
  } catch {
    return false;
  }
}

function normalizeMatchText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeRawForVariants(text: string): string {
  return ` ${text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

function hasUnrequestedVariant(
  candidateTitle: string,
  candidateArtist: string,
  targetTitle: string,
  targetArtist: string,
): boolean {
  const candRaw = normalizeRawForVariants(`${candidateTitle} ${candidateArtist}`);
  const targetRaw = normalizeRawForVariants(`${targetTitle} ${targetArtist}`);
  for (const kw of VARIANT_MODIFIER_KEYWORDS) {
    const token = ` ${kw} `;
    if (candRaw.includes(token) && !targetRaw.includes(token)) {
      return true;
    }
  }
  return false;
}

function scoreStrictMatch(
  candidateTitle: string,
  candidateArtist: string,
  targetTitle: string,
  targetArtist: string,
  candidateDurationSec?: number,
  targetDurationSec?: number,
): number {
  // Never accept sped-up, slowed, remix, karaoke, cover, instrumental, live or acoustic variants unless requested!
  if (hasUnrequestedVariant(candidateTitle, candidateArtist, targetTitle, targetArtist)) {
    return -100;
  }

  // Cross-check track duration when known so remixes, edits and wrong versions are rejected!
  if (
    targetDurationSec !== undefined &&
    targetDurationSec > 15 &&
    candidateDurationSec !== undefined &&
    candidateDurationSec > 15
  ) {
    const tolerance = Math.max(10, Math.round(targetDurationSec * 0.08));
    if (Math.abs(candidateDurationSec - targetDurationSec) > tolerance) {
      return -100;
    }
  }

  const cTitle = normalizeMatchText(candidateTitle);
  const cArtist = normalizeMatchText(candidateArtist);
  const tTitle = normalizeMatchText(targetTitle);
  const targetArtists = targetArtist
    .split(',')
    .map((part) => normalizeMatchText(part))
    .filter((part) => part.length > 0 && part !== 'spotify' && part !== 'unknown artist');

  if (cTitle.length === 0 || tTitle.length === 0 || targetArtists.length === 0) {
    return -100;
  }

  let titleScore = 0;
  if (cTitle === tTitle) {
    titleScore = 6;
  } else {
    const cWords = cTitle.split(' ');
    const tWords = tTitle.split(' ');
    const allTargetInCandidate = tWords.every((w) => cWords.includes(w));
    const extraWords = Math.abs(cWords.length - tWords.length);
    if (allTargetInCandidate && extraWords <= 1 && tTitle.length >= 4) {
      titleScore = 4;
    }
  }

  let artistScore = 0;
  for (const tArt of targetArtists) {
    if (cArtist === tArt) {
      artistScore = Math.max(artistScore, 6);
    } else if (
      (cArtist.includes(tArt) || tArt.includes(cArtist)) &&
      Math.min(cArtist.length, tArt.length) >= 3
    ) {
      artistScore = Math.max(artistScore, 4);
    }
  }

  // STRICT IDENTITY REQUIREMENT: BOTH title AND artist MUST match (never attach another artist's song!)
  if (titleScore < 4 || artistScore < 4) {
    return -100;
  }

  return titleScore + artistScore;
}

export class SpotifyService {
  private cachedToken: CachedToken | null = null;
  private readonly previewCache = new Map<string, CachedPreview>();

  constructor(
    private readonly env: AppEnv,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    const id = this.env.SPOTIFY_CLIENT_ID;
    const secret = this.env.SPOTIFY_CLIENT_SECRET;
    return (
      typeof id === 'string' && id.length > 0 && typeof secret === 'string' && secret.length > 0
    );
  }

  async searchTracks(query: string, limit: number): Promise<GiftMusic[]> {
    if (!this.isConfigured()) {
      throw new AppError(
        503,
        'SPOTIFY_NOT_CONFIGURED',
        'Spotify integration is not configured on the server.',
      );
    }

    const token = await this.getAccessToken();
    const url = new URL(SPOTIFY_SEARCH_URL);
    url.searchParams.set('type', 'track');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(limit));

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(502, 'SPOTIFY_UPSTREAM_ERROR', 'Failed to contact Spotify API.');
    }

    if (!response.ok) {
      throw new AppError(502, 'SPOTIFY_UPSTREAM_ERROR', 'Spotify search request failed.');
    }

    const body = (await response.json()) as SpotifySearchResponse;
    const rawItems = Array.isArray(body.tracks?.items) ? body.tracks.items : [];
    const mappedItems: GiftMusic[] = [];

    for (const raw of rawItems) {
      const mapped = this.mapTrack(raw as SpotifyTrackItem);
      if (mapped !== null) {
        mappedItems.push(mapped);
      }
    }

    // Enrich missing previewUrl in parallel using Apple iTunes / Deezer verified chorus previews
    const enriched = await Promise.all(
      mappedItems.map(async (track) => this.enrichMusicPreview(track)),
    );

    return enriched;
  }

  async getTrackById(trackId: string): Promise<GiftMusic> {
    if (this.isConfigured()) {
      const token = await this.getAccessToken();
      let response: Response;
      try {
        response = await this.fetchImpl(`${SPOTIFY_TRACK_URL}/${encodeURIComponent(trackId)}`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new AppError(502, 'SPOTIFY_UPSTREAM_ERROR', 'Failed to contact Spotify API.');
      }

      if (response.status === 404) {
        throw new NotFoundError('Faixa não encontrada no Spotify.');
      }
      if (!response.ok) {
        throw new AppError(502, 'SPOTIFY_UPSTREAM_ERROR', 'Spotify track lookup failed.');
      }

      const item = (await response.json()) as SpotifyTrackItem;
      const mapped = this.mapTrack(item);
      if (mapped === null) {
        throw new AppError(502, 'SPOTIFY_UPSTREAM_ERROR', 'Invalid track payload from Spotify.');
      }
      return this.enrichMusicPreview(mapped);
    }

    // Fallback without Spotify API keys: use Spotify public oEmbed + iTunes chorus preview
    const oembedUrl = new URL(SPOTIFY_OEMBED_URL);
    oembedUrl.searchParams.set('url', `https://open.spotify.com/track/${trackId}`);

    let response: Response;
    try {
      response = await this.fetchImpl(oembedUrl.toString(), {
        method: 'GET',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(502, 'SPOTIFY_UPSTREAM_ERROR', 'Failed to fetch track info from Spotify.');
    }

    if (!response.ok) {
      throw new NotFoundError('Faixa não encontrada no Spotify.');
    }

    const oembed = (await response.json()) as SpotifyOEmbedResponse;
    const rawTitle =
      typeof oembed.title === 'string' && oembed.title.trim().length > 0
        ? oembed.title.trim()
        : 'Trilha Spotify';
    const albumArtUrl =
      typeof oembed.thumbnail_url === 'string' && oembed.thumbnail_url.startsWith('https://')
        ? oembed.thumbnail_url
        : undefined;

    const base = GiftMusicSchema.parse({
      provider: 'spotify',
      trackId,
      title: rawTitle.slice(0, 160),
      artist: 'Spotify',
      ...(albumArtUrl !== undefined ? { albumArtUrl } : {}),
    });

    return this.enrichMusicPreview(base);
  }

  /**
   * Resolves a strictly verified original audio preview URL for guaranteed same-document autoplay:
   * 1) Exact Spotify `preview_url` from track payload
   * 2) Exact Spotify official embed `p.scdn.co` preview for that exact `trackId` (100% same recording!)
   * 3) Strictly identity-verified (title + artist + no remix/sped-up/cover + duration match) iTunes/Deezer preview
   * Never attaches a mismatched or modified version; falls back cleanly to Spotify Embed if unverified.
   */
  async enrichMusicPreview(music: GiftMusic): Promise<GiftMusic> {
    if (music.useOfficialEmbedOnly === true) {
      const { previewUrl: _ignored, ...rest } = music;
      return rest;
    }

    // Already verified official Spotify CDN audio for this exact trackId
    if (
      music.previewUrl !== undefined &&
      music.previewUrl.startsWith('https://p.scdn.co/') &&
      isAllowedAudioPreviewUrl(music.previewUrl)
    ) {
      return music;
    }

    // Prefer exact official Spotify embed preview for this trackId (100% same recording, even upgrading older saved gifts!)
    const embedPreview = await this.fetchSpotifyEmbedPreviewUrl(music.trackId);
    if (embedPreview !== null) {
      const next = { ...music, previewUrl: embedPreview };
      const parsed = GiftMusicSchema.safeParse(next);
      return parsed.success ? parsed.data : music;
    }

    if (music.previewUrl !== undefined && isAllowedAudioPreviewUrl(music.previewUrl)) {
      return music;
    }

    const resolved = await this.resolveAudioPreview(
      music.title,
      music.artist,
      music.durationSeconds,
    );
    if (resolved.url === null) {
      return music;
    }

    const next = {
      ...music,
      previewUrl: resolved.url,
      ...(music.durationSeconds === undefined && resolved.durationSeconds !== undefined
        ? { durationSeconds: resolved.durationSeconds }
        : {}),
    };
    const parsed = GiftMusicSchema.safeParse(next);
    return parsed.success ? parsed.data : music;
  }

  private async fetchSpotifyEmbedPreviewUrl(trackId: string): Promise<string | null> {
    const cacheKey = `embed::${trackId}`;
    const cached = this.previewCache.get(cacheKey);
    if (cached !== undefined && Date.now() < cached.expiresAtMs) {
      return cached.url;
    }

    let foundUrl: string | null = null;
    try {
      const res = await this.fetchImpl(`${SPOTIFY_EMBED_URL}/${encodeURIComponent(trackId)}`, {
        method: 'GET',
        signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
      });
      if (res.ok) {
        const html = await res.text();
        // Match official Spotify CDN preview URL embedded for this exact trackId
        const match = /"audioPreview"\s*:\s*\{\s*"url"\s*:\s*"(https:\/\/p\.scdn\.co\/mp3-preview\/[^"\\]+)"/.exec(
          html,
        );
        const candidate = match?.[1];
        if (candidate !== undefined && isAllowedAudioPreviewUrl(candidate)) {
          foundUrl = candidate;
        }
      }
    } catch {
      // Fall through to strict iTunes/Deezer lookup
    }

    if (this.previewCache.size >= MAX_PREVIEW_CACHE) {
      const oldestKey = this.previewCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.previewCache.delete(oldestKey);
      }
    }
    this.previewCache.set(cacheKey, {
      url: foundUrl,
      expiresAtMs: Date.now() + PREVIEW_CACHE_TTL_MS,
    });
    return foundUrl;
  }

  async resolveAudioPreview(
    title: string,
    artist: string,
    targetDurationSeconds?: number,
  ): Promise<{ readonly url: string | null; readonly durationSeconds?: number }> {
    const primaryArtist =
      artist !== 'Spotify' && artist !== 'Unknown Artist' ? (artist.split(',')[0]?.trim() ?? '') : '';
    // Never guess from title alone without knowing the exact artist (prevents wrong-song substitutions!)
    if (primaryArtist.length === 0) {
      return { url: null };
    }

    const cacheKey = `${normalizeMatchText(title)}::${normalizeMatchText(artist)}::${targetDurationSeconds ?? 0}`;
    const cached = this.previewCache.get(cacheKey);
    if (cached !== undefined && Date.now() < cached.expiresAtMs) {
      return {
        url: cached.url,
        ...(cached.durationSeconds !== undefined
          ? { durationSeconds: cached.durationSeconds }
          : {}),
      };
    }

    const searchTerm = `${title} ${primaryArtist}`;
    let result: { url: string | null; durationSeconds?: number } = { url: null };

    // 1. Apple iTunes Search API (strictly identity-verified original track only!)
    try {
      const itunesUrl = new URL(ITUNES_SEARCH_URL);
      itunesUrl.searchParams.set('term', searchTerm);
      itunesUrl.searchParams.set('entity', 'song');
      itunesUrl.searchParams.set('limit', '8');
      const res = await this.fetchImpl(itunesUrl.toString(), {
        method: 'GET',
        signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
      });
      if (res.ok) {
        const data = (await res.json()) as ITunesSearchResponse;
        const list = Array.isArray(data.results) ? (data.results as ITunesResultItem[]) : [];
        let bestUrl: string | null = null;
        let bestDuration: number | undefined;
        let bestScore = -1;

        for (const item of list) {
          if (!isAllowedAudioPreviewUrl(item.previewUrl)) continue;
          const itemTitle = typeof item.trackName === 'string' ? item.trackName : '';
          const itemArtist = typeof item.artistName === 'string' ? item.artistName : '';
          const itemDuration =
            typeof item.trackTimeMillis === 'number' && item.trackTimeMillis > 1000
              ? Math.min(3600, Math.max(1, Math.round(item.trackTimeMillis / 1000)))
              : undefined;
          const score = scoreStrictMatch(
            itemTitle,
            itemArtist,
            title,
            artist,
            itemDuration,
            targetDurationSeconds,
          );
          if (score > bestScore) {
            bestScore = score;
            bestUrl = item.previewUrl;
            bestDuration = itemDuration;
          }
        }
        if (bestUrl !== null && bestScore >= 8) {
          result = {
            url: bestUrl,
            ...(bestDuration !== undefined ? { durationSeconds: bestDuration } : {}),
          };
        }
      }
    } catch {
      // Fall through to Deezer
    }

    // 2. Fallback: Deezer public search preview MP3 (same strict identity & duration verification!)
    if (result.url === null) {
      try {
        const deezerUrl = new URL(DEEZER_SEARCH_URL);
        deezerUrl.searchParams.set('q', `artist:"${primaryArtist}" track:"${title}"`);
        deezerUrl.searchParams.set('limit', '8');
        const res = await this.fetchImpl(deezerUrl.toString(), {
          method: 'GET',
          signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
        });
        if (res.ok) {
          const data = (await res.json()) as DeezerSearchResponse;
          const list = Array.isArray(data.data) ? (data.data as DeezerResultItem[]) : [];
          let bestUrl: string | null = null;
          let bestDuration: number | undefined;
          let bestScore = -1;

          for (const item of list) {
            if (!isAllowedAudioPreviewUrl(item.preview)) continue;
            const itemTitle = typeof item.title === 'string' ? item.title : '';
            const itemArtist = typeof item.artist?.name === 'string' ? item.artist.name : '';
            const itemDuration =
              typeof item.duration === 'number' && item.duration >= 1
                ? Math.min(3600, Math.max(1, Math.round(item.duration)))
                : undefined;
            const score = scoreStrictMatch(
              itemTitle,
              itemArtist,
              title,
              artist,
              itemDuration,
              targetDurationSeconds,
            );
            if (score > bestScore) {
              bestScore = score;
              bestUrl = item.preview;
              bestDuration = itemDuration;
            }
          }
          if (bestUrl !== null && bestScore >= 8) {
            result = {
              url: bestUrl,
              ...(bestDuration !== undefined ? { durationSeconds: bestDuration } : {}),
            };
          }
        }
      } catch {
        // Ignore preview provider outage
      }
    }

    if (this.previewCache.size >= MAX_PREVIEW_CACHE) {
      const oldestKey = this.previewCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.previewCache.delete(oldestKey);
      }
    }
    this.previewCache.set(cacheKey, {
      url: result.url,
      ...(result.durationSeconds !== undefined ? { durationSeconds: result.durationSeconds } : {}),
      expiresAtMs: Date.now() + PREVIEW_CACHE_TTL_MS,
    });

    return result;
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken !== null && Date.now() < this.cachedToken.expiresAtMs) {
      return this.cachedToken.accessToken;
    }

    const clientId = this.env.SPOTIFY_CLIENT_ID ?? '';
    const clientSecret = this.env.SPOTIFY_CLIENT_SECRET ?? '';
    const credentials = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');

    let response: Response;
    try {
      response = await this.fetchImpl(SPOTIFY_TOKEN_URL, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(502, 'SPOTIFY_AUTH_ERROR', 'Failed to authenticate with Spotify.');
    }

    if (!response.ok) {
      throw new AppError(502, 'SPOTIFY_AUTH_ERROR', 'Spotify authentication rejected.');
    }

    const data = (await response.json()) as SpotifyTokenResponse;
    if (typeof data.access_token !== 'string' || typeof data.expires_in !== 'number') {
      throw new AppError(502, 'SPOTIFY_AUTH_ERROR', 'Invalid Spotify token response.');
    }

    const ttlMs = Math.max(10_000, data.expires_in * 1000 - TOKEN_SAFETY_BUFFER_MS);
    this.cachedToken = {
      accessToken: data.access_token,
      expiresAtMs: Date.now() + ttlMs,
    };

    return this.cachedToken.accessToken;
  }

  private mapTrack(item: SpotifyTrackItem): GiftMusic | null {
    if (typeof item.id !== 'string' || typeof item.name !== 'string') {
      return null;
    }

    const artistNames: string[] = [];
    if (Array.isArray(item.artists)) {
      for (const rawArtist of item.artists) {
        const artist = rawArtist as SpotifyArtist;
        if (typeof artist.name === 'string' && artist.name.trim().length > 0) {
          artistNames.push(artist.name.trim());
        }
      }
    }

    let albumArtUrl: string | undefined;
    if (Array.isArray(item.album?.images)) {
      const firstImage = item.album.images[0] as SpotifyTrackImage | undefined;
      if (typeof firstImage?.url === 'string' && firstImage.url.startsWith('https://')) {
        albumArtUrl = firstImage.url;
      }
    }

    const durationSeconds =
      typeof item.duration_ms === 'number' && item.duration_ms > 1000
        ? Math.min(3600, Math.max(1, Math.round(item.duration_ms / 1000)))
        : undefined;

    const previewUrl = isAllowedAudioPreviewUrl(item.preview_url) ? item.preview_url : undefined;

    const candidate = {
      provider: 'spotify' as const,
      trackId: item.id,
      title: item.name.slice(0, 160),
      artist: (artistNames.length > 0 ? artistNames.join(', ') : 'Unknown Artist').slice(0, 160),
      ...(albumArtUrl !== undefined ? { albumArtUrl } : {}),
      ...(previewUrl !== undefined ? { previewUrl } : {}),
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    };

    const parsed = GiftMusicSchema.safeParse(candidate);
    return parsed.success ? parsed.data : null;
  }
}
