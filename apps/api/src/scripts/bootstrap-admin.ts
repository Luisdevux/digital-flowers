import { EmailSchema, PasswordSchema } from '@digital-flowers/domain';
import { MongoDatabase } from '../database/mongo.js';
import { UserRepository } from '../repositories/user.repository.js';
import { CryptoService } from '../services/crypto.service.js';

async function runCli(): Promise<void> {
  const mongoUri = process.env['MONGODB_URI'];
  const dbName = process.env['MONGODB_DB_NAME'];
  const rawEmail = process.env['ADMIN_BOOTSTRAP_EMAIL'];
  const rawPassword = process.env['ADMIN_BOOTSTRAP_PASSWORD'];
  const displayName = process.env['ADMIN_BOOTSTRAP_NAME'] ?? 'Creator';

  if (!mongoUri || !dbName || !rawEmail || !rawPassword) {
    throw new Error(
      'MONGODB_URI, MONGODB_DB_NAME, ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD must be set',
    );
  }

  const email = EmailSchema.parse(rawEmail);
  const password = PasswordSchema.parse(rawPassword);

  const db = new MongoDatabase(mongoUri, dbName);
  await db.connect();
  try {
    const userRepository = new UserRepository(db);
    const existing = await userRepository.findByEmail(email);
    if (existing !== null) {
      console.log(`Admin user ${email} already exists; skipping creation.`);
      return;
    }

    const cryptoService = new CryptoService();
    const passwordHash = await cryptoService.hashSecret(password);
    await userRepository.create({
      email,
      displayName,
      passwordHash,
      role: 'admin',
    });
    console.log(`Bootstrapped admin user ${email}.`);
  } finally {
    await db.disconnect();
  }
}

runCli().catch((error: unknown) => {
  console.error('Bootstrap admin failed:', error);
  process.exit(1);
});
