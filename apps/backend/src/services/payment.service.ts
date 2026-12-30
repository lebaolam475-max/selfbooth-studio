import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { generateUniquePin } from './pin.service.js';
import { computeOrderExpiresAt, getAlbumExpiryDays } from './customer-auth.service.js';
import { getVnDateString, nowVnIso, toVnDateKey } from './time.service.js';

export interface StudioBankConfig {
  bank_code: string;
  bank_account_no: string;
  bank_account_name: string;
  qr_expiry_minutes: number;
}

export function getStudioBankConfig(db: DatabaseSync): StudioBankConfig {
  const row = db
    .prepare(
      `SELECT bank_code, bank_account_no, bank_account_name, qr_expiry_minutes
       FROM studios WHERE id = ?`
    )
    .get(DEFAULT_STUDIO_ID) as
    | {
        bank_code?: string | null;
        bank_account_no?: string | null;
        bank_account_name?: string | null;
        qr_expiry_minutes?: number | null;
      }
    | undefined;

  const envExpiry = Number(process.env.QR_EXPIRES_MINUTES);
  const qrExpiryMinutes =
    Number.isFinite(envExpiry) && envExpiry >= 1 && envExpiry <= 120
      ? Math.floor(envExpiry)
      : Number(row?.qr_expiry_minutes) >= 1
        ? Math.floor(Number(row?.qr_expiry_minutes))
        : 15;

  return {
    bank_code: (row?.bank_code ?? '').trim().toUpperCase(),
    bank_account_no: (row?.bank_account_no ?? '').trim(),
    bank_account_name: (row?.bank_account_name ?? '').trim(),
    qr_expiry_minutes: qrExpiryMinutes,
  };
}

export function isBankConfigured(cfg: StudioBankConfig): boolean {
  return Boolean(cfg.bank_code && cfg.bank_account_no && cfg.bank_account_name);
}

export function buildVietQrPayload(
  db: DatabaseSync,
  transferCode: string,
  amount: number,
  expiresAt?: string | null
) {
  const cfg = getStudioBankConfig(db);
  const configured = isBankConfigured(cfg);
  const roundedAmount = Math.max(0, Math.round(amount));
  const memo = transferCode.trim().toUpperCase();
  const qrImageUrl = configured
    ? `https://img.vietqr.io/image/${encodeURIComponent(cfg.bank_code)}-${encodeURIComponent(cfg.bank_account_no)}-compact2.png?amount=${roundedAmount}&addInfo=${encodeURIComponent(memo)}&accountName=${encodeURIComponent(cfg.bank_account_name)}`
    : '';

  return {
    bank_code: cfg.bank_code,
    bank_account_no: cfg.bank_account_no,
    bank_account_name: cfg.bank_account_name,
    amount: roundedAmount,
    transfer_content: memo,
    qr_image_url: qrImageUrl,
    expires_at: expiresAt ?? null,
    configured,
  };
}

export function decorateOrderRow<T extends Record<string, unknown> | undefined>(row: T): T {
  if (!row) return row;
  const finalAmount = Number(row.final_amount ?? row.total_amount ?? 0);
  const statusStr = String(row.status ?? 'waiting');
  const rawFolderId = typeof row.drive_folder_id === 'string' ? row.drive_folder_id.trim() : '';
  const rawFolderUrl = typeof row.drive_folder_url === 'string' ? row.drive_folder_url.trim() : '';
  const derivedFolderUrl =
    rawFolderUrl ||
    (rawFolderId && !rawFolderId.includes('\\') && !rawFolderId.includes('/')
      ? `https://drive.google.com/drive/folders/${rawFolderId}?usp=sharing`
      : null);
  return {
    ...row,
    final_amount: finalAmount,
    total_amount: finalAmount,
    order_status: statusStr.toUpperCase(),
    hidden_from_board: Boolean(row.hidden_from_board),
    drive_folder_url: derivedFolderUrl,
  };
}

/**
 * Transitions all expired PENDING_PAYMENT orders to EXPIRED and releases their voucher usage.
 * Safe to call repeatedly; returns array of expired order IDs.
 */
