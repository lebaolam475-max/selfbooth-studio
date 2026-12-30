import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { requireOwnerOrKioskPin } from '../services/auth.service.js';
import { generateSessionToken } from '../services/pin.service.js';
import { getNetworkInfo } from '../services/network.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { nowVnIso } from '../services/time.service.js';
import { getEditSessionTtlMinutes, getEditSessionTtlMs } from './mobile.routes.js';
import { getEnrichedRooms } from './rooms.routes.js';

const verifyPinSchema = z.object({
  pin_code: z.string().regex(/^\d{6}$/, 'Mã PIN phải gồm đúng 6 chữ số.'),
  room_id: z.string().min(1).optional(),
});

const startSessionSchema = z.object({
  pin_code: z.string().regex(/^\d{6}$/, 'Mã PIN phải gồm đúng 6 chữ số.'),
  room_id: z.string().min(1, 'Thiếu room_id của Kiosk.'),
});

const resumeSessionSchema = z.object({
  room_id: z.string().min(1),
  recovery_token: z.string().min(4).optional(),
  order_id: z.string().min(1).optional(),
  staff_pin: z.string().min(4).optional(),
});

function getOrderWithRoom(db: DatabaseSync, id: string) {
  return db
    .prepare(
      `SELECT o.*, r.name AS room_name
       FROM orders o
       LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
       WHERE o.id = ?`
    )
    .get(id);
}

