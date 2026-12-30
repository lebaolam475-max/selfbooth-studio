import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { FrameSlot, PaperFormat } from '@selfbooth/shared';
import { FRAMES_UPLOAD_DIR } from '../db/connection.js';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { computeA4Copies, detectTransparentSlots } from '../services/frame-detector.service.js';
import { generateId } from '../services/pin.service.js';
import { realtimeHub } from '../services/realtime.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB for 300 DPI Canva PNGs
} as unknown as multer.Options);

const slotSchema = z.object({
  id: z.string().min(1),
  x: z.number().min(0),
  y: z.number().min(0),
  width: z.number().min(10),
  height: z.number().min(10),
  rotation: z.number().default(0),
});

const updateFrameSchema = z.object({
  name: z.string().trim().min(1, 'Tên khung không được để trống').max(100).optional(),
  category: z.string().min(1).max(50).optional(),
  paper_format: z.enum(['4x6', '2x6', 'a4_sheet']).optional(),
  a4_copies_per_sheet: z.number().int().min(1).max(8).optional(),
  slots: z.array(slotSchema).optional(),
  status: z.enum(['active', 'hidden']).optional(),
});

const VALID_PAPER_FORMATS = new Set<PaperFormat>(['4x6', '2x6', 'a4_sheet']);

export function deriveFrameNameFromFilename(filename: string): string {
  const withoutExt = filename.replace(/\.[^./\\]+$/u, '');
  const cleaned = withoutExt
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Khung Canva';
}

function serializeFrame(row: Record<string, unknown>) {
  let slots: FrameSlot[] = [];
  try {
    slots = JSON.parse(String(row.slots_json ?? '[]'));
  } catch {
    slots = [];
  }
  const { slots_json: _ignored, ...rest } = row;
  return { ...rest, slots };
}

