import type { DatabaseSync } from 'node:sqlite';
import { generateId } from './pin.service.js';

export interface CameraProbeResult {
  connected: boolean;
  mode: 'canon_r50_dcc' | 'fallback_webcam' | 'disconnected';
  camera_model: string;
  message: string;
}

export function appendCameraLog(
  db: DatabaseSync,
  roomId: string,
  level: 'info' | 'warn' | 'error',
  message: string
) {
  const id = generateId('clog');
  db.prepare(`INSERT INTO camera_logs (id, room_id, level, message) VALUES (?, ?, ?, ?)`).run(
    id,
    roomId,
    level,
    message
  );
  return db.prepare('SELECT * FROM camera_logs WHERE id = ?').get(id);
}

/**
 * Probes local Canon EOS R50 USB-C Bridge (digiCamControl HTTP server on localhost:5513)
 * and logs detailed diagnostic entries for the Watchdog / Camera Log panel.
 * If digiCamControl is not running, safely recommends Webcam / HDMI Capture Card fallback.
 */
export async function probeCanonR50Bridge(
  db: DatabaseSync,
  roomId: string,
  bridgeUrl = process.env.CANON_BRIDGE_URL || 'http://127.0.0.1:5513'
): Promise<CameraProbeResult> {
  appendCameraLog(db, roomId, 'info', 'Waiting for camera... Checking Canon EOS R50 USB-C bridge...');

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(`${bridgeUrl}/?CMD=Capture`, {
      method: 'HEAD',
      signal: controller.signal,
    }).catch(() => null);
    clearTimeout(timer);

    if (res && res.ok) {
      appendCameraLog(db, roomId, 'info', 'Camera found via USB-C Bridge (digiCamControl)');
      appendCameraLog(db, roomId, 'info', 'Connected to Canon EOS R50');
      db.prepare(
        `UPDATE rooms SET camera_status = 'connected', camera_model = 'Canon EOS R50', updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(roomId);
      return {
        connected: true,
        mode: 'canon_r50_dcc',
        camera_model: 'Canon EOS R50',
        message: 'Connected to Canon EOS R50 (USB-C Bridge)',
      };
    }
  } catch {
    // Fall through to fallback webcam mode
  }

  appendCameraLog(
    db,
    roomId,
    'warn',
    'Canon EOS R50 USB-C bridge (digiCamControl :5513) chưa phản hồi — chuyển sang chế độ Fallback Webcam / HDMI Capture Card.'
  );
  db.prepare(
    `UPDATE rooms SET camera_status = 'fallback_webcam', updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(roomId);

  return {
    connected: false,
    mode: 'fallback_webcam',
    camera_model: 'Webcam / Capture Card (Fallback)',
    message: 'Đang dùng nguồn dự phòng Webcam / Capture Card (cắm cáp USB-C + mở digiCamControl để dùng Canon EOS R50)',
  };
}
