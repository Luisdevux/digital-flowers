import type {
  CatalogAsset,
  CatalogAssetKind,
  CreateCatalogAssetInput,
  CreateFlowerSpeciesInput,
  FlowerSpecies,
  UpdateFlowerSpeciesInput,
} from '@digital-flowers/domain';
import type { CatalogAssetDocument, FlowerDocument } from '../database/mongo.js';
import type { CatalogRepository } from '../repositories/catalog.repository.js';
import { ConflictError, NotFoundError } from './errors.js';

function toFlowerDto(doc: FlowerDocument): FlowerSpecies {
  return {
    slug: doc.slug,
    displayName: doc.displayName,
    botanicalName: doc.botanicalName,
    meaning: doc.meaning,
    geometrySpec: doc.geometrySpec,
    defaultPaletteSlugs: doc.defaultPaletteSlugs,
    tags: doc.tags,
    active: doc.active,
    schemaVersion: doc.schemaVersion,
  };
}

function toAssetDto(doc: CatalogAssetDocument): CatalogAsset {
  const base = {
    slug: doc.slug,
    displayName: doc.displayName,
    active: doc.active,
    schemaVersion: doc.schemaVersion,
    ...(doc.description !== undefined ? { description: doc.description } : {}),
  };

  switch (doc.kind) {
    case 'palette':
      return { ...base, kind: 'palette', config: doc.config };
    case 'wrap':
      return { ...base, kind: 'wrap', config: doc.config };
    case 'ribbon':
      return { ...base, kind: 'ribbon', config: doc.config };
    case 'seal':
      return { ...base, kind: 'seal', config: doc.config };
    case 'glyph_set':
      return { ...base, kind: 'glyph_set', config: doc.config };
    case 'scene_template':
      return { ...base, kind: 'scene_template', config: doc.config };
  }
}

export class CatalogService {
  constructor(private readonly catalogRepository: CatalogRepository) {}

  async listFlowers(includeInactive = false): Promise<FlowerSpecies[]> {
    const docs = await this.catalogRepository.listFlowers({ includeInactive });
    return docs.map(toFlowerDto);
  }

  async createFlower(input: CreateFlowerSpeciesInput): Promise<FlowerSpecies> {
    const existing = await this.catalogRepository.findFlowerBySlug(input.slug);
    if (existing !== null) {
      throw new ConflictError(`Flower species '${input.slug}' already exists`);
    }
    const created = await this.catalogRepository.upsertFlower({
      ...input,
      schemaVersion: 1,
    });
    return toFlowerDto(created);
  }

  async updateFlower(slug: string, input: UpdateFlowerSpeciesInput): Promise<FlowerSpecies> {
    const existing = await this.catalogRepository.findFlowerBySlug(slug);
    if (existing === null) {
      throw new NotFoundError(`Flower species '${slug}' not found`);
    }

    const merged: FlowerSpecies = {
      slug: existing.slug,
      displayName: input.displayName ?? existing.displayName,
      botanicalName: input.botanicalName ?? existing.botanicalName,
      meaning: input.meaning ?? existing.meaning,
      geometrySpec: input.geometrySpec ?? existing.geometrySpec,
      defaultPaletteSlugs: input.defaultPaletteSlugs ?? existing.defaultPaletteSlugs,
      tags: input.tags ?? existing.tags,
      active: input.active ?? existing.active,
      schemaVersion: 1,
    };

    const updated = await this.catalogRepository.upsertFlower(merged);
    return toFlowerDto(updated);
  }

  async listAssets(options: {
    kind?: CatalogAssetKind;
    includeInactive?: boolean;
  }): Promise<CatalogAsset[]> {
    const query: { kind?: CatalogAssetKind; includeInactive: boolean } = {
      includeInactive: options.includeInactive ?? false,
    };
    if (options.kind !== undefined) {
      query.kind = options.kind;
    }
    const docs = await this.catalogRepository.listAssets(query);
    return docs.map(toAssetDto);
  }

  async createAsset(input: CreateCatalogAssetInput): Promise<CatalogAsset> {
    const existing = await this.catalogRepository.findAssetByKindAndSlug(input.kind, input.slug);
    if (existing !== null) {
      throw new ConflictError(`Catalog asset '${input.kind}:${input.slug}' already exists`);
    }
    const asset: CatalogAsset = { ...input, schemaVersion: 1 };
    const created = await this.catalogRepository.upsertAsset(asset);
    return toAssetDto(created);
  }
}