export function expireStaleQrOrders(db: DatabaseSync): string[] {
  const pending = db
    .prepare(
      `SELECT id, qr_expires_at, voucher_id
       FROM orders
       WHERE payment_status = 'PENDING_PAYMENT' AND qr_expires_at IS NOT NULL AND deleted_at IS NULL`
    )
    .all() as Array<{ id: string; qr_expires_at: string; voucher_id: string | null }>;

  const nowMs = Date.now();
  const expiredIds: string[] = [];

  for (const row of pending) {
    const expMs = Date.parse(row.qr_expires_at);
    if (!Number.isNaN(expMs) && expMs <= nowMs) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const res = db
          .prepare(
            `UPDATE orders
             SET payment_status = 'EXPIRED',
                 status = 'expired',
                 pin_code = NULL,
                 pin_status = 'CANCELLED',
                 updated_at = datetime('now', 'localtime')
             WHERE id = ? AND payment_status = 'PENDING_PAYMENT'`
          )
          .run(row.id);

        if (res.changes === 1) {
          if (row.voucher_id) {
            db.prepare(
              `UPDATE vouchers SET used_count = MAX(0, used_count - 1) WHERE id = ?`
            ).run(row.voucher_id);
            db.prepare(`DELETE FROM voucher_usages WHERE order_id = ?`).run(row.id);
          }
          expiredIds.push(row.id);
        }
        db.exec('COMMIT');
      } catch {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
      }
    }
  }

  return expiredIds;
}

export type ApprovePaymentResult =
  | { ok: true; order: Record<string, unknown> }
  | { ok: false; statusCode: number; error: string };

/**
 * Atomic payment approval for PENDING_PAYMENT orders (prevents double-click / race conditions).
 * Transitions PENDING_PAYMENT -> PAID, status -> 'waiting', generates 6-digit UNUSED PIN,
 * sets paid_at (Asia/Ho_Chi_Minh ISO) and approved_by.
 */
export function approveOrderPayment(
  db: DatabaseSync,
  orderId: string,
  opts: {
    approvedBy: string;
    paymentReference?: string | null;
    providerTxId?: string | null;
    paymentMethod?: 'CASH' | 'VIETQR';
    shiftId?: string | null;
    staffId?: string | null;
  }
): ApprovePaymentResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(orderId) as Record<string, unknown> | undefined;

    if (!existing) {
      db.exec('ROLLBACK');
      return { ok: false, statusCode: 404, error: 'Không tìm thấy đơn hàng.' };
    }

    const curPaymentStatus = String(existing.payment_status ?? '');
    if (curPaymentStatus === 'PAID') {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 409,
        error: 'Đơn hàng này đã được duyệt thanh toán trước đó.',
      };
    }

    if (curPaymentStatus === 'EXPIRED' || curPaymentStatus === 'CANCELLED') {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 410,
        error:
          curPaymentStatus === 'EXPIRED'
            ? 'Mã QR thanh toán đã hết hạn. Vui lòng tạo đơn QR mới.'
            : 'Đơn hàng này đã bị hủy.',
      };
    }

    if (curPaymentStatus !== 'PENDING_PAYMENT') {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 409,
        error: 'Đơn hàng không ở trạng thái chờ thanh toán.',
      };
    }

    // Check QR expiry right inside the transaction
    const qrExpiresAt = existing.qr_expires_at as string | null;
    if (qrExpiresAt) {
      const expMs = Date.parse(qrExpiresAt);
      if (!Number.isNaN(expMs) && expMs <= Date.now()) {
        db.prepare(
          `UPDATE orders
           SET payment_status = 'EXPIRED', status = 'expired',
               pin_code = NULL, pin_status = 'CANCELLED',
               updated_at = datetime('now', 'localtime')
           WHERE id = ? AND payment_status = 'PENDING_PAYMENT'`
        ).run(orderId);
        if (existing.voucher_id) {
          db.prepare(
            `UPDATE vouchers SET used_count = MAX(0, used_count - 1) WHERE id = ?`
          ).run(existing.voucher_id as string);
          db.prepare(`DELETE FROM voucher_usages WHERE order_id = ?`).run(orderId);
        }
        db.exec('COMMIT');
        return {
          ok: false,
          statusCode: 410,
          error: 'Mã QR thanh toán đã hết hạn (quá 15 phút). Vui lòng tạo đơn QR mới.',
        };
      }
    }

    const pinCode = generateUniquePin(db);
    const paidAt = nowVnIso();
    const expiresAt = computeOrderExpiresAt(paidAt, getAlbumExpiryDays(db));
    const method = opts.paymentMethod ?? (String(existing.payment_method || 'VIETQR').toUpperCase() === 'CASH' ? 'CASH' : 'VIETQR');
    const approvedBy = opts.approvedBy.trim() || 'Thu ngân quầy';
    const paymentRef = opts.paymentReference?.trim() || null;
    const providerTxId = opts.providerTxId?.trim() || null;
    const shiftId = opts.shiftId ?? null;
    const staffId = opts.staffId ?? null;

    const upd = db
      .prepare(
        `UPDATE orders
         SET payment_status = 'PAID',
             status = 'waiting',
             pin_code = ?,
             pin_status = 'UNUSED',
             bound_room_id = NULL,
             locked_room_id = NULL,
             paid_at = ?,
             expires_at = ?,
             approved_by = ?,
             payment_method = ?,
             payment_reference = COALESCE(?, payment_reference),
             provider_tx_id = COALESCE(?, provider_tx_id),
             shift_id = COALESCE(?, shift_id),
             staff_id = COALESCE(?, staff_id),
             updated_at = datetime('now', 'localtime')
         WHERE id = ? AND payment_status = 'PENDING_PAYMENT'`
      )
      .run(pinCode, paidAt, expiresAt, approvedBy, method, paymentRef, providerTxId, shiftId, staffId, orderId);

    if (upd.changes !== 1) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 409,
        error: 'Đơn hàng đã được xử lý bởi thao tác khác.',
      };
    }

    db.exec('COMMIT');

    const updated = db
      .prepare(
        `SELECT o.*, r.name AS room_name
         FROM orders o
         LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
         WHERE o.id = ?`
      )
      .get(orderId) as Record<string, unknown>;

    return { ok: true, order: decorateOrderRow(updated)! };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    return {
      ok: false,
      statusCode: 500,
      error: `Lỗi duyệt thanh toán: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}

export function cancelPendingQrOrder(
  db: DatabaseSync,
  orderId: string
): ApprovePaymentResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare('SELECT id, payment_status, voucher_id FROM orders WHERE id = ?')
      .get(orderId) as
      | { id: string; payment_status: string; voucher_id: string | null }
      | undefined;

    if (!existing) {
      db.exec('ROLLBACK');
      return { ok: false, statusCode: 404, error: 'Không tìm thấy đơn hàng.' };
    }
    if (existing.payment_status !== 'PENDING_PAYMENT') {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 409,
        error: 'Chỉ có thể hủy đơn QR đang ở trạng thái chờ thanh toán (PENDING_PAYMENT).',
      };
    }

    db.prepare(
      `UPDATE orders
       SET payment_status = 'CANCELLED',
           status = 'cancelled',
           pin_code = NULL,
           pin_status = 'CANCELLED',
           updated_at = datetime('now', 'localtime')
       WHERE id = ? AND payment_status = 'PENDING_PAYMENT'`
    ).run(orderId);

    if (existing.voucher_id) {
      db.prepare(`UPDATE vouchers SET used_count = MAX(0, used_count - 1) WHERE id = ?`).run(
        existing.voucher_id
      );
      db.prepare(`DELETE FROM voucher_usages WHERE order_id = ?`).run(orderId);
    }

    db.exec('COMMIT');

    const updated = db
      .prepare(
        `SELECT o.*, r.name AS room_name
         FROM orders o
         LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
         WHERE o.id = ?`
      )
      .get(orderId) as Record<string, unknown>;

    return { ok: true, order: decorateOrderRow(updated)! };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    return {
      ok: false,
      statusCode: 500,
      error: `Lỗi hủy đơn QR: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}

