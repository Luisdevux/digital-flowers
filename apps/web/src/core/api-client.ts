import type {
  CatalogAsset,
  CreateCatalogAssetInput,
  CreateFlowerSpeciesInput,
  CreateGiftInput,
  FlowerSpecies,
  GiftMusic,
  GiftResponseDto,
  PublicGiftLockedDto,
  PublicGiftUnlockedDto,
  UpdateFlowerSpeciesInput,
  UpdateGiftInput,
  UserPublicDto,
} from '@digital-flowers/domain';
import { webConfig } from './config';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

let inMemoryCsrfToken: string | null = null;

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const encodedName = `${encodeURIComponent(name)}=`;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(encodedName)) {
      return decodeURIComponent(trimmed.slice(encodedName.length));
    }
  }
  return null;
}

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

function getCsrfToken(): string | null {
  return inMemoryCsrfToken ?? readCookie(webConfig.csrfCookieName);
}

interface ErrorResponseBody {
  error?: {
    code?: string;
    message?: string;
  };
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (method !== 'GET') {
    const csrf = getCsrfToken();
    if (csrf !== null && csrf.length > 0) {
      headers['X-CSRF-Token'] = csrf;
    }
  }

  const init: RequestInit = {
    method,
    credentials: 'include',
    headers,
  };
  if (options.body !== undefined) {
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(`${webConfig.apiBaseUrl}${path}`, init);

  if (response.status === 204) {
    return undefined as T;
  }

  const isJson = (response.headers.get('content-type') ?? '').includes('application/json');
  const payload = isJson ? ((await response.json()) as unknown) : null;

  if (!response.ok) {
    const errBody = payload as ErrorResponseBody | null;
    throw new ApiClientError(
      response.status,
      errBody?.error?.code ?? 'REQUEST_FAILED',
      errBody?.error?.message ?? `Erro na requisição (${response.status})`,
    );
  }

  return payload as T;
}

export interface DynamicCatalog {
  readonly flowers: readonly FlowerSpecies[];
  readonly assets: readonly CatalogAsset[];
}

export interface AuthProvidersInfo {
  readonly googleEnabled: boolean;
  readonly googleIdTokenEnabled: boolean;
  readonly registrationEnabled: boolean;
}

export const apiClient = {
  async authProviders(): Promise<AuthProvidersInfo> {
    return request<AuthProvidersInfo>('/api/v1/auth/providers');
  },

  async register(email: string, displayName: string, password: string): Promise<UserPublicDto> {
    const res = await request<{ user: UserPublicDto; csrfToken: string }>('/api/v1/auth/register', {
      method: 'POST',
      body: { email, displayName, password },
    });
    setCsrfToken(res.csrfToken);
    return res.user;
  },

  async login(email: string, password: string): Promise<UserPublicDto> {
    const res = await request<{ user: UserPublicDto; csrfToken: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    setCsrfToken(res.csrfToken);
    return res.user;
  },

  async logout(): Promise<void> {
    await request<undefined>('/api/v1/auth/logout', { method: 'POST' });
    setCsrfToken(null);
  },

  async me(): Promise<UserPublicDto> {
    const res = await request<{ user: UserPublicDto }>('/api/v1/auth/me');
    return res.user;
  },

  async fetchCatalog(): Promise<DynamicCatalog> {
    const [flowersRes, assetsRes] = await Promise.all([
      request<{ items: FlowerSpecies[] }>('/api/v1/catalog/flowers'),
      request<{ items: CatalogAsset[] }>('/api/v1/catalog/assets'),
    ]);
    return {
      flowers: flowersRes.items,
      assets: assetsRes.items,
    };
  },

  async createFlower(input: CreateFlowerSpeciesInput): Promise<FlowerSpecies> {
    return request<FlowerSpecies>('/api/v1/catalog/flowers', { method: 'POST', body: input });
  },

  async updateFlower(slug: string, input: UpdateFlowerSpeciesInput): Promise<FlowerSpecies> {
    return request<FlowerSpecies>(`/api/v1/catalog/flowers/${encodeURIComponent(slug)}`, {
      method: 'PUT',
      body: input,
    });
  },

  async createAsset(input: CreateCatalogAssetInput): Promise<CatalogAsset> {
    return request<CatalogAsset>('/api/v1/catalog/assets', { method: 'POST', body: input });
  },

  async listGifts(): Promise<GiftResponseDto[]> {
    const res = await request<{ items: GiftResponseDto[] }>('/api/v1/gifts');
    return res.items;
  },

  async createGift(input: CreateGiftInput): Promise<GiftResponseDto> {
    return request<GiftResponseDto>('/api/v1/gifts', { method: 'POST', body: input });
  },

  async updateGift(id: string, input: UpdateGiftInput): Promise<GiftResponseDto> {
    return request<GiftResponseDto>(`/api/v1/gifts/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: input,
    });
  },

  async deleteGift(id: string): Promise<void> {
    await request<undefined>(`/api/v1/gifts/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async publishGift(id: string): Promise<GiftResponseDto> {
    return request<GiftResponseDto>(`/api/v1/gifts/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
    });
  },

  async getPublicGift(shareToken: string): Promise<PublicGiftLockedDto | PublicGiftUnlockedDto> {
    return request<PublicGiftLockedDto | PublicGiftUnlockedDto>(
      `/api/v1/public/gifts/${encodeURIComponent(shareToken)}`,
    );
  },

  async unlockPublicGift(shareToken: string, passcode: string): Promise<PublicGiftUnlockedDto> {
    return request<PublicGiftUnlockedDto>(
      `/api/v1/public/gifts/${encodeURIComponent(shareToken)}/unlock`,
      {
        method: 'POST',
        body: { passcode },
      },
    );
  },

  async spotifyStatus(): Promise<{ configured: boolean; embedOrigin: string }> {
    return request<{ configured: boolean; embedOrigin: string }>('/api/v1/spotify/status');
  },

  async searchSpotifyTracks(query: string): Promise<GiftMusic[]> {
    const params = new URLSearchParams({ q: query, limit: '8' });
    const res = await request<{ items: GiftMusic[] }>(`/api/v1/spotify/search?${params.toString()}`);
    return res.items;
  },

  async getSpotifyTrack(trackId: string): Promise<GiftMusic> {
    const res = await request<{ track: GiftMusic }>(
      `/api/v1/spotify/track/${encodeURIComponent(trackId)}`,
    );
    return res.track;
  },
};
