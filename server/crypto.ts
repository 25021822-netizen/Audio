import crypto from 'node:crypto';
import { getSupabaseSecretKey } from './supabaseConfig.ts';

const EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

function getUploadSigningSecret(): string {
  return (
    process.env.UPLOAD_SIGNING_SECRET?.trim() ||
    getSupabaseSecretKey() ||
    EPHEMERAL_SIGNING_SECRET
  );
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;

  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function signUploadReceipt(id: string, storagePath: string, ownerKey: string): string {
  return crypto
    .createHmac('sha256', getUploadSigningSecret())
    .update(`${id}:${storagePath}:${ownerKey}`)
    .digest('hex');
}

export function verifyUploadReceipt(
  id: string,
  storagePath: string,
  ownerKey: string,
  receipt: string
): boolean {
  if (!receipt || !/^[0-9a-f]{64}$/i.test(receipt)) return false;
  const expectedHex = signUploadReceipt(id, storagePath, ownerKey);
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(receipt, 'hex');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}