export function createKioskRouter(db: DatabaseSync): Router {
  const router = Router();

  /**
   * STEP 2 (Section 9): Preview-only PIN verification.
   * Checks pin_status == 'UNUSED' & order not cancelled & paid.
   * DOES NOT burn the PIN yet so the customer can back out & switch rooms freely.
   */
  router.post('/verify-pin', (req, res) => {
    const parsed = verifyPinSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Mã PIN không hợp lệ.' });
      return;
    }

    const pin = parsed.data.pin_code;

    // Look for an UNUSED order first (strictly non-null pin_code, not deleted/voided)
    const unusedOrder = db
      .prepare(
        `SELECT id, order_code, pin_code, pin_status, customer_name,
                package_name_snapshot, package_mode_snapshot, duration_minutes,
                max_shots, included_prints, people_count, payment_status, status
         FROM orders
         WHERE pin_code = ? AND pin_code IS NOT NULL AND pin_status = 'UNUSED'
           AND status NOT IN ('cancelled', 'expired', 'deleted') AND deleted_at IS NULL
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(pin) as Record<string, unknown> | undefined;

    if (!unusedOrder) {
      const anyOrder = db
        .prepare('SELECT pin_status, payment_status, status, deleted_at FROM orders WHERE pin_code = ? AND pin_code IS NOT NULL ORDER BY created_at DESC LIMIT 1')
        .get(pin) as { pin_status: string; payment_status: string; status: string; deleted_at: string | null } | undefined;

      if (anyOrder?.pin_status === 'VOIDED' || anyOrder?.status === 'deleted' || anyOrder?.deleted_at) {
        res.status(409).json({ error: 'Mã PIN này đã bị vô hiệu hóa do đơn hàng bị hủy tại quầy.' });
        return;
      }
      if (anyOrder?.pin_status === 'CANCELLED' || anyOrder?.status === 'cancelled') {
        res.status(409).json({ error: 'Mã PIN này đã bị hủy tại quầy. Vui lòng liên hệ nhân viên.' });
        return;
      }
      if (anyOrder?.pin_status === 'USED') {
        res.status(409).json({ error: 'Mã đã được sử dụng hoặc không hợp lệ' });
        return;
      }
      if (anyOrder?.payment_status && anyOrder.payment_status !== 'PAID') {
        res.status(402).json({ error: 'Đơn hàng chưa hoàn tất thanh toán tại quầy.' });
        return;
      }
      res.status(404).json({ error: 'Mã đã được sử dụng hoặc không hợp lệ' });
      return;
    }

    if (unusedOrder.payment_status !== 'PAID') {
      res.status(402).json({ error: 'Đơn hàng chưa hoàn tất thanh toán tại quầy.' });
      return;
    }

    // Warn if this Kiosk room already has another active (unfinished) session
    if (parsed.data.room_id) {
      const busy = db
        .prepare(
          `SELECT order_code FROM orders
           WHERE COALESCE(bound_room_id, room_id) = ?
             AND status = 'shooting'
             AND kiosk_finished_at IS NULL
             AND deleted_at IS NULL`
        )
        .get(parsed.data.room_id) as { order_code: string } | undefined;
      if (busy) {
        res.status(409).json({
          error: `Phòng này đang có phiên ${busy.order_code} chưa kết thúc. Vui lòng thử phòng còn lại hoặc gọi nhân viên.`,
        });
        return;
      }
    }

    res.json({
      valid: true,
      burned: false,
      order_preview: unusedOrder,
    });
  });

  /**
   * STEP 3 (Section 9): Atomic Burn & Session Start.
   * Executes an atomic SQLite IMMEDIATE transaction to burn pin_status UNUSED -> USED
   * and bind bound_room_id = :room_id. Only ONE room can ever win the race!
   */
  router.post('/start-session', (req, res) => {
    const parsed = startSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu bắt đầu phiên không hợp lệ.' });
      return;
    }

    const { pin_code, room_id } = parsed.data;
    const room = db.prepare('SELECT id, name FROM rooms WHERE id = ?').get(room_id) as
      | { id: string; name: string }
      | undefined;
    if (!room) {
      res.status(404).json({ error: 'Phòng chụp không tồn tại.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      // Check room isn't already occupied by another active shooting session
      const roomBusy = db
        .prepare(
          `SELECT id, order_code FROM orders
           WHERE COALESCE(bound_room_id, room_id) = ?
             AND status = 'shooting'
             AND kiosk_finished_at IS NULL
             AND deleted_at IS NULL`
        )
        .get(room_id) as { id: string; order_code: string } | undefined;
      if (roomBusy) {
        db.exec('ROLLBACK');
        res.status(409).json({
          error: `${room.name} đang bận phiên ${roomBusy.order_code}. Vui lòng chuyển sang phòng trống!`,
        });
        return;
      }

      // Fetch candidate UNUSED + PAID order to know its duration_minutes for ends_at calculation
      const candidate = db
        .prepare(
          `SELECT id, duration_minutes, payment_status
           FROM orders
           WHERE pin_code = ? AND pin_code IS NOT NULL AND pin_status = 'UNUSED' AND status = 'waiting' AND deleted_at IS NULL
           LIMIT 1`
        )
        .get(pin_code) as { id: string; duration_minutes: number; payment_status: string } | undefined;

      if (!candidate) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Mã đã được sử dụng hoặc không hợp lệ' });
        return;
      }
      if (candidate.payment_status !== 'PAID') {
        db.exec('ROLLBACK');
        res.status(402).json({ error: 'Đơn hàng chưa hoàn tất thanh toán tại quầy.' });
        return;
      }

      const freshSessionToken = generateSessionToken();
      const startedAt = new Date().toISOString();
      const endsAt = new Date(Date.now() + Number(candidate.duration_minutes || 15) * 60 * 1000).toISOString();

      // Atomic Burn SQL condition (exact Section 9 guarantee + strict PAID check)
      const updateRes = db
        .prepare(
          `UPDATE orders
           SET pin_status = 'USED',
               bound_room_id = ?,
               room_id = ?,
               locked_room_id = ?,
               session_token = ?,
               status = 'shooting',
               started_at = ?,
               ends_at = ?,
               card_tint = '#FFF6CC',
               updated_at = datetime('now', 'localtime')
           WHERE id = ?
             AND pin_code = ?
             AND pin_status = 'UNUSED'
             AND payment_status = 'PAID'
             AND status = 'waiting'
             AND deleted_at IS NULL`
        )
        .run(
          room_id,
          room_id,
          room_id,
          freshSessionToken,
          startedAt,
          endsAt,
          candidate.id,
          pin_code
        );

      if (updateRes.changes !== 1) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Mã đã được sử dụng hoặc không hợp lệ' });
        return;
      }

      db.prepare(
        `UPDATE rooms
         SET live_status = 'shooting', current_order_id = ?, updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(candidate.id, room_id);

      db.exec('COMMIT');

      const order = getOrderWithRoom(db, candidate.id);
      const rooms = getEnrichedRooms(db);
      realtimeHub.emitAdmin('order:updated', order);
      realtimeHub.emitOrder(candidate.id, 'order:updated', { order });
      realtimeHub.emitQueue('rooms:updated', rooms);

      res.json({
        ok: true,
        burned: true,
        session_token: freshSessionToken,
        room,
        order,
      });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // already rolled back
      }
      res.status(500).json({
        error: `Lỗi khởi tạo phiên chụp: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
    }
  });

  /**
   * STEP 4 (Section 9): List active shooting sessions that can be recovered by Owner/Kiosk
   * without ever re-enabling the burned original PIN.
   */
  router.get('/recoverable-sessions', requireOwnerOrKioskPin(db), (_req, res) => {
    const sessions = db
      .prepare(
        `SELECT o.id, o.order_code, o.customer_name, o.package_name_snapshot,
                o.bound_room_id, o.room_id, r.name AS room_name,
                o.started_at, o.ends_at, o.shots_taken, o.max_shots, o.pin_status
         FROM orders o
         LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
         WHERE o.status = 'shooting' AND o.kiosk_finished_at IS NULL AND o.deleted_at IS NULL
         ORDER BY o.started_at DESC`
      )
      .all();
    res.json({ sessions });
  });

  /**
   * Finish Kiosk shooting (timer expired or customer pressed "KẾT THÚC & LẤY QR CHỈNH ẢNH"):
   * Locks captured photos, transitions order to 'editing', creates/activates edit_token
   * (valid for configurable edit_session_minutes, default 60 min), frees the Kiosk room
   * IMMEDIATELY, and returns the QR URL for the large Kiosk popup.
   */
  router.post('/finish-shooting', (req, res) => {
    const orderId = typeof req.body?.order_id === 'string' ? req.body.order_id.trim() : '';
    const roomId = typeof req.body?.room_id === 'string' ? req.body.room_id.trim() : '';

    if (!orderId) {
      res.status(400).json({ error: 'Thiếu order_id để kết thúc phiên chụp.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM orders WHERE id = ? AND deleted_at IS NULL')
      .get(orderId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }

    const finishedAt = (existing.kiosk_finished_at as string | null) || nowVnIso();
    const ttlMinutes = getEditSessionTtlMinutes(db);
    const ttlMs = getEditSessionTtlMs(db);
    const editToken = (existing.edit_token as string | null) || generateSessionToken();
    const expiresAt =
      (existing.edit_token_expires_at as string | null) ||
      (existing.mobile_session_expires_at as string | null) ||
      new Date(Date.now() + ttlMs).toISOString();

    const currentStatus = String(existing.status ?? '');
    const nextStatus =
      currentStatus === 'shooting' || currentStatus === 'waiting' ? 'editing' : currentStatus;

    db.prepare(
      `UPDATE orders
       SET status = ?,
           card_tint = CASE WHEN ? = 'editing' THEN '#F3E8FF' ELSE card_tint END,
           kiosk_finished_at = COALESCE(kiosk_finished_at, ?),
           photos_locked_at = COALESCE(photos_locked_at, ?),
           edit_token = COALESCE(edit_token, ?),
           edit_token_expires_at = COALESCE(edit_token_expires_at, ?),
           mobile_session_expires_at = COALESCE(mobile_session_expires_at, ?),
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      nextStatus,
      nextStatus,
      finishedAt,
      finishedAt,
      editToken,
      expiresAt,
      expiresAt,
      orderId
    );

    if (roomId) {
      db.prepare(
        `UPDATE rooms
         SET live_status = 'idle',
             current_order_id = NULL,
             updated_at = datetime('now', 'localtime')
         WHERE id = ? AND (current_order_id = ? OR current_order_id IS NULL)`
      ).run(roomId, orderId);
    }
    db.prepare(
      `UPDATE rooms
       SET live_status = 'idle',
           current_order_id = NULL,
           updated_at = datetime('now', 'localtime')
       WHERE current_order_id = ?`
    ).run(orderId);

    const updatedOrder = getOrderWithRoom(db, orderId);
    const rooms = getEnrichedRooms(db);
    const baseUrl = getNetworkInfo().public_base_url.replace(/\/+$/, '');
    const qrUrl = `${baseUrl}/m/s/${editToken}`;

    realtimeHub.emitAdmin('order:updated', updatedOrder);
    realtimeHub.emitQueue('rooms:updated', rooms);
    realtimeHub.emitOrder(orderId, 'mobile:shooting-finished', {
      order_id: orderId,
      edit_token: editToken,
      edit_token_expires_at: expiresAt,
      mobile_session_expires_at: expiresAt,
    });
    realtimeHub.emitOrder(orderId, 'order:updated', { order: updatedOrder });

    res.json({
      ok: true,
      order: updatedOrder,
      edit_token: editToken,
      edit_token_expires_at: expiresAt,
      mobile_session_expires_at: expiresAt,
      edit_ttl_minutes: ttlMinutes,
      qr_url: qrUrl,
      rooms,
    });
  });

  /**
   * STEP 4 (Section 9): Resume an interrupted SHOOTING session via either:
   * (A) one-time `recovery_token` generated from Admin Dashboard, OR
   * (B) `order_id` + valid `staff_pin` inside Kiosk Staff Override panel.
   * Original PIN stays permanently USED!
   */
  router.post('/resume-session', (req, res) => {
    const parsed = resumeSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Thiếu thông tin khôi phục phiên chụp.' });
      return;
    }

    const { room_id, recovery_token, order_id, staff_pin } = parsed.data;
    let targetOrder: Record<string, unknown> | undefined;

    if (recovery_token) {
      const cleanToken = recovery_token.trim().toUpperCase();
      targetOrder = db
        .prepare(`SELECT * FROM orders WHERE UPPER(recovery_token) = ? AND status = 'shooting' AND deleted_at IS NULL`)
        .get(cleanToken) as Record<string, unknown> | undefined;

      if (!targetOrder) {
        res.status(404).json({ error: 'Mã khôi phục phiên không hợp lệ hoặc phiên đã kết thúc.' });
        return;
      }
      if (
        targetOrder.recovery_expires_at &&
        Date.parse(String(targetOrder.recovery_expires_at)) < Date.now()
      ) {
        res.status(410).json({ error: 'Mã khôi phục phiên đã hết hạn. Vui lòng tạo lại từ Admin.' });
        return;
      }
    } else if (order_id && staff_pin) {
      const studio = db
        .prepare('SELECT staff_pin FROM studios WHERE id = ?')
        .get(DEFAULT_STUDIO_ID) as { staff_pin: string } | undefined;
      if (!studio || studio.staff_pin !== staff_pin.trim()) {
        res.status(401).json({ error: 'Mã PIN nhân viên không chính xác.' });
        return;
      }
      targetOrder = db
        .prepare(`SELECT * FROM orders WHERE id = ? AND status = 'shooting' AND deleted_at IS NULL`)
        .get(order_id) as Record<string, unknown> | undefined;
      if (!targetOrder) {
        res.status(404).json({ error: 'Không tìm thấy phiên đang chụp để khôi phục.' });
        return;
      }
    } else {
      res.status(400).json({ error: 'Cần mã recovery_token hoặc mã PIN nhân viên để khôi phục phiên.' });
      return;
    }

    // Issue fresh session_token, consume one-time recovery_token, keep pin_status = 'USED' permanently!
    const freshSessionToken = generateSessionToken();
    const oldRoomId = (targetOrder.bound_room_id || targetOrder.room_id) as string | null;

    db.exec('BEGIN IMMEDIATE');
    try {
      if (oldRoomId && oldRoomId !== room_id) {
        db.prepare(`UPDATE rooms SET live_status = 'idle', current_order_id = NULL WHERE id = ? AND current_order_id = ?`).run(
          oldRoomId,
          targetOrder.id as string
        );
      }

      db.prepare(
        `UPDATE orders
         SET bound_room_id = ?,
             room_id = ?,
             locked_room_id = ?,
             session_token = ?,
             recovery_token = NULL,
             recovery_expires_at = NULL,
             updated_at = datetime('now', 'localtime')
         WHERE id = ? AND status = 'shooting'`
      ).run(room_id, room_id, room_id, freshSessionToken, targetOrder.id as string);

      db.prepare(
        `UPDATE rooms SET live_status = 'shooting', current_order_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(targetOrder.id as string, room_id);

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Lỗi khôi phục phiên chụp.' });
      return;
    }

    const updatedOrder = getOrderWithRoom(db, targetOrder.id as string);
    const photos = db
      .prepare('SELECT * FROM photos WHERE order_id = ? ORDER BY captured_at DESC, id DESC')
      .all(targetOrder.id as string);
    const rooms = getEnrichedRooms(db);

    realtimeHub.emitAdmin('order:updated', updatedOrder);
    realtimeHub.emitQueue('rooms:updated', rooms);

    res.json({
      ok: true,
      session_token: freshSessionToken,
      order: updatedOrder,
      photos,
    });
  });

  return router;
}
