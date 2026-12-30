import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { PHOTOS_UPLOAD_DIR, RENDERS_UPLOAD_DIR } from '../db/connection.js';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import {
  generateId,
  generateOrderCode,
  generateRecoveryToken,
  generateSessionToken,
  generateTransferCode,
  generateUniquePin,
  getNextQueueNumber,
} from '../services/pin.service.js';
import { calculateOrderPricing, type PackageRow } from '../services/pricing.service.js';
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
import { nowVnIso } from '../services/time.service.js';
import {
  computeOrderExpiresAt,
  getAlbumExpiryDays,
  normalizeVnPhone,
  upsertCustomer,
} from '../services/customer-auth.service.js';
import {
  executePrintJob,
  printOrderReceipt,
  triggerAutoPrintReceipt,
} from '../services/printer.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import {
  activeShootingOrderWhere,
  findFirstAvailableRoom,
  getActiveShootingOrderForRoom,
  releaseRoomsForOrder,
} from '../services/room-session.service.js';
import { recalculateShiftTotals } from '../services/shift.service.js';
import { requireOwner, type AuthenticatedRequest } from '../services/auth.service.js';
import { queueOrderDriveSync } from '../services/drive-sync.service.js';
import { getEditSessionTtlMs } from './mobile.routes.js';
import { getEnrichedRooms } from './rooms.routes.js';

const CARD_TINTS = ['#FFF8E7', '#FFE4EC', '#E0F2FE', '#F3E8FF', '#E6FBF0'];

const paymentMethodSchema = z
  .string()
  .default('CASH')
  .transform((v) => v.trim().toUpperCase())
  .pipe(z.enum(['CASH', 'VIETQR']));

const createOrderSchema = z.object({
  customer_name: z.string().max(80).optional().default(''),
  customer_phone: z.string().max(20).optional().default(''),
  room_id: z.string().nullable().optional(),
  package_id: z.string().min(1),
  people_count: z.number().int().min(1).max(30).default(2),
  extra_prints_count: z.number().int().min(0).max(50).default(0),
  voucher_code: z.string().nullable().optional(),
  payment_method: paymentMethodSchema,
  booking_type: z.enum(['walkin', 'queue', 'scheduled']).default('walkin'),
  scheduled_at: z.string().nullable().optional(),
  approved_by: z.string().max(80).optional(),
  notes: z.string().max(300).default(''),
});

const approvePaymentSchema = z.object({
  approved_by: z.string().max(80).optional(),
  payment_reference: z.string().max(120).nullable().optional(),
});

const statusTransitionSchema = z.object({
  status: z.enum(['waiting', 'shooting', 'editing', 'waiting_print', 'printed', 'cancelled']),
  room_id: z.string().nullable().optional(),
  selected_frame_id: z.string().nullable().optional(),
  selected_frame_label: z.string().nullable().optional(),
});

const transferRoomSchema = z.object({
  target_room_id: z.string().min(1),
});

const prioritySchema = z.object({
  delta: z.number().int().min(-50).max(50),
});

const verifyPinSchema = z.object({
  pin_code: z.string().regex(/^\d{6}$/, 'Mã PIN phải gồm đúng 6 chữ số'),
  room_id: z.string().min(1),
});

const softDeleteOrderSchema = z.object({
  delete_temp_files: z.boolean().default(false),
});

const permanentDeleteOrderSchema = z.object({
  actor_role: z.enum(['owner', 'staff']).default('staff'),
  confirm: z.boolean().default(false),
  staff_pin: z.string().optional(),
  delete_temp_files: z.boolean().default(false),
});

function deleteOrderLocalTempFiles(db: DatabaseSync, orderId: string): {
  removed_photo_dir: boolean;
  removed_render_files: number;
} {
  let removedPhotoDir = false;
  let removedRenderFiles = 0;

  // Guard against any path traversal; NEVER touch Google Drive folders
  const safeId = path.basename(orderId);
  if (safeId && safeId === orderId) {
    const orderPhotosDir = path.resolve(PHOTOS_UPLOAD_DIR, safeId);
    const photosRoot = path.resolve(PHOTOS_UPLOAD_DIR);
    if (orderPhotosDir.startsWith(photosRoot + path.sep) && fs.existsSync(orderPhotosDir)) {
      fs.rmSync(orderPhotosDir, { recursive: true, force: true });
      removedPhotoDir = true;
    }
  }

  const jobs = db
    .prepare(`SELECT rendered_image_url FROM print_jobs WHERE order_id = ? AND rendered_image_url IS NOT NULL`)
    .all(orderId) as Array<{ rendered_image_url: string }>;
  const rendersRoot = path.resolve(RENDERS_UPLOAD_DIR);
  for (const job of jobs) {
    if (!job.rendered_image_url.startsWith('/uploads/renders/')) continue;
    const renderFile = path.resolve(RENDERS_UPLOAD_DIR, path.basename(job.rendered_image_url));
    if (renderFile.startsWith(rendersRoot + path.sep) && fs.existsSync(renderFile)) {
      fs.rmSync(renderFile, { force: true });
      removedRenderFiles += 1;
    }
  }

  return { removed_photo_dir: removedPhotoDir, removed_render_files: removedRenderFiles };
}

