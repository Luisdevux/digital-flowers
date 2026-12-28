import { z } from 'zod';

const FORBIDDEN_PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Disallow C0 control chars (except \n, \r, \t when allowed) and DEL.
const CONTROL_CHARS_SINGLE_LINE_REGEX = /\p{Cc}/u;

function hasDisallowedMultiLineControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      (code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f) || code === 0x7f)
    ) {
      return true;
    }
  }
  return false;
}

export function isUnsafeMongoKey(key: string): boolean {
  return (
    key.includes('$') ||
    key.includes('.') ||
    key.includes('\0') ||
    FORBIDDEN_PROTOTYPE_KEYS.has(key)
  );
}

export function findUnsafeMongoKeyPath(
  value: unknown,
  currentPath = '$root',
  seen = new WeakSet<object>(),
): string | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }

  if (value instanceof Date || value instanceof RegExp) {
    return null;
  }

  if (seen.has(value)) {
    return null;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findUnsafeMongoKeyPath(value[index], `${currentPath}[${index}]`, seen);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(record)) {
    if (isUnsafeMongoKey(key)) {
      return `${currentPath}.${key}`;
    }
    const found = findUnsafeMongoKeyPath(record[key], `${currentPath}.${key}`, seen);
    if (found !== null) {
      return found;
    }
  }

  return null;
}

export function hasUnsafeMongoKey(value: unknown): boolean {
  return findUnsafeMongoKeyPath(value) !== null;
}

export function assertSafeMongoInput(value: unknown): void {
  const unsafePath = findUnsafeMongoKeyPath(value);
  if (unsafePath !== null) {
    throw new Error(`Unsafe input key detected at ${unsafePath}`);
  }
}

export function safeRecordGuard(value: unknown, ctx: z.RefinementCtx): void {
  const unsafePath = findUnsafeMongoKeyPath(value);
  if (unsafePath !== null) {
    ctx.addIssue({
      code: 'custom',
      message: `Unsafe key detected at ${unsafePath}`,
    });
  }
}

export const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase kebab-case');

export const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a 6-digit hex code like #ff3366');

export const spotifyTrackIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{22}$/, 'Invalid Spotify track ID');

export const safeShortTextSchema = (maxLength = 120) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => !CONTROL_CHARS_SINGLE_LINE_REGEX.test(value), {
      error: 'Text contains invalid control characters',
    });

export const safeOptionalShortTextSchema = (maxLength = 120) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .refine((value) => !CONTROL_CHARS_SINGLE_LINE_REGEX.test(value), {
      error: 'Text contains invalid control characters',
    });

export const safeLongTextSchema = (maxLength = 2000) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => !hasDisallowedMultiLineControlChar(value), {
      error: 'Text contains invalid control characters',
    });

export const safeHttpsUrlSchema = z
  .url()
  .trim()
  .max(1024)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL must use https://');