export interface TodayRevenueStats {
  date_vn: string;
  total_orders: number;
  total_revenue: number;
  cash_revenue: number;
  vietqr_revenue: number;
  pending_qr_count: number;
}

/**
 * Computes Today's header summary strictly in Vietnam timezone (Asia/Ho_Chi_Minh).
 * ONLY counts orders with payment_status = 'PAID' and deleted_at IS NULL whose paid_at falls on today (VN date).
 * Archived orders (hidden_from_board = 1, deleted_at IS NULL) ARE preserved in revenue.
 */
export function getTodayRevenueStats(db: DatabaseSync): TodayRevenueStats {
  const todayVn = getVnDateString();
  const paidRows = db
    .prepare(
      `SELECT final_amount, total_amount, payment_method, paid_at
       FROM orders
       WHERE payment_status = 'PAID' AND paid_at IS NOT NULL AND deleted_at IS NULL`
    )
    .all() as Array<{
    final_amount: number;
    total_amount: number;
    payment_method: string;
    paid_at: string;
  }>;

  let totalOrders = 0;
  let totalRevenue = 0;
  let cashRevenue = 0;
  let vietqrRevenue = 0;

  for (const row of paidRows) {
    if (toVnDateKey(row.paid_at) !== todayVn) continue;
    const amt = Number(row.final_amount ?? row.total_amount ?? 0);
    totalOrders += 1;
    totalRevenue += amt;
    if (String(row.payment_method).toUpperCase() === 'VIETQR') {
      vietqrRevenue += amt;
    } else {
      cashRevenue += amt;
    }
  }

  const pendingRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM orders WHERE payment_status = 'PENDING_PAYMENT' AND deleted_at IS NULL`
    )
    .get() as { cnt: number };

  return {
    date_vn: todayVn,
    total_orders: totalOrders,
    total_revenue: totalRevenue,
    cash_revenue: cashRevenue,
    vietqr_revenue: vietqrRevenue,
    pending_qr_count: pendingRow?.cnt ?? 0,
  };
}
