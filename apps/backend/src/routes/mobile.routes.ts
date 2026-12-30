import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import sharp, { type OutputInfo } from 'sharp';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type {
  MobileFilmLutItem,
  MobileSessionPhase,
  MobileSubmitPrintPayload,
  NonDestructiveEditConfig,
  PrintRequestNotification,
} from '@selfbooth/shared';
import { PHOTOS_UPLOAD_DIR, RENDERS_UPLOAD_DIR, STORAGE_ORDERS_DIR } from '../db/connection.js';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import {
  getAlbumThemeConfig,
  getOrderAlbumEngagement,
  sanitizePlainText,
} from '../services/album.service.js';
import {
  getOrderDriveSyncInfo,
  queueOrderDriveSync,
  queueRenderedPrintDriveSync,
} from '../services/drive-sync.service.js';
import {
  applyCubeLutToRgba,
  getCubeFileMeta,
  renderLutPreviewBuffer,
} from '../services/lut.service.js';
import { buildVietQrPayload, decorateOrderRow } from '../services/payment.service.js';
import {
  computeOrderAlbumMeta,
  issueCustomerSession,
  listActiveCustomerOrdersByPhone,
  normalizeVnPhone,
  resolveCustomerAuth,
  upsertCustomer,
} from '../services/customer-auth.service.js';
import type { CustomerProfile } from '@selfbooth/shared';
import { generateId, generateSessionToken } from '../services/pin.service.js';
import { triggerAutoPrintPhoto } from '../services/printer.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { releaseRoomsForOrder } from '../services/room-session.service.js';
import {
  clampSliders,
  getCachedLut,
  renderNonDestructivePrint,
  resolveOriginalPhotoPath,
} from '../services/render-engine.service.js';
import { nowVnIso } from '../services/time.service.js';
import { getEnrichedRooms } from './rooms.routes.js';

const MAX_CUSTOMER_UPLOAD_BYTES = 20 * 1024 * 1024; // 20MB per image
const ALLOWED_UPLOAD_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif']);
const ALLOWED_UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
]);

const customerUploadMulter = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_CUSTOMER_UPLOAD_BYTES,
    files: 20,
  },
});

function sanitizeOrderFolderKey(order: Record<string, unknown>): string {
  const raw = String(order.pin_code || order.order_code || order.id || 'order').trim();
  const clean = raw.replace(/[^A-Za-z0-9_-]/g, '');
  return clean || String(order.id);
}

function isSupportedCustomerImage(file: Express.Multer.File): boolean {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();
  return ALLOWED_UPLOAD_EXTS.has(ext) || ALLOWED_UPLOAD_MIMES.has(mime);
}

/** Default 60 minutes edit link validity; configurable via env or studios.edit_session_minutes. */
export const MOBILE_EDIT_SESSION_TTL_MS = 60 * 60 * 1000;

