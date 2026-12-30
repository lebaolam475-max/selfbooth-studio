import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { CustomerOrderSummary, CustomerProfile } from '@selfbooth/shared';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import {
  clearSessionCookie,
  getSigningSecret,
  parseCookieHeader,
  safeEqualString,
  setSessionCookie,
} from './auth.service.js';
import { generateId } from './pin.service.js';
import { nowVnIso } from './time.service.js';

export const CUSTOMER_COOKIE_NAME = 'sb_customer_session';
export const CUSTOMER_SESSION_TTL_SECONDS = 5 * 24 * 60 * 60; // 5 days
export const DEFAULT_ALBUM_EXPIRY_DAYS = 5;

interface CustomerJwtPayload {
  sub: string;
  phone: string;
  type: 'CUSTOMER';
  iat: number;
  exp: number;
}

/**
 * Normalizes a Vietnamese phone number:
 * - Removes spaces, dots, hyphens, parentheses
 * - Replaces leading +84 (or 84 when 11 digits) with 0
 * - Validates exact 10-digit format starting with 0
 * Returns normalized 10-digit phone or null if invalid.
 */
export function normalizeVnPhone(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let cleaned = String(raw).trim().replace(/[\s.\-()]+/g, '');
  if (!cleaned) return null;

  if (cleaned.startsWith('+84')) {
    cleaned = `0${cleaned.slice(3)}`;
  } else if (cleaned.startsWith('0084')) {
    cleaned = `0${cleaned.slice(4)}`;
  } else if (cleaned.startsWith('84') && cleaned.length === 11) {
    cleaned = `0${cleaned.slice(2)}`;
  }

  if (!/^0\d{9}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function formatVnPhone(phone: string | null | undefined): string {
  const normalized = normalizeVnPhone(phone ?? '');
  if (!normalized) return String(phone ?? '').trim();
  return `${normalized.slice(0, 4)} ${normalized.slice(4, 7)} ${normalized.slice(7)}`;
}

export function getAlbumExpiryDays(db: DatabaseSync): number {
  const row = db
    .prepare('SELECT album_expiry_days FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { album_expiry_days?: number | null } | undefined;
  const days = Number(row?.album_expiry_days ?? DEFAULT_ALBUM_EXPIRY_DAYS);
  return Number.isFinite(days) && days >= 1 && days <= 365
    ? Math.floor(days)
    : DEFAULT_ALBUM_EXPIRY_DAYS;
}

export function computeOrderExpiresAt(
  baseIso: string | null | undefined,
  days = DEFAULT_ALBUM_EXPIRY_DAYS
): string {
  const parsed = baseIso ? Date.parse(String(baseIso).replace(' ', 'T')) : NaN;
  const startMs = Number.isNaN(parsed) ? Date.now() : parsed;
  return new Date(startMs + days * 86400000).toISOString();
}

export function formatDdMm(isoOrSql: string): string {
  const d = new Date(isoOrSql.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return '--/--';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}

export function computeOrderAlbumMeta(
  db: DatabaseSync,
  order: Record<string, unknown>
): {
  expiry_days: number;
  expires_at: string;
  days_remaining: number;
  is_expired: boolean;
  expires_date_ddmm: string;
  countdown_label: string;
} {
  const expiryDays = getAlbumExpiryDays(db);
  const storedExpiresAt =
    typeof order.expires_at === 'string' && order.expires_at.trim()
      ? order.expires_at.trim()
      : null;

  const baseTime =
    (typeof order.paid_at === 'string' && order.paid_at.trim()) ||
    (typeof order.created_at === 'string' && order.created_at.trim()) ||
    nowVnIso();

  const expiresAt = storedExpiresAt ?? computeOrderExpiresAt(baseTime, expiryDays);
  const expMs = Date.parse(expiresAt);
  const nowMs = Date.now();
  const remainingMs = Number.isNaN(expMs) ? expiryDays * 86400000 : expMs - nowMs;
  const isExpired = remainingMs <= 0;
  const daysRemaining = isExpired ? 0 : Math.max(1, Math.ceil(remainingMs / 86400000));
  const ddmm = formatDdMm(expiresAt);

  const countdownLabel = isExpired
    ? `Đã hết hạn lưu trữ (${ddmm})`
    : `Lưu trữ: ${daysRemaining} ngày còn lại • Hết hạn ${ddmm}`;

  return {
    expiry_days: expiryDays,
    expires_at: expiresAt,
    days_remaining: daysRemaining,
    is_expired: isExpired,
    expires_date_ddmm: ddmm,
    countdown_label: countdownLabel,
  };
}

export function upsertCustomer(
  db: DatabaseSync,
  rawPhone: string,
  name?: string | null
): CustomerProfile | null {
  const phone = normalizeVnPhone(rawPhone);
  if (!phone) return null;

  const cleanName =
    typeof name === 'string' && name.trim() && name.trim() !== 'Khách vãng lai'
      ? name.trim().slice(0, 80)
      : '';
  const loginAt = nowVnIso();

  const existing = db
    .prepare('SELECT id, phone, name, last_login_at, created_at FROM customers WHERE phone = ?')
    .get(phone) as
    | { id: string; phone: string; name: string; last_login_at: string | null; created_at: string }
    | undefined;

  if (existing) {
    const nextName = cleanName || existing.name || `Khách ${formatVnPhone(phone)}`;
    db.prepare(
      `UPDATE customers
       SET name = ?, last_login_at = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(nextName, loginAt, existing.id);
    return {
      id: existing.id,
      phone: existing.phone,
      formatted_phone: formatVnPhone(existing.phone),
      name: nextName,
      last_login_at: loginAt,
      created_at: existing.created_at,
    };
  }

  const id = generateId('cus');
  const finalName = cleanName || `Khách ${formatVnPhone(phone)}`;
  db.prepare(
    `INSERT INTO customers (id, phone, name, last_login_at)
     VALUES (?, ?, ?, ?)`
  ).run(id, phone, finalName, loginAt);

  return {
    id,
    phone,
    formatted_phone: formatVnPhone(phone),
    name: finalName,
    last_login_at: loginAt,
  };
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf-8');
}

export function signCustomerToken(
  db: DatabaseSync,
  customer: { id: string; phone: string },
  ttlSeconds = CUSTOMER_SESSION_TTL_SECONDS
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: CustomerJwtPayload = {
    sub: customer.id,
    phone: customer.phone,
    type: 'CUSTOMER',
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const secret = getSigningSecret(db);
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export function verifyCustomerToken(
  db: DatabaseSync,
  token: string | null | undefined
): CustomerProfile | null {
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

  let decoded: CustomerJwtPayload;
  try {
    decoded = JSON.parse(base64UrlDecode(payload)) as CustomerJwtPayload;
  } catch {
    return null;
  }

  if (
    !decoded ||
    decoded.type !== 'CUSTOMER' ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.phone !== 'string' ||
    typeof decoded.exp !== 'number'
  ) {
    return null;
  }

  if (decoded.exp <= Math.floor(Date.now() / 1000)) {
    return null;
  }

  const row = db
    .prepare('SELECT id, phone, name, last_login_at, created_at FROM customers WHERE id = ? OR phone = ? LIMIT 1')
    .get(decoded.sub, decoded.phone) as
    | { id: string; phone: string; name: string; last_login_at: string | null; created_at: string }
    | undefined;

  if (!row) {
    return {
      id: decoded.sub,
      phone: decoded.phone,
      formatted_phone: formatVnPhone(decoded.phone),
      name: `Khách ${formatVnPhone(decoded.phone)}`,
    };
  }

  return {
    id: row.id,
    phone: row.phone,
    formatted_phone: formatVnPhone(row.phone),
    name: row.name,
    last_login_at: row.last_login_at,
    created_at: row.created_at,
  };
}

export function resolveCustomerAuth(db: DatabaseSync, req: Request): CustomerProfile | null {
  const headerToken =
    typeof req.headers['x-customer-token'] === 'string'
      ? req.headers['x-customer-token'].trim()
      : null;
  if (headerToken) {
    const fromHeader = verifyCustomerToken(db, headerToken);
    if (fromHeader) return fromHeader;
  }

  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[CUSTOMER_COOKIE_NAME];
  if (cookieToken) {
    return verifyCustomerToken(db, cookieToken);
  }
  return null;
}

export function issueCustomerSession(
  db: DatabaseSync,
  req: Request,
  res: Response,
  customer: CustomerProfile
): string {
  const token = signCustomerToken(db, customer, CUSTOMER_SESSION_TTL_SECONDS);
  setSessionCookie(req, res, CUSTOMER_COOKIE_NAME, token, CUSTOMER_SESSION_TTL_SECONDS);
  return token;
}

export function clearCustomerSession(req: Request, res: Response): void {
  clearSessionCookie(req, res, CUSTOMER_COOKIE_NAME);
}

/**
 * Lists all active (non-deleted, non-expired within 5-day retention) orders belonging to a normalized phone.
 */
export function listActiveCustomerOrdersByPhone(
  db: DatabaseSync,
  rawPhone: string
): CustomerOrderSummary[] {
  const phone = normalizeVnPhone(rawPhone);
  if (!phone) return [];

  const rows = db
    .prepare(
      `SELECT o.id, o.order_code, o.pin_code, o.pin_status, o.session_token,
              o.status, o.payment_status, o.payment_method, o.package_name_snapshot,
              o.people_count, o.final_amount, o.total_amount, o.queue_number,
              o.paid_at, o.expires_at, o.created_at, o.customer_phone,
              r.name AS room_name,
              (SELECT COUNT(*) FROM photos p WHERE p.order_id = o.id) AS photos_count
       FROM orders o
       LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
       WHERE o.deleted_at IS NULL
         AND o.status NOT IN ('cancelled', 'expired', 'deleted')
         AND o.payment_status NOT IN ('CANCELLED', 'EXPIRED', 'VOIDED', 'REFUNDED')
         AND replace(replace(replace(o.customer_phone, ' ', ''), '.', ''), '-', '') IN (?, ?, ?)
       ORDER BY COALESCE(o.paid_at, o.created_at) DESC, o.created_at DESC
       LIMIT 30`
    )
    .all(phone, `+84${phone.slice(1)}`, `84${phone.slice(1)}`) as Array<Record<string, unknown>>;

  const result: CustomerOrderSummary[] = [];
  for (const row of rows) {
    const albumMeta = computeOrderAlbumMeta(db, row);
    // Keep orders still within 5-day retention window (or awaiting payment)
    if (albumMeta.is_expired && row.payment_status === 'PAID') {
      continue;
    }
    result.push({
      id: String(row.id),
      order_code: String(row.order_code),
      pin_code: (row.pin_code as string | null) ?? null,
      pin_status: String(row.pin_status) as CustomerOrderSummary['pin_status'],
      session_token: String(row.session_token),
      status: String(row.status) as CustomerOrderSummary['status'],
      payment_status: String(row.payment_status) as CustomerOrderSummary['payment_status'],
      payment_method: String(row.payment_method) as CustomerOrderSummary['payment_method'],
      package_name_snapshot: String(row.package_name_snapshot),
      people_count: Number(row.people_count ?? 2),
      final_amount: Number(row.final_amount ?? row.total_amount ?? 0),
      queue_number: Number(row.queue_number ?? 0),
      room_name: (row.room_name as string | null) ?? null,
      photos_count: Number(row.photos_count ?? 0),
      paid_at: (row.paid_at as string | null) ?? null,
      created_at: String(row.created_at),
      expires_at: albumMeta.expires_at,
      days_remaining: albumMeta.days_remaining,
      expires_date_ddmm: albumMeta.expires_date_ddmm,
    });
  }

  return result;
}
