import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { requireOwnerOrKioskPin } from '../services/auth.service.js';
import { appendCameraLog, probeCanonR50Bridge } from '../services/canon-bridge.service.js';
import { getNetworkInfo } from '../services/network.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { activeShootingOrderWhere } from '../services/room-session.service.js';
import { getEnrichedRooms } from './rooms.routes.js';

export function createBoothRouter(db: DatabaseSync): Router {
  const router = Router();

  // Auto-check 4 startup conditions for Booth Kiosk
  router.get('/:roomId/auto-check', (req, res) => {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.roomId) as
      | Record<string, unknown>
      | undefined;
    if (!room) {
      res.status(404).json({ error: 'Không tìm thấy phòng chụp.' });
      return;
    }

    const studio = db.prepare('SELECT * FROM studios WHERE id = ?').get(DEFAULT_STUDIO_ID) as
      | Record<string, unknown>
      | undefined;

    const checks = [
      {
        key: 'device_approved',
        label: 'Thiết bị Kiosk đã duyệt',
        ok: Boolean(room.device_approved),
        detail: room.device_approved
          ? `${room.device_name || room.name} (Đã duyệt)`
          : `Chờ duyệt mã ghép: ${room.device_pairing_code}`,
      },
      {
        key: 'google_drive',
        label: 'Kết nối Google Drive',
        ok: Boolean(studio?.drive_connected),
        detail: studio?.drive_connected
          ? studio.drive_mode === 'local_folder'
            ? `Đồng bộ thư mục Drive (${studio.drive_email || studio.drive_local_folder || 'Đã cấu hình'})`
            : `Đã kết nối (${studio.drive_email || 'Google Drive'})`
          : 'Chưa liên kết Google Drive (chỉ lưu cục bộ)',
      },
      {
        key: 'camera',
        label: `Máy ảnh ${room.camera_model || 'Canon EOS R'}`,
        ok: room.camera_status === 'connected' || room.camera_status === 'fallback_webcam',
        detail:
          room.camera_status === 'connected'
            ? `${room.camera_model || 'Canon EOS R'} Connected`
            : room.camera_status === 'fallback_webcam'
              ? 'Đang dùng chế độ dự phòng Webcam / Capture Card'
              : 'Mất kết nối máy ảnh — kiểm tra cáp USB-C',
      },
      {
        key: 'staff_pin',
        label: 'Mã PIN nhân viên (Override)',
        ok: typeof studio?.staff_pin === 'string' && studio.staff_pin.length >= 4,
        detail: 'Đã thiết lập mã PIN nhân viên (nhấn ESC để mở)',
      },
    ];

    const allOk = checks.every((c) => c.ok);
    const activeOrder = db
      .prepare(
        `SELECT o.*, r.name AS room_name, p.extra_print_fee, p.selectable_photos
         FROM orders o
         LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
         LEFT JOIN packages p ON p.id = o.package_id
         WHERE COALESCE(o.bound_room_id, o.room_id) = ? AND ${activeShootingOrderWhere('o')}
         ORDER BY o.started_at DESC LIMIT 1`
      )
      .get(req.params.roomId);

    const frameRows = db
      .prepare(`SELECT * FROM frames WHERE status = 'active' ORDER BY created_at DESC`)
      .all() as Array<Record<string, unknown>>;
    const frames = frameRows.map((row) => {
      const { slots_json, ...rest } = row;
      let slots = [];
      try {
        slots = JSON.parse(String(slots_json ?? '[]'));
      } catch {
        slots = [];
      }
      return { ...rest, slots };
    });

    res.json({
      room,
      studio: {
        id: studio?.id,
        name: studio?.name,
        brand_short: studio?.brand_short,
        phone: studio?.phone,
      },
      network: getNetworkInfo(),
      checks,
      all_ok: allOk,
      active_order: activeOrder ?? null,
      frames,
    });
  });

  // Heartbeat from Room Client Kiosk (optionally updates device_name / local camera status)
  router.post('/:roomId/heartbeat', (req, res) => {
    const existing = db.prepare('SELECT id FROM rooms WHERE id = ?').get(req.params.roomId);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy phòng chụp.' });
      return;
    }

    const deviceName =
      typeof req.body?.device_name === 'string' && req.body.device_name.trim()
        ? req.body.device_name.trim().slice(0, 80)
        : null;
    const cameraStatus = req.body?.camera_status;
    const validCam =
      cameraStatus === 'connected' ||
      cameraStatus === 'disconnected' ||
      cameraStatus === 'fallback_webcam' ||
      cameraStatus === 'error'
        ? cameraStatus
        : null;
    const cameraModel =
      typeof req.body?.camera_model === 'string' && req.body.camera_model.trim()
        ? req.body.camera_model.trim().slice(0, 80)
        : null;

    db.prepare(
      `UPDATE rooms
       SET device_online = 1,
           device_name = COALESCE(?, device_name),
           camera_status = COALESCE(?, camera_status),
           camera_model = COALESCE(?, camera_model),
           last_heartbeat_at = datetime('now', 'localtime'),
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(deviceName, validCam, cameraModel, req.params.roomId);

    res.json({ ok: true, network: getNetworkInfo() });
  });

  // Room Client pushes local Canon EOS R50 / Webcam status directly from Room PC (Phòng 1 / Phòng 2)
  router.post('/:roomId/camera-status', (req, res) => {
    const existing = db.prepare('SELECT id FROM rooms WHERE id = ?').get(req.params.roomId);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy phòng chụp.' });
      return;
    }

    const rawStatus = req.body?.camera_status;
    const cameraStatus =
      rawStatus === 'connected' ||
      rawStatus === 'disconnected' ||
      rawStatus === 'fallback_webcam' ||
      rawStatus === 'error'
        ? rawStatus
        : 'fallback_webcam';

    const cameraModel =
      typeof req.body?.camera_model === 'string' && req.body.camera_model.trim()
        ? req.body.camera_model.trim().slice(0, 80)
        : cameraStatus === 'connected'
          ? 'Canon EOS R50'
          : 'Webcam / Capture Card (Fallback)';

    const deviceName =
      typeof req.body?.device_name === 'string' && req.body.device_name.trim()
        ? req.body.device_name.trim().slice(0, 80)
        : null;

    db.prepare(
      `UPDATE rooms
       SET camera_status = ?,
           camera_model = ?,
           device_online = 1,
           device_name = COALESCE(?, device_name),
           last_heartbeat_at = datetime('now', 'localtime'),
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(cameraStatus, cameraModel, deviceName, req.params.roomId);

    const logMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (logMessage) {
      const level =
        cameraStatus === 'error' || cameraStatus === 'disconnected'
          ? 'error'
          : cameraStatus === 'fallback_webcam'
            ? 'warn'
            : 'info';
      appendCameraLog(db, req.params.roomId, level, logMessage);
    }

    const rooms = getEnrichedRooms(db);
    realtimeHub.emitQueue('rooms:updated', rooms);
    const logs = db
      .prepare('SELECT * FROM camera_logs WHERE room_id = ? ORDER BY created_at DESC, id DESC LIMIT 50')
      .all(req.params.roomId);

    res.json({
      ok: true,
      room: rooms.find((r) => r.id === req.params.roomId),
      logs,
    });
  });

  const ownerOrKiosk = requireOwnerOrKioskPin(db);

  // Camera Logs (OWNER or authenticated Kiosk Staff Override)
  router.get('/:roomId/camera-logs', ownerOrKiosk, (req, res) => {
    const roomId = String(req.params.roomId);
    const logs = db
      .prepare('SELECT * FROM camera_logs WHERE room_id = ? ORDER BY created_at DESC, id DESC LIMIT 100')
      .all(roomId);
    res.json({ logs });
  });

  router.post('/:roomId/camera-logs', ownerOrKiosk, (req, res) => {
    const roomId = String(req.params.roomId);
    const level =
      req.body?.level === 'error' || req.body?.level === 'warn' ? req.body.level : 'info';
    const message = String(req.body?.message ?? '').trim();
    if (!message) {
      res.status(400).json({ error: 'Thiếu nội dung log.' });
      return;
    }
    const log = appendCameraLog(db, roomId, level, message);
    res.status(201).json({ log });
  });

  router.get('/:roomId/camera-logs/export', ownerOrKiosk, (req, res) => {
    const roomId = String(req.params.roomId);
    const logs = db
      .prepare('SELECT * FROM camera_logs WHERE room_id = ? ORDER BY created_at ASC')
      .all(roomId) as Array<{ created_at: string; level: string; message: string }>;
    const text =
      logs.length > 0
        ? logs.map((l) => `[${l.created_at}] [${l.level.toUpperCase()}] ${l.message}`).join('\n')
        : 'Chưa có nhật ký máy ảnh.';
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="camera-log-${roomId}.txt"`);
    res.send(text);
  });

  // Reconnect Canon EOS R50 Bridge
  router.post('/:roomId/reconnect-camera', ownerOrKiosk, async (req, res) => {
    const roomId = String(req.params.roomId);
    const result = await probeCanonR50Bridge(db, roomId);
    realtimeHub.emitQueue('rooms:updated', getEnrichedRooms(db));
    const logs = db
      .prepare('SELECT * FROM camera_logs WHERE room_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(roomId);
    res.json({ result, logs });
  });

  // Verify Staff Override PIN (4-8 digits)
  router.post('/verify-staff-pin', (req, res) => {
    const pin = String(req.body?.pin ?? '').trim();
    const studio = db
      .prepare('SELECT staff_pin FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as { staff_pin: string } | undefined;
    if (!studio || studio.staff_pin !== pin) {
      res.status(401).json({ ok: false, error: 'Mã PIN nhân viên không đúng.' });
      return;
    }
    res.json({ ok: true });
  });

  return router;
}
