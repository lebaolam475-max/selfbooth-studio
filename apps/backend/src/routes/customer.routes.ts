import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { RENDERS_UPLOAD_DIR } from '../db/connection.js';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { requireOwner } from '../services/auth.service.js';
import {
  generateId,
  generateOrderCode,
  generateSessionToken,
  generateTransferCode,
  getNextQueueNumber,
} from '../services/pin.service.js';
import {
  approveOrderPayment,
  buildVietQrPayload,
  decorateOrderRow,
  expireStaleQrOrders,
  getStudioBankConfig,
  getTodayRevenueStats,
} from '../services/payment.service.js';
import { calculateOrderPricing, type PackageRow } from '../services/pricing.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { getNetworkInfo } from '../services/network.service.js';
import { renderNonDestructivePrint } from '../services/render-engine.service.js';
import { getEnrichedRooms } from './rooms.routes.js';

const customerOrderSchema = z.object({
  customer_name: z.string().min(1, 'Vui lòng nhập họ tên').max(80),
  customer_phone: z.string().min(8, 'Vui lòng nhập số điện thoại hợp lệ').max(20),
  room_id: z.string().nullable().optional(),
  booking_type: z.enum(['queue', 'scheduled']).default('queue'),
  scheduled_at: z.string().nullable().optional(),
  package_id: z.string().min(1),
  people_count: z.number().int().min(1).max(30).default(2),
  voucher_code: z.string().nullable().optional(),
  payment_method: z
    .string()
    .default('VIETQR')
    .transform((v) => v.trim().toUpperCase())
    .pipe(z.enum(['VIETQR', 'CASH'])),
});

const slidersSchema = z.object({
  brightness: z.number().min(-20).max(20).default(0),
  contrast: z.number().min(-15).max(15).default(0),
  temperature: z.number().min(-15).max(15).default(0),
  skin_smooth: z.number().min(0).max(5).default(0),
});

const editConfigSchema = z.object({
  preset_id: z.string().default('lut_original'),
  apply_to_all: z.boolean().default(true),
  sliders: slidersSchema,
  slots: z.array(
    z.object({
      slot_id: z.string().min(1),
      photo_id: z.string().min(1),
      zoom: z.number().min(1).max(3).default(1),
      offset_x: z.number().min(-100).max(100).default(0),
      offset_y: z.number().min(-100).max(100).default(0),
      rotation: z.number().default(0),
      preset_id: z.string().optional(),
      sliders: slidersSchema.optional(),
    })
  ),
});

const submitPrintSchema = z.object({
  session_token: z.string().min(8),
  frame_id: z.string().min(1),
  copies: z.number().int().min(1).max(20).default(1),
  edit_config: editConfigSchema.optional(),
  rendered_image_base64: z.string().nullable().optional(),
  layout_payload: z.record(z.unknown()).optional(),
});

