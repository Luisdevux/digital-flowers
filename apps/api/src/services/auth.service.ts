import type { LoginInput, RegisterInput, UserPublicDto } from '@digital-flowers/domain';
import type { AppEnv } from '../config/env.js';
import type { UserDocument } from '../database/mongo.js';
import type { AuditLogRepository } from '../repositories/audit-log.repository.js';
import type { SessionRepository } from '../repositories/session.repository.js';
import type { UserRepository } from '../repositories/user.repository.js';
import type { CryptoService } from './crypto.service.js';
import { ConflictError, ForbiddenError, UnauthorizedError } from './errors.js';
import type { GoogleVerifiedProfile } from './google-oauth.service.js';

export interface AuthSessionResult {
  user: UserPublicDto;
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
}

export interface VerifiedSession {
  user: UserPublicDto;
  sessionTokenHash: string;
  csrfTokenHash: string;
}

function toUserPublicDto(doc: UserDocument): UserPublicDto {
  if (doc._id === undefined) {
    throw new Error('User document missing _id');
  }
  return {
    id: doc._id.toHexString(),
    email: doc.email,
    displayName: doc.displayName,
    role: doc.role,
    ...(doc.authProvider !== undefined ? { authProvider: doc.authProvider } : {}),
    ...(doc.avatarUrl !== undefined ? { avatarUrl: doc.avatarUrl } : {}),
    createdAt: doc.createdAt.toISOString(),
  };
}

export class AuthService {
  private dummyPasswordHashPromise: Promise<string> | null = null;

  constructor(
    private readonly env: AppEnv,
    private readonly userRepository: UserRepository,
    private readonly sessionRepository: SessionRepository,
    private readonly auditLogRepository: AuditLogRepository,
    private readonly cryptoService: CryptoService,
  ) {}

  private getDummyPasswordHash(): Promise<string> {
    if (this.dummyPasswordHashPromise === null) {
      this.dummyPasswordHashPromise = this.cryptoService.hashSecret(
        this.cryptoService.generateOpaqueToken(32),
      );
    }
    return this.dummyPasswordHashPromise;
  }

  async register(input: RegisterInput, ip?: string): Promise<AuthSessionResult> {
    if (!this.env.ALLOW_PUBLIC_REGISTRATION) {
      await this.recordAudit('auth.register', 'blocked', undefined, ip);
      throw new ForbiddenError('Public registration is disabled');
    }

    const existing = await this.userRepository.findByEmail(input.email);
    if (existing !== null) {
      await this.recordAudit('auth.register', 'failure', undefined, ip);
      throw new ConflictError('An account with this email already exists');
    }

    const passwordHash = await this.cryptoService.hashSecret(input.password);
    const created = await this.userRepository.create({
      email: input.email,
      displayName: input.displayName,
      passwordHash,
      role: 'creator',
      authProvider: 'local',
      emailVerified: false,
    });

    const session = await this.createSessionForUser(created);
    await this.recordAudit('auth.register', 'success', created._id?.toHexString(), ip);
    return session;
  }

  async login(input: LoginInput, ip?: string): Promise<AuthSessionResult> {
    const user = await this.userRepository.findByEmail(input.email);

    // Block password login cleanly for Google-only accounts (pattern from tcc-despesas-api)
    if (user !== null && user.passwordHash === null) {
      await this.cryptoService.verifySecret(await this.getDummyPasswordHash(), input.password);
      await this.recordAudit('auth.login', 'failure', user._id?.toHexString(), ip);
      throw new UnauthorizedError(
        'Esta conta utiliza login com Google. Use o botão "Continuar com Google".',
      );
    }

    const hashToCheck =
      user !== null && user.passwordHash !== null
        ? user.passwordHash
        : await this.getDummyPasswordHash();
    const passwordMatches = await this.cryptoService.verifySecret(hashToCheck, input.password);

    if (user === null || !passwordMatches) {
      await this.recordAudit('auth.login', 'failure', user?._id?.toHexString(), ip);
      throw new UnauthorizedError('Invalid email or password');
    }

    const session = await this.createSessionForUser(user);
    await this.recordAudit('auth.login', 'success', user._id?.toHexString(), ip);
    return session;
  }

