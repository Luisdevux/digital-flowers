import { DEFAULT_CATALOG_ASSETS, DEFAULT_FLOWERS } from '@digital-flowers/domain';
import { MongoDatabase } from '../database/mongo.js';
import { CatalogRepository } from '../repositories/catalog.repository.js';

export async function seedCatalog(db: MongoDatabase): Promise<{
  flowersCount: number;
  assetsCount: number;
}> {
  const catalogRepository = new CatalogRepository(db);

  for (const flower of DEFAULT_FLOWERS) {
    await catalogRepository.upsertFlower(flower);
  }

  for (const asset of DEFAULT_CATALOG_ASSETS) {
    await catalogRepository.upsertAsset(asset);
  }

  return {
    flowersCount: DEFAULT_FLOWERS.length,
    assetsCount: DEFAULT_CATALOG_ASSETS.length,
  };
}

async function runCli(): Promise<void> {
  const mongoUri = process.env['MONGODB_URI'];
  const dbName = process.env['MONGODB_DB_NAME'];
  if (!mongoUri || !dbName) {
    throw new Error('MONGODB_URI and MONGODB_DB_NAME must be set');
  }

  const db = new MongoDatabase(mongoUri, dbName);
  await db.connect();
  try {
    const result = await seedCatalog(db);
    console.log(
      `Seeded ${result.flowersCount} flower species and ${result.assetsCount} catalog assets.`,
    );
  } finally {
    await db.disconnect();
  }
}

if (process.argv[1]?.endsWith('seed-catalog.ts') || process.argv[1]?.endsWith('seed-catalog.js')) {
  runCli().catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exit(1);
  });
}
