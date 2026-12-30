import type { DatabaseSync } from 'node:sqlite';
import { generateSessionToken } from './pin.service.js';
import { nowVnIso } from './time.service.js';

export interface ActiveShootingOrderRow {
  id: string;
  order_code: string;
  pin_code: string | null;
  customer_name: string;
  ends_at: string | null;
  started_at: string | null;
  shots_taken: number;
  max_shots: number;
  duration_minutes: number;
  package_name_snapshot: string;
}

/**
 * Single Source of Truth SQL predicate defining whether an order is currently
 * occupying a shooting room.
 *
 * Excludes:
 * - Soft-deleted orders (`deleted_at IS NOT NULL`)
 * - Archived / hidden orders (`hidden_from_board = 1`)
 * - Cancelled / voided / unpaid / finished orders (`status != 'shooting'` or `payment_status != 'PAID'` or `kiosk_finished_at IS NOT NULL`)
 */
export function activeShootingOrderWhere(alias = ''): string {
  const p = alias ? `${alias}.` : '';
  return `${p}status = 'shooting' AND ${p}payment_status = 'PAID' AND ${p}kiosk_finished_at IS NULL AND ${p}deleted_at IS NULL AND ${p}hidden_from_board = 0`;
}

/**
 * Single Source of Truth lookup: returns the active shooting order currently
 * occupying `roomId`, or `null` if the room is free.
 */
export function getActiveShootingOrderForRoom(
  db: DatabaseSync,
  roomId: string,
  excludeOrderId?: string
): ActiveShootingOrderRow | null {
  const predicate = activeShootingOrderWhere();
  if (excludeOrderId) {
    const row = db
      .prepare(
        `SELECT id, order_code, pin_code, customer_name, ends_at, started_at,
                shots_taken, max_shots, duration_minutes, package_name_snapshot
         FROM orders
         WHERE COALESCE(bound_room_id, room_id) = ?
           AND ${predicate}
           AND id != ?
         ORDER BY started_at DESC, updated_at DESC
         LIMIT 1`
      )
      .get(roomId, excludeOrderId) as ActiveShootingOrderRow | undefined;
    return row ?? null;
  }

  const row = db
    .prepare(
      `SELECT id, order_code, pin_code, customer_name, ends_at, started_at,
              shots_taken, max_shots, duration_minutes, package_name_snapshot
       FROM orders
       WHERE COALESCE(bound_room_id, room_id) = ?
         AND ${predicate}
       ORDER BY started_at DESC, updated_at DESC
       LIMIT 1`
    )
    .get(roomId) as ActiveShootingOrderRow | undefined;
  return row ?? null;
}

/**
 * Finds the first idle (non-maintenance, no active shooting order) room.
 */
export function findFirstAvailableRoom(db: DatabaseSync): { id: string; name: string } | null {
  const rooms = db
    .prepare(`SELECT id, name, live_status FROM rooms ORDER BY code ASC`)
    .all() as Array<{ id: string; name: string; live_status: string }>;

  for (const room of rooms) {
    if (room.live_status === 'maintenance') continue;
    const active = getActiveShootingOrderForRoom(db, room.id);
    if (!active) {
      return { id: room.id, name: room.name };
    }
  }
  return null;
}

/**
 * Releases any room(s) that were held by `orderId` (via `rooms.current_order_id`
 * or `extraRoomIds`), unless another active shooting order currently occupies that room.
 * Preserves `live_status = 'maintenance'` if the room was in maintenance mode.
 *
 * Returns the deduplicated list of room IDs that were freed.
 */
export function releaseRoomsForOrder(
  db: DatabaseSync,
  orderId: string,
  extraRoomIds: Array<string | null | undefined> = []
): string[] {
  const candidateRoomIds = new Set<string>();

  const boundRows = db
    .prepare('SELECT id FROM rooms WHERE current_order_id = ?')
    .all(orderId) as Array<{ id: string }>;
  for (const row of boundRows) {
    candidateRoomIds.add(row.id);
  }
  for (const rid of extraRoomIds) {
    if (typeof rid === 'string' && rid.trim()) {
      candidateRoomIds.add(rid.trim());
    }
  }

  const freedRoomIds: string[] = [];
  for (const roomId of candidateRoomIds) {
    const otherActive = getActiveShootingOrderForRoom(db, roomId, orderId);
    if (otherActive) {
      // Another active session owns this room; keep room synced to that order
      db.prepare(
        `UPDATE rooms
         SET live_status = CASE WHEN live_status = 'maintenance' THEN 'maintenance' ELSE 'shooting' END,
             current_order_id = ?,
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(otherActive.id, roomId);
      continue;
    }

    db.prepare(
      `UPDATE rooms
       SET live_status = CASE WHEN live_status = 'maintenance' THEN 'maintenance' ELSE 'idle' END,
           current_order_id = NULL,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(roomId);
    freedRoomIds.push(roomId);
  }

  return freedRoomIds;
}

/**
 * Force-unlocks a room manually from Admin UI ("Giải phóng phòng"):
 * - Closes any stuck `status = 'shooting'` orders attached to this room (including
 *   hidden/archived ghost orders) by moving them to `editing` and stamping `kiosk_finished_at`.
 * - Resets `rooms.live_status = 'idle'` and `rooms.current_order_id = NULL`.
 *
 * Returns the list of released order IDs & codes.
 */
export function forceUnlockRoom(
  db: DatabaseSync,
  roomId: string,
  editTtlMs: number
): { ok: true; releasedOrders: Array<{ id: string; order_code: string }> } | { ok: false; error: string } {
  const room = db
    .prepare('SELECT id, current_order_id FROM rooms WHERE id = ?')
    .get(roomId) as { id: string; current_order_id: string | null } | undefined;
  if (!room) {
    return { ok: false, error: 'Không tìm thấy phòng chụp.' };
  }

  const releasedOrders: Array<{ id: string; order_code: string }> = [];
  const finishedAt = nowVnIso();
  const expiresAt = new Date(Date.now() + editTtlMs).toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const stuckOrders = db
      .prepare(
        `SELECT id, order_code, edit_token, edit_token_expires_at, mobile_session_expires_at
         FROM orders
         WHERE deleted_at IS NULL
           AND status = 'shooting'
           AND (
             COALESCE(bound_room_id, room_id) = ?
             OR room_id = ?
             OR bound_room_id = ?
             OR locked_room_id = ?
             OR id = ?
           )`
      )
      .all(roomId, roomId, roomId, roomId, room.current_order_id ?? '') as Array<{
      id: string;
      order_code: string;
      edit_token: string | null;
      edit_token_expires_at: string | null;
      mobile_session_expires_at: string | null;
    }>;

    for (const ord of stuckOrders) {
      const editToken = ord.edit_token || generateSessionToken();
      const exp = ord.edit_token_expires_at || ord.mobile_session_expires_at || expiresAt;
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
      ).run(finishedAt, finishedAt, editToken, exp, exp, ord.id);
      releasedOrders.push({ id: ord.id, order_code: ord.order_code });
    }

    db.prepare(
      `UPDATE rooms
       SET live_status = 'idle',
           current_order_id = NULL,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(roomId);

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }

  return { ok: true, releasedOrders };
}