  /**
   * Google OAuth sign-in following tcc-despesas-api pattern, with automatic
   * creator account creation on first Google sign-in and linking by verified email.
   */
  async loginWithGoogle(profile: GoogleVerifiedProfile, ip?: string): Promise<AuthSessionResult> {
    let user = await this.userRepository.findByGoogleId(profile.googleId);

    if (user === null) {
      const byEmail = await this.userRepository.findByEmail(profile.email);
      if (byEmail !== null && byEmail._id !== undefined) {
        const linked = await this.userRepository.linkGoogleAccount(byEmail._id, {
          googleId: profile.googleId,
          ...(profile.avatarUrl !== undefined ? { avatarUrl: profile.avatarUrl } : {}),
        });
        user = linked ?? byEmail;
        await this.recordAudit('auth.google.link', 'success', user._id?.toHexString(), ip);
      } else {
        user = await this.userRepository.create({
          email: profile.email,
          displayName: profile.displayName,
          passwordHash: null,
          role: 'creator',
          authProvider: 'google',
          googleId: profile.googleId,
          ...(profile.avatarUrl !== undefined ? { avatarUrl: profile.avatarUrl } : {}),
          emailVerified: true,
        });
        await this.recordAudit('auth.google.signup', 'success', user._id?.toHexString(), ip);
      }
    }

    const session = await this.createSessionForUser(user);
    await this.recordAudit('auth.google.login', 'success', user._id?.toHexString(), ip);
    return session;
  }

  async logout(sessionToken: string | undefined, actorUserId?: string, ip?: string): Promise<void> {
    if (sessionToken !== undefined && sessionToken.length > 0) {
      const tokenHash = this.cryptoService.sha256Hex(sessionToken);
      await this.sessionRepository.revokeByTokenHash(tokenHash);
    }
    await this.recordAudit('auth.logout', 'success', actorUserId, ip);
  }

  async verifySession(sessionToken: string): Promise<VerifiedSession | null> {
    const tokenHash = this.cryptoService.sha256Hex(sessionToken);
    const session = await this.sessionRepository.findActiveByTokenHash(tokenHash);
    if (session === null) {
      return null;
    }

    const user = await this.userRepository.findById(session.userId.toHexString());
    if (user === null) {
      await this.sessionRepository.revokeByTokenHash(tokenHash);
      return null;
    }

    if (session._id !== undefined) {
      await this.sessionRepository.touch(session._id);
    }

    return {
      user: toUserPublicDto(user),
      sessionTokenHash: session.tokenHash,
      csrfTokenHash: session.csrfTokenHash,
    };
  }

  private async createSessionForUser(user: UserDocument): Promise<AuthSessionResult> {
    if (user._id === undefined) {
      throw new Error('User document missing _id');
    }
    const sessionToken = this.cryptoService.generateOpaqueToken(32);
    const csrfToken = this.cryptoService.generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + this.env.SESSION_TTL_HOURS * 60 * 60 * 1000);

    await this.sessionRepository.create({
      userId: user._id,
      tokenHash: this.cryptoService.sha256Hex(sessionToken),
      csrfTokenHash: this.cryptoService.sha256Hex(csrfToken),
      expiresAt,
    });

    return {
      user: toUserPublicDto(user),
      sessionToken,
      csrfToken,
      expiresAt,
    };
  }

  private async recordAudit(
    event: string,
    outcome: 'success' | 'failure' | 'blocked',
    actorUserId?: string,
    ip?: string,
  ): Promise<void> {
    const entry: {
      event: string;
      outcome: 'success' | 'failure' | 'blocked';
      actorUserId?: string;
      ip?: string;
    } = { event, outcome };
    if (actorUserId !== undefined) {
      entry.actorUserId = actorUserId;
    }
    if (ip !== undefined) {
      entry.ip = ip;
    }
    await this.auditLogRepository.record(entry);
  }
}