export function createFramesRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM frames ORDER BY created_at DESC, rowid DESC')
      .all() as Array<Record<string, unknown>>;
    res.json({ frames: rows.map(serializeFrame) });
  });

  // Upload Canva PNG -> automatically scan Alpha channel to extract transparent slot boxes
  // Auto-names from filename, auto-detects paper format (unless overridden), and saves as active immediately
  router.post('/upload', upload.single('file'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Vui lòng chọn file khung ảnh định dạng PNG.' });
      return;
    }

    const buf = req.file.buffer;
    const originalName = req.file.originalname || 'khung.png';
    const isPngFilename = /\.png$/i.test(originalName);
    // Validate PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
    const isPngSignature =
      buf.length > 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47;

    if (!isPngFilename || !isPngSignature) {
      res.status(400).json({
        error: `File '${originalName}' không phải file PNG — khi xuất từ Canva hãy chọn PNG và bật Nền trong suốt.`,
      });
      return;
    }

    let detected;
    try {
      detected = detectTransparentSlots(buf);
    } catch (err) {
      res.status(400).json({
        error: `Không thể đọc file PNG '${originalName}': ${err instanceof Error ? err.message : 'Lỗi giải mã'}`,
      });
      return;
    }

    if (detected.slots.length === 0) {
      res.status(400).json({
        error: `File '${originalName}' chưa có ô ảnh trong suốt — khi xuất từ Canva hãy chọn PNG và bật Nền trong suốt.`,
      });
      return;
    }

    const id = generateId('frm');
    const safeFilename = `${id}.png`;
    fs.mkdirSync(FRAMES_UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(FRAMES_UPLOAD_DIR, safeFilename), buf);

    const requestedFormatRaw = typeof req.body?.paper_format === 'string' ? req.body.paper_format.trim() : '';
    const paperFormat: PaperFormat = VALID_PAPER_FORMATS.has(requestedFormatRaw as PaperFormat)
      ? (requestedFormatRaw as PaperFormat)
      : detected.suggested_format;

    const a4Copies = computeA4Copies(paperFormat);
    const defaultName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : deriveFrameNameFromFilename(originalName);
    const category =
      typeof req.body?.category === 'string' && req.body.category.trim()
        ? req.body.category.trim()
        : 'Canva Custom';

    db.prepare(
      `INSERT INTO frames (
        id, studio_id, name, category, paper_format, image_url,
        width_px, height_px, slots_json, a4_copies_per_sheet, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
    ).run(
      id,
      DEFAULT_STUDIO_ID,
      defaultName,
      category,
      paperFormat,
      `/uploads/frames/${safeFilename}`,
      detected.width_px,
      detected.height_px,
      JSON.stringify(detected.slots),
      a4Copies
    );

    const row = db.prepare('SELECT * FROM frames WHERE id = ?').get(id) as Record<string, unknown>;
    realtimeHub.emitAdmin('studio:updated', { reason: 'frames_updated', frame_id: id });
    res.status(201).json({
      frame: serializeFrame(row),
      detected_count: detected.slots.length,
      auto_detected_format: detected.suggested_format,
    });
  });

  // Re-run Alpha channel auto-detection on an existing frame
  router.post('/:id/redetect', (req, res) => {
    const row = db.prepare('SELECT * FROM frames WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Không tìm thấy khung ảnh.' });
      return;
    }

    const filename = path.basename(String(row.image_url));
    const filePath = path.join(FRAMES_UPLOAD_DIR, filename);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File PNG gốc không tồn tại trên máy chủ.' });
      return;
    }

    const buf = fs.readFileSync(filePath);
    let detected;
    try {
      detected = detectTransparentSlots(buf);
    } catch (err) {
      res.status(400).json({
        error: `Không thể đọc file PNG: ${err instanceof Error ? err.message : 'Lỗi giải mã'}`,
      });
      return;
    }

    if (detected.slots.length === 0) {
      res.status(400).json({
        error: `File '${filename}' chưa có ô ảnh trong suốt — khi xuất từ Canva hãy chọn PNG và bật Nền trong suốt.`,
      });
      return;
    }

    db.prepare(
      `UPDATE frames SET slots_json = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
    ).run(JSON.stringify(detected.slots), req.params.id);

    const updated = db.prepare('SELECT * FROM frames WHERE id = ?').get(req.params.id) as Record<
      string,
      unknown
    >;
    realtimeHub.emitAdmin('studio:updated', { reason: 'frames_updated', frame_id: req.params.id });
    res.json({ frame: serializeFrame(updated), detected_count: detected.slots.length });
  });

  // Manual slot adjustment (drag/resize/add/delete) & metadata update
  router.patch('/:id', (req, res) => {
    const existing = db.prepare('SELECT id FROM frames WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy khung ảnh.' });
      return;
    }

    const parsed = updateFrameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu khung không hợp lệ' });
      return;
    }

    const updates: string[] = [];
    const values: Array<string | number> = [];

    if (parsed.data.name !== undefined) {
      updates.push('name = ?');
      values.push(parsed.data.name.trim());
    }
    if (parsed.data.category !== undefined) {
      updates.push('category = ?');
      values.push(parsed.data.category);
    }
    if (parsed.data.paper_format !== undefined) {
      updates.push('paper_format = ?');
      values.push(parsed.data.paper_format);
      if (parsed.data.a4_copies_per_sheet === undefined) {
        updates.push('a4_copies_per_sheet = ?');
        values.push(computeA4Copies(parsed.data.paper_format));
      }
    }
    if (parsed.data.a4_copies_per_sheet !== undefined) {
      updates.push('a4_copies_per_sheet = ?');
      values.push(parsed.data.a4_copies_per_sheet);
    }
    if (parsed.data.slots !== undefined) {
      updates.push('slots_json = ?');
      values.push(JSON.stringify(parsed.data.slots));
    }
    if (parsed.data.status !== undefined) {
      updates.push('status = ?');
      values.push(parsed.data.status);
    }

    if (updates.length > 0) {
      db.prepare(
        `UPDATE frames SET ${updates.join(', ')}, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(...values, req.params.id);
    }

    const updated = db.prepare('SELECT * FROM frames WHERE id = ?').get(req.params.id) as Record<
      string,
      unknown
    >;
    realtimeHub.emitAdmin('studio:updated', { reason: 'frames_updated', frame_id: req.params.id });
    res.json({ frame: serializeFrame(updated) });
  });

  // Delete frame: hard-delete if never used; soft-delete (status='hidden') if referenced by historical orders/print jobs/events
  router.delete('/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM frames WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Không tìm thấy khung ảnh.' });
      return;
    }

    const orderRefs = (
      db.prepare('SELECT COUNT(*) AS c FROM orders WHERE selected_frame_id = ?').get(req.params.id) as {
        c: number;
      }
    ).c;
    const printJobRefs = (
      db.prepare('SELECT COUNT(*) AS c FROM print_jobs WHERE frame_id = ?').get(req.params.id) as {
        c: number;
      }
    ).c;
    const eventRefs = (
      db.prepare('SELECT COUNT(*) AS c FROM events WHERE fixed_frame_id = ?').get(req.params.id) as {
        c: number;
      }
    ).c;

    const totalRefs = orderRefs + printJobRefs + eventRefs;
    if (totalRefs > 0) {
      db.prepare(
        `UPDATE frames SET status = 'hidden', updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(req.params.id);
      const updated = db.prepare('SELECT * FROM frames WHERE id = ?').get(req.params.id) as Record<
        string,
        unknown
      >;
      realtimeHub.emitAdmin('studio:updated', { reason: 'frames_updated', frame_id: req.params.id });
      res.json({
        ok: true,
        mode: 'soft',
        frame: serializeFrame(updated),
        message:
          'Khung đã gắn với đơn cũ nên được chuyển sang trạng thái Ẩn (xóa mềm) để giữ nguyên lịch sử in.',
      });
      return;
    }

    const imageUrl = String(row.image_url ?? '');
    db.prepare('DELETE FROM frames WHERE id = ?').run(req.params.id);

    // Remove PNG file only if no other frame references it
    const stillUsed = db
      .prepare('SELECT id FROM frames WHERE image_url = ? LIMIT 1')
      .get(imageUrl) as { id: string } | undefined;
    if (!stillUsed && imageUrl.startsWith('/uploads/frames/')) {
      const filename = path.basename(imageUrl);
      const diskPath = path.join(FRAMES_UPLOAD_DIR, filename);
      try {
        if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
      } catch {
        // Ignore disk cleanup errors; DB record is already removed
      }
    }

    realtimeHub.emitAdmin('studio:updated', { reason: 'frames_updated', frame_id: req.params.id });
    res.json({
      ok: true,
      mode: 'hard',
      deleted_id: req.params.id,
      message: `Đã xóa khung "${String(row.name ?? '')}" khỏi kho.`,
    });
  });

  return router;
}
