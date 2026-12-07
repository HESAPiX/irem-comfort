import type { Request } from 'express';
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './local-store';

const scrypt = promisify(scryptCb);
const SESSION_TTL = 24 * 60 * 60 * 1000;

export function getSessionSecret(): string {
  const secret = process.env.ADMIN_SESSION_SECRET || '';
  if (Buffer.byteLength(secret, 'utf8') < 32) throw new Error('ADMIN_SESSION_SECRET must be at least 32 bytes.');
  return secret;
}

export function validateRuntimeConfig(): void {
  getSessionSecret();
  const hasDbPassword = Boolean(db.prepare('SELECT 1 FROM admin_credentials WHERE id=1').get());
  if (!hasDbPassword && String(process.env.ADMIN_PASSWORD || '').length < 12) {
    throw new Error('Set ADMIN_PASSWORD (12+ characters) before the first server start.');
  }
  const encryptionKey = Buffer.from(process.env.PRIVATE_CATALOG_ENCRYPTION_KEY || '', 'base64');
  if (encryptionKey.length !== 32) throw new Error('PRIVATE_CATALOG_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
}

export function signAdminToken(username: string, createdAt = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ u: username, iat: createdAt, exp: createdAt + SESSION_TTL }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `sess2_${payload}.${sig}`;
}

export function isAdminTokenValid(token: string): boolean {
  if (!token.startsWith('sess2_')) return false;
  const [payload, signature] = token.slice(6).split('.');
  if (!payload || !signature) return false;
  try {
    const expected = createHmac('sha256', getSessionSecret()).update(payload).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof body.u === 'string' && Number(body.exp) > Date.now();
  } catch {
    return false;
  }
}

export function adminTokenFromRequest(req: Request): string {
  const header = req.headers.authorization || '';
  if (/^Bearer\s+/i.test(header)) return header.replace(/^Bearer\s+/i, '').trim();
  return typeof req.body?.token === 'string' ? req.body.token : '';
}

export function isAdminRequest(req: Request): boolean {
  const token = adminTokenFromRequest(req);
  return Boolean(token && isAdminTokenValid(token));
}

function passwordEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function verifyAdminPassword(password: string): Promise<boolean> {
  const row = db.prepare('SELECT password_hash FROM admin_credentials WHERE id=1').get() as { password_hash: string } | undefined;
  if (!row) {
    const configured = process.env.ADMIN_PASSWORD || '';
    return configured.length >= 12 && passwordEqual(password, configured);
  }
  const [scheme, salt, expectedHex] = row.password_hash.split('$');
  if (scheme !== 'scrypt' || !salt || !expectedHex) return false;
  const actual = await scrypt(password, Buffer.from(salt, 'base64url'), 64) as Buffer;
  const expected = Buffer.from(expectedHex, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function updateAdminPassword(password: string): Promise<void> {
  if (password.length < 12) throw new Error('Yönetici parolası en az 12 karakter olmalı.');
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64) as Buffer;
  db.prepare(`INSERT INTO admin_credentials(id,password_hash,updated_at) VALUES(1,?,?)
    ON CONFLICT(id) DO UPDATE SET password_hash=excluded.password_hash,updated_at=excluded.updated_at`)
    .run(`scrypt$${salt.toString('base64url')}$${hash.toString('hex')}`, Date.now());
}
