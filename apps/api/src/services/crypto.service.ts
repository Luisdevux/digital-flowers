import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// OWASP Password Storage Cheat Sheet compliant scrypt parameters (RFC 7914)
const SCRYPT_N = 32768; // 2^15
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_SALT_LENGTH = 16;
const SCRYPT_MAX_MEM = 64 * 1024 * 1024; // 64 MiB

function deriveScryptKey(
  plain: string,
  salt: Buffer,
  options: { N: number; r: number; p: number; keyLength: number },
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      plain,
      salt,
      options.keyLength,
      {
        N: options.N,
        r: options.r,
        p: options.p,
        maxmem: SCRYPT_MAX_MEM,
      },
      (err, derivedKey) => {
        if (err !== null) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

export class CryptoService {
  async hashSecret(plain: string): Promise<string> {
    const salt = randomBytes(SCRYPT_SALT_LENGTH);
    const derived = await deriveScryptKey(plain, salt, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      keyLength: SCRYPT_KEY_LENGTH,
    });
    return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  }

  async verifySecret(storedHash: string, plain: string): Promise<boolean> {
    try {
      const parts = storedHash.split('$');
      if (parts.length !== 6 || parts[0] !== 'scrypt') {
        return false;
      }
      const n = Number.parseInt(parts[1] ?? '', 10);
      const r = Number.parseInt(parts[2] ?? '', 10);
      const p = Number.parseInt(parts[3] ?? '', 10);
      const saltB64 = parts[4] ?? '';
      const hashB64 = parts[5] ?? '';

      if (
        !Number.isInteger(n) ||
        n < 16384 ||
        n > 131072 ||
        (n & (n - 1)) !== 0 ||
        !Number.isInteger(r) ||
        r < 1 ||
        r > 16 ||
        !Number.isInteger(p) ||
        p < 1 ||
        p > 8 ||
        saltB64.length === 0 ||
        hashB64.length === 0
      ) {
        return false;
      }

      const salt = Buffer.from(saltB64, 'base64url');
      const expected = Buffer.from(hashB64, 'base64url');
      if (salt.length < 16 || expected.length < 16 || expected.length > 64) {
        return false;
      }

      const derived = await deriveScryptKey(plain, salt, {
        N: n,
        r,
        p,
        keyLength: expected.length,
      });
      if (derived.length !== expected.length) {
        return false;
      }
      return timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  generateOpaqueToken(bytes = 32): string {
    return randomBytes(bytes).toString('base64url');
  }

  sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }

  timingSafeEqualStrings(a: string, b: string): boolean {
    const bufferA = Buffer.from(a, 'utf8');
    const bufferB = Buffer.from(b, 'utf8');
    if (bufferA.length !== bufferB.length) {
      return false;
    }
    return timingSafeEqual(bufferA, bufferB);
  }
}
