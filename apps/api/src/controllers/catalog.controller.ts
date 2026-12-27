import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  CreateCatalogAssetInputSchema,
  CreateFlowerSpeciesInputSchema,
  flowerSlugParamSchema,
  listAssetsQuerySchema,
  listCatalogQuerySchema,
  UpdateFlowerSpeciesInputSchema,
} from '../schemas/catalog.schema.js';
import type { CatalogService } from '../services/catalog.service.js';

export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  listFlowers = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const query = listCatalogQuerySchema.parse(request.query);
    const includeInactive = query.includeInactive === 'true' && request.auth !== undefined;
    const flowers = await this.catalogService.listFlowers(includeInactive);
    await reply.code(200).send({ items: flowers });
  };

  createFlower = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const input = CreateFlowerSpeciesInputSchema.parse(request.body);
    const created = await this.catalogService.createFlower(input);
    await reply.code(201).send(created);
  };

  updateFlower = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const params = flowerSlugParamSchema.parse(request.params);
    const input = UpdateFlowerSpeciesInputSchema.parse(request.body);
    const updated = await this.catalogService.updateFlower(params.slug, input);
    await reply.code(200).send(updated);
  };

  listAssets = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const query = listAssetsQuerySchema.parse(request.query);
    const includeInactive = query.includeInactive === 'true' && request.auth !== undefined;
    const options: { kind?: typeof query.kind; includeInactive: boolean } = {
      includeInactive,
    };
    if (query.kind !== undefined) {
      options.kind = query.kind;
    }
    const items = await this.catalogService.listAssets(
      options.kind !== undefined ? { kind: options.kind, includeInactive } : { includeInactive },
    );
    await reply.code(200).send({ items });
  };

  createAsset = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const input = CreateCatalogAssetInputSchema.parse(request.body);
    const created = await this.catalogService.createAsset(input);
    await reply.code(201).send(created);
  };
}
