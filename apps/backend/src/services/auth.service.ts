import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthRole, AuthUser } from '@selfbooth/shared';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';

export const OWNER_COOKIE_NAME = 'sb_owner_session';
export const STAFF_COOKIE_NAME = 'sb_staff_session';

const OWNER_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const STAFF_TTL_SECONDS = 14 * 60 * 60; // 14 hours (full shift)

export interface SessionPayload {
  sub: string;
  role: AuthRole;
  name: string;
  email?: string | null;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthUser;
}

// ============================================================================
// CRYPTO: SCRYPT PASSWORD & PIN HASHING (NEVER PLAIN TEXT)
// ============================================================================
export function hashSecretValue(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export function verifySecretValue(
  plain: string,
  storedHash: string | null | undefined
): boolean {
  if (!plain || !storedHash) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const expected = Buffer.from(expectedHex, 'hex');
    const actual = crypto.scryptSync(plain, salt, expected.length, { N: 16384, r: 8, p: 1 });
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ============================================================================
// BOOTSTRAP: AUTH SECRET & INITIAL OWNER PASSWORD FROM .ENV
// ============================================================================
export function ensureAuthBootstrap(db: DatabaseSync): void {
  const studio = db
    .prepare('SELECT id, owner_password_hash, auth_secret FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as
    | { id: string; owner_password_hash: string | null; auth_secret: string | null }
    | undefined;

  if (!studio) return;

  if (!studio.auth_secret || studio.auth_secret.trim().length < 16) {
    const generatedSecret = crypto.randomBytes(32).toString('hex');
    db.prepare(`UPDATE studios SET auth_secret = ? WHERE id = ?`).run(
      generatedSecret,
      DEFAULT_STUDIO_ID
    );
  }

  // Initialize OWNER password from .env ONLY if not yet configured in SQLite
  if (!studio.owner_password_hash || !studio.owner_password_hash.trim()) {
    const envOwnerPassword = (process.env.OWNER_PASSWORD ?? '').trim();
    if (envOwnerPassword.length >= 6) {
      const hashed = hashSecretValue(envOwnerPassword);
      db.prepare(
        `UPDATE studios SET owner_password_hash = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(hashed, DEFAULT_STUDIO_ID);
    }
  }
}

export function isOwnerSetupRequired(db: DatabaseSync): boolean {
  const row = db
    .prepare('SELECT owner_password_hash FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { owner_password_hash: string | null } | undefined;
  return !(row?.owner_password_hash && row.owner_password_hash.trim().length > 0);
}

export function getSigningSecret(db: DatabaseSync): string {
  const envSecret = (process.env.AUTH_SECRET ?? '').trim();
  if (envSecret.length >= 16) return envSecret;

  const row = db
    .prepare('SELECT auth_secret FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { auth_secret: string | null } | undefined;

  if (row?.auth_secret && row.auth_secret.trim().length >= 16) {
    return row.auth_secret.trim();
  }

  ensureAuthBootstrap(db);
  const refreshed = db
    .prepare('SELECT auth_secret FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { auth_secret: string | null } | undefined;
  return refreshed?.auth_secret?.trim() || 'selfbooth-fallback-secret-change-me';
}

// ============================================================================
// SIGNED JWT-STYLE SESSION TOKENS (HS256) & HTTPONLY COOKIES
// ============================================================================
function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf-8');
}

export function signSessionToken(
  db: DatabaseSync,
  user: AuthUser,
  ttlSeconds?: number
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = ttlSeconds ?? (user.role === 'OWNER' ? OWNER_TTL_SECONDS : STAFF_TTL_SECONDS);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: SessionPayload = {
    sub: user.id,
    role: user.role,
    name: user.name,
    email: user.email ?? null,
    iat: nowSec,
    exp: nowSec + ttl,
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const secret = getSigningSecret(db);
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export function verifySessionToken(
  db: DatabaseSync,
  token: string | null | undefined
): AuthUser | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) return null;

  const secret = getSigningSecret(db);
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');

  if (!safeEqualString(signature, expectedSig)) return null;

  let decoded: SessionPayload;
  try {
    decoded = JSON.parse(base64UrlDecode(payload)) as SessionPayload;
  } catch {
    return null;
  }

  if (
    !decoded ||
    typeof decoded.sub !== 'string' ||
    (decoded.role !== 'OWNER' && decoded.role !== 'STAFF') ||
    typeof decoded.exp !== 'number'
  ) {
    return null;
  }

  if (decoded.exp <= Math.floor(Date.now() / 1000)) {
    return null;
  }

  // Live check: if STAFF logged in as a specific DB staff member, ensure account is still active
  if (decoded.role === 'STAFF' && (decoded.sub.startsWith('usr_') || decoded.sub.startsWith('stf_'))) {
    const memberRow = db
      .prepare(`SELECT id, name, email, is_active FROM staff_members WHERE id = ?`)
      .get(decoded.sub) as
      | { id: string; name: string; email: string | null; is_active: number }
      | undefined;
    if (memberRow) {
      if (!memberRow.is_active) return null;
      return {
        id: memberRow.id,
        name: memberRow.name,
        role: 'STAFF',
        email: memberRow.email,
      };
    }
    const userRow = db
      .prepare(`SELECT id, name, email, is_active FROM users WHERE id = ? AND role = 'staff'`)
      .get(decoded.sub) as
      | { id: string; name: string; email: string | null; is_active: number }
      | undefined;
    if (!userRow || !userRow.is_active) {
      return null;
    }
    return {
      id: userRow.id,
      name: userRow.name,
      role: 'STAFF',
      email: userRow.email,
    };
  }

  return {
    id: decoded.sub,
    name: decoded.name,
    role: decoded.role,
    email: decoded.email ?? null,
  };
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0]?.trim().toLowerCase() === 'https') {
    return true;
  }
  return false;
}

export function setSessionCookie(
  req: Request,
  res: Response,
  cookieName: string,
  token: string,
  maxAgeSeconds: number
): void {
  const attrs = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(req: Request, res: Response, cookieName: string): void {
  const attrs = [
    `${cookieName}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return null;
  const match = auth.trim().match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export function resolveRequestAuth(
  db: DatabaseSync,
  req: Request,
  scope: 'owner' | 'staff' | 'any' = 'any'
): AuthUser | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const bearer = extractBearerToken(req);

  const bearerUser = bearer ? verifySessionToken(db, bearer) : null;
  const ownerCookieUser = verifySessionToken(db, cookies[OWNER_COOKIE_NAME]);
  const staffCookieUser = verifySessionToken(db, cookies[STAFF_COOKIE_NAME]);

  if (scope === 'owner') {
    if (bearerUser?.role === 'OWNER') return bearerUser;
    if (ownerCookieUser?.role === 'OWNER') return ownerCookieUser;
    return null;
  }

  if (scope === 'staff') {
    if (bearerUser) return bearerUser;
    if (staffCookieUser?.role === 'STAFF') return staffCookieUser;
    if (ownerCookieUser?.role === 'OWNER') return ownerCookieUser;
    return null;
  }

  return bearerUser ?? ownerCookieUser ?? staffCookieUser ?? null;
}

export function verifySocketAuth(
  db: DatabaseSync,
  cookieHeader: string | undefined,
  authToken?: string | null,
  scope: 'owner' | 'staff' = 'staff'
): AuthUser | null {
  const cookies = parseCookieHeader(cookieHeader);
  const tokenUser = authToken ? verifySessionToken(db, authToken) : null;
  const ownerUser = verifySessionToken(db, cookies[OWNER_COOKIE_NAME]);
  const staffUser = verifySessionToken(db, cookies[STAFF_COOKIE_NAME]);

  if (scope === 'owner') {
    if (tokenUser?.role === 'OWNER') return tokenUser;
    if (ownerUser?.role === 'OWNER') return ownerUser;
    return null;
  }
  return tokenUser ?? staffUser ?? ownerUser ?? null;
}

// ============================================================================
// EXPRESS MIDDLEWARES (STRICT SERVER-SIDE 401 / 403 ENFORCEMENT)
// ============================================================================
export function requireOwner(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const owner = resolveRequestAuth(db, req, 'owner');
    if (owner && owner.role === 'OWNER') {
      (req as AuthenticatedRequest).auth = owner;
      next();
      return;
    }

    // Distinguish authenticated STAFF (403 Forbidden) vs unauthenticated (401 Unauthorized)
    const anyUser = resolveRequestAuth(db, req, 'any');
    if (anyUser) {
      res.status(403).json({
        error: 'Bạn không có quyền truy cập chức năng này (yêu cầu quyền Chủ Studio / OWNER).',
      });
      return;
    }

    res.status(401).json({
      error: 'Phiên đăng nhập Chủ Studio không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập tại /admin.',
    });
  };
}

export function requireStaffOrOwner(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = resolveRequestAuth(db, req, 'staff');
    if (user && (user.role === 'STAFF' || user.role === 'OWNER')) {
      (req as AuthenticatedRequest).auth = user;
      next();
      return;
    }

    res.status(401).json({
      error: 'Vui lòng đăng nhập ca làm việc tại /staff để thực hiện thao tác này.',
    });
  };
}

export function requireOwnerOrKioskPin(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const owner = resolveRequestAuth(db, req, 'owner');
    if (owner && owner.role === 'OWNER') {
      (req as AuthenticatedRequest).auth = owner;
      next();
      return;
    }

    const kioskPinHeader = req.headers['x-kiosk-staff-pin'];
    const kioskPinQuery = typeof req.query.kiosk_pin === 'string' ? req.query.kiosk_pin : '';
    const candidatePin =
      (typeof kioskPinHeader === 'string' ? kioskPinHeader.trim() : '') || kioskPinQuery.trim();

    if (candidatePin) {
      const studio = db
        .prepare('SELECT staff_pin FROM studios WHERE id = ?')
        .get(DEFAULT_STUDIO_ID) as { staff_pin: string } | undefined;
      if (studio?.staff_pin && safeEqualString(candidatePin, studio.staff_pin)) {
        next();
        return;
      }
    }

    const anyUser = resolveRequestAuth(db, req, 'any');
    if (anyUser) {
      res.status(403).json({
        error: 'Chỉ Chủ Studio (OWNER) hoặc máy Kiosk đã xác thực PIN mới được truy cập.',
      });
      return;
    }

    res.status(401).json({
      error: 'Yêu cầu đăng nhập Chủ Studio (/admin) để truy cập dữ liệu phòng & camera.',
    });
  };
}

// ============================================================================
// STAFF USER HELPERS
// ============================================================================
export function sanitizeUserRow<T extends Record<string, unknown> | undefined>(row: T): T {
  if (!row) return row;
  const { pin_hash, ...rest } = row;
  return {
    ...rest,
    has_pin: Boolean(pin_hash && String(pin_hash).trim()),
  } as unknown as T;
}

export function findStaffByPin(
  db: DatabaseSync,
  pin: string
):
  | { matched: 'staff_active'; user: { id: string; name: string; email: string | null } }
  | { matched: 'staff_locked'; user: { id: string; name: string } }
  | { matched: 'studio_pin' }
  | { matched: 'none' } {
  const cleanPin = pin.trim();
  if (!cleanPin) return { matched: 'none' };

  const staffRows = db
    .prepare(
      `SELECT id, name, email, pin_hash, is_active
       FROM staff_members
       WHERE studio_id = ? AND pin_hash IS NOT NULL`
    )
    .all(DEFAULT_STUDIO_ID) as Array<{
    id: string;
    name: string;
    email: string | null;
    pin_hash: string;
    is_active: number;
  }>;

  for (const row of staffRows) {
    if (verifySecretValue(cleanPin, row.pin_hash)) {
      if (!row.is_active) {
        return { matched: 'staff_locked', user: { id: row.id, name: row.name } };
      }
      return {
        matched: 'staff_active',
        user: { id: row.id, name: row.name, email: row.email },
      };
    }
  }

  const studio = db
    .prepare('SELECT staff_pin FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { staff_pin: string } | undefined;
  if (studio?.staff_pin && safeEqualString(cleanPin, studio.staff_pin)) {
    return { matched: 'studio_pin' };
  }

  return { matched: 'none' };
}

export function isPinUsedByOtherStaff(
  db: DatabaseSync,
  pin: string,
  excludeUserId?: string
): boolean {
  const staffRows = db
    .prepare(
      `SELECT id, pin_hash FROM staff_members WHERE studio_id = ? AND pin_hash IS NOT NULL`
    )
    .all(DEFAULT_STUDIO_ID) as Array<{ id: string; pin_hash: string }>;

  for (const row of staffRows) {
    if (excludeUserId && row.id === excludeUserId) continue;
    if (verifySecretValue(pin, row.pin_hash)) return true;
  }
  return false;
}
