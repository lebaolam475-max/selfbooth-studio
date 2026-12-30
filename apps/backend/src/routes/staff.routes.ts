import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import type { AuthUser } from '@selfbooth/shared';
import {
  clearSessionCookie,
  ensureAuthBootstrap,
  findStaffByPin,
  OWNER_COOKIE_NAME,
  requireStaffOrOwner,
  resolveRequestAuth,
  setSessionCookie,
  signSessionToken,
  STAFF_COOKIE_NAME,
  type AuthenticatedRequest,
} from '../services/auth.service.js';
import { getNetworkInfo } from '../services/network.service.js';
import {
  approveOrderPayment,
  buildVietQrPayload,
  cancelPendingQrOrder,
  decorateOrderRow,
  expireStaleQrOrders,
  getStudioBankConfig,
  getTodayRevenueStats,
  isBankConfigured,
} from '../services/payment.service.js';
import {
  generateId,
  generateOrderCode,
  generateSessionToken,
  generateTransferCode,
  generateUniquePin,
  getNextQueueNumber,
} from '../services/pin.service.js';
import { printOrderReceipt, triggerAutoPrintReceipt } from '../services/printer.service.js';
import {
  calculateOrderPricing,
  validateVoucher,
  type PackageRow,
} from '../services/pricing.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { getActiveShootingOrderForRoom } from '../services/room-session.service.js';
import {
  closeActiveShift,
  getOpenShiftRow,
  openOrResumeShift,
  recalculateShiftTotals,
  toStaffShiftSummary,
} from '../services/shift.service.js';
import { sendShiftCloseTelegramReport } from '../services/telegram.service.js';
import { nowVnIso } from '../services/time.service.js';
import {
  computeOrderExpiresAt,
  getAlbumExpiryDays,
  normalizeVnPhone,
  upsertCustomer,
} from '../services/customer-auth.service.js';
import { getEnrichedRooms } from './rooms.routes.js';

const CARD_TINTS = ['#FFF8E7', '#FFE4EC', '#E0F2FE', '#F3E8FF', '#E6FBF0'];

const staffPaymentMethodSchema = z
  .string()
  .default('CASH')
  .transform((v) => v.trim().toUpperCase())
  .pipe(z.enum(['CASH', 'VIETQR']));

const staffCreateOrderSchema = z.object({
  customer_name: z.string().max(80).optional().default(''),
  customer_phone: z.string().max(20).optional().default(''),
  package_id: z.string().min(1, 'Vui lòng chọn gói chụp.'),
  people_count: z.number().int().min(1).max(30).default(2),
  extra_prints_count: z.number().int().min(0).max(50).default(0),
  voucher_code: z.string().nullable().optional(),
  payment_method: staffPaymentMethodSchema,
  notes: z.string().max(300).optional().default(''),
});

const staffApproveSchema = z.object({
  payment_reference: z.string().max(120).nullable().optional(),
});

const openShiftSchema = z.object({
  pin: z.string().regex(/^\d{4,8}$/, 'Mã PIN nhân viên phải gồm 4–8 chữ số.').optional(),
  opening_cash: z.number().int().min(0).max(500_000_000).optional().default(0),
  shift_label: z.string().max(60).optional(),
  shift_name: z.string().max(60).optional(),
});

const closeShiftSchema = z.object({
  actual_cash_counted: z.number().int().min(0, 'Tiền mặt thực tế không được âm.').max(500_000_000),
  handoff_note: z.string().max(500).optional().default(''),
});

