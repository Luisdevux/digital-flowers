import { GiftMusicSchema, type GiftMusic } from '@digital-flowers/domain';
import type { AppEnv } from '../config/env.js';
import { AppError, NotFoundError } from './errors.js';

const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_SEARCH_URL = 'https://api.spotify.com/v1/search';
const SPOTIFY_TRACK_URL = 'https://api.spotify.com/v1/tracks';
const SPOTIFY_OEMBED_URL = 'https://open.spotify.com/oembed';
const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';
const DEEZER_SEARCH_URL = 'https://api.deezer.com/search';
const REQUEST_TIMEOUT_MS = 5000;
const PREVIEW_TIMEOUT_MS = 2800;
const TOKEN_SAFETY_BUFFER_MS = 60_000;
const PREVIEW_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_PREVIEW_CACHE = 300;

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

function scoreMatch(
  candidateTitle: string,
  candidateArtist: string,
  targetTitle: string,
  targetArtist: string,
): number {
  const cTitle = normalizeMatchText(candidateTitle);
  const cArtist = normalizeMatchText(candidateArtist);
  const tTitle = normalizeMatchText(targetTitle);
  const tArtist = normalizeMatchText(targetArtist);
  let score = 0;

  if (cTitle === tTitle) score += 6;
  else if (cTitle.includes(tTitle) || tTitle.includes(cTitle)) score += 3;

  const primaryArtist = tArtist.split(',')[0]?.trim() ?? tArtist;
  if (primaryArtist.length > 0) {
    if (cArtist === primaryArtist) score += 5;
    else if (cArtist.includes(primaryArtist) || primaryArtist.includes(cArtist)) score += 3;
  }
  return score;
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
   * Resolves a verified 30s chorus preview clip URL for guaranteed same-document HTML5 audio autoplay.
   * Never throws: returns the original GiftMusic untouched if external preview providers fail.
   */
  async enrichMusicPreview(music: GiftMusic): Promise<GiftMusic> {
    if (music.previewUrl !== undefined && isAllowedAudioPreviewUrl(music.previewUrl)) {
      return music;
    }

    const resolved = await this.resolveAudioPreview(music.title, music.artist);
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

  async resolveAudioPreview(
    title: string,
    artist: string,
  ): Promise<{ readonly url: string | null; readonly durationSeconds?: number }> {
    const cacheKey = `${normalizeMatchText(title)}::${normalizeMatchText(artist)}`;
    const cached = this.previewCache.get(cacheKey);
    if (cached !== undefined && Date.now() < cached.expiresAtMs) {
      return {
        url: cached.url,
        ...(cached.durationSeconds !== undefined
          ? { durationSeconds: cached.durationSeconds }
          : {}),
      };
    }

    const primaryArtist =
      artist !== 'Spotify' && artist !== 'Unknown Artist' ? (artist.split(',')[0]?.trim() ?? '') : '';
    const searchTerm = primaryArtist.length > 0 ? `${title} ${primaryArtist}` : title;

    let result: { url: string | null; durationSeconds?: number } = { url: null };

    // 1. Apple iTunes Search API (reliable 30s high-quality AAC/M4A chorus highlight clips, zero API key)
    try {
      const itunesUrl = new URL(ITUNES_SEARCH_URL);
      itunesUrl.searchParams.set('term', searchTerm);
      itunesUrl.searchParams.set('entity', 'song');
      itunesUrl.searchParams.set('limit', '5');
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
          const score = scoreMatch(itemTitle, itemArtist, title, artist);
          if (score > bestScore) {
            bestScore = score;
            bestUrl = item.previewUrl;
            if (typeof item.trackTimeMillis === 'number' && item.trackTimeMillis > 1000) {
              bestDuration = Math.min(3600, Math.max(1, Math.round(item.trackTimeMillis / 1000)));
            }
          }
        }
        if (bestUrl !== null && bestScore >= 2) {
          result = {
            url: bestUrl,
            ...(bestDuration !== undefined ? { durationSeconds: bestDuration } : {}),
          };
        }
      }
    } catch {
      // Fall through to Deezer
    }

    // 2. Fallback: Deezer public search preview MP3
    if (result.url === null) {
      try {
        const deezerUrl = new URL(DEEZER_SEARCH_URL);
        deezerUrl.searchParams.set('q', searchTerm);
        deezerUrl.searchParams.set('limit', '5');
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
            const score = scoreMatch(itemTitle, itemArtist, title, artist);
            if (score > bestScore) {
              bestScore = score;
              bestUrl = item.preview;
              if (typeof item.duration === 'number' && item.duration >= 1) {
                bestDuration = Math.min(3600, Math.max(1, Math.round(item.duration)));
              }
            }
          }
          if (bestUrl !== null && bestScore >= 2) {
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
