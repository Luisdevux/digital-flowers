import { GiftMusicSchema, type GiftMusic } from '@digital-flowers/domain';
import type { AppEnv } from '../config/env.js';
import { AppError } from './errors.js';

const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_SEARCH_URL = 'https://api.spotify.com/v1/search';
const REQUEST_TIMEOUT_MS = 5000;
const TOKEN_SAFETY_BUFFER_MS = 60_000;

interface CachedToken {
  readonly accessToken: string;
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

export class SpotifyService {
  private cachedToken: CachedToken | null = null;

  constructor(
    private readonly env: AppEnv,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    const id = this.env.SPOTIFY_CLIENT_ID;
    const secret = this.env.SPOTIFY_CLIENT_SECRET;
    return typeof id === 'string' && id.length > 0 && typeof secret === 'string' && secret.length > 0;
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
    const results: GiftMusic[] = [];

    for (const raw of rawItems) {
      const mapped = this.mapTrack(raw as SpotifyTrackItem);
      if (mapped !== null) {
        results.push(mapped);
      }
    }

    return results;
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

    const candidate = {
      provider: 'spotify' as const,
      trackId: item.id,
      title: item.name.slice(0, 160),
      artist: (artistNames.length > 0 ? artistNames.join(', ') : 'Unknown Artist').slice(0, 160),
      ...(albumArtUrl !== undefined ? { albumArtUrl } : {}),
    };

    const parsed = GiftMusicSchema.safeParse(candidate);
    return parsed.success ? parsed.data : null;
  }
}
