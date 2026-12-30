import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { generatePairingCode } from '../services/pin.service.js';
import { realtimeHub } from '../services/realtime.service.js';

const updateRoomSchema = z.object({
  name: z.string().min(2).max(50).optional(),
  camera_model: z.string().min(2).max(80).optional(),
  camera_status: z.enum(['connected', 'disconnected', 'fallback_webcam', 'error']).optional(),
  device_name: z.string().max(80).optional(),
  device_online: z.union([z.boolean(), z.number()]).optional(),
  live_status: z.enum(['idle', 'shooting', 'selecting', 'maintenance']).optional(),
});

const pairDeviceSchema = z.object({
  pairing_code: z.string().min(4),
  device_name: z.string().min(2).max(80).default('Booth Kiosk PC'),
});

export function getEnrichedRooms(db: DatabaseSync) {
  const rooms = db.prepare('SELECT * FROM rooms ORDER BY code ASC').all() as Array<
    { id: string; live_status: string } & Record<string, unknown>
  >;

  return rooms.map((room) => {
    const activeOrder = db
      .prepare(
        `SELECT id, order_code, pin_code, customer_name, ends_at, shots_taken, max_shots, duration_minutes
         FROM orders
         WHERE COALESCE(bound_room_id, room_id) = ? AND status = 'shooting' AND kiosk_finished_at IS NULL AND deleted_at IS NULL
         ORDER BY started_at DESC LIMIT 1`
      )
      .get(room.id) as Record<string, unknown> | undefined;

    const waitingRows = db
      .prepare(
        `SELECT duration_minutes FROM orders
         WHERE status = 'waiting' AND payment_status = 'PAID' AND deleted_at IS NULL AND (room_id = ? OR room_id IS NULL)`
      )
      .all(room.id) as Array<{ duration_minutes: number }>;

    const waitingCount = waitingRows.length;
    let remainingCurrentMin = 0;
    if (activeOrder?.ends_at) {
      remainingCurrentMin = Math.max(
        0,
        Math.ceil((Date.parse(activeOrder.ends_at as string) - Date.now()) / 60000)
      );
    }
    const waitingMins = waitingRows.reduce((acc, r) => acc + (r.duration_minutes || 15), 0);

    return {
      ...room,
      active_order: activeOrder ?? null,
      waiting_count: waitingCount,
      estimated_wait_minutes: remainingCurrentMin + waitingMins,
    };
  });
}

export function createRoomsRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ rooms: getEnrichedRooms(db) });
  });

  router.patch('/:id', (req, res) => {
    const parsed = updateRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
      return;
    }

    const existing = db.prepare('SELECT id FROM rooms WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy phòng chụp.' });
      return;
    }

    const entries = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
    if (entries.length > 0) {
      const setClause = entries.map(([k]) => `${k} = ?`).join(', ');
      const values = entries.map(([, v]) => (typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number)));
      db.prepare(
        `UPDATE rooms SET ${setClause}, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(...values, req.params.id);
    }

    const rooms = getEnrichedRooms(db);
    realtimeHub.emitQueue('rooms:updated', rooms);
    res.json({ room: rooms.find((r) => r.id === req.params.id), rooms });
  });

  // Generate fresh XXXX-XXXX pairing code for a room
  router.post('/:id/pairing-code', (req, res) => {
    const existing = db.prepare('SELECT id FROM rooms WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy phòng chụp.' });
      return;
    }
    const code = generatePairingCode();
    db.prepare(
      `UPDATE rooms
       SET device_pairing_code = ?, device_approved = 0, device_online = 0,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(code, req.params.id);

    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('rooms:updated', rooms);
    res.json({ pairing_code: code, room: rooms.find((r) => r.id === req.params.id) });
  });

  // Approve device using XXXX-XXXX pairing code
  router.post('/:id/approve', (req, res) => {
    const parsed = pairDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Mã ghép nối không hợp lệ.' });
      return;
    }
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id) as
      | { device_pairing_code: string | null }
      | undefined;

    if (!room) {
      res.status(404).json({ error: 'Không tìm thấy phòng chụp.' });
      return;
    }
    if (
      !room.device_pairing_code ||
      room.device_pairing_code.toUpperCase() !== parsed.data.pairing_code.trim().toUpperCase()
    ) {
      res.status(400).json({ error: 'Mã ghép nối XXXX-XXXX không khớp.' });
      return;
    }

    db.prepare(
      `UPDATE rooms
       SET device_approved = 1, device_online = 1, device_name = ?,
           last_heartbeat_at = datetime('now', 'localtime'),
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(parsed.data.device_name, req.params.id);

    const rooms = getEnrichedRooms(db);
    realtimeHub.emitQueue('rooms:updated', rooms);
    res.json({ room: rooms.find((r) => r.id === req.params.id) });
  });

  // Revoke device authorization remotely
  router.post('/:id/revoke', (req, res) => {
    const existing = db.prepare('SELECT id FROM rooms WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy phòng chụp.' });
      return;
    }
    const newCode = generatePairingCode();
    db.prepare(
      `UPDATE rooms
       SET device_approved = 0, device_online = 0, device_name = NULL,
           device_pairing_code = ?, live_status = 'idle',
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(newCode, req.params.id);

    const rooms = getEnrichedRooms(db);
    realtimeHub.emitQueue('rooms:updated', rooms);
    realtimeHub.emitRoom(req.params.id, 'device:revoked', { roomId: req.params.id });
    res.json({ room: rooms.find((r) => r.id === req.params.id) });
  });

  return router;
}
