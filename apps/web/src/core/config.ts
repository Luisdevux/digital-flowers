export interface WebConfig {
  readonly apiBaseUrl: string;
  readonly spotifyEmbedOrigin: string;
  readonly csrfCookieName: string;
}

const envRecord = import.meta.env as Record<string, unknown>;
const rawApiBase = envRecord['VITE_API_BASE_URL'];
const rawSpotifyOrigin = envRecord['VITE_SPOTIFY_EMBED_ORIGIN'];
const rawCsrfCookie = envRecord['VITE_CSRF_COOKIE_NAME'];

export const webConfig: WebConfig = {
  apiBaseUrl: typeof rawApiBase === 'string' ? rawApiBase.replace(/\/$/, '') : '',
  spotifyEmbedOrigin:
    typeof rawSpotifyOrigin === 'string' && rawSpotifyOrigin.startsWith('https://')
      ? rawSpotifyOrigin.replace(/\/$/, '')
      : 'https://open.spotify.com',
  csrfCookieName:
    typeof rawCsrfCookie === 'string' && rawCsrfCookie.length > 0 ? rawCsrfCookie : 'df_csrf',
};