function getOrderWithRoom(db: DatabaseSync, id: string) {
  const row = db
    .prepare(
      `SELECT o.*, r.name AS room_name,
              (SELECT COUNT(*) FROM photos p WHERE p.order_id = o.id) AS photos_total,
              (SELECT COUNT(*) FROM photos p WHERE p.order_id = o.id AND p.drive_status != 'synced') AS photos_unsynced
       FROM orders o
       LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
       WHERE o.id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return decorateOrderRow(row);
}

export function createOrdersRouter(db: DatabaseSync): Router {
  const router = Router();
  const ownerOnly = requireOwner(db);

  // Lock all /api/orders endpoints to OWNER except legacy Kiosk /verify-pin
  router.use((req, res, next) => {
    if (req.method === 'POST' && req.path === '/verify-pin') {
      next();
      return;
    }
    ownerOnly(req, res, next);
  });

  router.get('/', (req, res) => {
    expireStaleQrOrders(db);

    const search = String(req.query.search ?? '').trim();
    const status = String(req.query.status ?? '').trim();
    const includeAll = req.query.includeAll === 'true';

    const conditions: string[] = [];
    const params: Array<string> = [];

    if (status && status !== 'all') {
      if (status === 'shooting') {
        conditions.push(activeShootingOrderWhere('o'));
      } else {
        conditions.push('o.status = ? AND o.hidden_from_board = 0 AND o.deleted_at IS NULL');
        params.push(status);
      }
    } else if (!includeAll) {
      // Kanban board shows ONLY paid active/completed orders not archived/deleted — NEVER PENDING_PAYMENT / EXPIRED!
      // For shooting orders, enforce the exact same Single Source of Truth predicate (`kiosk_finished_at IS NULL`).
      conditions.push(
        `o.payment_status = 'PAID' AND ((${activeShootingOrderWhere('o')}) OR (o.status IN ('waiting', 'editing', 'waiting_print', 'printed') AND o.hidden_from_board = 0 AND o.deleted_at IS NULL))`
      );
    }

    if (search) {
      const q = `%${search}%`;
      conditions.push(
        '(COALESCE(o.pin_code, \'\') LIKE ? OR o.order_code LIKE ? OR o.customer_name LIKE ? OR o.customer_phone LIKE ? OR COALESCE(o.transfer_code, \'\') LIKE ?)'
      );
      params.push(q, q, q, q, q);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rawOrders = db
      .prepare(
        `SELECT o.*, r.name AS room_name,
                (SELECT COUNT(*) FROM photos p WHERE p.order_id = o.id) AS photos_total,
                (SELECT COUNT(*) FROM photos p WHERE p.order_id = o.id AND p.drive_status != 'synced') AS photos_unsynced,
                (SELECT pj.id FROM print_jobs pj WHERE pj.order_id = o.id ORDER BY pj.created_at DESC LIMIT 1) AS latest_print_job_id,
                (SELECT pj.status FROM print_jobs pj WHERE pj.order_id = o.id ORDER BY pj.created_at DESC LIMIT 1) AS latest_print_job_status,
                (SELECT CASE WHEN pj.status = 'failed' THEN pj.error_message ELSE NULL END FROM print_jobs pj WHERE pj.order_id = o.id ORDER BY pj.created_at DESC LIMIT 1) AS print_error
         FROM orders o
         LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
         ${whereClause}
         ORDER BY
           CASE o.status
             WHEN 'waiting' THEN 1
             WHEN 'shooting' THEN 2
             WHEN 'editing' THEN 3
             WHEN 'waiting_print' THEN 4
             WHEN 'printed' THEN 5
             ELSE 6
           END,
           o.queue_priority DESC,
           o.queue_number ASC,
           o.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const orders = rawOrders.map((r) => decorateOrderRow(r)!);

    // Separate list of PENDING_PAYMENT VietQR orders (excluded from Kanban "Đang chờ")
    const pendingConds = [`o.payment_status = 'PENDING_PAYMENT'`, `o.deleted_at IS NULL`];
    const pendingParams: string[] = [];
    if (search) {
      const q = `%${search}%`;
      pendingConds.push(
        '(o.order_code LIKE ? OR o.customer_name LIKE ? OR o.customer_phone LIKE ? OR COALESCE(o.transfer_code, \'\') LIKE ?)'
      );
      pendingParams.push(q, q, q, q);
    }
    const rawPending = db
      .prepare(
        `SELECT o.*, r.name AS room_name
         FROM orders o
         LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
         WHERE ${pendingConds.join(' AND ')}
         ORDER BY o.created_at DESC`
      )
      .all(...pendingParams) as Array<Record<string, unknown>>;

    const pending_qr_orders = rawPending.map((row) => {
      const decorated = decorateOrderRow(row)!;
      const transferCode = String(
        decorated.transfer_code || `SB${String(decorated.order_code).replace(/\D/g, '')}`
      );
      return {
        ...decorated,
        vietqr: buildVietQrPayload(
          db,
          transferCode,
          Number(decorated.final_amount),
          decorated.qr_expires_at as string | null
        ),
      };
    });

    const trashRow = db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN hidden_from_board = 1 AND deleted_at IS NULL THEN 1 ELSE 0 END) AS archived,
           SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted
         FROM orders
         WHERE hidden_from_board = 1 OR deleted_at IS NOT NULL`
      )
      .get() as { total: number; archived: number | null; deleted: number | null } | undefined;

    const stats = getTodayRevenueStats(db);
    res.json({
      orders,
      pending_qr_orders,
      stats,
      trash_counts: {
        total: Number(trashRow?.total ?? 0),
        archived: Number(trashRow?.archived ?? 0),
        deleted: Number(trashRow?.deleted ?? 0),
      },
    });
  });

  /**
   * List archived (hidden_from_board = 1) and soft-deleted (deleted_at IS NOT NULL) orders
   * for the "Đã dọn / Thùng rác" drawer/modal.
   */
  router.get('/trash', (req, res) => {
    const filter = String(req.query.filter ?? 'all').trim();
    const search = String(req.query.search ?? '').trim();

    const conds: string[] = [];
    const params: string[] = [];

    if (filter === 'archived') {
      conds.push('o.hidden_from_board = 1 AND o.deleted_at IS NULL');
    } else if (filter === 'deleted') {
      conds.push('o.deleted_at IS NOT NULL');
    } else {
      conds.push('(o.hidden_from_board = 1 OR o.deleted_at IS NOT NULL)');
    }

    if (search) {
      const q = `%${search}%`;
      conds.push(
        `(COALESCE(o.pin_code, '') LIKE ? OR o.order_code LIKE ? OR o.customer_name LIKE ? OR o.customer_phone LIKE ?)`
      );
      params.push(q, q, q, q);
    }

    const rawRows = db
      .prepare(
        `SELECT o.*, r.name AS room_name,
                (SELECT COUNT(*) FROM photos p WHERE p.order_id = o.id) AS photos_total,
                (SELECT COUNT(*) FROM photos p WHERE p.order_id = o.id AND p.drive_status != 'synced') AS photos_unsynced,
                (SELECT pj.id FROM print_jobs pj WHERE pj.order_id = o.id ORDER BY pj.created_at DESC LIMIT 1) AS latest_print_job_id,
                (SELECT pj.status FROM print_jobs pj WHERE pj.order_id = o.id ORDER BY pj.created_at DESC LIMIT 1) AS latest_print_job_status,
                (SELECT CASE WHEN pj.status = 'failed' THEN pj.error_message ELSE NULL END FROM print_jobs pj WHERE pj.order_id = o.id ORDER BY pj.created_at DESC LIMIT 1) AS print_error
         FROM orders o
         LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
         WHERE ${conds.join(' AND ')}
         ORDER BY COALESCE(o.deleted_at, o.archived_at, o.updated_at) DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const orders = rawRows.map((r) => decorateOrderRow(r)!);

    const countRow = db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN hidden_from_board = 1 AND deleted_at IS NULL THEN 1 ELSE 0 END) AS archived,
           SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted
         FROM orders
         WHERE hidden_from_board = 1 OR deleted_at IS NOT NULL`
      )
      .get() as { total: number; archived: number | null; deleted: number | null } | undefined;

    res.json({
      orders,
      counts: {
        total: Number(countRow?.total ?? 0),
        archived: Number(countRow?.archived ?? 0),
        deleted: Number(countRow?.deleted ?? 0),
      },
    });
  });

  /**
   * Bulk archive ("Dọn tất cả") for the "Đã in" column — Mode 1 ONLY (keeps revenue & photos).
   */
  router.post('/archive-printed', (_req, res) => {
    const targets = db
      .prepare(
        `SELECT id FROM orders
         WHERE status = 'printed' AND payment_status = 'PAID'
           AND hidden_from_board = 0 AND deleted_at IS NULL`
      )
      .all() as Array<{ id: string }>;

    if (targets.length === 0) {
      res.json({ ok: true, archived_count: 0, archived_ids: [], stats: getTodayRevenueStats(db) });
      return;
    }

    const archivedAt = nowVnIso();
    db.prepare(
      `UPDATE orders
       SET hidden_from_board = 1,
           archived_at = ?,
           updated_at = datetime('now', 'localtime')
       WHERE status = 'printed' AND payment_status = 'PAID'
         AND hidden_from_board = 0 AND deleted_at IS NULL`
    ).run(archivedAt);

    const archivedIds = targets.map((t) => t.id);
    const stats = getTodayRevenueStats(db);
    realtimeHub.emitAdmin('order:updated', { bulk_archived_ids: archivedIds });
    res.json({ ok: true, archived_count: archivedIds.length, archived_ids: archivedIds, stats });
  });

  // Preview pricing calculation (for POS & Customer Web)
  router.post('/preview-price', (req, res) => {
    const pkg = db.prepare('SELECT * FROM packages WHERE id = ?').get(req.body?.package_id) as
      | PackageRow
      | undefined;
    if (!pkg) {
      res.status(404).json({ error: 'Không tìm thấy gói chụp.' });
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
   * Create order at POS:
   * - CASH: immediately PAID, paid_at = NOW (VN), generates 6-digit UNUSED shared 2-room PIN,
   *   pushes directly to Kanban "Đang chờ" & updates Today's revenue.
   * - VIETQR: strict state machine -> PENDING_PAYMENT, status = 'awaiting_payment',
   *   pin_code = NULL, pin_status = 'LOCKED_UNPAID', transfer_code = unique memo,
   *   qr_expires_at = +15m. Does NOT generate PIN and does NOT add to revenue until approved!
   */
  router.post('/', (req, res) => {
    expireStaleQrOrders(db);

    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu đơn hàng không hợp lệ' });
      return;
    }
    const d = parsed.data;

    const pkg = db.prepare('SELECT * FROM packages WHERE id = ?').get(d.package_id) as
      | PackageRow
      | undefined;
    if (!pkg) {
      res.status(404).json({ error: 'Gói chụp không tồn tại.' });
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
          'Chưa cấu hình tài khoản ngân hàng nhận VietQR. Vui lòng vào Cài đặt Studio điền Ngân hàng, Số tài khoản và Tên chủ TK trước.',
      });
      return;
    }

    const id = generateId('ord');
    const orderCode = generateOrderCode(db);
    const sessionToken = generateSessionToken();
    const queueNumber = getNextQueueNumber(db);
    const tint = CARD_TINTS[queueNumber % CARD_TINTS.length];
    const finalAmount = pricing.total_amount;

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
    const actorName = (req as AuthenticatedRequest).auth?.name || 'Chủ Studio';
    const approvedBy = isVietQr ? null : d.approved_by?.trim() || `${actorName} (Tiền mặt)`;
    const customerName = d.customer_name.trim() || 'Khách vãng lai';
    const normalizedPhone = normalizeVnPhone(d.customer_phone);
    const customerPhone = normalizedPhone ?? (d.customer_phone.trim() || '---');
    if (normalizedPhone) {
      upsertCustomer(db, normalizedPhone, customerName);
    }

    db.prepare(
      `INSERT INTO orders (
        id, studio_id, order_code, pin_code, pin_status, session_token,
        customer_name, customer_phone, room_id, bound_room_id, locked_room_id,
        package_id, package_name_snapshot, package_mode_snapshot,
        duration_minutes, max_shots, included_prints,
        people_count, extra_people_fee, extra_prints_count, extra_prints_fee,
        subtotal, voucher_id, voucher_code, discount_amount, total_amount, final_amount,
        payment_method, payment_status, transfer_code, qr_expires_at, paid_at, expires_at, approved_by,
        booking_type, scheduled_at, queue_number, status, started_at, ends_at, card_tint, notes
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, NULL, NULL, NULL,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, NULL, NULL, ?, ?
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
      d.booking_type,
      d.scheduled_at ?? null,
      queueNumber,
      orderStatus,
      tint,
      d.notes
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

    const order = getOrderWithRoom(db, id);
    const rooms = getEnrichedRooms(db);
    const stats = getTodayRevenueStats(db);

    realtimeHub.emitAdmin('order:created', order);
    if (!isVietQr) {
      realtimeHub.emitAdmin('revenue:updated', stats);
      triggerAutoPrintReceipt(db, id);
    }
    realtimeHub.emitStaff('staff:updated', { reason: 'order_created', order_id: id });
    realtimeHub.emitQueue('rooms:updated', rooms);

    const vietqr =
      isVietQr && transferCode
        ? buildVietQrPayload(db, transferCode, finalAmount, qrExpiresAt)
        : null;

    res.status(201).json({ order, pricing, vietqr, stats });
  });

  /**
   * Manual Counter Approval for PENDING_PAYMENT VietQR order (atomic transaction).
   * Prevents double-click approval, generates 6-digit UNUSED shared PIN, sets paid_at,
   * moves order to Kanban "Đang chờ", and broadcasts revenue update.
   */
  router.post('/:id/approve-payment', (req, res) => {
    const parsed = approvePaymentSchema.safeParse(req.body ?? {});
    const actorName = (req as AuthenticatedRequest).auth?.name || 'Chủ Studio';
    const approvedBy =
      (parsed.success && parsed.data.approved_by?.trim()) || actorName;
    const paymentReference = parsed.success ? parsed.data.payment_reference ?? null : null;

    const result = approveOrderPayment(db, req.params.id, {
      approvedBy,
      paymentReference,
      paymentMethod: 'VIETQR',
    });

    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }

    const stats = getTodayRevenueStats(db);
    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('order:updated', result.order);
    realtimeHub.emitAdmin('revenue:updated', stats);
    realtimeHub.emitStaff('staff:updated', { reason: 'qr_approved', order_id: req.params.id });
    realtimeHub.emitOrder(req.params.id, 'order:updated', { order: result.order });
    realtimeHub.emitQueue('rooms:updated', rooms);

    triggerAutoPrintReceipt(db, req.params.id);

    res.json({ ok: true, order: result.order, stats });
  });

  /**
   * Cancel an unpaid PENDING_PAYMENT QR order (never generates PIN, never counts in revenue).
   */
  router.post('/:id/cancel-qr', (req, res) => {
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

    res.json({ ok: true, order: result.order });
  });

  // Update Kanban status (waiting -> shooting -> waiting_print -> printed)
  router.patch('/:id/status', (req, res) => {
    const parsed = statusTransitionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Trạng thái đơn không hợp lệ.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }

    const nextStatus = parsed.data.status;
    if (nextStatus !== 'cancelled' && existing.payment_status !== 'PAID') {
      res.status(402).json({
        error: 'Đơn hàng chưa được duyệt thanh toán (PAID). Không thể chuyển sang bước chụp/in.',
      });
      return;
    }

    let targetRoomId = (parsed.data.room_id ?? existing.room_id) as string | null;

    if (nextStatus === 'shooting') {
      if (!targetRoomId) {
        const idleRoom = findFirstAvailableRoom(db);
        if (!idleRoom) {
          res.status(409).json({
            error: 'Cả Phòng 1 và Phòng 2 đều đang bận. Vui lòng chờ hoặc chọn phòng trống.',
          });
          return;
        }
        targetRoomId = idleRoom.id;
      }

      const conflict = getActiveShootingOrderForRoom(db, targetRoomId, req.params.id);
      if (conflict) {
        res.status(409).json({
          error: `Phòng này đang có đơn ${conflict.order_code} đang chụp. Hãy hoàn tất hoặc chuyển phòng trước.`,
        });
        return;
      }

      const startedAt = (existing.started_at as string | null) ?? new Date().toISOString();
      const durationMs = Number(existing.duration_minutes || 15) * 60 * 1000;
      const endsAt =
        (existing.ends_at as string | null) ?? new Date(Date.now() + durationMs).toISOString();

      db.prepare(
        `UPDATE orders
         SET status = 'shooting', pin_status = 'USED',
             room_id = ?, bound_room_id = ?, locked_room_id = ?,
             started_at = ?, ends_at = ?, card_tint = '#FFF6CC',
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(targetRoomId, targetRoomId, targetRoomId, startedAt, endsAt, req.params.id);

      db.prepare(
        `UPDATE rooms SET live_status = 'shooting', current_order_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(req.params.id, targetRoomId);
    } else if (nextStatus === 'editing') {
      const finishedAt = (existing.kiosk_finished_at as string | null) || nowVnIso();
      const editToken = (existing.edit_token as string | null) || generateSessionToken();
      const expiresAt =
        (existing.edit_token_expires_at as string | null) ||
        (existing.mobile_session_expires_at as string | null) ||
        new Date(Date.now() + getEditSessionTtlMs(db)).toISOString();

      db.prepare(
        `UPDATE orders
         SET status = 'editing',
             card_tint = '#F3E8FF',
             kiosk_finished_at = COALESCE(kiosk_finished_at, ?),
             photos_locked_at = COALESCE(photos_locked_at, ?),
             edit_token = COALESCE(edit_token, ?),
             edit_token_expires_at = COALESCE(edit_token_expires_at, ?),
             mobile_session_expires_at = COALESCE(mobile_session_expires_at, ?),
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(finishedAt, finishedAt, editToken, expiresAt, expiresAt, req.params.id);

      releaseRoomsForOrder(db, req.params.id, [
        existing.bound_room_id as string | null,
        existing.room_id as string | null,
      ]);

      // Background: create order subfolder on Google Drive, enable Anyone-Viewer sharing & sync all originals
      queueOrderDriveSync(db, req.params.id);
    } else if (nextStatus === 'waiting_print') {
      const frameLabel =
        parsed.data.selected_frame_label ??
        (existing.selected_frame_label as string | null) ??
        `4x6 - 4 ảnh (${existing.included_prints} bản)`;
      const frameId = parsed.data.selected_frame_id ?? (existing.selected_frame_id as string | null);

      const finishedAt = (existing.kiosk_finished_at as string | null) || nowVnIso();
      const editToken = (existing.edit_token as string | null) || generateSessionToken();
      const expiresAt =
        (existing.edit_token_expires_at as string | null) ||
        (existing.mobile_session_expires_at as string | null) ||
        new Date(Date.now() + getEditSessionTtlMs(db)).toISOString();

      db.prepare(
        `UPDATE orders
         SET status = 'waiting_print', completed_at = datetime('now', 'localtime'),
             kiosk_finished_at = COALESCE(kiosk_finished_at, ?),
             photos_locked_at = COALESCE(photos_locked_at, ?),
             edit_token = COALESCE(edit_token, ?),
             edit_token_expires_at = COALESCE(edit_token_expires_at, ?),
             mobile_session_expires_at = COALESCE(mobile_session_expires_at, ?),
             selected_frame_id = ?, selected_frame_label = ?,
             shots_taken = CASE WHEN shots_taken = 0 THEN 12 ELSE shots_taken END,
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        finishedAt,
        finishedAt,
        editToken,
        expiresAt,
        expiresAt,
        frameId,
        frameLabel,
        req.params.id
      );

      releaseRoomsForOrder(db, req.params.id, [
        existing.bound_room_id as string | null,
        existing.room_id as string | null,
      ]);

      const existingJob = db
        .prepare(`SELECT id FROM print_jobs WHERE order_id = ? AND status != 'failed'`)
        .get(req.params.id);
      if (!existingJob) {
        const roomRow = targetRoomId
          ? (db.prepare('SELECT name FROM rooms WHERE id = ?').get(targetRoomId) as
              | { name: string }
              | undefined)
          : undefined;
        db.prepare(
          `INSERT INTO print_jobs (id, order_id, room_id, room_name, frame_id, frame_name, paper_format, copies, status)
           VALUES (?, ?, ?, ?, ?, ?, '4x6', ?, 'queued')`
        ).run(
          generateId('pj'),
          req.params.id,
          targetRoomId,
          roomRow?.name ?? 'Phòng 1',
          frameId,
          frameLabel,
          Number(existing.included_prints || 2) + Number(existing.extra_prints_count || 0)
        );
      }
    } else if (nextStatus === 'printed') {
      const finishedAt = (existing.kiosk_finished_at as string | null) || nowVnIso();
      db.prepare(
        `UPDATE orders
         SET status = 'printed', printed_at = datetime('now', 'localtime'), card_tint = '#E6FBF0',
             kiosk_finished_at = COALESCE(kiosk_finished_at, ?),
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(finishedAt, req.params.id);

      releaseRoomsForOrder(db, req.params.id, [
        existing.bound_room_id as string | null,
        existing.room_id as string | null,
      ]);

      db.prepare(
        `UPDATE print_jobs SET status = 'printed', printed_at = datetime('now', 'localtime') WHERE order_id = ?`
      ).run(req.params.id);
    } else {
      db.prepare(
        `UPDATE orders
         SET status = ?,
             kiosk_finished_at = CASE WHEN ? = 'cancelled' THEN COALESCE(kiosk_finished_at, ?) ELSE kiosk_finished_at END,
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(nextStatus, nextStatus, nowVnIso(), req.params.id);

      releaseRoomsForOrder(db, req.params.id, [
        existing.bound_room_id as string | null,
        existing.room_id as string | null,
      ]);
    }

    const order = getOrderWithRoom(db, req.params.id);
    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('order:updated', order);
    realtimeHub.emitOrder(req.params.id, 'order:updated', { order });
    realtimeHub.emitQueue('rooms:updated', rooms);
    res.json({ order, rooms });
  });

  // Emergency room switch (Phòng 1 <-> Phòng 2)
  router.patch('/:id/transfer-room', (req, res) => {
    const parsed = transferRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Vui lòng chọn phòng đích.' });
      return;
    }

    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }

    const targetRoom = db.prepare('SELECT * FROM rooms WHERE id = ?').get(parsed.data.target_room_id) as
      | { id: string; name: string }
      | undefined;
    if (!targetRoom) {
      res.status(404).json({ error: 'Phòng đích không tồn tại.' });
      return;
    }

    if (order.status === 'shooting') {
      const busy = getActiveShootingOrderForRoom(db, targetRoom.id, req.params.id);
      if (busy) {
        res.status(409).json({
          error: `${targetRoom.name} đang bận chụp đơn ${busy.order_code}. Không thể chuyển khẩn cấp.`,
        });
        return;
      }

      releaseRoomsForOrder(db, req.params.id, [
        order.bound_room_id as string | null,
        order.room_id as string | null,
      ]);
      db.prepare(
        `UPDATE rooms SET live_status = 'shooting', current_order_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(req.params.id, targetRoom.id);
    }

    db.prepare(
      `UPDATE orders
       SET room_id = ?,
           bound_room_id = CASE WHEN status = 'shooting' THEN ? ELSE bound_room_id END,
           locked_room_id = CASE WHEN status = 'shooting' THEN ? ELSE locked_room_id END,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(targetRoom.id, targetRoom.id, targetRoom.id, req.params.id);

    const updated = getOrderWithRoom(db, req.params.id);
    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('order:updated', updated);
    realtimeHub.emitQueue('rooms:updated', rooms);
    res.json({ order: updated, rooms });
  });

  // Queue priority reorder
  router.patch('/:id/priority', (req, res) => {
    const parsed = prioritySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Giá trị ưu tiên không hợp lệ.' });
      return;
    }
    const result = db
      .prepare(
        `UPDATE orders SET queue_priority = queue_priority + ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      )
      .run(parsed.data.delta, req.params.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    const order = getOrderWithRoom(db, req.params.id);
    realtimeHub.emitAdmin('order:updated', order);
    res.json({ order });
  });

  // Legacy alias updated to Section 9 Atomic Burn rules (UNUSED + PAID PIN only, burns immediately)
  router.post('/verify-pin', (req, res) => {
    const parsed = verifyPinSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Mã PIN không hợp lệ.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const roomBusy = getActiveShootingOrderForRoom(db, parsed.data.room_id);
      if (roomBusy) {
        db.exec('ROLLBACK');
        res.status(409).json({
          error: `Phòng này đang có phiên ${roomBusy.order_code} chưa kết thúc. Vui lòng thử phòng còn lại hoặc gọi nhân viên.`,
        });
        return;
      }

      const order = db
        .prepare(
          `SELECT id, duration_minutes, payment_status
           FROM orders
           WHERE pin_code = ? AND pin_code IS NOT NULL AND pin_status = 'UNUSED' AND status = 'waiting' AND deleted_at IS NULL
           LIMIT 1`
        )
        .get(parsed.data.pin_code) as
        | { id: string; duration_minutes: number; payment_status: string }
        | undefined;

      if (!order) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Mã đã được sử dụng hoặc không hợp lệ' });
        return;
      }
      if (order.payment_status !== 'PAID') {
        db.exec('ROLLBACK');
        res
          .status(402)
          .json({ error: 'Đơn hàng chưa hoàn tất thanh toán. Vui lòng thanh toán tại quầy.' });
        return;
      }

      const startedAt = new Date().toISOString();
      const endsAt = new Date(
        Date.now() + Number(order.duration_minutes || 15) * 60 * 1000
      ).toISOString();
      const freshToken = generateSessionToken();

      const upd = db
        .prepare(
          `UPDATE orders
           SET pin_status = 'USED', status = 'shooting',
               room_id = ?, bound_room_id = ?, locked_room_id = ?,
               session_token = ?, started_at = ?, ends_at = ?,
               updated_at = datetime('now', 'localtime')
           WHERE id = ? AND pin_status = 'UNUSED' AND payment_status = 'PAID'`
        )
        .run(
          parsed.data.room_id,
          parsed.data.room_id,
          parsed.data.room_id,
          freshToken,
          startedAt,
          endsAt,
          order.id
        );

      if (upd.changes !== 1) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Mã đã được sử dụng hoặc không hợp lệ' });
        return;
      }

      db.prepare(`UPDATE rooms SET live_status = 'shooting', current_order_id = ? WHERE id = ?`).run(
        order.id,
        parsed.data.room_id
      );
      db.exec('COMMIT');

      const updated = getOrderWithRoom(db, order.id);
      realtimeHub.emitAdmin('order:updated', updated);
      realtimeHub.emitQueue('rooms:updated', getEnrichedRooms(db));
      res.json({ order: updated });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Lỗi xác thực mã PIN.' });
    }
  });

  // Section 9.4: Admin Session Recovery — issues one-time recovery_token (NEVER un-burns original PIN!)
  router.post('/:id/recover-session', (req, res) => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    if (order.status !== 'shooting') {
      res.status(400).json({ error: 'Chỉ có thể khôi phục phiên đang ở trạng thái Đang chụp.' });
      return;
    }

    const recoveryToken = generateRecoveryToken();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    db.prepare(
      `UPDATE orders
       SET recovery_token = ?, recovery_expires_at = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(recoveryToken, expiresAt, req.params.id);

    const updated = getOrderWithRoom(db, req.params.id);
    const targetRoomId = String(order.bound_room_id || order.room_id || 'room_1');

    realtimeHub.emitRoom(targetRoomId, 'kiosk:recover-session', {
      room_id: targetRoomId,
      order_id: order.id,
      order_code: order.order_code,
      recovery_token: recoveryToken,
    });
    realtimeHub.emitAdmin('order:updated', updated);

    res.json({
      ok: true,
      recovery_token: recoveryToken,
      expires_at: expiresAt,
      room_id: targetRoomId,
      resume_url: `/booth?room=${targetRoomId}&recovery=${recoveryToken}`,
      order: updated,
    });
  });

  // Section 9.4: Admin Cancel Unused PIN (Refund before entering room)
  router.post('/:id/cancel-pin', (req, res) => {
    const order = db
      .prepare('SELECT id, pin_status, status, voucher_id, room_id, bound_room_id FROM orders WHERE id = ?')
      .get(req.params.id) as
      | {
          id: string;
          pin_status: string;
          status: string;
          voucher_id: string | null;
          room_id: string | null;
          bound_room_id: string | null;
        }
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    if (order.pin_status !== 'UNUSED') {
      res
        .status(409)
        .json({ error: 'Chỉ có thể hủy mã PIN đang ở trạng thái CHƯA DÙNG (UNUSED).' });
      return;
    }

    db.prepare(
      `UPDATE orders
       SET pin_status = 'CANCELLED', status = 'cancelled', payment_status = 'REFUNDED',
           updated_at = datetime('now', 'localtime')
       WHERE id = ? AND pin_status = 'UNUSED'`
    ).run(req.params.id);

    releaseRoomsForOrder(db, req.params.id, [order.bound_room_id, order.room_id]);

    if (order.voucher_id) {
      db.prepare(`UPDATE vouchers SET used_count = MAX(0, used_count - 1) WHERE id = ?`).run(
        order.voucher_id
      );
      db.prepare(`DELETE FROM voucher_usages WHERE order_id = ?`).run(req.params.id);
    }

    const updated = getOrderWithRoom(db, req.params.id);
    const stats = getTodayRevenueStats(db);
    realtimeHub.emitAdmin('order:updated', updated);
    realtimeHub.emitAdmin('revenue:updated', stats);
    realtimeHub.emitStaff('staff:updated', { reason: 'pin_cancelled', order_id: req.params.id });
    realtimeHub.emitQueue('rooms:updated', getEnrichedRooms(db));
    res.json({ ok: true, order: updated, stats });
  });

  // Capture One Escape Hatch: Open full-size originals folder directly in Windows Explorer
  router.post('/:id/open-originals-folder', (req, res) => {
    const order = db.prepare('SELECT id, order_code FROM orders WHERE id = ?').get(req.params.id) as
      | { id: string; order_code: string }
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }

    const originalsDir = path.join(PHOTOS_UPLOAD_DIR, order.id, 'originals');
    fs.mkdirSync(originalsDir, { recursive: true });

    const dryRun = req.query.dryRun === 'true' || process.env.NODE_ENV === 'test';
    if (!dryRun && process.platform === 'win32') {
      execFile('explorer.exe', [originalsDir], () => {});
    }

    res.json({
      ok: true,
      order_code: order.order_code,
      folder_path: originalsDir,
      opened: !dryRun,
    });
  });

  /**
   * Mode 1: Archive / Hide from Kanban board while KEEPING revenue, order history, and all photos/Drive.
   * If the archived order was still in 'shooting', automatically closes its shooting session and frees the room
   * so it can never become a Ghost Session blocking the room!
   */
  router.post('/:id/archive', (req, res) => {
    const existing = db
      .prepare('SELECT id, order_code, status, room_id, bound_room_id, deleted_at FROM orders WHERE id = ?')
      .get(req.params.id) as
      | {
          id: string;
          order_code: string;
          status: string;
          room_id: string | null;
          bound_room_id: string | null;
          deleted_at: string | null;
        }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    if (existing.deleted_at) {
      res.status(409).json({ error: 'Đơn hàng này đã bị hủy & xóa mềm trước đó.' });
      return;
    }

    const archivedAt = nowVnIso();
    const wasShooting = existing.status === 'shooting';
    db.prepare(
      `UPDATE orders
       SET hidden_from_board = 1,
           archived_at = ?,
           status = CASE WHEN status = 'shooting' THEN 'editing' ELSE status END,
           kiosk_finished_at = CASE WHEN status = 'shooting' THEN COALESCE(kiosk_finished_at, ?) ELSE kiosk_finished_at END,
           photos_locked_at = CASE WHEN status = 'shooting' THEN COALESCE(photos_locked_at, ?) ELSE photos_locked_at END,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(archivedAt, archivedAt, archivedAt, req.params.id);

    const freedRoomIds = releaseRoomsForOrder(db, req.params.id, [
      existing.bound_room_id,
      existing.room_id,
    ]);

    const updated = getOrderWithRoom(db, req.params.id);
    const stats = getTodayRevenueStats(db);
    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('order:updated', updated);
    realtimeHub.emitQueue('rooms:updated', rooms);
    if (wasShooting) {
      for (const rid of freedRoomIds) {
        realtimeHub.emitRoom(rid, 'kiosk:session-terminated', {
          room_id: rid,
          order_id: req.params.id,
          order_code: existing.order_code,
          reason: 'order_archived',
          message: `Đơn ${existing.order_code} đã được dọn khỏi bảng điều phối.`,
        });
      }
    }
    res.json({ ok: true, order: updated, stats, rooms });
  });

  /**
   * Mode 2: Void & Soft-Delete Order (Deducts from Revenue, voids UNUSED PIN,
   * terminates active shooting session & frees room, emits Kiosk reset event).
   * Original local photos are preserved by default unless delete_temp_files = true.
   * NEVER deletes Google Drive folders/files!
   */
  router.post('/:id/soft-delete', (req, res) => {
    const parsed = softDeleteOrderSchema.safeParse(req.body ?? {});
    const deleteTempFiles = parsed.success ? parsed.data.delete_temp_files : false;

    const freedRoomIds = new Set<string>();
    let orderCode = '';

    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
        return;
      }
      if (existing.deleted_at) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Đơn hàng này đã nằm trong Thùng rác.' });
        return;
      }

      orderCode = String(existing.order_code ?? '');
      const prevStatus = String(existing.status ?? 'waiting');
      const prevPaymentStatus = String(existing.payment_status ?? 'PENDING_PAYMENT');
      const prevPinStatus = String(existing.pin_status ?? 'LOCKED_UNPAID');

      const nextPaymentStatus = prevPaymentStatus === 'PAID' ? 'VOIDED' : 'CANCELLED';
      const nextPinStatus = prevPinStatus === 'UNUSED' ? 'VOIDED' : prevPinStatus;
      const deletedAt = nowVnIso();
      const invalidatedToken = `void_${generateSessionToken()}`;

      db.prepare(
        `UPDATE orders
         SET deleted_at = ?,
             hidden_from_board = 1,
             status = 'deleted',
             payment_status = ?,
             pin_status = ?,
             kiosk_finished_at = CASE WHEN ? = 'shooting' THEN COALESCE(kiosk_finished_at, ?) ELSE kiosk_finished_at END,
             session_token = ?,
             edit_token = NULL,
             recovery_token = NULL,
             recovery_expires_at = NULL,
             previous_status = ?,
             previous_payment_status = ?,
             previous_pin_status = ?,
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        deletedAt,
        nextPaymentStatus,
        nextPinStatus,
        prevStatus,
        deletedAt,
        invalidatedToken,
        prevStatus,
        prevPaymentStatus,
        prevPinStatus,
        req.params.id
      );

      const released = releaseRoomsForOrder(db, req.params.id, [
        existing.bound_room_id as string | null,
        existing.room_id as string | null,
      ]);
      for (const rid of released) {
        freedRoomIds.add(rid);
      }

      if (existing.voucher_id) {
        const usageRow = db
          .prepare('SELECT id FROM voucher_usages WHERE order_id = ?')
          .get(req.params.id);
        if (usageRow) {
          db.prepare(`UPDATE vouchers SET used_count = MAX(0, used_count - 1) WHERE id = ?`).run(
            existing.voucher_id as string
          );
          db.prepare(`DELETE FROM voucher_usages WHERE order_id = ?`).run(req.params.id);
        }
      }

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({
        error: `Lỗi hủy & xóa đơn: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
      return;
    }

    let fileCleanup = { removed_photo_dir: false, removed_render_files: 0 };
    if (deleteTempFiles) {
      fileCleanup = deleteOrderLocalTempFiles(db, req.params.id);
    }

    const updated = getOrderWithRoom(db, req.params.id);
    const affectedShiftId = (updated?.shift_id as string | null) ?? null;
    if (affectedShiftId) {
      recalculateShiftTotals(db, affectedShiftId);
    }
    const stats = getTodayRevenueStats(db);
    const rooms = getEnrichedRooms(db);

    realtimeHub.emitAdmin('order:updated', updated);
    realtimeHub.emitAdmin('revenue:updated', stats);
    if (affectedShiftId) {
      realtimeHub.emitAdmin('shift:updated', { shift_id: affectedShiftId, action: 'order_deleted' });
    }
    realtimeHub.emitStaff('staff:updated', { reason: 'order_deleted', order_id: req.params.id });
    realtimeHub.emitQueue('rooms:updated', rooms);
    realtimeHub.emitOrder(req.params.id, 'order:terminated', {
      order_id: req.params.id,
      order_code: orderCode,
      reason: 'order_deleted',
    });

    for (const rid of freedRoomIds) {
      realtimeHub.emitRoom(rid, 'kiosk:session-terminated', {
        room_id: rid,
        order_id: req.params.id,
        order_code: orderCode,
        reason: 'order_deleted',
        message: `Đơn ${orderCode} đã bị hủy tại quầy quản trị.`,
      });
    }

    res.json({
      ok: true,
      order: updated,
      freed_room_ids: Array.from(freedRoomIds),
      deleted_temp_files: deleteTempFiles,
      file_cleanup: fileCleanup,
      stats,
      rooms,
    });
  });

  /**
   * Restore an archived or soft-deleted order back to the Kanban board (and restore revenue if soft-deleted).
   */
  router.post('/:id/restore', (req, res) => {
    let restoreNote: string | null = null;

    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
        return;
      }

      if (!existing.hidden_from_board && !existing.deleted_at) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Đơn hàng này đang hiển thị trên bảng điều phối.' });
        return;
      }

      if (!existing.deleted_at) {
        // Simple un-archive (Mode 1 restore)
        db.prepare(
          `UPDATE orders
           SET hidden_from_board = 0,
               archived_at = NULL,
               updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        ).run(req.params.id);
      } else {
        // Soft-delete restore (Mode 2 restore)
        const restoredPaymentStatus = String(
          existing.previous_payment_status || (existing.paid_at ? 'PAID' : 'PENDING_PAYMENT')
        );
        let restoredStatus = String(
          existing.previous_status ||
            (restoredPaymentStatus === 'PAID' ? 'waiting' : 'awaiting_payment')
        );
        let restoredPinStatus = String(
          existing.previous_pin_status ||
            (restoredStatus === 'waiting'
              ? 'UNUSED'
              : restoredStatus === 'awaiting_payment'
                ? 'LOCKED_UNPAID'
                : 'USED')
        );

        let restoredPinCode = (existing.pin_code as string | null) ?? null;
        if (restoredPinStatus === 'UNUSED' && restoredPinCode) {
          const pinConflict = db
            .prepare(`SELECT id FROM orders WHERE pin_code = ? AND pin_status = 'UNUSED' AND id != ?`)
            .get(restoredPinCode, req.params.id);
          if (pinConflict) {
            restoredPinCode = generateUniquePin(db);
            restoreNote = `Mã PIN cũ bị trùng nên hệ thống đã cấp mã PIN mới: ${restoredPinCode}.`;
          }
        }

        const currentToken = String(existing.session_token ?? '');
        const restoredToken = currentToken.startsWith('void_')
          ? generateSessionToken()
          : currentToken;

        if (restoredStatus === 'shooting') {
          const oldRoomId = (existing.bound_room_id || existing.room_id) as string | null;
          const roomBusy = oldRoomId
            ? getActiveShootingOrderForRoom(db, oldRoomId, req.params.id)
            : null;
          const roomRow = oldRoomId
            ? (db.prepare('SELECT id, live_status FROM rooms WHERE id = ?').get(oldRoomId) as
                | { id: string; live_status: string }
                | undefined)
            : undefined;

          if (oldRoomId && roomRow && roomRow.live_status !== 'maintenance' && !roomBusy) {
            db.prepare(
              `UPDATE rooms
               SET live_status = 'shooting', current_order_id = ?, updated_at = datetime('now', 'localtime')
               WHERE id = ?`
            ).run(req.params.id, oldRoomId);
          } else {
            const hasShots = Number(existing.shots_taken ?? 0) > 0;
            restoredStatus = hasShots ? 'editing' : 'waiting';
            if (restoredStatus === 'waiting' && restoredPaymentStatus === 'PAID') {
              restoredPinStatus = 'UNUSED';
              if (!restoredPinCode) restoredPinCode = generateUniquePin(db);
            }
            restoreNote = hasShots
              ? 'Phòng cũ đang bận nên đơn được khôi phục về trạng thái "Chờ chỉnh ảnh".'
              : 'Phòng cũ đang bận nên đơn được khôi phục về cột "Đang chờ".';
          }
        }

        db.prepare(
          `UPDATE orders
           SET deleted_at = NULL,
               hidden_from_board = 0,
               archived_at = NULL,
               status = ?,
               payment_status = ?,
               pin_status = ?,
               pin_code = ?,
               session_token = ?,
               previous_status = NULL,
               previous_payment_status = NULL,
               previous_pin_status = NULL,
               updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        ).run(
          restoredStatus,
          restoredPaymentStatus,
          restoredPinStatus,
          restoredPinCode,
          restoredToken,
          req.params.id
        );

        if (existing.voucher_id && restoredPaymentStatus === 'PAID') {
          const hasUsage = db
            .prepare('SELECT id FROM voucher_usages WHERE order_id = ?')
            .get(req.params.id);
          if (!hasUsage) {
            db.prepare('UPDATE vouchers SET used_count = used_count + 1 WHERE id = ?').run(
              existing.voucher_id as string
            );
            db.prepare(
              `INSERT INTO voucher_usages (id, voucher_id, order_id, customer_name, customer_phone, discount_amount)
               VALUES (?, ?, ?, ?, ?, ?)`
            ).run(
              generateId('vu'),
              existing.voucher_id as string,
              req.params.id,
              String(existing.customer_name ?? ''),
              String(existing.customer_phone ?? ''),
              Number(existing.discount_amount ?? 0)
            );
          }
        }
      }

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({
        error: `Lỗi khôi phục đơn hàng: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
      return;
    }

    const updated = getOrderWithRoom(db, req.params.id);
    const affectedShiftId = (updated?.shift_id as string | null) ?? null;
    if (affectedShiftId) {
      recalculateShiftTotals(db, affectedShiftId);
    }
    const stats = getTodayRevenueStats(db);
    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('order:updated', updated);
    realtimeHub.emitAdmin('revenue:updated', stats);
    if (affectedShiftId) {
      realtimeHub.emitAdmin('shift:updated', { shift_id: affectedShiftId, action: 'order_restored' });
    }
    realtimeHub.emitStaff('staff:updated', { reason: 'order_restored', order_id: req.params.id });
    realtimeHub.emitQueue('rooms:updated', rooms);

    res.json({ ok: true, order: updated, restore_note: restoreNote, stats, rooms });
  });

  /**
   * Permanently delete an order from SQLite DB — OWNER / ADMIN ONLY with explicit confirmation + staff_pin.
   * Local server temp files are kept unless delete_temp_files = true; NEVER deletes Google Drive.
   */
  router.delete('/:id/permanent', (req, res) => {
    const parsed = permanentDeleteOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Yêu cầu xóa vĩnh viễn không hợp lệ.' });
      return;
    }
    const { actor_role, confirm, staff_pin, delete_temp_files } = parsed.data;

    if (actor_role !== 'owner') {
      res.status(403).json({
        error: 'Chỉ tài khoản Chủ Studio (Admin) mới có quyền xóa vĩnh viễn đơn khỏi CSDL.',
      });
      return;
    }
    if (!confirm) {
      res.status(400).json({ error: 'Vui lòng xác nhận xóa vĩnh viễn đơn hàng.' });
      return;
    }

    const studio = db
      .prepare('SELECT staff_pin FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as { staff_pin: string } | undefined;
    if (!studio || !staff_pin || staff_pin.trim() !== studio.staff_pin) {
      res.status(401).json({
        error: 'Mã PIN quản trị không đúng. Vui lòng nhập mã PIN cài đặt trong mục Cài đặt Studio.',
      });
      return;
    }

    const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    if (!existing.hidden_from_board && !existing.deleted_at) {
      res.status(409).json({
        error: 'Chỉ có thể xóa vĩnh viễn các đơn đang nằm trong mục Đã dọn / Thùng rác.',
      });
      return;
    }

    let fileCleanup = { removed_photo_dir: false, removed_render_files: 0 };
    if (delete_temp_files) {
      fileCleanup = deleteOrderLocalTempFiles(db, req.params.id);
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      releaseRoomsForOrder(db, req.params.id, [
        existing.bound_room_id as string | null,
        existing.room_id as string | null,
      ]);

      if (existing.voucher_id && !existing.deleted_at) {
        const usage = db
          .prepare('SELECT id FROM voucher_usages WHERE order_id = ?')
          .get(req.params.id);
        if (usage) {
          db.prepare(`UPDATE vouchers SET used_count = MAX(0, used_count - 1) WHERE id = ?`).run(
            existing.voucher_id as string
          );
        }
      }

      db.prepare('DELETE FROM orders WHERE id = ?').run(req.params.id);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({
        error: `Lỗi xóa vĩnh viễn đơn hàng: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
      return;
    }

    const stats = getTodayRevenueStats(db);
    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('order:updated', { deleted_id: req.params.id });
    realtimeHub.emitAdmin('revenue:updated', stats);
    realtimeHub.emitQueue('rooms:updated', rooms);

    res.json({
      ok: true,
      deleted_id: req.params.id,
      deleted_temp_files: delete_temp_files,
      file_cleanup: fileCleanup,
      stats,
    });
  });

  /**
   * Direct silent photo print for an order (used by "In ảnh ngay" button on /admin Kanban).
   */
  router.post('/:id/print-photo', async (req, res) => {
    const latestJob = db
      .prepare(
        `SELECT id FROM print_jobs
         WHERE order_id = ?
         ORDER BY CASE WHEN status != 'printed' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 1`
      )
      .get(req.params.id) as { id: string } | undefined;

    if (!latestJob) {
      res.json({
        ok: true,
        mode: 'browser_fallback',
        code: 'NO_RENDERED_FILE',
        message: 'Đơn chưa có lệnh in 300 DPI trong hàng đợi — bạn có thể đánh dấu Đã in thủ công.',
      });
      return;
    }

    const execRes = await executePrintJob(db, latestJob.id);
    if (!execRes.ok) {
      res.status(502).json({
        ok: false,
        error: execRes.result.message,
        code: execRes.result.code ?? 'PRINT_ERROR',
        job: execRes.job,
        result: execRes.result,
      });
      return;
    }

    res.json({
      ok: true,
      mode: execRes.result.mode,
      message: execRes.result.message,
      job: execRes.job,
      result: execRes.result,
    });
  });

  /**
   * Direct silent PIN receipt print for an order on /admin (falls back to browser print if no printer configured).
   */
  router.post('/:id/print-receipt', async (req, res) => {
    const result = await printOrderReceipt(db, req.params.id);
    if (!result.ok && result.mode === 'error') {
      res.status(502).json({ ok: false, error: result.message, result });
      return;
    }
    res.json({ ok: true, mode: result.mode, message: result.message, result });
  });

  return router;
}
