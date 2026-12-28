import { ObjectId } from 'mongodb';
import type { AuthProvider, UserRole } from '@digital-flowers/domain';
import type { MongoDatabase, UserDocument } from '../database/mongo.js';

export interface CreateUserData {
  email: string;
  displayName: string;
  passwordHash: string | null;
  role: UserRole;
  authProvider?: AuthProvider;
  googleId?: string;
  avatarUrl?: string;
  emailVerified?: boolean;
}

export interface LinkGoogleAccountData {
  googleId: string;
  avatarUrl?: string;
  displayName?: string;
}

export class UserRepository {
  constructor(private readonly db: MongoDatabase) {}

  async findByEmail(email: string): Promise<UserDocument | null> {
    return this.db.users.findOne({ email: email.toLowerCase() });
  }

  async findByGoogleId(googleId: string): Promise<UserDocument | null> {
    return this.db.users.findOne({ googleId });
  }

  async findById(id: string): Promise<UserDocument | null> {
    if (!ObjectId.isValid(id)) {
      return null;
    }
    return this.db.users.findOne({ _id: new ObjectId(id) });
  }

  async create(data: CreateUserData): Promise<UserDocument> {
    const now = new Date();
    const doc: UserDocument = {
      email: data.email.toLowerCase(),
      displayName: data.displayName,
      passwordHash: data.passwordHash,
      role: data.role,
      authProvider: data.authProvider ?? 'local',
      ...(data.googleId !== undefined ? { googleId: data.googleId } : {}),
      ...(data.avatarUrl !== undefined ? { avatarUrl: data.avatarUrl } : {}),
      ...(data.emailVerified !== undefined ? { emailVerified: data.emailVerified } : {}),
      createdAt: now,
      updatedAt: now,
    };
    const result = await this.db.users.insertOne(doc);
    return { ...doc, _id: result.insertedId };
  }

  async linkGoogleAccount(userId: ObjectId, data: LinkGoogleAccountData): Promise<UserDocument | null> {
    const now = new Date();
    const setFields: Partial<UserDocument> = {
      googleId: data.googleId,
      emailVerified: true,
      updatedAt: now,
    };
    if (data.avatarUrl !== undefined) {
      setFields.avatarUrl = data.avatarUrl;
    }
    if (data.displayName !== undefined) {
      setFields.displayName = data.displayName;
    }

    await this.db.users.updateOne({ _id: userId }, { $set: setFields });
    return this.db.users.findOne({ _id: userId });
  }
}
