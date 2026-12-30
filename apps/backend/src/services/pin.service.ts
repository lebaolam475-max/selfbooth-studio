import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getVnDateString, toVnDateKey } from './time.service.js';

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function generateSessionToken(): string {
  return crypto.randomBytes(20).toString('hex');
}

export function generateOrderCode(db: DatabaseSync): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    const num = crypto.randomInt(1000, 9999);
    const code = `#CL-${num}`;
    const exists = db.prepare('SELECT 1 FROM orders WHERE order_code = ?').get(code);
    if (!exists) return code;
  }
  return `#CL-${Date.now().toString().slice(-5)}`;
}

/**
 * Generates a collision-free 6-digit PIN across all orders whose pin_status = 'UNUSED'
 * (Section 9: shared 2-room one-time PINs).
 */
export function generateUniquePin(db: DatabaseSync): string {
  const unusedPinStmt = db.prepare(
    `SELECT 1 FROM orders WHERE pin_code = ? AND pin_status = 'UNUSED'`
  );
  for (let attempt = 0; attempt < 100; attempt++) {
    const pin = crypto.randomInt(100000, 999999).toString();
    if (!unusedPinStmt.get(pin)) {
      return pin;
    }
  }
  throw new Error('Không thể tạo mã PIN 6 số duy nhất.');
}

/**
 * Generates a one-time session recovery token (REC-XXXX-XXXX) for interrupted shooting sessions.
 */
export function generateRecoveryToken(): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const pick = (n: number) =>
    Array.from({ length: n }, () => alphabet[crypto.randomInt(0, alphabet.length)]).join('');
  return `REC-${pick(4)}-${pick(4)}`;
}

/**
 * Generates an 8-char pairing code formatted as XXXX-XXXX (excluding confusing chars 0/O/1/I).
 */
export function generatePairingCode(): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const pick = (n: number) =>
    Array.from({ length: n }, () => alphabet[crypto.randomInt(0, alphabet.length)]).join('');
  return `${pick(4)}-${pick(4)}`;
}

/**
 * Generates a short, accent-free, unique bank transfer memo for VietQR reconciliation.
 * Example: orderCode "#CL-8429" -> "SB8429"
 */
export function generateTransferCode(db: DatabaseSync, orderCode: string): string {
  const digits = orderCode.replace(/\D/g, '') || crypto.randomInt(1000, 9999).toString();
  const base = `SB${digits}`;
  const checkStmt = db.prepare('SELECT 1 FROM orders WHERE UPPER(transfer_code) = ?');

  if (!checkStmt.get(base)) {
    return base;
  }

  for (let attempt = 0; attempt < 50; attempt++) {
    const suffix = crypto.randomInt(10, 99).toString();
    const candidate = `${base}${suffix}`;
    if (!checkStmt.get(candidate)) {
      return candidate;
    }
  }
  return `SB${Date.now().toString().slice(-6)}`;
}

export function getNextQueueNumber(db: DatabaseSync): number {
  const todayVn = getVnDateString();
  const rows = db
    .prepare(`SELECT queue_number, created_at FROM orders ORDER BY queue_number DESC LIMIT 200`)
    .all() as Array<{ queue_number: number; created_at: string }>;

  let maxQ = 0;
  for (const r of rows) {
    if (toVnDateKey(r.created_at) === todayVn && r.queue_number > maxQ) {
      maxQ = r.queue_number;
    }
  }
  return maxQ + 1;
}