export function getEditSessionTtlMinutes(db: DatabaseSync): number {
  const envRaw = Number(
    process.env.EDIT_TOKEN_TTL_MINUTES ?? process.env.MOBILE_EDIT_TTL_MINUTES ?? ''
  );
  if (Number.isFinite(envRaw) && envRaw >= 1 && envRaw <= 1440) {
    return Math.floor(envRaw);
  }
  const row = db
    .prepare('SELECT edit_session_minutes FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { edit_session_minutes?: number | null } | undefined;
  const dbMinutes = Number(row?.edit_session_minutes ?? 60);
  return Number.isFinite(dbMinutes) && dbMinutes >= 1 && dbMinutes <= 1440
    ? Math.floor(dbMinutes)
    : 60;
}

export function getEditSessionTtlMs(db: DatabaseSync): number {
  return getEditSessionTtlMinutes(db) * 60 * 1000;
}

const photoEditSchema = z.object({
  preset_id: z.string().default('lut_original'),
  brightness: z.number().min(-20).max(20).default(0),
  contrast: z.number().min(-15).max(15).default(0),
  temperature: z.number().min(-15).max(15).default(0),
  skin_smooth: z.number().min(0).max(5).default(0),
  mirror: z.boolean().default(false),
});

const slotTransformSchema = z.object({
  slot_id: z.string().min(1),
  photo_id: z.string().min(1),
  zoom: z.number().min(1).max(3).default(1),
  offset_x: z.number().min(-100).max(100).default(0),
  offset_y: z.number().min(-100).max(100).default(0),
  rotation: z.number().default(0),
  lut_id: z.string().nullable().optional(),
  lut_intensity: z.number().min(0).max(100).optional(),
});

const mobileSubmitPrintSchema = z.object({
  selected_photo_ids: z.array(z.string().min(1)).default([]),
  edits_per_photo: z.record(photoEditSchema).default({}),
  frame_id: z.string().min(1, 'Vui lòng chọn khung in.'),
  slot_transforms: z.array(slotTransformSchema).min(1, 'Vui lòng ghép ít nhất 1 ảnh vào khung.'),
  print_copies: z.number().int().min(1).max(20).default(1),
  film_mode: z.enum(['all', 'per_slot']).optional(),
  frame_lut_id: z.string().nullable().optional(),
  frame_lut_intensity: z.number().min(0).max(100).optional(),
});

const PHOTO_LUT_PREVIEW_CACHE_MAX = 48;
const photoLutPreviewCache = new Map<string, Buffer>();

function getCachedPhotoLutPreview(key: string): Buffer | undefined {
  const hit = photoLutPreviewCache.get(key);
  if (hit) {
    // Refresh LRU order
    photoLutPreviewCache.delete(key);
    photoLutPreviewCache.set(key, hit);
  }
  return hit;
}

function setCachedPhotoLutPreview(key: string, buf: Buffer): void {
  if (photoLutPreviewCache.size >= PHOTO_LUT_PREVIEW_CACHE_MAX) {
    const oldestKey = photoLutPreviewCache.keys().next().value;
    if (oldestKey) photoLutPreviewCache.delete(oldestKey);
  }
  photoLutPreviewCache.set(key, buf);
}

function buildMobileFilmLuts(db: DatabaseSync, sessionToken: string): MobileFilmLutItem[] {
  const encodedToken = encodeURIComponent(sessionToken);
  const enabledRows = db
    .prepare(
      `SELECT id, name, slug, cube_file_url, preview_css_filter, badge_color
       FROM color_presets
       WHERE is_active = 1
         AND deleted_at IS NULL
         AND id != 'lut_original'
         AND slug != 'original'
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all() as Array<{
    id: string;
    name: string;
    slug: string;
    cube_file_url: string;
    preview_css_filter: string;
    badge_color: string;
  }>;

  const items: MobileFilmLutItem[] = [
    {
      id: null,
      name: 'Gốc',
      thumbnail_url: `/api/mobile/session/${encodedToken}/lut-thumb/lut_original?v=original`,
      is_default: true,
      badge_color: '#FFFFFF',
      preview_css_filter: 'none',
    },
  ];

  for (const row of enabledRows) {
    const meta = getCubeFileMeta(row.cube_file_url);
    if (!meta.diskPath) continue;
    items.push({
      id: row.id,
      name: row.name,
      thumbnail_url: `/api/mobile/session/${encodedToken}/lut-thumb/${encodeURIComponent(row.id)}?v=${meta.hash}`,
      is_default: false,
      badge_color: row.badge_color || '#FFE066',
      preview_css_filter: row.preview_css_filter || 'none',
    });
  }

  return items;
}

function resolveMobilePhotoPreviewPath(
  db: DatabaseSync,
  orderId: string,
  photoId: string
): string | null {
  const photoRow = db
    .prepare('SELECT file_url, thumb_url FROM photos WHERE id = ? AND order_id = ?')
    .get(photoId, orderId) as { file_url: string; thumb_url: string | null } | undefined;
  if (photoRow) {
    if (photoRow.thumb_url && photoRow.thumb_url.startsWith('/uploads/photos/')) {
      const rel = photoRow.thumb_url.replace(/^\/uploads\/photos\//, '');
      const fullPreview = path.join(PHOTOS_UPLOAD_DIR, rel);
      if (fs.existsSync(fullPreview)) return fullPreview;
    }
    return resolveOriginalPhotoPath(photoRow.file_url);
  }

  const uploadRow = db
    .prepare('SELECT disk_path FROM customer_uploads WHERE id = ? AND order_id = ?')
    .get(photoId, orderId) as { disk_path: string } | undefined;
  if (uploadRow?.disk_path) {
    const previewPath = uploadRow.disk_path.replace(/\.[^.]+$/, '_preview.jpg');
    if (fs.existsSync(previewPath)) return previewPath;
    if (fs.existsSync(uploadRow.disk_path)) return uploadRow.disk_path;
  }

  return null;
}

function loadOrderByToken(db: DatabaseSync, token: string) {
  const row = db
    .prepare(
      `SELECT o.*, r.name AS room_name, r.live_status AS room_live_status,
              p.extra_print_fee, p.selectable_photos
       FROM orders o
       LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
       LEFT JOIN packages p ON p.id = o.package_id
       WHERE (o.session_token = ? OR o.edit_token = ?) AND o.deleted_at IS NULL`
    )
    .get(token, token) as Record<string, unknown> | undefined;
  return decorateOrderRow(row);
}

function getMobilePhase(order: Record<string, unknown>): MobileSessionPhase {
  const status = String(order.status ?? '');
  if (status === 'printed') return 'printed';
  if (status === 'waiting_print') return 'waiting_print';
  if (status === 'shooting' && !order.kiosk_finished_at) return 'shooting';
  return 'editing';
}

function isMobileSessionExpired(db: DatabaseSync, order: Record<string, unknown>): boolean {
  const status = String(order.status ?? '');
  if (status === 'cancelled' || status === 'expired') return true;
  if (String(order.payment_status ?? '') !== 'PAID') return false;
  const albumMeta = computeOrderAlbumMeta(db, order);
  return albumMeta.is_expired;
}

function computeQueueSnapshot(db: DatabaseSync, order: Record<string, unknown>) {
  const rooms = getEnrichedRooms(db);
  const operationalRooms = rooms.filter((r) => r.live_status !== 'maintenance');
  const roomCount = Math.max(1, operationalRooms.length);
  const hasIdleRoom = operationalRooms.some((r) => r.live_status === 'idle');

  let peopleAhead = 0;
  let estimatedWaitMinutes = 0;
  let isYourTurn = false;

  if (order.status === 'waiting' && order.payment_status === 'PAID') {
    const aheadRows = db
      .prepare(
        `SELECT duration_minutes FROM orders
         WHERE status = 'waiting'
           AND payment_status = 'PAID'
           AND deleted_at IS NULL
           AND id != ?
           AND (queue_priority > ? OR (queue_priority = ? AND queue_number < ?))`
      )
      .all(
        String(order.id),
        Number(order.queue_priority ?? 0),
        Number(order.queue_priority ?? 0),
        Number(order.queue_number ?? 0)
      ) as Array<{ duration_minutes: number }>;

    peopleAhead = aheadRows.length;
    const totalAheadMins = aheadRows.reduce((s, r) => s + (r.duration_minutes || 15), 0);

    if (peopleAhead === 0 && hasIdleRoom) {
      isYourTurn = true;
      estimatedWaitMinutes = 0;
    } else {
      const busyMinWait = hasIdleRoom
        ? 0
        : Math.min(
            ...operationalRooms.map((r) => {
              if (r.active_order?.ends_at) {
                return Math.max(1, Math.ceil((Date.parse(r.active_order.ends_at) - Date.now()) / 60000));
              }
              return 5;
            })
          );
      estimatedWaitMinutes = busyMinWait + Math.ceil(totalAheadMins / roomCount);
    }
  } else if (order.status === 'shooting') {
    isYourTurn = true;
  }

  return {
    rooms,
    queue: {
      queue_number: Number(order.queue_number ?? 0),
      people_ahead: peopleAhead,
      estimated_wait_minutes: estimatedWaitMinutes,
      is_your_turn: isYourTurn,
    },
  };
}

export function buildMobileSessionPayload(
  db: DatabaseSync,
  orderId: string,
  customerAuth: CustomerProfile | null = null
) {
  const rawOrder = db
    .prepare(
      `SELECT o.*, r.name AS room_name, r.live_status AS room_live_status,
              p.extra_print_fee, p.selectable_photos
       FROM orders o
       LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
       LEFT JOIN packages p ON p.id = o.package_id
       WHERE o.id = ? AND o.deleted_at IS NULL`
    )
    .get(orderId) as Record<string, unknown> | undefined;

  const order = decorateOrderRow(rawOrder);
  if (!order) return null;

  const studio = db
    .prepare('SELECT id, name, brand_short, phone, album_expiry_days FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as
    | { id: string; name: string; brand_short: string; phone: string; album_expiry_days: number }
    | undefined;

  const photos = db
    .prepare('SELECT * FROM photos WHERE order_id = ? ORDER BY captured_at DESC, id DESC')
    .all(orderId);

  const customerUploads = db
    .prepare(
      `SELECT id, order_id, original_filename, file_url, thumb_url, width_px, height_px, size_bytes, created_at
       FROM customer_uploads
       WHERE order_id = ?
       ORDER BY created_at DESC, id DESC`
    )
    .all(orderId);

  const driveSync = getOrderDriveSyncInfo(db, orderId);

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

  const tokenForLuts = String(order.session_token || order.edit_token || orderId);
  const luts = buildMobileFilmLuts(db, tokenForLuts);

  const printJobs = db
    .prepare('SELECT * FROM print_jobs WHERE order_id = ? ORDER BY created_at DESC')
    .all(orderId);

  let savedEdit: MobileSubmitPrintPayload | null = null;
  if (typeof order.mobile_edit_json === 'string' && order.mobile_edit_json.trim()) {
    try {
      savedEdit = JSON.parse(order.mobile_edit_json) as MobileSubmitPrintPayload;
    } catch {
      savedEdit = null;
    }
  }

  const albumMeta = computeOrderAlbumMeta(db, order);
  const { rooms, queue } = computeQueueSnapshot(db, order);
  const activePackages = db
    .prepare(`SELECT * FROM packages WHERE status = 'active' ORDER BY sort_order ASC`)
    .all();

  const orderNormalizedPhone = normalizeVnPhone(order.customer_phone);
  const hasOrderPhone = Boolean(orderNormalizedPhone);
  const browserMatchesOrder = Boolean(
    customerAuth && (!hasOrderPhone || customerAuth.phone === orderNormalizedPhone)
  );
  const needsPhoneLogin = !hasOrderPhone || !browserMatchesOrder;
  const customerOrders = customerAuth
    ? listActiveCustomerOrdersByPhone(db, customerAuth.phone)
    : [];

  const transferCode = String(
    order.transfer_code || `SB${String(order.order_code).replace(/\D/g, '')}`
  );
  const vietqr =
    order.payment_status === 'PENDING_PAYMENT'
      ? buildVietQrPayload(
          db,
          transferCode,
          Number(order.final_amount ?? order.total_amount ?? 0),
          (order.qr_expires_at as string | null) ?? null
        )
      : null;

  return {
    order,
    studio: {
      id: studio?.id ?? DEFAULT_STUDIO_ID,
      name: studio?.name ?? 'SELFBOOTH STUDIO',
      brand_short: studio?.brand_short ?? 'SELFBOOTH',
      phone: studio?.phone ?? '',
    },
    mobile_phase: getMobilePhase(order),
    mobile_expired: isMobileSessionExpired(db, order),
    mobile_session_expires_at: (order.mobile_session_expires_at as string | null) ?? null,
    edit_token: (order.edit_token as string | null) ?? null,
    edit_token_expires_at: (order.edit_token_expires_at as string | null) ?? null,
    mobile_edit_ttl_minutes: getEditSessionTtlMinutes(db),
    photos,
    customer_uploads: customerUploads,
    drive_sync: driveSync,
    frames,
    presets,
    luts,
    print_jobs: printJobs,
    saved_edit: savedEdit,
    album: albumMeta,
    album_theme: getAlbumThemeConfig(db),
    album_engagement: getOrderAlbumEngagement(db, orderId),
    queue,
    rooms,
    vietqr,
    needs_phone_login: needsPhoneLogin,
    customer: customerAuth,
    customer_orders: customerOrders,
    packages: activePackages,
  };
}

function safelyRemoveOldRenderFile(renderedUrl: string | null | undefined): void {
  if (!renderedUrl || !renderedUrl.startsWith('/uploads/renders/')) return;
  const rendersRoot = path.resolve(RENDERS_UPLOAD_DIR);
  const candidate = path.resolve(RENDERS_UPLOAD_DIR, path.basename(renderedUrl));
  if (candidate.startsWith(rendersRoot + path.sep) && fs.existsSync(candidate)) {
    try {
      fs.unlinkSync(candidate);
    } catch {
      // ignore if file is locked by another process
    }
  }
}

export function createMobileRouter(db: DatabaseSync): Router {
  const router = Router();

  /**
   * GET /api/mobile/session/:token
   * Loads full mobile session state (stage A shooting vs stage B 3-step editor vs printed download).
   * Remains valid for >= 60 minutes even after Kiosk has released the room for the next customer.
   */
  router.get('/session/:token', (req, res) => {
    const token = String(req.params.token ?? '').trim();
    if (!token) {
      res.status(400).json({ error: 'Thiếu mã phiên điện thoại.' });
      return;
    }

    const order = loadOrderByToken(db, token);
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp hoặc đơn hàng đã bị hủy.' });
      return;
    }
    if (order.status === 'cancelled' || order.status === 'expired') {
      res.status(410).json({ error: 'Phiên chụp này đã bị hủy hoặc hết hạn.' });
      return;
    }

    const customerAuth = resolveCustomerAuth(db, req);
    const payload = buildMobileSessionPayload(db, String(order.id), customerAuth);
    if (!payload) {
      res.status(404).json({ error: 'Không tìm thấy dữ liệu phiên chụp.' });
      return;
    }

    res.json(payload);
  });

  /**
   * POST /api/mobile/session/:token/bind-phone
   * Case 1: Customer scans QR at counter (/m/s/:sessionToken) and enters their Vietnamese phone number.
   * Normalizes phone, binds to order (if unbound or matching), upserts customers table,
   * and issues a 5-day HttpOnly session cookie + customer_token.
   */
  router.post('/session/:token/bind-phone', (req, res) => {
    const token = String(req.params.token ?? '').trim();
    if (!token) {
      res.status(400).json({ error: 'Thiếu mã phiên điện thoại.' });
      return;
    }

    const order = loadOrderByToken(db, token);
    if (!order || order.status === 'cancelled' || order.status === 'expired') {
      res.status(404).json({ error: 'Không tìm thấy đơn hàng hoặc đơn đã bị hủy.' });
      return;
    }

    const normalizedPhone = normalizeVnPhone(req.body?.phone ?? req.body?.customer_phone);
    if (!normalizedPhone) {
      res.status(400).json({
        error: 'Số điện thoại không hợp lệ. Vui lòng nhập đúng 10 số (VD: 0987 654 321 hoặc +84...).',
      });
      return;
    }

    const existingOrderPhone = normalizeVnPhone(order.customer_phone);
    if (existingOrderPhone && existingOrderPhone !== normalizedPhone) {
      res.status(403).json({
        error: 'Số điện thoại không khớp với đơn hàng này. Vui lòng nhập đúng SĐT đã gắn với đơn.',
      });
      return;
    }

    const rawName = typeof req.body?.customer_name === 'string' ? req.body.customer_name.trim() : '';
    const currentOrderName = String(order.customer_name ?? '').trim();
    const shouldUpdateName = Boolean(rawName) && (!currentOrderName || currentOrderName === 'Khách vãng lai');

    db.prepare(
      `UPDATE orders
       SET customer_phone = ?,
           customer_name = CASE WHEN ? != '' THEN ? ELSE customer_name END,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      normalizedPhone,
      shouldUpdateName ? rawName : '',
      shouldUpdateName ? rawName : currentOrderName,
      String(order.id)
    );

    const customer = upsertCustomer(
      db,
      normalizedPhone,
      rawName || (currentOrderName !== 'Khách vãng lai' ? currentOrderName : undefined)
    );
    if (!customer) {
      res.status(500).json({ error: 'Không thể khởi tạo phiên khách hàng.' });
      return;
    }

    const customerToken = issueCustomerSession(db, req, res, customer);
    const updatedSession = buildMobileSessionPayload(db, String(order.id), customer);

    realtimeHub.emitAdmin('order:updated', updatedSession?.order);
    realtimeHub.emitStaff('staff:updated', { reason: 'customer_phone_bound', order_id: String(order.id) });

    res.json({
      ok: true,
      customer,
      customer_token: customerToken,
      customer_orders: listActiveCustomerOrdersByPhone(db, customer.phone),
      session: updatedSession,
    });
  });

  /**
   * POST /api/mobile/session/:token/view
   * Increments album view counter for this session (deduped client-side via sessionStorage).
   */
  router.post('/session/:token/view', (req, res) => {
    const token = String(req.params.token ?? '').trim();
    const order = loadOrderByToken(db, token);
    if (!order || order.status === 'cancelled' || order.status === 'expired') {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp.' });
      return;
    }

    const orderId = String(order.id);
    db.prepare(
      `UPDATE orders
       SET album_view_count = COALESCE(album_view_count, 0) + 1
       WHERE id = ?`
    ).run(orderId);

    const row = db
      .prepare('SELECT COALESCE(album_view_count, 0) AS view_count FROM orders WHERE id = ?')
      .get(orderId) as { view_count: number } | undefined;

    res.json({ ok: true, view_count: Number(row?.view_count ?? 1) });
  });

  /**
   * POST /api/mobile/session/:token/heart
   * Increments or decrements album heart counter for this session.
   */
  router.post('/session/:token/heart', (req, res) => {
    const token = String(req.params.token ?? '').trim();
    const order = loadOrderByToken(db, token);
    if (!order || order.status === 'cancelled' || order.status === 'expired') {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp.' });
      return;
    }

    const config = getAlbumThemeConfig(db);
    if (!config.album_enable_interactions) {
      res.status(403).json({ error: 'Studio đã tắt chế độ tương tác cho album.' });
      return;
    }

    const action = req.body?.action === 'remove' ? 'remove' : 'add';
    const orderId = String(order.id);
    if (action === 'remove') {
      db.prepare(
        `UPDATE orders
         SET album_heart_count = MAX(0, COALESCE(album_heart_count, 0) - 1)
         WHERE id = ?`
      ).run(orderId);
    } else {
      db.prepare(
        `UPDATE orders
         SET album_heart_count = COALESCE(album_heart_count, 0) + 1
         WHERE id = ?`
      ).run(orderId);
    }

    const row = db
      .prepare('SELECT COALESCE(album_heart_count, 0) AS heart_count FROM orders WHERE id = ?')
      .get(orderId) as { heart_count: number } | undefined;

    res.json({ ok: true, heart_count: Number(row?.heart_count ?? 0) });
  });

  /**
   * POST /api/mobile/session/:token/messages
   * Posts a short XSS-sanitized guestbook message (max 200 chars) attached to this album session.
   */
  router.post('/session/:token/messages', (req, res) => {
    const token = String(req.params.token ?? '').trim();
    const order = loadOrderByToken(db, token);
    if (!order || order.status === 'cancelled' || order.status === 'expired') {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp.' });
      return;
    }

    const config = getAlbumThemeConfig(db);
    if (!config.album_enable_interactions) {
      res.status(403).json({ error: 'Studio đã tắt chế độ tương tác cho album.' });
      return;
    }

    const rawContent = typeof req.body?.content === 'string' ? req.body.content : '';
    const rawAuthor = typeof req.body?.author_name === 'string' ? req.body.author_name : '';

    const cleanContent = sanitizePlainText(rawContent, 200);
    if (!cleanContent) {
      res.status(400).json({ error: 'Vui lòng nhập lời nhắn ngắn (tối đa 200 ký tự).' });
      return;
    }
    const cleanAuthor = sanitizePlainText(rawAuthor, 40) || 'Khách ghé thăm';

    const orderId = String(order.id);
    const msgId = generateId('amsg');
    db.prepare(
      `INSERT INTO album_messages (id, order_id, author_name, content)
       VALUES (?, ?, ?, ?)`
    ).run(msgId, orderId, cleanAuthor, cleanContent);

    const message = db
      .prepare(
        `SELECT id, order_id, author_name, content, created_at
         FROM album_messages WHERE id = ?`
      )
      .get(msgId);

    const engagement = getOrderAlbumEngagement(db, orderId);
    res.status(201).json({
      ok: true,
      message,
      engagement,
    });
  });

  /**
   * GET /api/mobile/session/:token/luts
   * Public session-scoped list of enabled studio .cube 3D LUTs.
   * Always includes fixed first item "Gốc" (id: null, is_default: true).
   */
  router.get('/session/:token/luts', (req, res) => {
    const token = String(req.params.token ?? '').trim();
    const order = loadOrderByToken(db, token);
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp.' });
      return;
    }
    if (order.status === 'cancelled' || order.status === 'expired') {
      res.status(410).json({ error: 'Phiên chụp này đã bị hủy hoặc hết hạn.' });
      return;
    }

    const luts = buildMobileFilmLuts(db, token);
    res.json({ luts });
  });

  /**
   * GET /api/mobile/session/:token/lut-thumb/:lutId
   * Serves cached sample portrait thumbnail graded with the studio .cube LUT.
   */
  router.get('/session/:token/lut-thumb/:lutId', async (req, res) => {
    const token = String(req.params.token ?? '').trim();
    const lutId = String(req.params.lutId ?? '').trim();
    const order = loadOrderByToken(db, token);
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp.' });
      return;
    }

    const isOriginal = !lutId || lutId === 'lut_original' || lutId === 'original';
    let cubeFileUrl: string | null = null;
    if (!isOriginal) {
      const row = db
        .prepare(
          'SELECT cube_file_url FROM color_presets WHERE id = ? AND is_active = 1 AND deleted_at IS NULL'
        )
        .get(lutId) as { cube_file_url: string } | undefined;
      if (!row) {
        res.status(404).json({ error: 'Bộ màu không tồn tại hoặc đã bị tắt.' });
        return;
      }
      cubeFileUrl = row.cube_file_url;
    }

    try {
      const buf = await renderLutPreviewBuffer({
        presetId: isOriginal ? 'lut_original' : lutId,
        cubeFileUrl,
        mode: 'thumb',
        intensity: 100,
      });
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(500).json({ error: 'Không thể tạo ảnh mẫu màu Film.' });
    }
  });

  /**
   * GET /api/mobile/session/:token/photo-preview?photoId=...&lutId=...&intensity=0..100
   * Lightweight real 3D .cube LUT preview applied to the customer's actual photo (<= 720px).
   */
  router.get('/session/:token/photo-preview', async (req, res) => {
    const token = String(req.params.token ?? '').trim();
    const photoId = String(req.query.photoId ?? '').trim();
    const lutId = String(req.query.lutId ?? '').trim();
    const intensityRaw = Number(req.query.intensity ?? 100);
    const intensity = Number.isFinite(intensityRaw)
      ? Math.max(0, Math.min(100, Math.round(intensityRaw)))
      : 100;

    const order = loadOrderByToken(db, token);
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp.' });
      return;
    }
    if (!photoId) {
      res.status(400).json({ error: 'Thiếu mã ảnh.' });
      return;
    }

    const orderId = String(order.id);
    const diskPath = resolveMobilePhotoPreviewPath(db, orderId, photoId);
    if (!diskPath) {
      res.status(404).json({ error: 'Không tìm thấy ảnh trong phiên chụp.' });
      return;
    }

    let cubeFileUrl: string | null = null;
    let lutHash = 'orig';
    if (lutId && lutId !== 'lut_original' && lutId !== 'original' && intensity > 0) {
      const row = db
        .prepare('SELECT cube_file_url FROM color_presets WHERE id = ? AND deleted_at IS NULL')
        .get(lutId) as { cube_file_url: string } | undefined;
      if (row?.cube_file_url) {
        const meta = getCubeFileMeta(row.cube_file_url);
        if (meta.diskPath) {
          cubeFileUrl = row.cube_file_url;
          lutHash = meta.hash;
        }
      }
    }

    const cacheKey = `${orderId}:${photoId}:${lutId || 'orig'}:${lutHash}:${intensity}`;
    const cached = getCachedPhotoLutPreview(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(cached);
      return;
    }

    try {
      const { data: rawRgba, info } = await sharp(diskPath)
        .rotate()
        .resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      if (cubeFileUrl && intensity > 0) {
        const lut = getCachedLut(cubeFileUrl);
        if (lut) {
          applyCubeLutToRgba(rawRgba, lut, intensity / 100);
        }
      }

      const outBuf = await sharp(rawRgba, {
        raw: { width: info.width, height: info.height, channels: 4 },
      })
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer();

      setCachedPhotoLutPreview(cacheKey, outBuf);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(outBuf);
    } catch {
      res.status(500).json({ error: 'Không thể tạo bản xem trước màu Film.' });
    }
  });

  /**
   * POST /api/mobile/session/:token/shutter
   * DISABLED: Remote capture from mobile has been removed completely.
   * Customers now shoot directly on the Kiosk and scan the large QR AFTER finishing shooting.
   */
  router.post('/session/:token/shutter', (_req, res) => {
    res.status(410).json({
      code: 'REMOTE_SHUTTER_DISABLED',
      error:
        'Tính năng chụp từ xa trên điện thoại đã bị tắt. Vui lòng chụp trực tiếp tại phòng và bấm KẾT THÚC & LẤY QR CHỈNH ẢNH trên màn hình Kiosk.',
    });
  });

  /**
   * POST /api/mobile/session/:token/finish-shooting
   * Customer taps "Xong chụp, chuyển sang chỉnh ảnh" on phone:
   * Immediately frees the Kiosk room so it returns to PIN screen for the next customer,
   * while keeping /m/s/:sessionToken alive for >= 60 minutes (90 minutes).
   */
  router.post('/session/:token/finish-shooting', (req, res) => {
    const token = String(req.params.token ?? '').trim();
    const order = loadOrderByToken(db, token);
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp.' });
      return;
    }
    if (order.payment_status !== 'PAID') {
      res.status(402).json({ error: 'Đơn hàng chưa thanh toán.' });
      return;
    }

    const orderId = String(order.id);
    const finishedAt = (order.kiosk_finished_at as string | null) || nowVnIso();
    const editToken = (order.edit_token as string | null) || generateSessionToken();
    const expiresAt =
      (order.edit_token_expires_at as string | null) ||
      (order.mobile_session_expires_at as string | null) ||
      new Date(Date.now() + getEditSessionTtlMs(db)).toISOString();

    const currentStatus = String(order.status ?? '');
    const nextStatus =
      currentStatus === 'shooting' || currentStatus === 'waiting' ? 'editing' : currentStatus;

    db.prepare(
      `UPDATE orders
       SET status = ?,
           card_tint = CASE WHEN ? = 'editing' THEN '#F3E8FF' ELSE card_tint END,
           kiosk_finished_at = COALESCE(kiosk_finished_at, ?),
           photos_locked_at = COALESCE(photos_locked_at, ?),
           edit_token = COALESCE(edit_token, ?),
           edit_token_expires_at = COALESCE(edit_token_expires_at, ?),
           mobile_session_expires_at = COALESCE(mobile_session_expires_at, ?),
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      nextStatus,
      nextStatus,
      finishedAt,
      finishedAt,
      editToken,
      expiresAt,
      expiresAt,
      orderId
    );

    const freedRoomIds = releaseRoomsForOrder(db, orderId, [
      order.bound_room_id as string | null,
      order.room_id as string | null,
    ]);

    const sessionPayload = buildMobileSessionPayload(db, orderId, resolveCustomerAuth(db, req));
    const rooms = getEnrichedRooms(db);

    for (const rid of freedRoomIds) {
      realtimeHub.emitRoom(rid, 'kiosk:shooting-finished', {
        room_id: rid,
        order_id: orderId,
        order_code: order.order_code,
        reason: 'mobile_finished',
        message: 'Khách đã chuyển sang chỉnh ảnh trên điện thoại. Phòng sẵn sàng đón lượt mới!',
      });
    }

    realtimeHub.emitAdmin('order:updated', sessionPayload?.order);
    realtimeHub.emitQueue('rooms:updated', rooms);
    realtimeHub.emitOrder(orderId, 'mobile:shooting-finished', {
      order_id: orderId,
      mobile_session_expires_at: expiresAt,
    });
    realtimeHub.emitOrder(orderId, 'order:updated', { order: sessionPayload?.order });

    // Background: create order subfolder on Google Drive, enable Anyone-Viewer sharing & sync all originals
    queueOrderDriveSync(db, orderId);

    res.json({
      ok: true,
      freed_room_ids: Array.from(freedRoomIds),
      edit_token: editToken,
      edit_token_expires_at: expiresAt,
      mobile_session_expires_at: expiresAt,
      session: sessionPayload,
    });
  });

  /**
   * POST /api/mobile/session/:token/upload-edited
   * Accepts one or more customer-edited photos (JPG/PNG/HEIC/WebP, max 20MB/file),
   * saves high-resolution print-ready originals in /Storage/Orders/{PIN}/CustomerUploaded/
   * along with fast 1280px previews, and returns the updated mobile session payload.
   */
  router.post('/session/:token/upload-edited', (req, res) => {
    customerUploadMulter.array('files', 20)(req, res, async (multerErr) => {
      if (multerErr) {
        if (multerErr instanceof multer.MulterError && multerErr.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'Mỗi ảnh tải lên tối đa 20MB.' });
          return;
        }
        res.status(400).json({
          error: multerErr instanceof Error ? multerErr.message : 'Lỗi tải ảnh lên máy chủ.',
        });
        return;
      }

      const token = String(req.params.token ?? '').trim();
      const order = loadOrderByToken(db, token);
      if (!order) {
        res.status(404).json({ error: 'Không tìm thấy phiên chụp.' });
        return;
      }
      if (order.payment_status !== 'PAID') {
        res.status(402).json({ error: 'Đơn hàng chưa hoàn tất thanh toán.' });
        return;
      }
      if (order.status === 'cancelled' || order.status === 'expired') {
        res.status(410).json({ error: 'Đơn hàng đã bị hủy hoặc hết hạn.' });
        return;
      }
      if (order.status === 'printed') {
        res.status(409).json({
          error: 'Đơn của bạn đã được in — không thể tải thêm ảnh mới.',
          code: 'ALREADY_PRINTED',
        });
        return;
      }
      if (isMobileSessionExpired(db, order)) {
        res.status(410).json({
          error: 'Phiên chỉnh ảnh trên điện thoại đã hết hạn.',
          code: 'SESSION_EXPIRED',
        });
        return;
      }

      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 ảnh để tải lên.' });
        return;
      }

      const orderId = String(order.id);
      const pinFolderKey = sanitizeOrderFolderKey(order);
      const targetDir = path.join(STORAGE_ORDERS_DIR, pinFolderKey, 'CustomerUploaded');
      fs.mkdirSync(targetDir, { recursive: true });

      const uploadedRecords: Array<Record<string, unknown>> = [];
      const insertStmt = db.prepare(
        `INSERT INTO customer_uploads (
          id, order_id, original_filename, file_url, thumb_url, disk_path, width_px, height_px, size_bytes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const file of files) {
        if (!isSupportedCustomerImage(file)) {
          res.status(400).json({
            error: `Định dạng file "${file.originalname}" không được hỗ trợ. Chỉ chấp nhận JPG, PNG, WebP hoặc HEIC.`,
          });
          return;
        }
        if (file.size > MAX_CUSTOMER_UPLOAD_BYTES) {
          res.status(413).json({ error: `Ảnh "${file.originalname}" vượt quá giới hạn 20MB.` });
          return;
        }

        const uploadId = generateId('cup');
        const isPng =
          file.mimetype === 'image/png' ||
          path.extname(file.originalname || '').toLowerCase() === '.png';
        const outExt = isPng ? 'png' : 'jpg';
        const fullName = `${uploadId}.${outExt}`;
        const previewName = `${uploadId}_preview.jpg`;
        const fullDiskPath = path.join(targetDir, fullName);
        const previewDiskPath = path.join(targetDir, previewName);

        try {
          // Normalize EXIF orientation & preserve high resolution for 300 DPI printing (cap extreme > 4200px)
          const normalized = sharp(file.buffer)
            .rotate()
            .resize({ width: 4200, height: 4200, fit: 'inside', withoutEnlargement: true });

          let savedInfo: OutputInfo;
          if (isPng) {
            savedInfo = await normalized.png({ compressionLevel: 6 }).toFile(fullDiskPath);
          } else {
            savedInfo = await normalized
              .jpeg({ quality: 94, chromaSubsampling: '4:4:4', mozjpeg: true })
              .toFile(fullDiskPath);
          }

          await sharp(fullDiskPath)
            .resize({ width: 1280, withoutEnlargement: true })
            .jpeg({ quality: 82, mozjpeg: true })
            .toFile(previewDiskPath);

          const fileUrl = `/storage/orders/${encodeURIComponent(pinFolderKey)}/CustomerUploaded/${fullName}`;
          const thumbUrl = `/storage/orders/${encodeURIComponent(pinFolderKey)}/CustomerUploaded/${previewName}`;
          const stat = fs.statSync(fullDiskPath);

          insertStmt.run(
            uploadId,
            orderId,
            file.originalname || fullName,
            fileUrl,
            thumbUrl,
            fullDiskPath,
            savedInfo.width || 0,
            savedInfo.height || 0,
            stat.size
          );

          const inserted = db
            .prepare(
              `SELECT id, order_id, original_filename, file_url, thumb_url, width_px, height_px, size_bytes, created_at
               FROM customer_uploads WHERE id = ?`
            )
            .get(uploadId) as Record<string, unknown>;
          uploadedRecords.push(inserted);
        } catch (err) {
          res.status(400).json({
            error: `Không thể xử lý ảnh "${file.originalname}" (${err instanceof Error ? err.message : 'định dạng ảnh lỗi'}). Nếu là ảnh HEIC, hãy thử chọn ảnh định dạng JPG/PNG.`,
          });
          return;
        }
      }

      const sessionPayload = buildMobileSessionPayload(db, orderId, resolveCustomerAuth(db, req));
      realtimeHub.emitOrder(orderId, 'order:updated', { order: sessionPayload?.order });

      res.status(201).json({
        ok: true,
        uploaded: uploadedRecords,
        session: sessionPayload,
      });
    });
  });

  /**
   * DELETE /api/mobile/session/:token/upload-edited/:uploadId
   * Removes a customer-uploaded edited photo (before the order is printed).
   */
  router.delete('/session/:token/upload-edited/:uploadId', (req, res) => {
    const token = String(req.params.token ?? '').trim();
    const uploadId = String(req.params.uploadId ?? '').trim();
    const order = loadOrderByToken(db, token);
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp.' });
      return;
    }
    if (order.status === 'printed') {
      res.status(409).json({ error: 'Đơn đã in xong, không thể xóa ảnh.' });
      return;
    }

    const orderId = String(order.id);
    const row = db
      .prepare('SELECT id, disk_path FROM customer_uploads WHERE id = ? AND order_id = ?')
      .get(uploadId, orderId) as { id: string; disk_path: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Không tìm thấy ảnh đã tải lên.' });
      return;
    }

    db.prepare('DELETE FROM customer_uploads WHERE id = ? AND order_id = ?').run(uploadId, orderId);

    const storageRoot = path.resolve(STORAGE_ORDERS_DIR);
    const resolvedFull = path.resolve(row.disk_path);
    if (resolvedFull.startsWith(storageRoot + path.sep)) {
      try {
        if (fs.existsSync(resolvedFull)) fs.unlinkSync(resolvedFull);
        const previewPath = resolvedFull.replace(/\.[^.]+$/, '_preview.jpg');
        if (fs.existsSync(previewPath)) fs.unlinkSync(previewPath);
      } catch {
        // ignore fs cleanup error
      }
    }

    const sessionPayload = buildMobileSessionPayload(db, orderId, resolveCustomerAuth(db, req));
    res.json({ ok: true, session: sessionPayload });
  });

  /**
   * POST /api/mobile/session/:token/submit-print
   * Receives lightweight JSON edit payload from customer phone:
   *   { selected_photo_ids, edits_per_photo, frame_id, slot_transforms, print_copies }
   * Renders full-res 300 DPI composite from Canon R50 originals with .cube LUT + safe sliders
   * + skin smooth + mirror flip, upserts Central Print Queue (no duplicate jobs when updating),
   * transitions order to WAITING_PRINT ('waiting_print'), and alerts Admin Dashboard in realtime!
   */
  router.post('/session/:token/submit-print', async (req, res) => {
    const token = String(req.params.token ?? '').trim();
    const parsed = mobileSubmitPrintSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Thông số chỉnh sửa gửi in chưa hợp lệ.',
      });
      return;
    }

    const order = loadOrderByToken(db, token);
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy phiên chụp với mã đường dẫn này.' });
      return;
    }
    if (order.payment_status !== 'PAID') {
      res.status(402).json({ error: 'Đơn hàng chưa hoàn tất thanh toán.' });
      return;
    }
    if (order.status === 'cancelled' || order.status === 'expired') {
      res.status(410).json({ error: 'Đơn hàng đã bị hủy hoặc hết hạn.' });
      return;
    }

    // Lock once counter has printed the order
    if (order.status === 'printed') {
      res.status(409).json({
        error: 'Đơn của bạn đã được in — nhận ảnh tại quầy',
        code: 'ALREADY_PRINTED',
      });
      return;
    }

    if (isMobileSessionExpired(db, order)) {
      res.status(410).json({
        error: 'Phiên chỉnh ảnh trên điện thoại đã hết hạn. Vui lòng liên hệ quầy hỗ trợ.',
        code: 'SESSION_EXPIRED',
      });
      return;
    }

    const data = parsed.data;
    const orderId = String(order.id);

    const frame = db
      .prepare('SELECT id, name, paper_format FROM frames WHERE id = ?')
      .get(data.frame_id) as { id: string; name: string; paper_format: string } | undefined;
    if (!frame) {
      res.status(404).json({ error: 'Khung in không tồn tại.' });
      return;
    }

    // Validate that all referenced photos belong to this order (either Canon R50 shots OR CustomerUploaded edited photos)
    const orderPhotos = db
      .prepare('SELECT id FROM photos WHERE order_id = ?')
      .all(orderId) as Array<{ id: string }>;
    const orderUploads = db
      .prepare('SELECT id FROM customer_uploads WHERE order_id = ?')
      .all(orderId) as Array<{ id: string }>;
    const validPhotoSet = new Set([
      ...orderPhotos.map((p) => p.id),
      ...orderUploads.map((u) => u.id),
    ]);

    const validSlots = data.slot_transforms.filter((s) => validPhotoSet.has(s.photo_id));
    if (validSlots.length === 0) {
      res.status(400).json({ error: 'Chưa có ảnh hợp lệ nào được ghép vào khung.' });
      return;
    }

    // Check existing unprinted print_job -> overwrite in place (anti-duplicate!)
    const existingJob = db
      .prepare(
        `SELECT id, rendered_image_url, status
         FROM print_jobs
         WHERE order_id = ? AND status != 'printed'
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(orderId) as
      | { id: string; rendered_image_url: string | null; status: string }
      | undefined;

    const isUpdate = Boolean(existingJob);
    const jobId = existingJob?.id ?? generateId('pj');
    const outputFilename = `${jobId}_300dpi_${Date.now()}.png`;

    // Build per-slot NonDestructiveEditConfig combining film LUT settings + edits_per_photo + slot_transforms
    const filmMode = data.film_mode ?? 'all';
    const frameLutId = data.frame_lut_id ?? null;
    const frameLutIntensity = Math.max(
      0,
      Math.min(100, Number(data.frame_lut_intensity ?? 100))
    );

    const editConfig: NonDestructiveEditConfig = {
      preset_id: 'lut_original',
      lut_intensity: 100,
      apply_to_all: false,
      sliders: { brightness: 0, contrast: 0, temperature: 0, skin_smooth: 0, mirror: false },
      slots: validSlots.map((slot) => {
        const photoEdit = data.edits_per_photo[slot.photo_id];
        const sliders = clampSliders({
          brightness: photoEdit?.brightness ?? 0,
          contrast: photoEdit?.contrast ?? 0,
          temperature: photoEdit?.temperature ?? 0,
          skin_smooth: photoEdit?.skin_smooth ?? 0,
          mirror: photoEdit?.mirror ?? false,
        });

        let resolvedPresetId: string;
        let resolvedIntensity: number;
        if (filmMode === 'per_slot') {
          resolvedPresetId = slot.lut_id || 'lut_original';
          resolvedIntensity = Math.max(0, Math.min(100, Number(slot.lut_intensity ?? 100)));
        } else if (frameLutId) {
          resolvedPresetId = frameLutId;
          resolvedIntensity = frameLutIntensity;
        } else if (slot.lut_id) {
          resolvedPresetId = slot.lut_id;
          resolvedIntensity = Math.max(0, Math.min(100, Number(slot.lut_intensity ?? 100)));
        } else {
          resolvedPresetId = photoEdit?.preset_id ?? 'lut_original';
          resolvedIntensity = 100;
        }

        return {
          slot_id: slot.slot_id,
          photo_id: slot.photo_id,
          zoom: slot.zoom,
          offset_x: slot.offset_x,
          offset_y: slot.offset_y,
          rotation: slot.rotation,
          mirror: Boolean(photoEdit?.mirror),
          preset_id: resolvedPresetId,
          lut_intensity: resolvedIntensity,
          sliders,
        };
      }),
    };

    let renderedImageUrl: string;
    let renderedDiskPath: string;
    let renderMeta: { width: number; height: number; dpi: number };
    try {
      const rendered = await renderNonDestructivePrint(db, {
        jobId,
        frameId: frame.id,
        editConfig,
        outputFilename,
      });
      renderedImageUrl = rendered.renderedImageUrl;
      renderedDiskPath = rendered.diskPath;
      renderMeta = { width: rendered.width, height: rendered.height, dpi: rendered.dpi };
    } catch (err) {
      res.status(500).json({
        error: `Lỗi render 300 DPI từ ảnh gốc: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
      return;
    }

    // Remove previous rendered file when overwriting an existing queued print job
    if (existingJob?.rendered_image_url && existingJob.rendered_image_url !== renderedImageUrl) {
      safelyRemoveOldRenderFile(existingJob.rendered_image_url);
    }

    const copies = data.print_copies;
    const includedPrints = Number(order.included_prints ?? 2);
    const extraPrintUnit = Number(order.extra_print_fee ?? 25000);
    const extraPrintsCount = Math.max(0, copies - includedPrints);
    const extraPrintsFee = extraPrintsCount * extraPrintUnit;
    const baseSubtotalWithoutOldExtra =
      Number(order.subtotal ?? 0) - Number(order.extra_prints_fee ?? 0);
    const newTotal = Math.max(
      0,
      baseSubtotalWithoutOldExtra + extraPrintsFee - Number(order.discount_amount ?? 0)
    );

    const roomId = (order.bound_room_id || order.room_id || null) as string | null;
    const roomName = String(order.room_name || 'Phòng 1');
    const frameLabel = `${frame.name} (${copies} bản)`;
    const finishedAt = (order.kiosk_finished_at as string | null) || nowVnIso();
    const editToken = (order.edit_token as string | null) || generateSessionToken();
    const expiresAt =
      (order.edit_token_expires_at as string | null) ||
      (order.mobile_session_expires_at as string | null) ||
      new Date(Date.now() + getEditSessionTtlMs(db)).toISOString();

    const occupiedRooms = db
      .prepare('SELECT id FROM rooms WHERE current_order_id = ?')
      .all(orderId) as Array<{ id: string }>;

    db.exec('BEGIN IMMEDIATE');
    try {
      // Sync favorite markers with selected_photo_ids
      if (data.selected_photo_ids.length > 0) {
        const selectedSet = new Set(data.selected_photo_ids);
        const updFav = db.prepare('UPDATE photos SET is_favorite = ? WHERE id = ? AND order_id = ?');
        for (const p of orderPhotos) {
          updFav.run(selectedSet.has(p.id) ? 1 : 0, p.id, orderId);
        }
      }

      if (existingJob) {
        db.prepare(
          `UPDATE print_jobs
           SET room_id = ?,
               room_name = ?,
               frame_id = ?,
               frame_name = ?,
               paper_format = ?,
               copies = ?,
               rendered_image_url = ?,
               layout_payload_json = ?,
               status = 'queued',
               error_message = NULL,
               created_at = datetime('now', 'localtime')
           WHERE id = ?`
        ).run(
          roomId,
          roomName,
          frame.id,
          frame.name,
          frame.paper_format,
          copies,
          renderedImageUrl,
          JSON.stringify(data),
          jobId
        );
      } else {
        db.prepare(
          `INSERT INTO print_jobs (
            id, order_id, room_id, room_name, frame_id, frame_name,
            paper_format, copies, rendered_image_url, layout_payload_json, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued')`
        ).run(
          jobId,
          orderId,
          roomId,
          roomName,
          frame.id,
          frame.name,
          frame.paper_format,
          copies,
          renderedImageUrl,
          JSON.stringify(data)
        );
      }

      db.prepare(
        `UPDATE orders
         SET status = 'waiting_print',
             kiosk_finished_at = COALESCE(kiosk_finished_at, ?),
             photos_locked_at = COALESCE(photos_locked_at, ?),
             edit_token = COALESCE(edit_token, ?),
             edit_token_expires_at = COALESCE(edit_token_expires_at, ?),
             mobile_session_expires_at = COALESCE(mobile_session_expires_at, ?),
             selected_frame_id = ?,
             selected_frame_label = ?,
             extra_prints_count = ?,
             extra_prints_fee = ?,
             total_amount = ?,
             final_amount = ?,
             mobile_edit_json = ?,
             completed_at = COALESCE(completed_at, datetime('now', 'localtime')),
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        finishedAt,
        finishedAt,
        editToken,
        expiresAt,
        expiresAt,
        frame.id,
        frameLabel,
        extraPrintsCount,
        extraPrintsFee,
        newTotal,
        newTotal,
        JSON.stringify(data),
        orderId
      );

      // Ensure Kiosk room is released if customer submitted directly from phone
      releaseRoomsForOrder(db, orderId, [
        order.bound_room_id as string | null,
        order.room_id as string | null,
      ]);

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({
        error: `Lỗi lưu yêu cầu in: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
      return;
    }

    const job = db
      .prepare(
        `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
         FROM print_jobs pj LEFT JOIN orders o ON o.id = pj.order_id
         WHERE pj.id = ?`
      )
      .get(jobId);

    const sessionPayload = buildMobileSessionPayload(db, orderId, resolveCustomerAuth(db, req));
    const rooms = getEnrichedRooms(db);

    const notification: PrintRequestNotification = {
      order_id: orderId,
      order_code: String(order.order_code),
      customer_name: String(order.customer_name),
      room_name: roomName,
      copies,
      frame_name: frame.name,
      is_update: isUpdate,
      message: isUpdate
        ? `Đơn ${order.order_code} (${roomName}) vừa cập nhật yêu cầu in — ${copies} tờ`
        : `Đơn ${order.order_code} (${roomName}) vừa gửi yêu cầu in — ${copies} tờ`,
      created_at: new Date().toISOString(),
    };

    for (const r of occupiedRooms) {
      realtimeHub.emitRoom(r.id, 'kiosk:shooting-finished', {
        room_id: r.id,
        order_id: orderId,
        order_code: order.order_code,
        reason: 'print_submitted',
      });
    }

    realtimeHub.emitAdmin('print_job:updated', job);
    realtimeHub.emitAdmin('order:updated', sessionPayload?.order);
    realtimeHub.emitAdmin('print_request:received', notification);
    realtimeHub.emitQueue('rooms:updated', rooms);
    realtimeHub.emitOrder(orderId, 'order:updated', { order: sessionPayload?.order });

    // Auto-print 300 DPI photo if enabled in Settings
    triggerAutoPrintPhoto(db, jobId);

    // Background: also upload the rendered 300 DPI framed print PNG into the order's Google Drive folder
    queueRenderedPrintDriveSync(
      db,
      orderId,
      renderedDiskPath,
      `KhungIn_${String(order.order_code || orderId).replace(/[^A-Za-z0-9_-]/g, '')}_300dpi.png`
    );

    res.status(isUpdate ? 200 : 201).json({
      ok: true,
      updated: isUpdate,
      print_job: job,
      render_meta: renderMeta,
      notification,
      extra_prints_count: extraPrintsCount,
      extra_prints_fee: extraPrintsFee,
      session: sessionPayload,
    });
  });

  return router;
}
