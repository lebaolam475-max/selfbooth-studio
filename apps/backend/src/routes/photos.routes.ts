import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import type { DatabaseSync } from 'node:sqlite';
import { PHOTOS_UPLOAD_DIR } from '../db/connection.js';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { queuePhotoDriveSync } from '../services/drive-sync.service.js';
import { generateId } from '../services/pin.service.js';
import { generateSimulatedPhotoPng } from '../services/photo-sim.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import {
  resolveOriginalPhotoPath,
  saveDualResolutionPhotoFiles,
} from '../services/render-engine.service.js';
import { buildZipBuffer } from '../services/zip.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

function getAlbumExpiryMeta(db: DatabaseSync, orderCreatedAt: string) {
  const studio = db
    .prepare('SELECT album_expiry_days FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { album_expiry_days: number } | undefined;
  const days = studio?.album_expiry_days ?? 5;
  const createdMs = Date.parse(orderCreatedAt.replace(' ', 'T')) || Date.now();
  const expiresMs = createdMs + days * 24 * 60 * 60 * 1000;
  const remainingDays = Math.max(0, Math.ceil((expiresMs - Date.now()) / (24 * 60 * 60 * 1000)));
  return {
    album_expiry_days: days,
    album_expires_at: new Date(expiresMs).toISOString(),
    remaining_days: remainingDays,
    is_expired: Date.now() > expiresMs,
  };
}

export class PhotoCaptureLockedError extends Error {
  constructor(message = 'Phiên chụp đã kết thúc và chốt danh sách ảnh. Không thể chụp thêm ảnh mới.') {
    super(message);
    this.name = 'PhotoCaptureLockedError';
  }
}

export async function saveCapturedPhoto(
  db: DatabaseSync,
  orderId: string,
  buffer: Buffer,
  ext: 'jpg' | 'png'
) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
    | {
        id: string;
        room_id: string | null;
        shots_taken: number;
        status: string;
        photos_locked_at: string | null;
      }
    | undefined;
  if (!order) {
    throw new Error('Không tìm thấy đơn hàng.');
  }
  if (
    order.photos_locked_at ||
    order.status === 'editing' ||
    order.status === 'waiting_print' ||
    order.status === 'printed'
  ) {
    throw new PhotoCaptureLockedError();
  }

  const photoId = generateId('pho');
  // Dual-Resolution Pipeline: full-size original + lightweight 1280px preview for fast mobile editing
  const { fileUrl, thumbUrl } = await saveDualResolutionPhotoFiles(orderId, photoId, buffer, ext);

  db.prepare(
    `INSERT INTO photos (id, order_id, room_id, file_url, thumb_url, is_favorite, drive_status)
     VALUES (?, ?, ?, ?, ?, 0, 'pending')`
  ).run(photoId, orderId, order.room_id, fileUrl, thumbUrl);

  db.prepare(
    `UPDATE orders
     SET shots_taken = shots_taken + 1,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(orderId);

  const photo = db.prepare('SELECT * FROM photos WHERE id = ?').get(photoId);
  const updatedOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);

  realtimeHub.emitOrder(orderId, 'photo:captured', { photo, order: updatedOrder });
  realtimeHub.emitAdmin('order:updated', updatedOrder);

  // Trigger real background Drive sync only if the studio has configured Google Drive
  queuePhotoDriveSync(db, photoId);

  return { photo, order: updatedOrder };
}

export function createPhotosRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get('/order/:orderId', (req, res) => {
    const order = db
      .prepare('SELECT id, order_code, created_at FROM orders WHERE id = ?')
      .get(req.params.orderId) as { id: string; order_code: string; created_at: string } | undefined;
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }

    const expiry = getAlbumExpiryMeta(db, order.created_at);
    if (expiry.is_expired) {
      res.status(410).json({ error: 'Album ảnh đã hết hạn lưu trữ theo chính sách Studio.', expiry });
      return;
    }

    const photos = db
      .prepare('SELECT * FROM photos WHERE order_id = ? ORDER BY captured_at DESC, id DESC')
      .all(req.params.orderId);
    res.json({ photos, expiry });
  });

  // Upload real captured photo (used by Phase 3 Booth App or webcam capture)
  router.post('/upload', upload.single('file'), async (req, res) => {
    const orderId = String(req.body?.order_id ?? '');
    if (!orderId || !req.file) {
      res.status(400).json({ error: 'Thiếu order_id hoặc file ảnh.' });
      return;
    }
    const ext = req.file.mimetype === 'image/png' ? 'png' : 'jpg';
    try {
      const result = await saveCapturedPhoto(db, orderId, req.file.buffer, ext);
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof PhotoCaptureLockedError) {
        res.status(409).json({ code: 'PHOTOS_LOCKED', error: err.message });
        return;
      }
      res.status(404).json({ error: err instanceof Error ? err.message : 'Lỗi lưu ảnh' });
    }
  });

  // Simulate Canon R50 shot for testing Kiosk capture
  router.post('/simulate-capture', async (req, res) => {
    const orderId = String(req.body?.order_id ?? '');
    const order = db.prepare('SELECT id, shots_taken FROM orders WHERE id = ?').get(orderId) as
      | { id: string; shots_taken: number }
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    const pngBuf = generateSimulatedPhotoPng(order.shots_taken + 1);
    try {
      const result = await saveCapturedPhoto(db, orderId, pngBuf, 'png');
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof PhotoCaptureLockedError) {
        res.status(409).json({ code: 'PHOTOS_LOCKED', error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi lưu ảnh' });
    }
  });

  // Toggle favorite heart ❤️
  router.patch('/:id/favorite', (req, res) => {
    const photo = db.prepare('SELECT * FROM photos WHERE id = ?').get(req.params.id) as
      | { id: string; order_id: string; is_favorite: number }
      | undefined;
    if (!photo) {
      res.status(404).json({ error: 'Không tìm thấy ảnh.' });
      return;
    }
    const nextFav =
      typeof req.body?.is_favorite === 'boolean'
        ? req.body.is_favorite
          ? 1
          : 0
        : photo.is_favorite
          ? 0
          : 1;

    db.prepare('UPDATE photos SET is_favorite = ? WHERE id = ?').run(nextFav, req.params.id);
    const updated = db.prepare('SELECT * FROM photos WHERE id = ?').get(req.params.id);
    realtimeHub.emitOrder(photo.order_id, 'photo:updated', updated);
    res.json({ photo: updated });
  });

  // Download all original photos as a .ZIP archive
  router.get('/order/:orderId/download-zip', (req, res) => {
    const order = db
      .prepare('SELECT id, order_code, created_at FROM orders WHERE id = ?')
      .get(req.params.orderId) as { id: string; order_code: string; created_at: string } | undefined;
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }

    const expiry = getAlbumExpiryMeta(db, order.created_at);
    if (expiry.is_expired) {
      res.status(410).json({ error: 'Album đã hết hạn tải xuống.' });
      return;
    }

    const photos = db
      .prepare('SELECT id, file_url FROM photos WHERE order_id = ? ORDER BY captured_at ASC')
      .all(req.params.orderId) as Array<{ id: string; file_url: string }>;

    if (photos.length === 0) {
      res.status(400).json({ error: 'Album chưa có ảnh nào để tải.' });
      return;
    }

    const entries: Array<{ name: string; data: Buffer }> = [];
    photos.forEach((p, i) => {
      const diskPath = resolveOriginalPhotoPath(p.file_url) ?? path.join(PHOTOS_UPLOAD_DIR, order.id, path.basename(p.file_url));
      if (fs.existsSync(diskPath)) {
        const ext = path.extname(diskPath) || '.png';
        entries.push({
          name: `Selfbooth_${order.order_code.replace('#', '')}_${String(i + 1).padStart(2, '0')}${ext}`,
          data: fs.readFileSync(diskPath),
        });
      }
    });

    if (entries.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy file ảnh trên máy chủ.' });
      return;
    }

    const zipBuf = buildZipBuffer(entries);
    const safeName = `Album_${order.order_code.replace(/[^A-Za-z0-9_-]/g, '')}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(zipBuf);
  });

  return router;
}