function getStaffRoomsSummary(db: DatabaseSync) {
  const rooms = db
    .prepare(
      `SELECT id, code, name, accent_color, device_online, live_status
       FROM rooms ORDER BY code ASC`
    )
    .all() as Array<{
    id: string;
    code: string;
    name: string;
    accent_color: string;
    device_online: number;
    live_status: string;
  }>;

  return rooms.map((room) => {
    const active = getActiveShootingOrderForRoom(db, room.id);
    const effectiveLiveStatus =
      room.live_status === 'maintenance' ? 'maintenance' : active ? 'shooting' : 'idle';

    return {
      ...room,
      live_status: effectiveLiveStatus,
      active_order: active
        ? {
            ends_at: active.ends_at,
            duration_minutes: active.duration_minutes,
            package_name_snapshot: active.package_name_snapshot,
          }
        : null,
    };
  });
}

function getStaffWaitingOrders(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT id, order_code, pin_code, pin_status, session_token,
              customer_name, customer_phone, package_name_snapshot,
              duration_minutes, included_prints, people_count,
              final_amount, payment_method, approved_by, created_at, paid_at
       FROM orders
       WHERE payment_status = 'PAID'
         AND pin_status = 'UNUSED'
         AND status = 'waiting'
         AND deleted_at IS NULL
       ORDER BY created_at DESC`
    )
    .all();
}

function getStaffIssuedOrdersInShift(db: DatabaseSync, shiftId: string | null) {
  if (!shiftId) {
    return getStaffWaitingOrders(db);
  }
  return db
    .prepare(
      `SELECT id, order_code, pin_code, pin_status, session_token,
              customer_name, customer_phone, package_name_snapshot,
              duration_minutes, included_prints, people_count,
              final_amount, payment_method, approved_by, created_at, paid_at
       FROM orders
       WHERE shift_id = ?
         AND payment_status = 'PAID'
         AND deleted_at IS NULL
       ORDER BY paid_at DESC, created_at DESC`
    )
    .all(shiftId);
}

function getStaffPendingQrOrders(db: DatabaseSync) {
    const rows = db
    .prepare(
      `SELECT id, order_code, customer_name, customer_phone,
              package_name_snapshot, people_count, final_amount, total_amount,
              payment_method, transfer_code, qr_expires_at, created_at
       FROM orders
       WHERE payment_status = 'PENDING_PAYMENT'
         AND deleted_at IS NULL
       ORDER BY created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((row) => {
    const amount = Number(row.final_amount ?? row.total_amount ?? 0);
    const transferCode = String(
      row.transfer_code || `SB${String(row.order_code).replace(/\D/g, '')}`
    );
    return {
      id: row.id,
      order_code: row.order_code,
      customer_name: row.customer_name,
      customer_phone: row.customer_phone,
      package_name_snapshot: row.package_name_snapshot,
      people_count: Number(row.people_count ?? 2),
      final_amount: amount,
      payment_method: String(row.payment_method || 'VIETQR'),
      transfer_code: transferCode,
      qr_expires_at: row.qr_expires_at ?? null,
      created_at: row.created_at,
      vietqr: buildVietQrPayload(db, transferCode, amount, row.qr_expires_at as string | null),
    };
  });
}

