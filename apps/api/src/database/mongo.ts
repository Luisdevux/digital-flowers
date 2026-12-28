import type { Collection, Db, ObjectId } from 'mongodb';
import { MongoClient } from 'mongodb';
import type {
  AuthProvider,
  CatalogAsset,
  FlowerSpecies,
  GiftBouquet,
  GiftLetter,
  GiftMusic,
  GiftStatus,
  GiftVisual,
  UserRole,
} from '@digital-flowers/domain';

export interface UserDocument {
  _id?: ObjectId;
  email: string;
  displayName: string;
  passwordHash: string | null;
  role: UserRole;
  authProvider?: AuthProvider;
  googleId?: string;
  avatarUrl?: string;
  emailVerified?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionDocument {
  _id?: ObjectId;
  userId: ObjectId;
  tokenHash: string;
  csrfTokenHash: string;
  expiresAt: Date;
  createdAt: Date;
  lastUsedAt: Date;
}

export type FlowerDocument = FlowerSpecies & {
  _id?: ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type CatalogAssetDocument = CatalogAsset & {
  _id?: ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export interface GiftAccessControlDocument {
  mode: 'link_only' | 'passcode';
  promptQuestion?: string;
  passcodeHash?: string;
  maxAttempts?: number;
  failedUnlockAttempts: number;
  lockedUntil?: Date;
}

export interface GiftDocument {
  _id?: ObjectId;
  ownerId: ObjectId;
  title: string;
  recipientName?: string;
  status: GiftStatus;
  sceneTemplateSlug: string;
  bouquet: GiftBouquet;
  letter: GiftLetter;
  visual: GiftVisual;
  music: GiftMusic | null;
  accessControl: GiftAccessControlDocument;
  shareToken?: string;
  shareTokenHash?: string;
  publishedAt?: Date;
  metrics: {
    openedCount: number;
    firstOpenedAt?: Date;
  };
  schemaVersion: 1;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuditLogDocument {
  _id?: ObjectId;
  event: string;
  outcome: 'success' | 'failure' | 'blocked';
  actorUserId?: string;
  targetType?: string;
  targetId?: string;
  ip?: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: Date;
}

const AUDIT_TTL_SECONDS = 90 * 24 * 60 * 60;

export class MongoDatabase {
  private readonly client: MongoClient;
  private readonly dbName: string;
  private dbInstance: Db | null = null;

  constructor(uri: string, dbName: string) {
    this.client = new MongoClient(uri, {
      maxPoolSize: 20,
      minPoolSize: 1,
      serverSelectionTimeoutMS: 5000,
    });
    this.dbName = dbName;
  }

  async connect(): Promise<void> {
    await this.client.connect();
    this.dbInstance = this.client.db(this.dbName);
    await this.ensureIndexes();
  }

  async disconnect(): Promise<void> {
    await this.client.close();
    this.dbInstance = null;
  }

  async ping(): Promise<boolean> {
    try {
      const db = this.getDb();
      const result = await db.command({ ping: 1 });
      return result['ok'] === 1;
    } catch {
      return false;
    }
  }

  getDb(): Db {
    if (this.dbInstance === null) {
      throw new Error('MongoDatabase is not connected');
    }
    return this.dbInstance;
  }

  get users(): Collection<UserDocument> {
    return this.getDb().collection<UserDocument>('users');
  }

  get sessions(): Collection<SessionDocument> {
    return this.getDb().collection<SessionDocument>('sessions');
  }

  get catalogFlowers(): Collection<FlowerDocument> {
    return this.getDb().collection<FlowerDocument>('catalog_flowers');
  }

  get catalogAssets(): Collection<CatalogAssetDocument> {
    return this.getDb().collection<CatalogAssetDocument>('catalog_assets');
  }

  get gifts(): Collection<GiftDocument> {
    return this.getDb().collection<GiftDocument>('gifts');
  }

  get auditLogs(): Collection<AuditLogDocument> {
    return this.getDb().collection<AuditLogDocument>('audit_logs');
  }

  async ensureIndexes(): Promise<void> {
    await Promise.all([
      this.users.createIndex({ email: 1 }, { unique: true, name: 'uq_users_email' }),
      this.users.createIndex(
        { googleId: 1 },
        { unique: true, sparse: true, name: 'uq_users_google_id' },
      ),
      this.sessions.createIndex({ tokenHash: 1 }, { unique: true, name: 'uq_sessions_token_hash' }),
      this.sessions.createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0, name: 'ttl_sessions_expires_at' },
      ),
      this.catalogFlowers.createIndex(
        { slug: 1 },
        { unique: true, name: 'uq_catalog_flowers_slug' },
      ),
      this.catalogAssets.createIndex(
        { kind: 1, slug: 1 },
        { unique: true, name: 'uq_catalog_assets_kind_slug' },
      ),
      this.gifts.createIndex(
        { shareTokenHash: 1 },
        { unique: true, sparse: true, name: 'uq_gifts_share_token_hash' },
      ),
      this.gifts.createIndex(
        { ownerId: 1, updatedAt: -1 },
        { name: 'idx_gifts_owner_updated' },
      ),
      this.auditLogs.createIndex(
        { createdAt: 1 },
        { expireAfterSeconds: AUDIT_TTL_SECONDS, name: 'ttl_audit_logs_created_at' },
      ),
    ]);
  }
}
