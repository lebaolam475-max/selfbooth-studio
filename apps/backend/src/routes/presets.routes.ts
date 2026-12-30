import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import type { DatabaseSync } from 'node:sqlite';
import { LUTS_UPLOAD_DIR } from '../db/connection.js';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import {
  BUILT_IN_LUT_IDS,
  clearLutPreviewCache,
  ensureSamplePortrait,
  getCubeFileMeta,
  parseCubeLut,
  renderLutPreviewBuffer,
  saveCustomSamplePortrait,
} from '../services/lut.service.js';
import { generateId } from '../services/pin.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { invalidateLutCache } from '../services/render-engine.service.js';

const cubeUpload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { fileSize: 15 * 1024 * 1024 },
} as unknown as multer.Options);

const sampleImageUpload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { fileSize: 15 * 1024 * 1024 },
} as unknown as multer.Options);

const CUSTOM_BADGE_PALETTE = ['#E0F2FE', '#FCE7F3', '#EDE9FE', '#FEF3C7', '#DCFCE7', '#FFE4E6'];

function pickCustomBadgeColor(seed: string): string {
  let sum = 0;
  for (let i = 0; i < seed.length; i++) sum += seed.charCodeAt(i);
  return CUSTOM_BADGE_PALETTE[sum % CUSTOM_BADGE_PALETTE.length];
}

function decoratePresetRow(
  row: Record<string, unknown>,
  sampleHash: string
): Record<string, unknown> {
  const id = String(row.id ?? '');
  const cubeFileUrl = String(row.cube_file_url ?? '');
  const isBuiltin = Boolean(Number(row.is_builtin ?? 0)) || BUILT_IN_LUT_IDS.has(id);
  const isProtected = id === 'lut_original';
  const cubeMeta =
    id === 'lut_original'
      ? { diskPath: null, hash: 'original', lutSize: 17 }
      : getCubeFileMeta(cubeFileUrl);

  const storedSize = row.lut_size != null ? Number(row.lut_size) : null;
  const lutSize = storedSize && storedSize > 0 ? storedSize : cubeMeta.lutSize;
  const cubeFilename =
    typeof row.original_filename === 'string' && row.original_filename.trim()
      ? row.original_filename.trim()
      : path.basename(cubeFileUrl || `${id}.cube`);

  const versionKey = `${sampleHash}_${cubeMeta.hash}`;
  return {
    ...row,
    is_builtin: isBuiltin,
    is_protected: isProtected,
    cube_filename: cubeFilename,
    lut_size: lutSize,
    preview_thumb_url: `/api/admin/luts/${encodeURIComponent(id)}/preview?mode=thumb&v=${versionKey}`,
    preview_full_url: `/api/admin/luts/${encodeURIComponent(id)}/preview?mode=full&v=${versionKey}`,
  };
}

function jsonContainsLutRef(rawJson: string | null | undefined, presetId: string, slug: string): boolean {
  if (!rawJson) return false;
  if (!rawJson.includes(presetId) && (!slug || !rawJson.includes(slug))) return false;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (parsed.preset_id === presetId || (slug && parsed.preset_id === slug)) return true;

    const editsPerPhoto = parsed.edits_per_photo;
    if (editsPerPhoto && typeof editsPerPhoto === 'object') {
      for (const edit of Object.values(editsPerPhoto as Record<string, Record<string, unknown>>)) {
        if (edit?.preset_id === presetId || (slug && edit?.preset_id === slug)) return true;
      }
    }

    const slots = parsed.slots;
    if (Array.isArray(slots)) {
      for (const slot of slots) {
        const s = slot as Record<string, unknown>;
        if (s?.preset_id === presetId || (slug && s?.preset_id === slug)) return true;
      }
    }
    return false;
  } catch {
    return rawJson.includes(presetId);
  }
}

function countActiveLutReferences(db: DatabaseSync, presetId: string, slug: string): number {
  let count = 0;

  const activeOrders = db
    .prepare(
      `SELECT id, mobile_edit_json
       FROM orders
       WHERE status IN ('editing', 'waiting_print')
         AND deleted_at IS NULL
         AND mobile_edit_json IS NOT NULL`
    )
    .all() as Array<{ id: string; mobile_edit_json: string | null }>;

  for (const ord of activeOrders) {
    if (jsonContainsLutRef(ord.mobile_edit_json, presetId, slug)) {
      count += 1;
    }
  }

  const activeJobs = db
    .prepare(
      `SELECT id, layout_payload_json
       FROM print_jobs
       WHERE status IN ('queued', 'rendering', 'printing')
         AND layout_payload_json IS NOT NULL`
    )
    .all() as Array<{ id: string; layout_payload_json: string | null }>;

  for (const job of activeJobs) {
    if (jsonContainsLutRef(job.layout_payload_json, presetId, slug)) {
      count += 1;
    }
  }

  return count;
}

function emitPresetsChanged(reason: string, presetId?: string): void {
  realtimeHub.emitAdmin('studio:updated', { reason, preset_id: presetId ?? null });
  realtimeHub.emitAll('presets:updated', { reason, preset_id: presetId ?? null });
}

