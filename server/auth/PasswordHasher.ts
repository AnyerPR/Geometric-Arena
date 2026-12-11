/**
 * ETAPA 6 — HASH DE CONTRASEÑAS CON ARGON2ID (RFC 9106)
 *
 * - Usa `@noble/hashes/argon2` (`argon2idAsync`) para evitar dependencias binarias nativas
 *   frágiles en Render/Linux y garantizar resistencia real contra fuerza bruta en GPU/ASIC.
 * - Sal aleatoria criptográfica de 16 bytes única por contraseña.
 * - Verificación en tiempo constante (`crypto.timingSafeEqual`).
 * - Formato PHC estándar: `$argon2id$v=19$m=16384,t=2,p=1$<saltB64>$<hashB64>`.
 */

import crypto from 'node:crypto';
import { argon2idAsync } from '@noble/hashes/argon2.js';

const ARGON2_MEMORY_KIB = 16384; // 16 MiB (equilibrio seguro para plan gratuito Render 512 MiB RAM)
const ARGON2_ITERATIONS = 2;
const ARGON2_PARALLELISM = 1;
const ARGON2_HASH_LEN = 32;
const SALT_BYTES = 16;

let cachedDummyHash: string | null = null;

export async function hashPasswordArgon2id(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_BYTES);
  const derived = await argon2idAsync(password, salt, {
    t: ARGON2_ITERATIONS,
    m: ARGON2_MEMORY_KIB,
    p: ARGON2_PARALLELISM,
    dkLen: ARGON2_HASH_LEN,
  });
  const saltB64 = salt.toString('base64url');
  const hashB64 = Buffer.from(derived).toString('base64url');
  return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_ITERATIONS},p=${ARGON2_PARALLELISM}$${saltB64}$${hashB64}`;
}

export async function verifyPasswordArgon2id(
  password: string,
  encodedHash: string
): Promise<boolean> {
  if (typeof encodedHash !== 'string' || !encodedHash.startsWith('$argon2id$')) {
    return false;
  }
  const parts = encodedHash.split('$');
  // ["", "argon2id", "v=19", "m=...,t=...,p=...", saltB64, hashB64]
  if (parts.length !== 6) {
    return false;
  }
  const paramsStr = parts[3];
  const saltB64 = parts[4];
  const hashB64 = parts[5];

  const paramPairs = new Map<string, number>();
  for (const token of paramsStr.split(',')) {
    const [k, v] = token.split('=');
    const num = Number.parseInt(v ?? '', 10);
    if (k && Number.isFinite(num) && num > 0) {
      paramPairs.set(k, num);
    }
  }

  const m = paramPairs.get('m');
  const t = paramPairs.get('t');
  const p = paramPairs.get('p');
  if (!m || !t || !p || m > 65536 || t > 10 || p > 4) {
    return false;
  }

  try {
    const salt = Buffer.from(saltB64, 'base64url');
    const expected = Buffer.from(hashB64, 'base64url');
    if (salt.length < 8 || expected.length < 16) {
      return false;
    }
    const derived = await argon2idAsync(password, salt, {
      t,
      m,
      p,
      dkLen: expected.length,
    });
    const actual = Buffer.from(derived);
    if (actual.length !== expected.length) {
      return false;
    }
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Ejecuta una verificación ficticia con Argon2id cuando el correo no existe,
 * reduciendo diferencias de latencia que permitan enumerar cuentas registradas.
 */
export async function verifyAgainstDummyHash(password: string): Promise<void> {
  if (!cachedDummyHash) {
    cachedDummyHash = await hashPasswordArgon2id('GeometricArenaDummy!99');
  }
  await verifyPasswordArgon2id(password, cachedDummyHash);
}
