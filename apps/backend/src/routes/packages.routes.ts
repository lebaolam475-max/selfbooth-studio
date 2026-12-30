import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { generateId } from '../services/pin.service.js';
import { realtimeHub } from '../services/realtime.service.js';

const packageSchema = z.object({
  name: z.string().min(2, 'Tên gói tối thiểu 2 ký tự').max(80),
  description: z.string().max(300).default(''),
  mode: z.enum(['time', 'count']),
  duration_minutes: z.number().int().min(1).max(240).default(15),
  max_shots: z.number().int().min(1).max(500).default(40),
  selectable_photos: z.number().int().min(1).max(100).default(4),
  included_prints: z.number().int().min(0).max(50).default(2),
  default_people: z.number().int().min(1).max(30).default(2),
  extra_person_fee: z.number().int().min(0).default(30000),
  extra_print_fee: z.number().int().min(0).default(25000),
  base_price: z.number().int().min(0),
  badge_color: z.string().default('#FFF8E7'),
  status: z.enum(['active', 'hidden']).default('active'),
  sort_order: z.number().int().default(0),
});

export function createPackagesRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const includeHidden = req.query.includeHidden !== 'false';
    const sql = includeHidden
      ? 'SELECT * FROM packages ORDER BY sort_order ASC, created_at ASC'
      : `SELECT * FROM packages WHERE status = 'active' ORDER BY sort_order ASC, created_at ASC`;
    const packages = db.prepare(sql).all();
    res.json({ packages });
  });

  router.post('/', (req, res) => {
    const parsed = packageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu gói không hợp lệ' });
      return;
    }
    const d = parsed.data;
    const id = generateId('pkg');
    db.prepare(
      `INSERT INTO packages (
        id, studio_id, name, description, mode, duration_minutes, max_shots,
        selectable_photos, included_prints, default_people, extra_person_fee,
        extra_print_fee, base_price, badge_color, status, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, DEFAULT_STUDIO_ID, d.name, d.description, d.mode, d.duration_minutes, d.max_shots,
      d.selectable_photos, d.included_prints, d.default_people, d.extra_person_fee,
      d.extra_print_fee, d.base_price, d.badge_color, d.status, d.sort_order
    );

    const pkg = db.prepare('SELECT * FROM packages WHERE id = ?').get(id);
    realtimeHub.emitAdmin('packages:updated', pkg);
    res.status(201).json({ package: pkg });
  });

  router.patch('/:id', (req, res) => {
    const existing = db.prepare('SELECT id FROM packages WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy gói chụp.' });
      return;
    }

    const parsed = packageSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu cập nhật không hợp lệ' });
      return;
    }

    const entries = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
    if (entries.length > 0) {
      const setClause = entries.map(([k]) => `${k} = ?`).join(', ');
      const values = entries.map(([, v]) => v as string | number);
      db.prepare(
        `UPDATE packages SET ${setClause}, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(...values, req.params.id);
    }

    const pkg = db.prepare('SELECT * FROM packages WHERE id = ?').get(req.params.id);
    realtimeHub.emitAdmin('packages:updated', pkg);
    res.json({ package: pkg });
  });

  // Soft-toggle active/hidden (PRD rule: không xóa cứng)
  router.patch('/:id/status', (req, res) => {
    const status = req.body?.status;
    if (status !== 'active' && status !== 'hidden') {
      res.status(400).json({ error: 'Trạng thái chỉ nhận active hoặc hidden.' });
      return;
    }
    const result = db
      .prepare(`UPDATE packages SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`)
      .run(status, req.params.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Không tìm thấy gói chụp.' });
      return;
    }
    const pkg = db.prepare('SELECT * FROM packages WHERE id = ?').get(req.params.id);
    realtimeHub.emitAdmin('packages:updated', pkg);
    res.json({ package: pkg });
  });

  return router;
}