export function createStaffRouter(db: DatabaseSync): Router {
  const router = Router();

  /**
   * 0. Open or Resume Shift (accepts personal PIN + opening_cash, OR uses existing STAFF session).
   * Placed before requireStaffOrOwner so staff can log in & open shift in one atomic step.
   */
  router.post('/shifts/open', (req, res) => {
    ensureAuthBootstrap(db);
    const parsed = openShiftSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Dữ liệu mở ca không hợp lệ.',
      });
      return;
    }

    let staffUser: AuthUser | null = null;
    let staffDbId: string | null = null;

    if (parsed.data.pin) {
      const match = findStaffByPin(db, parsed.data.pin);
      if (match.matched === 'staff_locked') {
        res.status(403).json({
          error: `Tài khoản nhân viên "${match.user.name}" đang bị khóa. Vui lòng liên hệ Chủ studio.`,
        });
        return;
      }
      if (match.matched === 'none') {
        res.status(401).json({ error: 'Mã PIN nhân viên không chính xác.' });
        return;
      }
      if (match.matched === 'staff_active') {
        staffDbId = match.user.id;
        staffUser = {
          id: match.user.id,
          name: match.user.name,
          role: 'STAFF',
          email: match.user.email,
        };
      } else {
        staffDbId = null;
        staffUser = {
          id: 'staff_counter',
          name: parsed.data.shift_name?.trim() || 'Nhân viên quầy',
          role: 'STAFF',
          email: null,
        };
      }
    } else {
      const existingAuth = resolveRequestAuth(db, req, 'staff');
      if (!existingAuth) {
        res.status(401).json({ error: 'Vui lòng nhập mã PIN nhân viên để mở ca.' });
        return;
      }
      staffUser = existingAuth;
      staffDbId = existingAuth.id.startsWith('usr_') || existingAuth.id.startsWith('stf_')
        ? existingAuth.id
        : null;
    }

    const shiftRes = openOrResumeShift(db, {
      staffId: staffDbId,
      staffName: staffUser.name,
      openingCash: 0,
      shiftLabel: parsed.data.shift_label,
    });

    if (!shiftRes.ok) {
      res.status(shiftRes.statusCode).json({ error: shiftRes.error });
      return;
    }

    if (parsed.data.pin) {
      const token = signSessionToken(db, staffUser);
      clearSessionCookie(req, res, OWNER_COOKIE_NAME);
      setSessionCookie(req, res, STAFF_COOKIE_NAME, token, 14 * 60 * 60);
    }

    const blindShift = toStaffShiftSummary(db, shiftRes.shift);
    realtimeHub.emitAdmin('shift:updated', {
      shift_id: shiftRes.shift.id,
      action: shiftRes.resumed ? 'resumed' : 'opened',
    });
    realtimeHub.emitStaff('staff:updated', { reason: 'shift_opened', shift_id: shiftRes.shift.id });

    res.status(shiftRes.resumed ? 200 : 201).json({
      ok: true,
      resumed: shiftRes.resumed,
      user: staffUser,
      role: staffUser.role,
      shift: blindShift,
    });
  });

  // Strictly require STAFF or OWNER session on every other /api/staff/* endpoint
  router.use(requireStaffOrOwner(db));

  /**
   * 0b. Close current OPEN shift (blind mode: does NOT return expected_cash or cash_diff to /staff).
   */
  router.post('/shifts/close', (req, res) => {
    const parsed = closeShiftSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Vui lòng nhập số tiền mặt thực tế đếm được trong két.',
      });
      return;
    }

    const actor = (req as AuthenticatedRequest).auth!;
    const closeRes = closeActiveShift(db, {
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      actualCashCounted: parsed.data.actual_cash_counted,
      handoffNote: parsed.data.handoff_note,
    });

    if (!closeRes.ok) {
      res.status(closeRes.statusCode).json({ error: closeRes.error });
      return;
    }

    clearSessionCookie(req, res, STAFF_COOKIE_NAME);
    if (actor.role !== 'OWNER') {
      clearSessionCookie(req, res, OWNER_COOKIE_NAME);
    }

    realtimeHub.emitAdmin('shift:updated', {
      shift_id: closeRes.shift.id,
      action: 'closed',
    });
    realtimeHub.emitStaff('staff:updated', { reason: 'shift_closed', shift_id: closeRes.shift.id });

    // Fire Telegram shift report asynchronously (non-blocking)
    void sendShiftCloseTelegramReport(db, closeRes.shift).catch(() => {});

    // Blind response: never leak expected_cash, vietqr, or cash_diff to /staff
    res.json({
      ok: true,
      closed_shift_id: closeRes.shift.id,
      total_orders: closeRes.shift.total_orders,
      ended_at: closeRes.shift.ended_at,
    });
  });

  /**
   * 1. Live overview for /staff:
   * - Current OPEN shift summary (strictly blind: no revenue totals!)
   * - Room 1 & Room 2 status (Trống / Đang chụp - thời gian còn lại / Mất kết nối)
   * - PAID + UNUSED waiting orders (for calling customers & reprinting PIN receipts)
   * - Shift issued orders (all PAID orders created/approved in current shift)
   * - PENDING_PAYMENT VietQR orders (for transfer verification & approval)
   * - Active packages for POS form
   * NEVER returns daily revenue totals or admin analytics!
   */
  router.get('/overview', (_req, res) => {
    expireStaleQrOrders(db);

    const studioRow = db
      .prepare('SELECT name, brand_short, address, phone FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as
      | { name: string; brand_short: string; address: string; phone: string }
      | undefined;

    const bankCfg = getStudioBankConfig(db);
    const netInfo = getNetworkInfo();
    const openShift = getOpenShiftRow(db);

    const packages = db
      .prepare(`SELECT * FROM packages WHERE status = 'active' ORDER BY sort_order ASC, created_at ASC`)
      .all();

    res.json({
      studio: {
        name: studioRow?.name ?? 'SELFBOOTH STUDIO',
        brand_short: studioRow?.brand_short ?? 'SELFBOOTH',
        address: studioRow?.address ?? '',
        phone: studioRow?.phone ?? '',
        bank_configured: isBankConfigured(bankCfg),
        bank_code: bankCfg.bank_code,
        bank_account_no: bankCfg.bank_account_no,
        bank_account_name: bankCfg.bank_account_name,
        qr_expiry_minutes: bankCfg.qr_expiry_minutes,
        public_base_url: netInfo.public_base_url,
      },
      current_shift: toStaffShiftSummary(db, openShift),
      rooms: getStaffRoomsSummary(db),
      waiting_orders: getStaffWaitingOrders(db),
      shift_issued_orders: getStaffIssuedOrdersInShift(db, openShift?.id ?? null),
      pending_qr_orders: getStaffPendingQrOrders(db),
      packages,
    });
  });

  /**
   * 2a. Active packages only (never exposes hidden packages).
   */
  router.get('/packages', (_req, res) => {
    const packages = db
      .prepare(`SELECT * FROM packages WHERE status = 'active' ORDER BY sort_order ASC, created_at ASC`)
      .all();
    res.json({ packages });
  });

  /**
   * 2b. Validate voucher code for counter POS.
   */
  router.post('/vouchers/validate', (req, res) => {
    const code = String(req.body?.code ?? '');
    const subtotal = Number(req.body?.subtotal ?? 0);
    const result = validateVoucher(db, code, subtotal);
    if (!result.valid) {
      res.status(400).json({ valid: false, error: result.error });
      return;
    }
    res.json({
      valid: true,
      voucher: {
        code: result.voucher?.code,
        discount_type: result.voucher?.discount_type,
        discount_value: result.voucher?.discount_value,
      },
      discount_amount: result.discountAmount,
      final_amount: Math.max(0, subtotal - result.discountAmount),
    });
  });

  /**
   * 2c. Preview order pricing for counter POS.
   */
  router.post('/orders/preview-price', (req, res) => {
    const pkg = db
      .prepare(`SELECT * FROM packages WHERE id = ? AND status = 'active'`)
      .get(req.body?.package_id) as PackageRow | undefined;
    if (!pkg) {
      res.status(404).json({ error: 'Không tìm thấy gói chụp đang bán.' });
      return;
    }
    const pricing = calculateOrderPricing(
      db,
      pkg,
      Number(req.body?.people_count ?? pkg.default_people),
      Number(req.body?.extra_prints_count ?? 0),
      req.body?.voucher_code
    );
    res.json({ pricing });
  });

  /**
   * 2d. Create counter POS order (CASH -> PAID + 6-digit UNUSED PIN; VIETQR -> PENDING_PAYMENT locked).
   * Returns NO revenue stats!
   */
  router.post('/orders', (req, res) => {
    expireStaleQrOrders(db);

    const parsed = staffCreateOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Dữ liệu đơn hàng không hợp lệ.',
      });
      return;
    }
    const d = parsed.data;

    const pkg = db
      .prepare(`SELECT * FROM packages WHERE id = ? AND status = 'active'`)
      .get(d.package_id) as PackageRow | undefined;
    if (!pkg) {
      res.status(404).json({ error: 'Gói chụp không tồn tại hoặc đã tạm ngưng.' });
      return;
    }

    const pricing = calculateOrderPricing(
      db,
      pkg,
      d.people_count,
      d.extra_prints_count,
      d.voucher_code
    );
    if (d.voucher_code && d.voucher_code.trim() && pricing.voucher_error) {
      res.status(400).json({ error: pricing.voucher_error });
      return;
    }

    const isVietQr = d.payment_method === 'VIETQR';
    const bankCfg = getStudioBankConfig(db);
    if (isVietQr && !isBankConfigured(bankCfg)) {
      res.status(400).json({
        error:
          'Chủ studio chưa cấu hình tài khoản ngân hàng nhận VietQR. Vui lòng báo Chủ studio cài đặt.',
      });
      return;
    }

    const actor = (req as AuthenticatedRequest).auth;
    const actorName = actor?.name || 'Nhân viên quầy';
    const openShift = getOpenShiftRow(db);
    const activeShiftId = openShift?.id ?? null;
    const activeStaffId =
      openShift?.staff_id ??
      (actor?.id && (actor.id.startsWith('usr_') || actor.id.startsWith('stf_'))
        ? (db.prepare(`SELECT id FROM staff_members WHERE id = ?`).get(actor.id) as { id: string } | undefined)?.id ?? null
        : null);

    const id = generateId('ord');
    const orderCode = generateOrderCode(db);
    const sessionToken = generateSessionToken();
    const queueNumber = getNextQueueNumber(db);
    const tint = CARD_TINTS[queueNumber % CARD_TINTS.length];
    const finalAmount = pricing.total_amount;

    const customerName = d.customer_name.trim() || 'Khách vãng lai';
    const normalizedPhone = normalizeVnPhone(d.customer_phone);
    const customerPhone = normalizedPhone ?? (d.customer_phone.trim() || '---');
    if (normalizedPhone) {
      upsertCustomer(db, normalizedPhone, customerName);
    }

    const pinCode = isVietQr ? null : generateUniquePin(db);
    const pinStatus = isVietQr ? 'LOCKED_UNPAID' : 'UNUSED';
    const paymentStatus = isVietQr ? 'PENDING_PAYMENT' : 'PAID';
    const orderStatus = isVietQr ? 'awaiting_payment' : 'waiting';
    const transferCode = isVietQr ? generateTransferCode(db, orderCode) : null;
    const qrExpiresAt = isVietQr
      ? new Date(Date.now() + bankCfg.qr_expiry_minutes * 60 * 1000).toISOString()
      : null;
    const paidAt = isVietQr ? null : nowVnIso();
    const expiresAt = paidAt ? computeOrderExpiresAt(paidAt, getAlbumExpiryDays(db)) : null;
    const approvedBy = isVietQr ? null : `${actorName} (Tiền mặt)`;

    db.prepare(
      `INSERT INTO orders (
        id, studio_id, order_code, pin_code, pin_status, session_token,
        customer_name, customer_phone, room_id, bound_room_id, locked_room_id,
        package_id, package_name_snapshot, package_mode_snapshot,
        duration_minutes, max_shots, included_prints,
        people_count, extra_people_fee, extra_prints_count, extra_prints_fee,
        subtotal, voucher_id, voucher_code, discount_amount, total_amount, final_amount,
        payment_method, payment_status, transfer_code, qr_expires_at, paid_at, expires_at, approved_by,
        booking_type, scheduled_at, queue_number, status, started_at, ends_at, card_tint, notes,
        shift_id, staff_id
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, NULL, NULL, NULL,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        'walkin', NULL, ?, ?, NULL, NULL, ?, ?,
        ?, ?
      )`
    ).run(
      id,
      DEFAULT_STUDIO_ID,
      orderCode,
      pinCode,
      pinStatus,
      sessionToken,
      customerName,
      customerPhone,
      pkg.id,
      pkg.name,
      pkg.mode,
      pkg.duration_minutes,
      pkg.max_shots,
      pkg.included_prints,
      d.people_count,
      pricing.extra_people_fee,
      d.extra_prints_count,
      pricing.extra_prints_fee,
      pricing.subtotal,
      pricing.voucher_id,
      pricing.voucher_code,
      pricing.discount_amount,
      finalAmount,
      finalAmount,
      d.payment_method,
      paymentStatus,
      transferCode,
      qrExpiresAt,
      paidAt,
      expiresAt,
      approvedBy,
      queueNumber,
      orderStatus,
      tint,
      d.notes,
      activeShiftId,
      activeStaffId
    );

    if (pricing.voucher_id) {
      db.prepare('UPDATE vouchers SET used_count = used_count + 1 WHERE id = ?').run(
        pricing.voucher_id
      );
      db.prepare(
        `INSERT INTO voucher_usages (id, voucher_id, order_id, customer_name, customer_phone, discount_amount)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        generateId('vu'),
        pricing.voucher_id,
        id,
        customerName,
        customerPhone,
        pricing.discount_amount
      );
    }

    const rawOrder = db
      .prepare(
        `SELECT o.*, r.name AS room_name
         FROM orders o
         LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
         WHERE o.id = ?`
      )
      .get(id) as Record<string, unknown>;
    const order = decorateOrderRow(rawOrder)!;
    const rooms = getEnrichedRooms(db);

    if (activeShiftId && !isVietQr) {
      recalculateShiftTotals(db, activeShiftId);
    }

    realtimeHub.emitAdmin('order:created', order);
    if (!isVietQr) {
      realtimeHub.emitAdmin('revenue:updated', getTodayRevenueStats(db));
      if (activeShiftId) {
        realtimeHub.emitAdmin('shift:updated', { shift_id: activeShiftId, action: 'order_paid' });
      }
      triggerAutoPrintReceipt(db, id);
    }
    realtimeHub.emitStaff('staff:updated', { reason: 'order_created', order_id: id });
    realtimeHub.emitQueue('rooms:updated', rooms);

    const vietqr =
      isVietQr && transferCode
        ? buildVietQrPayload(db, transferCode, finalAmount, qrExpiresAt)
        : null;

    // Strictly omit daily revenue stats from STAFF response
    res.status(201).json({ order, pricing, vietqr });
  });

  /**
   * 3a. Atomic VietQR Approval by Counter Staff:
   * - Verifies PENDING_PAYMENT -> atomically transitions to PAID + generates 6-digit UNUSED PIN
   * - Server-enforces `approved_by` from authenticated staff session!
   * - Returns NO daily revenue stats!
   */
  router.post('/orders/:id/approve-payment', (req, res) => {
    const parsed = staffApproveSchema.safeParse(req.body ?? {});
    const paymentReference = parsed.success ? parsed.data.payment_reference ?? null : null;
    const actor = (req as AuthenticatedRequest).auth;
    const approvedBy = actor?.name || 'Nhân viên quầy';
    const openShift = getOpenShiftRow(db);
    const activeShiftId = openShift?.id ?? null;
    const activeStaffId = openShift?.staff_id ?? null;

    const result = approveOrderPayment(db, req.params.id, {
      approvedBy,
      paymentReference,
      paymentMethod: 'VIETQR',
      shiftId: activeShiftId,
      staffId: activeStaffId,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }

    const orderShiftId = (result.order.shift_id as string | null) ?? activeShiftId;
    if (orderShiftId) {
      recalculateShiftTotals(db, orderShiftId);
    }

    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('order:updated', result.order);
    realtimeHub.emitAdmin('revenue:updated', getTodayRevenueStats(db));
    if (orderShiftId) {
      realtimeHub.emitAdmin('shift:updated', { shift_id: orderShiftId, action: 'qr_approved' });
    }
    realtimeHub.emitStaff('staff:updated', { reason: 'qr_approved', order_id: req.params.id });
    realtimeHub.emitOrder(req.params.id, 'order:updated', { order: result.order });
    realtimeHub.emitQueue('rooms:updated', rooms);

    triggerAutoPrintReceipt(db, req.params.id);

    res.json({ ok: true, order: result.order });
  });

  /**
   * 3b. Cancel an unpaid PENDING_PAYMENT QR order ONLY (cannot cancel/delete any PAID order).
   */
  router.post('/orders/:id/cancel-qr', (req, res) => {
    const result = cancelPendingQrOrder(db, req.params.id);
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }

    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('order:updated', result.order);
    realtimeHub.emitStaff('staff:updated', { reason: 'qr_cancelled', order_id: req.params.id });
    realtimeHub.emitOrder(req.params.id, 'order:updated', { order: result.order });
    realtimeHub.emitQueue('rooms:updated', rooms);

    triggerAutoPrintReceipt(db, req.params.id);

    res.json({ ok: true, order: result.order });
  });

  /**
   * 4. Reprint / view thermal receipt with 6-digit PIN ONLY for UNUSED orders created in current shift (<= 24h).
   */
  router.get('/orders/:id/receipt', (req, res) => {
    const row = db
      .prepare(
        `SELECT id, order_code, pin_code, pin_status, session_token,
                customer_name, customer_phone, package_name_snapshot,
                duration_minutes, included_prints, people_count,
                final_amount, total_amount, payment_method, payment_status,
                approved_by, created_at, paid_at, deleted_at
         FROM orders
         WHERE id = ?`
      )
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!row || row.deleted_at) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    if (row.payment_status !== 'PAID' || row.pin_status !== 'UNUSED' || !row.pin_code) {
      res.status(403).json({
        error: 'Nhân viên chỉ được in lại hóa đơn cho đơn ĐÃ THANH TOÁN có mã PIN CHƯA SỬ DỤNG.',
      });
      return;
    }

    const createdMs = Date.parse(String(row.paid_at || row.created_at).replace(' ', 'T'));
    if (!Number.isNaN(createdMs) && Date.now() - createdMs > 24 * 60 * 60 * 1000) {
      res.status(403).json({
        error: 'Chỉ được in lại hóa đơn cho đơn mới tạo trong ca (trong vòng 24 giờ).',
      });
      return;
    }

    const studio = db
      .prepare('SELECT name, brand_short, address, phone FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID);
    const netInfo = getNetworkInfo();

    res.json({
      order: decorateOrderRow(row),
      studio,
      public_base_url: netInfo.public_base_url,
    });
  });

  /**
   * 4b. Silent-print PIN receipt directly to configured Windows thermal/A4 printer (falls back to browser print).
   */
  router.post('/orders/:id/print-receipt', async (req, res) => {
    const row = db
      .prepare(
        `SELECT id, pin_code, pin_status, payment_status, created_at, paid_at, deleted_at
         FROM orders WHERE id = ?`
      )
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!row || row.deleted_at) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    if (row.payment_status !== 'PAID' || row.pin_status !== 'UNUSED' || !row.pin_code) {
      res.status(403).json({
        error: 'Nhân viên chỉ được in lại hóa đơn cho đơn ĐÃ THANH TOÁN có mã PIN CHƯA SỬ DỤNG.',
      });
      return;
    }

    const result = await printOrderReceipt(db, req.params.id);
    if (!result.ok && result.mode === 'error') {
      res.status(502).json({ ok: false, error: result.message, result });
      return;
    }
    res.json({ ok: true, mode: result.mode, message: result.message, result });
  });

  return router;
}
