import { ObjectId } from 'mongodb';
import type { UserRole } from '@digital-flowers/domain';
import type { MongoDatabase, UserDocument } from '../database/mongo.js';

export interface CreateUserData {
  email: string;
  displayName: string;
  passwordHash: string;
  role: UserRole;
}

export class UserRepository {
  constructor(private readonly db: MongoDatabase) {}

  async findByEmail(email: string): Promise<UserDocument | null> {
    return this.db.users.findOne({ email: email.toLowerCase() });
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
      createdAt: now,
      updatedAt: now,
    };
    const result = await this.db.users.insertOne(doc);
    return { ...doc, _id: result.insertedId };
  }
}
