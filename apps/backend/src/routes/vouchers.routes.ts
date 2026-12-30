import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { generateId } from '../services/pin.service.js';
import { validateVoucher } from '../services/pricing.service.js';

const voucherSchema = z.object({
  code: z.string().min(2).max(32).transform((v) => v.trim().toUpperCase()),
  description: z.string().max(200).default(''),
  discount_type: z.enum(['percent', 'fixed']),
  discount_value: z.number().int().min(1),
  min_order_amount: z.number().int().min(0).default(0),
  max_discount_amount: z.number().int().min(0).nullable().optional(),
  usage_limit: z.number().int().min(1).nullable().optional(),
  starts_at: z.string().nullable().optional(),
  expires_at: z.string().nullable().optional(),
  is_active: z.union([z.boolean(), z.number()]).default(1),
});

export function createVouchersRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const vouchers = db.prepare('SELECT * FROM vouchers ORDER BY created_at DESC').all();
    res.json({ vouchers });
  });

  router.post('/', (req, res) => {
    const parsed = voucherSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu voucher không hợp lệ' });
      return;
    }
    const d = parsed.data;
    if (d.discount_type === 'percent' && d.discount_value > 100) {
      res.status(400).json({ error: 'Giảm giá theo % không được vượt quá 100%.' });
      return;
    }

    const id = generateId('vch');
    try {
      db.prepare(
        `INSERT INTO vouchers (
          id, studio_id, code, description, discount_type, discount_value,
          min_order_amount, max_discount_amount, usage_limit, starts_at, expires_at, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        DEFAULT_STUDIO_ID,
        d.code,
        d.description,
        d.discount_type,
        d.discount_value,
        d.min_order_amount,
        d.max_discount_amount ?? null,
        d.usage_limit ?? null,
        d.starts_at ?? null,
        d.expires_at ?? null,
        typeof d.is_active === 'boolean' ? (d.is_active ? 1 : 0) : d.is_active
      );
    } catch {
      res.status(409).json({ error: `Mã voucher "${d.code}" đã tồn tại.` });
      return;
    }

    const voucher = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(id);
    res.status(201).json({ voucher });
  });

  router.patch('/:id', (req, res) => {
    const existing = db.prepare('SELECT id FROM vouchers WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy voucher.' });
      return;
    }

    const parsed = voucherSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
      return;
    }

    const entries = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
    if (entries.length > 0) {
      const setClause = entries.map(([k]) => `${k} = ?`).join(', ');
      const values = entries.map(([, v]) =>
        typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number | null)
      );
      try {
        db.prepare(
          `UPDATE vouchers SET ${setClause}, updated_at = datetime('now', 'localtime') WHERE id = ?`
        ).run(...values, req.params.id);
      } catch {
        res.status(409).json({ error: 'Mã voucher bị trùng.' });
        return;
      }
    }

    const voucher = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(req.params.id);
    res.json({ voucher });
  });

  router.post('/validate', (req, res) => {
    const code = String(req.body?.code ?? '');
    const subtotal = Number(req.body?.subtotal ?? 0);
    const result = validateVoucher(db, code, subtotal);
    if (!result.valid) {
      res.status(400).json({ valid: false, error: result.error });
      return;
    }
    res.json({
      valid: true,
      voucher: result.voucher,
      discount_amount: result.discountAmount,
      final_amount: Math.max(0, subtotal - result.discountAmount),
    });
  });

  router.get('/:id/usages', (req, res) => {
    const usages = db
      .prepare(
        `SELECT vu.*, o.order_code
         FROM voucher_usages vu
         LEFT JOIN orders o ON o.id = vu.order_id
         WHERE vu.voucher_id = ?
         ORDER BY vu.used_at DESC`
      )
      .all(req.params.id);
    res.json({ usages });
  });

  return router;
}
