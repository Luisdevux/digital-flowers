import { createHash, createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import type { AppEnv } from '../config/env.js';
import type { CryptoService } from './crypto.service.js';
import { AppError, UnauthorizedError } from './errors.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const REQUEST_TIMEOUT_MS = 6000;
const CLOCK_SKEW_SECONDS = 300;

export interface GoogleVerifiedProfile {
  readonly googleId: string;
  readonly email: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
}

export interface GooglePkceSession {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly authorizationUrl: string;
}

interface GoogleJwk extends JsonWebKey {
  kid?: string;
  kty?: string;
  alg?: string;
}

interface GoogleJwksResponse {
  keys?: unknown;
}

interface GoogleJwtHeader {
  alg?: unknown;
  kid?: unknown;
}

interface GoogleJwtPayload {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  picture?: unknown;
  nonce?: unknown;
  exp?: unknown;
  iat?: unknown;
}

interface GoogleTokenExchangeResponse {
  id_token?: unknown;
  error?: unknown;
}

export type GoogleIdTokenVerifier = (
  idToken: string,
  expectedNonce?: string,
) => Promise<GoogleVerifiedProfile>;

function decodeBase64UrlJson(segment: string): unknown {
  const decoded = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(decoded) as unknown;
}

function sanitizeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 1024) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function sanitizeDisplayName(name: unknown, email: string): string {
  if (typeof name === 'string') {
    const cleaned = name.replace(/\p{Cc}/gu, '').trim().slice(0, 80);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  const prefix = email.split('@')[0] ?? 'Florista';
  const cleanedPrefix = prefix.replace(/\p{Cc}/gu, '').trim().slice(0, 80);
  return cleanedPrefix.length > 0 ? cleanedPrefix : 'Florista';
}

export class GoogleOAuthService {
  private cachedKeys: Map<string, GoogleJwk> = new Map();
  private jwksExpiresAtMs = 0;

  constructor(
    private readonly env: AppEnv,
    private readonly cryptoService: CryptoService,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly customVerifier?: GoogleIdTokenVerifier,
  ) {}

  /** True when at least GOOGLE_CLIENT_ID is configured (enables ID token verification). */
  isIdTokenEnabled(): boolean {
    const id = this.env.GOOGLE_CLIENT_ID;
    return typeof id === 'string' && id.length > 0;
  }

  /** True when both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set (full browser OAuth2 redirect). */
  isRedirectFlowEnabled(): boolean {
    const id = this.env.GOOGLE_CLIENT_ID;
    const secret = this.env.GOOGLE_CLIENT_SECRET;
    return (
      typeof id === 'string' &&
      id.length > 0 &&
      typeof secret === 'string' &&
      secret.length > 0
    );
  }

  getCallbackUrl(): string {
    const base = this.env.PUBLIC_APP_URL.replace(/\/+$/, '');
    return `${base}/api/v1/auth/google/callback`;
  }

  createAuthorizationRequest(): GooglePkceSession {
    if (!this.isRedirectFlowEnabled()) {
      throw new AppError(
        503,
        'GOOGLE_OAUTH_NOT_CONFIGURED',
        'Login com Google não está configurado no servidor.',
      );
    }

    const state = this.cryptoService.generateOpaqueToken(32);
    const nonce = this.cryptoService.generateOpaqueToken(24);
    const codeVerifier = this.cryptoService.generateOpaqueToken(32);
    const codeChallenge = createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');

    const url = new URL(GOOGLE_AUTH_ENDPOINT);
    url.searchParams.set('client_id', this.env.GOOGLE_CLIENT_ID ?? '');
    url.searchParams.set('redirect_uri', this.getCallbackUrl());
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('prompt', 'select_account');

    return {
      state,
      nonce,
      codeVerifier,
      authorizationUrl: url.toString(),
    };
  }

  async exchangeCodeForProfile(
    code: string,
    codeVerifier: string,
    expectedNonce: string,
  ): Promise<GoogleVerifiedProfile> {
    if (!this.isRedirectFlowEnabled()) {
      throw new AppError(
        503,
        'GOOGLE_OAUTH_NOT_CONFIGURED',
        'Login com Google não está configurado no servidor.',
      );
    }

    const body = new URLSearchParams({
      code,
      client_id: this.env.GOOGLE_CLIENT_ID ?? '',
      client_secret: this.env.GOOGLE_CLIENT_SECRET ?? '',
      redirect_uri: this.getCallbackUrl(),
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    });

    let response: Response;
    try {
      response = await this.fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(502, 'GOOGLE_UPSTREAM_ERROR', 'Falha ao comunicar com o Google.');
    }

    if (!response.ok) {
      throw new UnauthorizedError('Falha ao validar autorização com o Google.');
    }

    const data = (await response.json()) as GoogleTokenExchangeResponse;
    if (typeof data.id_token !== 'string' || data.id_token.length < 20) {
      throw new UnauthorizedError('Resposta inválida do provedor Google.');
    }

    return this.verifyIdToken(data.id_token, expectedNonce);
  }

  async verifyIdToken(
    idToken: string,
    expectedNonce?: string,
  ): Promise<GoogleVerifiedProfile> {
    if (!this.isIdTokenEnabled()) {
      throw new AppError(
        503,
        'GOOGLE_OAUTH_NOT_CONFIGURED',
        'Login com Google não está configurado no servidor.',
      );
    }

    if (this.customVerifier !== undefined) {
      return this.customVerifier(idToken, expectedNonce);
    }

    const parts = idToken.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedError('Token do Google malformado.');
    }

    const headerPart = parts[0] ?? '';
    const payloadPart = parts[1] ?? '';
    const signaturePart = parts[2] ?? '';

    let header: GoogleJwtHeader;
    let payload: GoogleJwtPayload;
    try {
      header = decodeBase64UrlJson(headerPart) as GoogleJwtHeader;
      payload = decodeBase64UrlJson(payloadPart) as GoogleJwtPayload;
    } catch {
      throw new UnauthorizedError('Token do Google inválido.');
    }

    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length === 0) {
      throw new UnauthorizedError('Algoritmo ou chave do token Google não suportados.');
    }

    const jwk = await this.getSigningKey(header.kid);
    if (jwk === null) {
      throw new UnauthorizedError('Chave pública do Google não encontrada.');
    }

    const signingInput = Buffer.from(`${headerPart}.${payloadPart}`, 'utf8');
    const signature = Buffer.from(signaturePart, 'base64url');
    const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    const signatureValid = verify('RSA-SHA256', signingInput, publicKey, signature);
    if (!signatureValid) {
      throw new UnauthorizedError('Assinatura do token Google inválida.');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.iss !== 'string' || !VALID_GOOGLE_ISSUERS.has(payload.iss)) {
      throw new UnauthorizedError('Emissor do token Google inválido.');
    }
    if (payload.aud !== this.env.GOOGLE_CLIENT_ID) {
      throw new UnauthorizedError('Audiência do token Google inválida.');
    }
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec - CLOCK_SKEW_SECONDS) {
      throw new UnauthorizedError('Token do Google expirado.');
    }
    if (typeof payload.iat === 'number' && payload.iat > nowSec + CLOCK_SKEW_SECONDS) {
      throw new UnauthorizedError('Token do Google com data inválida.');
    }
    if (expectedNonce !== undefined) {
      if (
        typeof payload.nonce !== 'string' ||
        !this.cryptoService.timingSafeEqualStrings(payload.nonce, expectedNonce)
      ) {
        throw new UnauthorizedError('Nonce de segurança do Google inválido.');
      }
    }
    if (
      typeof payload.sub !== 'string' ||
      payload.sub.length === 0 ||
      typeof payload.email !== 'string' ||
      payload.email.trim().length === 0
    ) {
      throw new UnauthorizedError('Dados de perfil do Google incompletos.');
    }
    if (payload.email_verified !== true) {
      throw new UnauthorizedError('O e-mail da sua conta Google precisa estar verificado.');
    }

    const email = payload.email.trim().toLowerCase();
    const avatarUrl = sanitizeAvatarUrl(payload.picture);
    const displayName = sanitizeDisplayName(payload.name, email);

    return {
      googleId: payload.sub,
      email,
      displayName,
      ...(avatarUrl !== undefined ? { avatarUrl } : {}),
    };
  }

  private async getSigningKey(kid: string): Promise<GoogleJwk | null> {
    if (Date.now() < this.jwksExpiresAtMs) {
      const existing = this.cachedKeys.get(kid);
      if (existing !== undefined) {
        return existing;
      }
    }
    await this.refreshJwks();
    return this.cachedKeys.get(kid) ?? null;
  }

  private async refreshJwks(): Promise<void> {
    let response: Response;
    try {
      response = await this.fetchImpl(GOOGLE_JWKS_ENDPOINT, {
        method: 'GET',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(502, 'GOOGLE_UPSTREAM_ERROR', 'Falha ao obter chaves públicas do Google.');
    }

    if (!response.ok) {
      throw new AppError(502, 'GOOGLE_UPSTREAM_ERROR', 'Não foi possível validar chaves do Google.');
    }

    const data = (await response.json()) as GoogleJwksResponse;
    const keys = Array.isArray(data.keys) ? (data.keys as GoogleJwk[]) : [];
    const nextMap = new Map<string, GoogleJwk>();
    for (const k of keys) {
      if (typeof k.kid === 'string' && k.kid.length > 0 && k.kty === 'RSA') {
        nextMap.set(k.kid, k);
      }
    }
    this.cachedKeys = nextMap;

    const cacheControl = response.headers.get('cache-control') ?? '';
    const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
    const maxAgeSec = maxAgeMatch?.[1] ? Number.parseInt(maxAgeMatch[1], 10) : 3600;
    this.jwksExpiresAtMs = Date.now() + Math.max(300, Math.min(86400, maxAgeSec)) * 1000;
  }
}