export function createPresetsRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const includeInactive = req.query.includeInactive === 'true';
    const sql = includeInactive
      ? 'SELECT * FROM color_presets WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC'
      : 'SELECT * FROM color_presets WHERE is_active = 1 AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC';

    const sample = await ensureSamplePortrait();
    const rows = db.prepare(sql).all() as Array<Record<string, unknown>>;
    res.json({
      presets: rows.map((row) => decoratePresetRow(row, sample.hash)),
      sample_image: {
        url: sample.url,
        hash: sample.hash,
        is_custom: sample.is_custom,
      },
    });
  });

  // Get studio sample portrait metadata for LUT previewing
  router.get('/sample-image', async (_req, res) => {
    const sample = await ensureSamplePortrait();
    res.json({
      sample_image: {
        url: sample.url,
        hash: sample.hash,
        is_custom: sample.is_custom,
      },
    });
  });

  // Upload a custom studio portrait (.jpg/.png/.webp) as the live LUT preview sample
  router.post('/sample-image', sampleImageUpload.single('file'), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Vui lòng chọn ảnh chân dung mẫu (.jpg, .png).' });
      return;
    }

    try {
      const sample = await saveCustomSamplePortrait(req.file.buffer);
      realtimeHub.emitAdmin('studio:updated', { reason: 'lut_sample_updated' });
      res.json({
        ok: true,
        sample_image: {
          url: sample.url,
          hash: sample.hash,
          is_custom: sample.is_custom,
        },
      });
    } catch {
      res.status(400).json({
        error: 'Không thể đọc file ảnh mẫu. Vui lòng chọn ảnh định dạng .jpg hoặc .png hợp lệ.',
      });
    }
  });

  // Render real 3D .cube LUT preview (same trilinear algorithm as 300 DPI print pipeline)
  router.get('/:id/preview', async (req, res) => {
    const row = db
      .prepare('SELECT id, cube_file_url FROM color_presets WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as { id: string; cube_file_url: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Không tìm thấy bộ màu.' });
      return;
    }

    const mode = req.query.mode === 'full' ? 'full' : 'thumb';
    const rawIntensity = req.query.intensity !== undefined ? Number(req.query.intensity) : 100;
    const intensity = Number.isFinite(rawIntensity) ? Math.max(0, Math.min(100, rawIntensity)) : 100;

    try {
      const jpegBuf = await renderLutPreviewBuffer({
        presetId: row.id,
        cubeFileUrl: row.cube_file_url,
        mode,
        intensity,
      });
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader(
        'Cache-Control',
        req.query.v ? 'public, max-age=31536000, immutable' : 'no-store'
      );
      res.send(jpegBuf);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tạo ảnh xem trước LUT.',
      });
    }
  });

  // Admin uploads a custom printer-calibrated .cube 3D LUT file
  router.post('/upload', cubeUpload.single('file'), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Vui lòng chọn file bộ màu định dạng .cube' });
      return;
    }

    const cubeText = req.file.buffer.toString('utf-8');
    let parsed;
    try {
      parsed = parseCubeLut(cubeText);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'File .cube không hợp lệ' });
      return;
    }

    const id = generateId('lut');
    const slug = `${id}`;
    const filename = `${slug}.cube`;
    fs.mkdirSync(LUTS_UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(LUTS_UPLOAD_DIR, filename), cubeText, 'utf-8');

    const originalFilename = req.file.originalname || filename;
    const fallbackName = originalFilename.replace(/\.cube$/i, '').replace(/[_-]+/g, ' ').trim();
    const parsedTitle =
      parsed.title && parsed.title !== 'Custom LUT' ? parsed.title.trim() : '';

    const name =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : parsedTitle || fallbackName || 'Bộ màu mới';
    const previewCss =
      typeof req.body?.preview_css_filter === 'string' && req.body.preview_css_filter.trim()
        ? req.body.preview_css_filter.trim()
        : 'contrast(1.04) saturate(1.06)';
    const badgeColor =
      typeof req.body?.badge_color === 'string' && req.body.badge_color.trim()
        ? req.body.badge_color.trim()
        : pickCustomBadgeColor(id);

    const maxSort = db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM color_presets')
      .get() as { m: number };

    db.prepare(
      `INSERT INTO color_presets (
         id, studio_id, name, slug, cube_file_url, preview_css_filter,
         badge_color, is_active, sort_order, is_builtin, original_filename, lut_size
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?)`
    ).run(
      id,
      DEFAULT_STUDIO_ID,
      name,
      slug,
      `/uploads/luts/${filename}`,
      previewCss,
      badgeColor,
      maxSort.m + 1,
      originalFilename,
      parsed.size
    );

    const sample = await ensureSamplePortrait();
    const presetRow = db
      .prepare('SELECT * FROM color_presets WHERE id = ?')
      .get(id) as Record<string, unknown>;

    emitPresetsChanged('preset_uploaded', id);

    res.status(201).json({
      preset: decoratePresetRow(presetRow, sample.hash),
      lut_size: parsed.size,
      sample_image: {
        url: sample.url,
        hash: sample.hash,
        is_custom: sample.is_custom,
      },
    });
  });

  router.patch('/:id', async (req, res) => {
    const existing = db
      .prepare('SELECT id FROM color_presets WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy bộ màu.' });
      return;
    }

    const updates: string[] = [];
    const values: Array<string | number> = [];
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      updates.push('name = ?');
      values.push(req.body.name.trim().slice(0, 80));
    }
    if (typeof req.body?.preview_css_filter === 'string') {
      updates.push('preview_css_filter = ?');
      values.push(req.body.preview_css_filter);
    }
    if (req.body?.is_active !== undefined) {
      updates.push('is_active = ?');
      values.push(req.body.is_active ? 1 : 0);
    }

    if (updates.length > 0) {
      db.prepare(`UPDATE color_presets SET ${updates.join(', ')} WHERE id = ?`).run(
        ...values,
        req.params.id
      );
      emitPresetsChanged('preset_updated', req.params.id);
    }

    const sample = await ensureSamplePortrait();
    const updatedRow = db
      .prepare('SELECT * FROM color_presets WHERE id = ?')
      .get(req.params.id) as Record<string, unknown>;

    res.json({ preset: decoratePresetRow(updatedRow, sample.hash) });
  });

  // Safe Delete LUT (OWNER-only enforced at router mount):
  // - System 'lut_original': protected (400)
  // - Built-in presets: hidden (is_active = 0) so app defaults remain intact
  // - Custom .cube presets:
  //     * If referenced by active EDITING / WAITING_PRINT order or queued print_job -> soft-delete (keep .cube for 300 DPI render)
  //     * Otherwise -> hard-delete DB row + remove .cube file & preview cache
  router.delete('/:id', async (req, res) => {
    const presetId = req.params.id;
    const row = db
      .prepare('SELECT * FROM color_presets WHERE id = ? AND deleted_at IS NULL')
      .get(presetId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Không tìm thấy bộ màu.' });
      return;
    }

    const presetName = String(row.name ?? '');
    const presetSlug = String(row.slug ?? '');
    const isBuiltin = Boolean(Number(row.is_builtin ?? 0)) || BUILT_IN_LUT_IDS.has(presetId);

    if (presetId === 'lut_original') {
      res.status(400).json({
        error: 'Không thể xóa bộ màu "Ảnh gốc" mặc định của hệ thống.',
      });
      return;
    }

    if (isBuiltin) {
      db.prepare('UPDATE color_presets SET is_active = 0 WHERE id = ?').run(presetId);
      const sample = await ensureSamplePortrait();
      const updated = db
        .prepare('SELECT * FROM color_presets WHERE id = ?')
        .get(presetId) as Record<string, unknown>;
      emitPresetsChanged('preset_hidden', presetId);
      res.json({
        ok: true,
        mode: 'hidden',
        preset: decoratePresetRow(updated, sample.hash),
        message: `Bộ màu mặc định "${presetName}" đã được chuyển sang trạng thái Ẩn (khách sẽ không thấy trên điện thoại).`,
      });
      return;
    }

    const activeRefs = countActiveLutReferences(db, presetId, presetSlug);
    clearLutPreviewCache(presetId);

    if (activeRefs > 0) {
      db.prepare(
        `UPDATE color_presets
         SET is_active = 0,
             deleted_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(presetId);

      emitPresetsChanged('preset_deleted', presetId);
      res.json({
        ok: true,
        mode: 'soft',
        deleted_id: presetId,
        active_refs: activeRefs,
        message: `Đã xóa bộ màu "${presetName}" khỏi danh sách (giữ tạm file .cube cho ${activeRefs} đơn đang chỉnh/chờ in để không lỗi ảnh 300 DPI).`,
      });
      return;
    }

    const cubeFileUrl = String(row.cube_file_url ?? '');
    db.prepare('DELETE FROM color_presets WHERE id = ?').run(presetId);
    invalidateLutCache(cubeFileUrl);

    // Delete .cube file on disk only if no other preset record references it
    const stillUsed = db
      .prepare('SELECT id FROM color_presets WHERE cube_file_url = ? LIMIT 1')
      .get(cubeFileUrl) as { id: string } | undefined;

    if (!stillUsed && cubeFileUrl.startsWith('/uploads/luts/')) {
      const filename = path.basename(cubeFileUrl);
      const lutsRoot = path.resolve(LUTS_UPLOAD_DIR);
      const candidate = path.resolve(LUTS_UPLOAD_DIR, filename);
      if (candidate.startsWith(lutsRoot + path.sep) && fs.existsSync(candidate)) {
        try {
          fs.unlinkSync(candidate);
        } catch {
          // ignore disk cleanup errors; DB record is already removed
        }
      }
    }

    emitPresetsChanged('preset_deleted', presetId);
    res.json({
      ok: true,
      mode: 'hard',
      deleted_id: presetId,
      message: `Đã xóa bộ màu "${presetName}" và file .cube khỏi Studio.`,
    });
  });

  return router;
}
