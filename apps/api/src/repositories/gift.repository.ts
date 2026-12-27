import { ObjectId } from 'mongodb';
import type { GiftDocument, MongoDatabase } from '../database/mongo.js';

export type NewGiftDocument = Omit<GiftDocument, '_id' | 'createdAt' | 'updatedAt'>;

export type UpdateGiftFields = Partial<
  Pick<
    GiftDocument,
    | 'title'
    | 'recipientName'
    | 'status'
    | 'sceneTemplateSlug'
    | 'bouquet'
    | 'letter'
    | 'visual'
    | 'music'
    | 'accessControl'
    | 'shareToken'
    | 'shareTokenHash'
    | 'publishedAt'
  >
>;

export class GiftRepository {
  constructor(private readonly db: MongoDatabase) {}

  async create(data: NewGiftDocument): Promise<GiftDocument> {
    const now = new Date();
    const doc: GiftDocument = {
      ...data,
      createdAt: now,
      updatedAt: now,
    };
    const result = await this.db.gifts.insertOne(doc);
    return { ...doc, _id: result.insertedId };
  }

  async listByOwner(
    ownerId: ObjectId,
    options: { limit: number; offset: number },
  ): Promise<GiftDocument[]> {
    return this.db.gifts
      .find({ ownerId })
      .sort({ updatedAt: -1 })
      .skip(options.offset)
      .limit(options.limit)
      .toArray();
  }

  async findByIdForOwner(id: string, ownerId: ObjectId): Promise<GiftDocument | null> {
    if (!ObjectId.isValid(id)) {
      return null;
    }
    return this.db.gifts.findOne({ _id: new ObjectId(id), ownerId });
  }

  async updateForOwner(
    id: string,
    ownerId: ObjectId,
    fields: UpdateGiftFields,
  ): Promise<GiftDocument | null> {
    if (!ObjectId.isValid(id)) {
      return null;
    }
    return this.db.gifts.findOneAndUpdate(
      { _id: new ObjectId(id), ownerId },
      {
        $set: {
          ...fields,
          updatedAt: new Date(),
        },
      },
      { returnDocument: 'after' },
    );
  }

  async deleteForOwner(id: string, ownerId: ObjectId): Promise<boolean> {
    if (!ObjectId.isValid(id)) {
      return false;
    }
    const result = await this.db.gifts.deleteOne({ _id: new ObjectId(id), ownerId });
    return result.deletedCount === 1;
  }

  async findPublishedByShareTokenHash(shareTokenHash: string): Promise<GiftDocument | null> {
    return this.db.gifts.findOne({
      shareTokenHash,
      status: 'published',
    });
  }

  async incrementOpenMetrics(giftId: ObjectId, hasFirstOpen: boolean): Promise<void> {
    const update: {
      $inc: { 'metrics.openedCount': number };
      $set?: { 'metrics.firstOpenedAt': Date };
    } = {
      $inc: { 'metrics.openedCount': 1 },
    };
    if (!hasFirstOpen) {
      update.$set = { 'metrics.firstOpenedAt': new Date() };
    }
    await this.db.gifts.updateOne({ _id: giftId }, update);
  }

  async recordFailedUnlockAttempt(
    giftId: ObjectId,
    maxAttempts: number,
    lockoutMs: number,
  ): Promise<void> {
    const updated = await this.db.gifts.findOneAndUpdate(
      { _id: giftId },
      {
        $inc: { 'accessControl.failedUnlockAttempts': 1 },
      },
      { returnDocument: 'after' },
    );
    if (
      updated !== null &&
      updated.accessControl.failedUnlockAttempts >= maxAttempts
    ) {
      await this.db.gifts.updateOne(
        { _id: giftId },
        {
          $set: {
            'accessControl.lockedUntil': new Date(Date.now() + lockoutMs),
          },
        },
      );
    }
  }

  async resetUnlockAttempts(giftId: ObjectId): Promise<void> {
    await this.db.gifts.updateOne(
      { _id: giftId },
      {
        $set: { 'accessControl.failedUnlockAttempts': 0 },
        $unset: { 'accessControl.lockedUntil': '' },
      },
    );
  }
}