function getCustomerOrderDetail(db: DatabaseSync, orderId: string) {
  const rawOrder = db
    .prepare(
      `SELECT o.*, r.name AS room_name, r.live_status AS room_live_status,
              p.extra_print_fee, p.selectable_photos
       FROM orders o
       LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
       LEFT JOIN packages p ON p.id = o.package_id
       WHERE o.id = ?`
    )
    .get(orderId) as Record<string, unknown> | undefined;

  if (!rawOrder) return null;
  const order = decorateOrderRow(rawOrder)!;

  // Compute real-time queue position ahead of this order in its assigned room
  let peopleAhead = 0;
  let estimatedWaitMinutes = 0;
  let isYourTurn = false;

  if (order.status === 'waiting') {
    const aheadRows = db
      .prepare(
        `SELECT duration_minutes FROM orders
         WHERE status = 'waiting'
           AND id != ?
           AND (room_id = ? OR (? IS NULL AND room_id IS NULL))
           AND (queue_priority > ? OR (queue_priority = ? AND queue_number < ?))`
      )
      .all(
        order.id as string,
        (order.room_id as string | null) ?? null,
        (order.room_id as string | null) ?? null,
        Number(order.queue_priority ?? 0),
        Number(order.queue_priority ?? 0),
        Number(order.queue_number ?? 0)
      ) as Array<{ duration_minutes: number }>;

    peopleAhead = aheadRows.length;
    estimatedWaitMinutes = aheadRows.reduce((s, r) => s + (r.duration_minutes || 15), 0);

    // Check if the room currently has an active shooting order
    if (order.room_id) {
      const shooting = db
        .prepare(`SELECT ends_at FROM orders WHERE room_id = ? AND status = 'shooting' LIMIT 1`)
        .get(order.room_id as string) as { ends_at: string | null } | undefined;
      if (shooting?.ends_at) {
        estimatedWaitMinutes += Math.max(
          1,
          Math.ceil((Date.parse(shooting.ends_at) - Date.now()) / 60000)
        );
      } else if (peopleAhead === 0 && order.payment_status === 'PAID') {
        isYourTurn = true;
      }
    }
  } else if (order.status === 'shooting') {
    isYourTurn = true;
  }

  const photos = db
    .prepare('SELECT * FROM photos WHERE order_id = ? ORDER BY captured_at DESC, id DESC')
    .all(orderId);

  const printJobs = db
    .prepare('SELECT * FROM print_jobs WHERE order_id = ? ORDER BY created_at DESC')
    .all(orderId);

  const studio = db
    .prepare('SELECT album_expiry_days FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { album_expiry_days: number } | undefined;
  const expiryDays = studio?.album_expiry_days ?? 7;
  const createdMs = Date.parse(String(order.created_at).replace(' ', 'T')) || Date.now();
  const expiresAt = new Date(createdMs + expiryDays * 86400000).toISOString();

  const transferCode = String(
    order.transfer_code || `SB${String(order.order_code).replace(/\D/g, '')}`
  );

  return {
    order,
    queue: {
      queue_number: Number(order.queue_number),
      people_ahead: peopleAhead,
      estimated_wait_minutes: estimatedWaitMinutes,
      is_your_turn: isYourTurn,
    },
    vietqr: buildVietQrPayload(
      db,
      transferCode,
      Number(order.final_amount ?? order.total_amount),
      order.qr_expires_at as string | null
    ),
    photos,
    print_jobs: printJobs,
    album: {
      expiry_days: expiryDays,
      expires_at: expiresAt,
    },
  };
}

export function createCustomerRouter(db: DatabaseSync): Router {
  const router = Router();

  // Bootstrap data for Customer Mobile Web: studio, live 2 rooms + recommendation, active packages, active frames
  router.get('/bootstrap', (_req, res) => {
    const studio = db
      .prepare(
        `SELECT id, name, brand_short, address, phone, open_hours, album_expiry_days,
                bank_code, bank_account_no, bank_account_name
         FROM studios WHERE id = ?`
      )
      .get(DEFAULT_STUDIO_ID);

    const rooms = getEnrichedRooms(db);
    // Pick least busy operational room
    const availableRooms = rooms.filter((r) => r.live_status !== 'maintenance');
    const sorted = [...availableRooms].sort((a, b) => {
      if (a.live_status === 'idle' && b.live_status !== 'idle') return -1;
      if (b.live_status === 'idle' && a.live_status !== 'idle') return 1;
      return (a.estimated_wait_minutes ?? 0) - (b.estimated_wait_minutes ?? 0);
    });
    const recommendedRoomId = sorted[0]?.id ?? rooms[0]?.id ?? null;

    const packages = db
      .prepare(`SELECT * FROM packages WHERE status = 'active' ORDER BY sort_order ASC`)
      .all();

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

    const presets = db
      .prepare(
        'SELECT * FROM color_presets WHERE is_active = 1 AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC'
      )
      .all();

    res.json({
      studio,
      network: getNetworkInfo(),
      rooms,
      recommended_room_id: recommendedRoomId,
      packages,
      frames,
      presets,
    });
  });

  // Customer creates an online/queue booking
  router.post('/orders', (req, res) => {
    const parsed = customerOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin đặt lịch chưa hợp lệ.' });
      return;
    }
    const d = parsed.data;

    const pkg = db
      .prepare(`SELECT * FROM packages WHERE id = ? AND status = 'active'`)
      .get(d.package_id) as PackageRow | undefined;
    if (!pkg) {
      res.status(404).json({ error: 'Gói chụp không tồn tại hoặc tạm ngưng.' });
      return;
    }

    const pricing = calculateOrderPricing(db, pkg, d.people_count, 0, d.voucher_code);
    if (d.voucher_code && d.voucher_code.trim() && pricing.voucher_error) {
      res.status(400).json({ error: pricing.voucher_error });
      return;
    }

    // Auto-pick recommended room if omitted
    let roomId = d.room_id ?? null;
    if (!roomId) {
      const rooms = getEnrichedRooms(db).filter((r) => r.live_status !== 'maintenance');
      rooms.sort((a, b) => (a.estimated_wait_minutes ?? 0) - (b.estimated_wait_minutes ?? 0));
      roomId = rooms[0]?.id ?? null;
    }

    const id = generateId('ord');
    const orderCode = generateOrderCode(db);
    const sessionToken = generateSessionToken();
    const queueNumber = getNextQueueNumber(db);
    const transferCode = generateTransferCode(db, orderCode);
    const bankCfg = getStudioBankConfig(db);
    const qrExpiresAt = new Date(Date.now() + bankCfg.qr_expiry_minutes * 60 * 1000).toISOString();
    const tints = ['#FFF8E7', '#FFE4EC', '#E0F2FE', '#F3E8FF'];
    const tint = tints[queueNumber % tints.length];

    db.prepare(
      `INSERT INTO orders (
        id, studio_id, order_code, pin_code, pin_status, session_token,
        customer_name, customer_phone, room_id,
        package_id, package_name_snapshot, package_mode_snapshot,
        duration_minutes, max_shots, included_prints,
        people_count, extra_people_fee, extra_prints_count, extra_prints_fee,
        subtotal, voucher_id, voucher_code, discount_amount, total_amount, final_amount,
        payment_method, payment_status, transfer_code, qr_expires_at,
        booking_type, scheduled_at, queue_number, status, card_tint
      ) VALUES (
        ?, ?, ?, NULL, 'LOCKED_UNPAID', ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, 0, 0,
        ?, ?, ?, ?, ?, ?,
        ?, 'PENDING_PAYMENT', ?, ?,
        ?, ?, ?, 'awaiting_payment', ?
      )`
    ).run(
      id, DEFAULT_STUDIO_ID, orderCode, sessionToken,
      d.customer_name.trim(), d.customer_phone.trim(), roomId,
      pkg.id, pkg.name, pkg.mode,
      pkg.duration_minutes, pkg.max_shots, pkg.included_prints,
      d.people_count, pricing.extra_people_fee,
      pricing.subtotal, pricing.voucher_id, pricing.voucher_code, pricing.discount_amount, pricing.total_amount, pricing.total_amount,
      d.payment_method, transferCode, qrExpiresAt,
      d.booking_type, d.scheduled_at ?? null,
      queueNumber, tint
    );

    if (pricing.voucher_id) {
      db.prepare('UPDATE vouchers SET used_count = used_count + 1 WHERE id = ?').run(pricing.voucher_id);
      db.prepare(
        `INSERT INTO voucher_usages (id, voucher_id, order_id, customer_name, customer_phone, discount_amount)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        generateId('vu'),
        pricing.voucher_id,
        id,
        d.customer_name.trim(),
        d.customer_phone.trim(),
        pricing.discount_amount
      );
    }

    const detail = getCustomerOrderDetail(db, id);
    realtimeHub.emitAdmin('order:created', detail?.order);
    realtimeHub.emitQueue('rooms:updated', getEnrichedRooms(db));
    res.status(201).json(detail);
  });

  // Lookup an existing order by session_token (from QR scan at booth) or 6-digit PIN
  router.get('/lookup', (req, res) => {
    const token = String(req.query.token ?? '').trim();
    const pin = String(req.query.pin ?? '').trim();

    let row: { id: string } | undefined;
    if (token) {
      row = db
        .prepare('SELECT id FROM orders WHERE (session_token = ? OR edit_token = ?) AND deleted_at IS NULL')
        .get(token, token) as { id: string } | undefined;
    } else if (pin) {
      row = db
        .prepare(
          `SELECT id FROM orders WHERE pin_code = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1`
        )
        .get(pin) as { id: string } | undefined;
    }

    if (!row) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng với mã PIN / QR này.' });
      return;
    }
    res.json(getCustomerOrderDetail(db, row.id));
  });

  // Fetch customer order detail + live queue status
  router.get('/orders/:id', (req, res) => {
    const detail = getCustomerOrderDetail(db, req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    res.json(detail);
  });

  // Confirm payment (legacy endpoint — locked to OWNER only so VietQR approval cannot be bypassed)
  router.post('/orders/:id/confirm-payment', requireOwner(db), (req, res) => {
    const orderId = String(req.params.id);
    expireStaleQrOrders(db);
    const approvedBy =
      typeof req.body?.approved_by === 'string' && req.body.approved_by.trim()
        ? req.body.approved_by.trim()
        : 'Xác nhận tại quầy';
    const paymentReference =
      typeof req.body?.payment_reference === 'string' ? req.body.payment_reference.trim() : null;

    const result = approveOrderPayment(db, orderId, {
      approvedBy,
      paymentReference,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }

    const detail = getCustomerOrderDetail(db, orderId);
    const stats = getTodayRevenueStats(db);
    realtimeHub.emitAdmin('order:updated', detail?.order);
    realtimeHub.emitAdmin('revenue:updated', stats);
    realtimeHub.emitOrder(orderId, 'order:updated', detail);
    realtimeHub.emitQueue('rooms:updated', getEnrichedRooms(db));
    res.json(detail);
  });

  // DISABLED: Remote shutter trigger from customer phone has been removed completely.
  router.post('/orders/:id/remote-shutter', (_req, res) => {
    res.status(410).json({
      code: 'REMOTE_SHUTTER_DISABLED',
      error:
        'Tính năng chụp từ xa trên điện thoại đã bị tắt. Vui lòng chụp trực tiếp tại phòng và bấm KẾT THÚC & LẤY QR CHỈNH ẢNH trên màn hình Kiosk.',
    });
  });

  // Submit Non-Destructive JSON Edit Config from Customer Phone -> Server renders 300 DPI from Canon R50 Originals
  router.post('/orders/:id/submit-print', async (req, res) => {
    const parsed = submitPrintSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu gửi in chưa hợp lệ.' });
      return;
    }

    const order = db
      .prepare(
        `SELECT o.*, r.name AS room_name, p.extra_print_fee
         FROM orders o
         LEFT JOIN rooms r ON r.id = o.room_id
         LEFT JOIN packages p ON p.id = o.package_id
         WHERE o.id = ?`
      )
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      return;
    }
    if (
      order.session_token !== parsed.data.session_token &&
      order.edit_token !== parsed.data.session_token
    ) {
      res.status(403).json({ error: 'Phiên không hợp lệ để gửi lệnh in.' });
      return;
    }

    const frame = db.prepare('SELECT * FROM frames WHERE id = ?').get(parsed.data.frame_id) as
      | { id: string; name: string; paper_format: string }
      | undefined;
    if (!frame) {
      res.status(404).json({ error: 'Khung in không tồn tại.' });
      return;
    }

    const copies = parsed.data.copies;
    const includedPrints = Number(order.included_prints ?? 2);
    const extraPrintFeeUnit = Number(order.extra_print_fee ?? 25000);
    const extraPrintsCount = Math.max(0, copies - includedPrints);
    const extraPrintsFee = extraPrintsCount * extraPrintFeeUnit;
    const newTotal =
      Number(order.subtotal ?? 0) -
      Number(order.extra_prints_fee ?? 0) +
      extraPrintsFee -
      Number(order.discount_amount ?? 0);

    const jobId = generateId('pj');
    let renderedImageUrl: string | null = null;
    let renderMeta: { width: number; height: number; dpi: number } | null = null;

    // Preferred Non-Destructive Pipeline: Server renders 300 DPI directly from full-size originals using .cube LUT + sliders!
    if (parsed.data.edit_config) {
      try {
        const rendered = await renderNonDestructivePrint(db, {
          jobId,
          frameId: frame.id,
          editConfig: parsed.data.edit_config,
        });
        renderedImageUrl = rendered.renderedImageUrl;
        renderMeta = { width: rendered.width, height: rendered.height, dpi: rendered.dpi };
      } catch (err) {
        res.status(500).json({
          error: `Lỗi render 300 DPI tại máy chủ: ${err instanceof Error ? err.message : 'Unknown error'}`,
        });
        return;
      }
    } else if (parsed.data.rendered_image_base64) {
      const match = parsed.data.rendered_image_base64.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
      if (match) {
        const ext = match[1] === 'png' ? 'png' : 'jpg';
        const buf = Buffer.from(match[2], 'base64');
        fs.mkdirSync(RENDERS_UPLOAD_DIR, { recursive: true });
        const filename = `${jobId}.${ext}`;
        fs.writeFileSync(path.join(RENDERS_UPLOAD_DIR, filename), buf);
        renderedImageUrl = `/uploads/renders/${filename}`;
      }
    }

    const roomName = String(order.room_name || 'Phòng 1');
    const frameLabel = `${frame.name} (${copies} bản)`;

    db.prepare(
      `INSERT INTO print_jobs (
        id, order_id, room_id, room_name, frame_id, frame_name,
        paper_format, copies, rendered_image_url, layout_payload_json, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued')`
    ).run(
      jobId,
      order.id as string,
      (order.room_id as string | null) ?? null,
      roomName,
      frame.id,
      frame.name,
      frame.paper_format,
      copies,
      renderedImageUrl,
      JSON.stringify(parsed.data.edit_config ?? parsed.data.layout_payload ?? {})
    );

    db.prepare(
      `UPDATE orders
       SET status = 'waiting_print',
           selected_frame_id = ?,
           selected_frame_label = ?,
           extra_prints_count = ?,
           extra_prints_fee = ?,
           total_amount = ?,
           final_amount = ?,
           completed_at = datetime('now', 'localtime'),
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      frame.id,
      frameLabel,
      extraPrintsCount,
      extraPrintsFee,
      Math.max(0, newTotal),
      Math.max(0, newTotal),
      order.id as string
    );

    // Free room if it was shooting this order
    db.prepare(`UPDATE rooms SET live_status = 'idle', current_order_id = NULL WHERE current_order_id = ?`).run(
      order.id as string
    );

    const job = db
      .prepare(
        `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
         FROM print_jobs pj LEFT JOIN orders o ON o.id = pj.order_id
         WHERE pj.id = ?`
      )
      .get(jobId);

    const detail = getCustomerOrderDetail(db, String(order.id));
    realtimeHub.emitAdmin('print_job:updated', job);
    realtimeHub.emitAdmin('order:updated', detail?.order);
    realtimeHub.emitQueue('rooms:updated', getEnrichedRooms(db));
    realtimeHub.emitOrder(String(order.id), 'order:updated', detail);

    res.status(201).json({
      print_job: job,
      render_meta: renderMeta,
      extra_prints_count: extraPrintsCount,
      extra_prints_fee: extraPrintsFee,
      detail,
    });
  });

  return router;
}
