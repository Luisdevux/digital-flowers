import type { AuditLogDocument, MongoDatabase } from '../database/mongo.js';

export type NewAuditLogEntry = Omit<AuditLogDocument, '_id' | 'createdAt'>;

export class AuditLogRepository {
  constructor(private readonly db: MongoDatabase) {}

  async record(entry: NewAuditLogEntry): Promise<void> {
    const doc: AuditLogDocument = {
      ...entry,
      createdAt: new Date(),
    };
    await this.db.auditLogs.insertOne(doc);
  }
}
