import type { CatalogAsset, CatalogAssetKind, FlowerSpecies } from '@digital-flowers/domain';
import type {
  CatalogAssetDocument,
  FlowerDocument,
  MongoDatabase,
} from '../database/mongo.js';

export class CatalogRepository {
  constructor(private readonly db: MongoDatabase) {}

  async listFlowers(options: { includeInactive: boolean }): Promise<FlowerDocument[]> {
    const filter = options.includeInactive ? {} : { active: true };
    return this.db.catalogFlowers.find(filter).sort({ displayName: 1 }).toArray();
  }

  async findFlowerBySlug(slug: string): Promise<FlowerDocument | null> {
    return this.db.catalogFlowers.findOne({ slug });
  }

  async upsertFlower(flower: FlowerSpecies): Promise<FlowerDocument> {
    const now = new Date();
    const updated = await this.db.catalogFlowers.findOneAndUpdate(
      { slug: flower.slug },
      {
        $set: {
          displayName: flower.displayName,
          botanicalName: flower.botanicalName,
          meaning: flower.meaning,
          geometrySpec: flower.geometrySpec,
          defaultPaletteSlugs: flower.defaultPaletteSlugs,
          tags: flower.tags,
          active: flower.active,
          schemaVersion: flower.schemaVersion,
          updatedAt: now,
        },
        $setOnInsert: {
          slug: flower.slug,
          createdAt: now,
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
    if (updated === null) {
      throw new Error(`Failed to upsert flower ${flower.slug}`);
    }
    return updated;
  }

  async listAssets(options: {
    kind?: CatalogAssetKind;
    includeInactive: boolean;
  }): Promise<CatalogAssetDocument[]> {
    const filter: { kind?: CatalogAssetKind; active?: boolean } = {};
    if (options.kind !== undefined) {
      filter.kind = options.kind;
    }
    if (!options.includeInactive) {
      filter.active = true;
    }
    return this.db.catalogAssets.find(filter).sort({ kind: 1, displayName: 1 }).toArray();
  }

  async findAssetByKindAndSlug(
    kind: CatalogAssetKind,
    slug: string,
  ): Promise<CatalogAssetDocument | null> {
    return this.db.catalogAssets.findOne({ kind, slug });
  }

  async upsertAsset(asset: CatalogAsset): Promise<CatalogAssetDocument> {
    const now = new Date();
    const updated = await this.db.catalogAssets.findOneAndUpdate(
      { kind: asset.kind, slug: asset.slug },
      {
        $set: {
          ...asset,
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
    if (updated === null) {
      throw new Error(`Failed to upsert asset ${asset.kind}:${asset.slug}`);
    }
    return updated;
  }
}
