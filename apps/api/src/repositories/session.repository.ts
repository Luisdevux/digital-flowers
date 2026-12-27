import type { ObjectId } from 'mongodb';
import type { MongoDatabase, SessionDocument } from '../database/mongo.js';

export interface CreateSessionData {
  userId: ObjectId;
  tokenHash: string;
  csrfTokenHash: string;
  expiresAt: Date;
}

export class SessionRepository {
  constructor(private readonly db: MongoDatabase) {}

  async create(data: CreateSessionData): Promise<SessionDocument> {
    const now = new Date();
    const doc: SessionDocument = {
      userId: data.userId,
      tokenHash: data.tokenHash,
      csrfTokenHash: data.csrfTokenHash,
      expiresAt: data.expiresAt,
      createdAt: now,
      lastUsedAt: now,
    };
    const result = await this.db.sessions.insertOne(doc);
    return { ...doc, _id: result.insertedId };
  }

  async findActiveByTokenHash(tokenHash: string): Promise<SessionDocument | null> {
    return this.db.sessions.findOne({
      tokenHash,
      expiresAt: { $gt: new Date() },
    });
  }

  async touch(sessionId: ObjectId): Promise<void> {
    await this.db.sessions.updateOne(
      { _id: sessionId },
      { $set: { lastUsedAt: new Date() } },
    );
  }

  async revokeByTokenHash(tokenHash: string): Promise<boolean> {
    const result = await this.db.sessions.deleteOne({ tokenHash });
    return result.deletedCount === 1;
  }

  async revokeAllForUser(userId: ObjectId): Promise<void> {
    await this.db.sessions.deleteMany({ userId });
  }
}
