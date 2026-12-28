import { z } from 'zod';
import { safeHttpsUrlSchema, safeShortTextSchema } from '../security/nosql-guard.js';

export const EmailSchema = z
  .email()
  .trim()
  .toLowerCase()
  .max(254);

export const PasswordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters long')
  .max(128);

export const AuthProviderSchema = z.enum(['local', 'google']);

export const LoginInputSchema = z
  .object({
    email: EmailSchema,
    password: z.string().min(1).max(128),
  })
  .strict();

export const GoogleLoginInputSchema = z
  .object({
    idToken: z.string().trim().min(20).max(4096),
  })
  .strict();

export const RegisterInputSchema = z
  .object({
    email: EmailSchema,
    displayName: safeShortTextSchema(80),
    password: PasswordSchema,
  })
  .strict();

export const UnlockGiftInputSchema = z
  .object({
    passcode: z.string().trim().min(1).max(64),
  })
  .strict();

export const UserRoleSchema = z.enum(['creator', 'admin']);

export const UserPublicDtoSchema = z
  .object({
    id: z.string().min(1),
    email: EmailSchema,
    displayName: z.string(),
    role: UserRoleSchema,
    authProvider: AuthProviderSchema.optional(),
    avatarUrl: safeHttpsUrlSchema.optional(),
    createdAt: z.string(),
  })
  .strict();

export type AuthProvider = z.infer<typeof AuthProviderSchema>;
export type UserRole = z.infer<typeof UserRoleSchema>;
export type LoginInput = z.infer<typeof LoginInputSchema>;
export type GoogleLoginInput = z.infer<typeof GoogleLoginInputSchema>;
export type RegisterInput = z.infer<typeof RegisterInputSchema>;
export type UnlockGiftInput = z.infer<typeof UnlockGiftInputSchema>;
export type UserPublicDto = z.infer<typeof UserPublicDtoSchema>;
