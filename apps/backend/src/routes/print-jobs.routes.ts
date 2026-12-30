import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { generateId } from '../services/pin.service.js';
import { executePrintJob } from '../services/printer.service.js';
import { realtimeHub } from '../services/realtime.service.js';

const createPrintJobSchema = z.object({
  order_id: z.string().min(1),
  frame_id: z.string().nullable().optional(),
  frame_name: z.string().min(1).default('Khung 4x6 - 4 ảnh'),
  paper_format: z.enum(['4x6', '2x6', 'a4_sheet']).default('4x6'),
  copies: z.number().int().min(1).max(20).default(1),
});

const updateJobStatusSchema = z.object({
  status: z.enum(['queued', 'rendering', 'printing', 'printed', 'failed']),
  error_message: z.string().nullable().optional(),
});

export function createPrintJobsRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const jobs = db
      .prepare(
        `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
         FROM print_jobs pj
         LEFT JOIN orders o ON o.id = pj.order_id
         WHERE o.id IS NOT NULL AND o.deleted_at IS NULL
         ORDER BY
           CASE pj.status WHEN 'printing' THEN 1 WHEN 'queued' THEN 2 WHEN 'rendering' THEN 3 WHEN 'failed' THEN 4 ELSE 5 END,
           pj.created_at ASC`
      )
      .all();
    res.json({ jobs });
  });

  router.post('/', (req, res) => {
    const parsed = createPrintJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu lệnh in không hợp lệ.' });
      return;
    }

    const order = db
      .prepare(
        `SELECT o.id, o.room_id, r.name AS room_name
         FROM orders o LEFT JOIN rooms r ON r.id = o.room_id
         WHERE o.id = ?`
      )
      .get(parsed.data.order_id) as { id: string; room_id: string | null; room_name: string | null } | undefined;

    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng để gửi in.' });
      return;
    }

    const id = generateId('pj');
    db.prepare(
      `INSERT INTO print_jobs (id, order_id, room_id, room_name, frame_id, frame_name, paper_format, copies, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued')`
    ).run(
      id,
      order.id,
      order.room_id,
      order.room_name ?? 'Phòng 1',
      parsed.data.frame_id ?? null,
      parsed.data.frame_name,
      parsed.data.paper_format,
      parsed.data.copies
    );

    const job = db
      .prepare(
        `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
         FROM print_jobs pj LEFT JOIN orders o ON o.id = pj.order_id
         WHERE pj.id = ?`
      )
      .get(id);

    realtimeHub.emitAdmin('print_job:updated', job);
    res.status(201).json({ job });
  });

  router.patch('/:id/status', (req, res) => {
    const parsed = updateJobStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Trạng thái lệnh in không hợp lệ.' });
      return;
    }

    const jobRow = db.prepare('SELECT * FROM print_jobs WHERE id = ?').get(req.params.id) as
      | { id: string; order_id: string }
      | undefined;
    if (!jobRow) {
      res.status(404).json({ error: 'Không tìm thấy lệnh in.' });
      return;
    }

    const isPrinted = parsed.data.status === 'printed';
    db.prepare(
      `UPDATE print_jobs
       SET status = ?, error_message = ?,
           printed_at = CASE WHEN ? = 1 THEN datetime('now', 'localtime') ELSE printed_at END
       WHERE id = ?`
    ).run(parsed.data.status, parsed.data.error_message ?? null, isPrinted ? 1 : 0, req.params.id);

    // If all jobs for this order are printed, update the order to 'printed'
    if (isPrinted) {
      const pending = db
        .prepare(`SELECT COUNT(*) AS cnt FROM print_jobs WHERE order_id = ? AND status != 'printed'`)
        .get(jobRow.order_id) as { cnt: number };
      if (pending.cnt === 0) {
        db.prepare(
          `UPDATE orders SET status = 'printed', printed_at = datetime('now', 'localtime'), card_tint = '#E6FBF0', updated_at = datetime('now', 'localtime') WHERE id = ?`
        ).run(jobRow.order_id);
      }
    }

    const job = db
      .prepare(
        `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
         FROM print_jobs pj LEFT JOIN orders o ON o.id = pj.order_id
         WHERE pj.id = ?`
      )
      .get(req.params.id);

    realtimeHub.emitAdmin('print_job:updated', job);
    realtimeHub.emitAdmin('order:updated', { id: jobRow.order_id });
    realtimeHub.emitOrder(jobRow.order_id, 'order:updated', {
      id: jobRow.order_id,
      print_job: job,
      status: isPrinted ? 'printed' : undefined,
    });
    res.json({ job });
  });

  /**
   * POST /api/print-jobs/:id/print
   * Sends the 300 DPI rendered image directly to the configured Windows photo printer.
   */
  router.post('/:id/print', async (req, res) => {
    const execRes = await executePrintJob(db, req.params.id);
    if (!execRes.ok) {
      res.status(502).json({
        ok: false,
        error: execRes.result.message,
        code: execRes.result.code ?? 'PRINT_ERROR',
        job: execRes.job,
        result: execRes.result,
      });
      return;
    }
    res.json({
      ok: true,
      mode: execRes.result.mode,
      message: execRes.result.message,
      job: execRes.job,
      result: execRes.result,
    });
  });

  return router;
}
