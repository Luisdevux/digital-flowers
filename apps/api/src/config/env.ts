import { z } from 'zod';

const booleanStringSchema = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

const originListSchema = z
  .string()
  .min(1)
  .transform((raw) =>
    raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  )
  .refine(
    (origins) =>
      origins.length > 0 &&
      origins.every((origin) => {
        try {
          const parsed = new URL(origin);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      }),
    'CORS_ALLOWED_ORIGINS must be a comma-separated list of valid http(s) URLs',
  );

const httpsOriginSchema = z
  .url()
  .trim()
  .refine((value) => {
    try {
      return new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'SPOTIFY_EMBED_ORIGIN must use https://');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    API_HOST: z.string().trim().min(1),
    API_PORT: z.coerce.number().int().min(1).max(65535),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    MONGODB_URI: z
      .string()
      .trim()
      .refine(
        (value) => value.startsWith('mongodb://') || value.startsWith('mongodb+srv://'),
        'MONGODB_URI must start with mongodb:// or mongodb+srv://',
      ),
    MONGODB_DB_NAME: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]+$/, 'MONGODB_DB_NAME contains invalid characters'),
    SESSION_COOKIE_NAME: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]+$/),
    CSRF_COOKIE_NAME: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]+$/),
    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720),
    ALLOW_PUBLIC_REGISTRATION: booleanStringSchema,
    CORS_ALLOWED_ORIGINS: originListSchema,
    SPOTIFY_EMBED_ORIGIN: httpsOriginSchema,
    RATE_LIMIT_MAX_GLOBAL: z.coerce.number().int().min(1).max(10000),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000),
    RATE_LIMIT_MAX_AUTH: z.coerce.number().int().min(1).max(1000),
    RATE_LIMIT_MAX_UNLOCK: z.coerce.number().int().min(1).max(1000),
    PUBLIC_APP_URL: z.url().trim(),
    SPOTIFY_CLIENT_ID: z.string().trim().optional(),
    SPOTIFY_CLIENT_SECRET: z.string().trim().optional(),
    GOOGLE_CLIENT_ID: z.string().trim().optional(),
    GOOGLE_CLIENT_SECRET: z.string().trim().optional(),
  })
  .strict();

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const picked = {
    NODE_ENV: source['NODE_ENV'],
    API_HOST: source['API_HOST'],
    API_PORT: source['API_PORT'],
    LOG_LEVEL: source['LOG_LEVEL'],
    MONGODB_URI: source['MONGODB_URI'],
    MONGODB_DB_NAME: source['MONGODB_DB_NAME'],
    SESSION_COOKIE_NAME: source['SESSION_COOKIE_NAME'],
    CSRF_COOKIE_NAME: source['CSRF_COOKIE_NAME'],
    SESSION_SECRET: source['SESSION_SECRET'],
    SESSION_TTL_HOURS: source['SESSION_TTL_HOURS'],
    ALLOW_PUBLIC_REGISTRATION: source['ALLOW_PUBLIC_REGISTRATION'],
    CORS_ALLOWED_ORIGINS: source['CORS_ALLOWED_ORIGINS'],
    SPOTIFY_EMBED_ORIGIN: source['SPOTIFY_EMBED_ORIGIN'],
    RATE_LIMIT_MAX_GLOBAL: source['RATE_LIMIT_MAX_GLOBAL'],
    RATE_LIMIT_WINDOW_MS: source['RATE_LIMIT_WINDOW_MS'],
    RATE_LIMIT_MAX_AUTH: source['RATE_LIMIT_MAX_AUTH'],
    RATE_LIMIT_MAX_UNLOCK: source['RATE_LIMIT_MAX_UNLOCK'],
    PUBLIC_APP_URL: source['PUBLIC_APP_URL'],
    SPOTIFY_CLIENT_ID: source['SPOTIFY_CLIENT_ID'],
    SPOTIFY_CLIENT_SECRET: source['SPOTIFY_CLIENT_SECRET'],
    GOOGLE_CLIENT_ID: source['GOOGLE_CLIENT_ID'],
    GOOGLE_CLIENT_SECRET: source['GOOGLE_CLIENT_SECRET'],
  };

  const parsed = EnvSchema.safeParse(picked);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
