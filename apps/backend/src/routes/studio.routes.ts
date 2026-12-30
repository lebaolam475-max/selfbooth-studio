import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import {
  buildOAuthStartUrl,
  configureLocalFolderDrive,
  disconnectDrive,
  getDriveStatus,
  getRawStudio,
  getSanitizedStudio,
  handleOAuthCallback,
  saveOAuthConfig,
  syncPendingPhotosToDrive,
} from '../services/drive-sync.service.js';
import {
  hashSecretValue,
  isPinUsedByOtherStaff,
  requireOwner,
  sanitizeUserRow,
} from '../services/auth.service.js';
import { generateId } from '../services/pin.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { getNetworkInfo } from '../services/network.service.js';
import { resetTransactionalData } from '../services/cleanup.service.js';
import { getTodayRevenueStats } from '../services/payment.service.js';
import { getTelegramConfig, sendTelegramMessage } from '../services/telegram.service.js';
import { getEnrichedRooms } from './rooms.routes.js';

const updateStudioSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  brand_short: z.string().min(2).max(40).optional(),
  address: z.string().max(250).optional(),
  phone: z.string().max(30).optional(),
  open_hours: z.string().max(60).optional(),
  album_expiry_days: z.number().int().min(1).max(365).optional(),
  edit_session_minutes: z.number().int().min(1).max(1440).optional(),
  staff_pin: z.string().regex(/^\d{4,8}$/, 'Mã PIN nhân viên phải từ 4-8 chữ số').optional(),
  bank_code: z.string().max(20).optional(),
  bank_account_no: z.string().max(40).optional(),
  bank_account_name: z.string().max(100).optional(),
  qr_expiry_minutes: z.number().int().min(1).max(120).optional(),
  printer_name: z.string().max(100).optional(),
  printer_status: z.enum(['online', 'offline', 'busy']).optional(),
  telegram_bot_token: z.string().max(250).nullable().optional(),
  telegram_chat_id: z.string().max(100).nullable().optional(),
});

const createStaffSchema = z.object({
  email: z.string().trim().email('Email không hợp lệ').or(z.literal('')).optional(),
  name: z.string().min(2, 'Tên nhân viên tối thiểu 2 ký tự').max(80),
  role: z.enum(['owner', 'staff']).default('staff'),
  pin: z
    .string()
    .regex(/^\d{4,8}$/, 'Mã PIN đăng nhập /staff phải gồm 4–8 chữ số')
    .or(z.literal(''))
    .optional(),
});

const updateStaffSchema = z.object({
  name: z.string().min(2, 'Tên nhân viên tối thiểu 2 ký tự').max(80).optional(),
  email: z.string().trim().email('Email không hợp lệ').optional(),
  is_active: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
  pin: z
    .string()
    .regex(/^\d{4,8}$/, 'Mã PIN đăng nhập /staff phải gồm 4–8 chữ số')
    .optional(),
});

const localDriveSchema = z.object({
  folder_path: z.string().min(2, 'Vui lòng nhập đường dẫn thư mục Google Drive'),
  email: z
    .string()
    .trim()
    .email('Email không hợp lệ')
    .or(z.literal(''))
    .optional()
    .nullable(),
});

const oauthConfigSchema = z.object({
  client_id: z.string().max(300).optional().nullable(),
  client_secret: z.string().max(300).optional().nullable(),
  root_folder_id: z.string().max(200).optional().nullable(),
  root_folder_name: z.string().max(120).optional().nullable(),
});

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveRequestBaseUrl(req: {
  protocol: string;
  get(name: string): string | undefined;
}): string {
  const host = req.get('host');
  if (host) {
    return `${req.protocol}://${host}`;
  }
  const net = getNetworkInfo();
  return `http://localhost:${net.port}`;
}

export function createStudioRouter(db: DatabaseSync): Router {
  const router = Router();
  const ownerOnly = requireOwner(db);

  // Protect all /api/studio endpoints with OWNER auth EXCEPT OAuth callback (which validates one-time state token)
  router.use((req, res, next) => {
    if (req.method === 'GET' && req.path === '/drive/oauth/callback') {
      next();
      return;
    }
    ownerOnly(req, res, next);
  });

  router.get('/', (_req, res) => {
    const studio = getSanitizedStudio(db);
    const ownerRows = db
      .prepare(`SELECT * FROM users WHERE studio_id = ? AND role = 'owner' ORDER BY created_at ASC`)
      .all(DEFAULT_STUDIO_ID) as Array<Record<string, unknown>>;
    const memberRows = db
      .prepare(`SELECT * FROM staff_members WHERE studio_id = ? ORDER BY created_at ASC`)
      .all(DEFAULT_STUDIO_ID) as Array<Record<string, unknown>>;
    const staff = [
      ...ownerRows.map((u) => sanitizeUserRow(u)),
      ...memberRows.map((m) => sanitizeUserRow({ ...m, role: 'staff', avatar_url: null })),
    ];
    res.json({ studio, staff, network: getNetworkInfo() });
  });

  router.get('/vietqr-approvals', (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit ?? 50) || 50));
    const approvals = db
      .prepare(
        `SELECT id, order_code, customer_name, package_name_snapshot,
                final_amount, total_amount, transfer_code, payment_reference,
                approved_by, paid_at, status
         FROM orders
         WHERE payment_method = 'VIETQR'
           AND payment_status = 'PAID'
           AND deleted_at IS NULL
         ORDER BY paid_at DESC, created_at DESC
         LIMIT ?`
      )
      .all(limit)
      .map((row) => {
        const r = row as Record<string, unknown>;
        return {
          ...r,
          final_amount: Number(r.final_amount ?? r.total_amount ?? 0),
        };
      });
    res.json({ approvals });
  });

  router.get('/network', (_req, res) => {
    res.json({ network: getNetworkInfo() });
  });

  router.patch('/', (req, res) => {
    const parsed = updateStudioSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
      return;
    }

    const fields = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
    if (fields.length > 0) {
      const setClause = fields.map(([k]) => `${k} = ?`).join(', ');
      const values = fields.map(([, v]) => v as string | number);
      db.prepare(
        `UPDATE studios SET ${setClause}, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(...values, DEFAULT_STUDIO_ID);
    }

    const studio = getSanitizedStudio(db);
    realtimeHub.emitAdmin('studio:updated', studio);
    res.json({ studio });
  });

  // =========================================================================
  // TELEGRAM SHIFT REPORT NOTIFICATION TEST
  // =========================================================================
  router.post('/telegram/test', async (req, res) => {
    const saved = getTelegramConfig(db);
    const botToken =
      typeof req.body?.telegram_bot_token === 'string' && req.body.telegram_bot_token.trim()
        ? req.body.telegram_bot_token.trim()
        : saved.bot_token;
    const chatId =
      typeof req.body?.telegram_chat_id === 'string' && req.body.telegram_chat_id.trim()
        ? req.body.telegram_chat_id.trim()
        : saved.chat_id;

    if (!botToken || !chatId) {
      res.status(400).json({
        error: 'Vui lòng nhập đầy đủ Telegram Bot Token và Telegram Chat ID trước khi gửi thử.',
      });
      return;
    }

    const studioRow = db
      .prepare('SELECT name, brand_short FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as { name?: string; brand_short?: string } | undefined;
    const brand = studioRow?.brand_short || studioRow?.name || 'SELFBOOTH STUDIO';

    const testText = [
      `✅ <b>KẾT NỐI TELEGRAM THÀNH CÔNG — ${brand}</b>`,
      `Hệ thống báo cáo chốt ca tự động đã sẵn sàng.`,
      `Mỗi khi nhân viên bấm <b>CHỐT CA</b> trên <code>/staff</code>, báo cáo doanh thu & đối soát két sẽ được gửi về đây ngay lập tức.`,
    ].join('\n');

    const result = await sendTelegramMessage(botToken, chatId, testText);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Không thể gửi tin nhắn thử qua Telegram.' });
      return;
    }
    res.json({ ok: true, message: 'Đã gửi tin nhắn thử thành công tới Telegram!' });
  });

  // =========================================================================
  // GOOGLE DRIVE SYNC CONFIGURATION & OAUTH 2.0
  // =========================================================================
  router.get('/drive/status', (req, res) => {
    const drive = getDriveStatus(db, resolveRequestBaseUrl(req));
    res.json({ drive });
  });

  router.post('/drive/local', (req, res) => {
    const parsed = localDriveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Đường dẫn không hợp lệ' });
      return;
    }
    try {
      const studio = configureLocalFolderDrive(db, {
        folder_path: parsed.data.folder_path,
        email: parsed.data.email ?? null,
      });
      const drive = getDriveStatus(db, resolveRequestBaseUrl(req));
      res.json({ studio, drive });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Không thể cấu hình thư mục Google Drive',
      });
    }
  });

  router.post('/drive/open-local-folder', (req, res) => {
    const studio = getRawStudio(db);
    const folder = studio?.drive_local_folder ? String(studio.drive_local_folder).trim() : '';
    if (!folder) {
      res.status(400).json({ error: 'Chưa cấu hình thư mục Google Drive cục bộ.' });
      return;
    }
    fs.mkdirSync(folder, { recursive: true });
    const dryRun = req.query.dryRun === 'true' || process.env.NODE_ENV === 'test';
    if (!dryRun && process.platform === 'win32') {
      execFile('explorer.exe', [folder], () => {});
    }
    res.json({ ok: true, folder_path: folder, opened: !dryRun });
  });

  router.post('/drive/oauth/config', (req, res) => {
    const parsed = oauthConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Cấu hình OAuth không hợp lệ' });
      return;
    }
    const studio = saveOAuthConfig(db, parsed.data);
    const drive = getDriveStatus(db, resolveRequestBaseUrl(req));
    res.json({ studio, drive });
  });

  router.get('/drive/oauth/start', (req, res) => {
    try {
      const authUrl = buildOAuthStartUrl(db, resolveRequestBaseUrl(req));
      res.redirect(302, authUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể khởi tạo đăng nhập Google Drive';
      res.status(400).send(`<!doctype html><html lang="vi"><meta charset="utf-8"><title>Lỗi Google Drive OAuth</title>
        <body style="font-family:system-ui,sans-serif;padding:32px;background:#FFFDF9;color:#18181B;">
          <h2>Không thể bắt đầu đăng nhập Google Drive</h2>
          <p>${escapeHtml(msg)}</p>
          <button onclick="window.close()" style="padding:8px 16px;font-weight:700;cursor:pointer;">Đóng cửa sổ</button>
        </body></html>`);
    }
  });

  router.get('/drive/oauth/callback', async (req, res) => {
    try {
      const result = await handleOAuthCallback(db, {
        code: typeof req.query.code === 'string' ? req.query.code : undefined,
        state: typeof req.query.state === 'string' ? req.query.state : undefined,
        error: typeof req.query.error === 'string' ? req.query.error : undefined,
      });
      res.send(`<!doctype html><html lang="vi"><meta charset="utf-8"><title>Đã kết nối Google Drive</title>
        <body style="font-family:system-ui,sans-serif;padding:32px;background:#E6FBF0;color:#18181B;text-align:center;">
          <h2>Kết nối Google Drive thành công!</h2>
          <p>Tài khoản: <strong>${escapeHtml(result.email)}</strong></p>
          <p>Cửa sổ này sẽ tự đóng...</p>
          <script>
            try {
              if (window.opener) {
                window.opener.postMessage({ type: 'selfbooth:drive-connected', email: ${JSON.stringify(result.email)} }, '*');
              }
            } catch (e) {}
            setTimeout(() => window.close(), 1200);
          </script>
        </body></html>`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối Google Drive';
      res.status(400).send(`<!doctype html><html lang="vi"><meta charset="utf-8"><title>Lỗi kết nối Google Drive</title>
        <body style="font-family:system-ui,sans-serif;padding:32px;background:#FFF1F2;color:#18181B;">
          <h2>Không thể liên kết Google Drive</h2>
          <p>${escapeHtml(msg)}</p>
          <button onclick="window.close()" style="padding:8px 16px;font-weight:700;cursor:pointer;">Đóng cửa sổ</button>
        </body></html>`);
    }
  });

  router.post('/drive/sync-now', async (req, res) => {
    try {
      const result = await syncPendingPhotosToDrive(db);
      const drive = getDriveStatus(db, resolveRequestBaseUrl(req));
      res.json({ ok: true, result, drive });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Không thể đồng bộ Google Drive',
      });
    }
  });

  router.post('/drive/disconnect', (req, res) => {
    const studio = disconnectDrive(db);
    const drive = getDriveStatus(db, resolveRequestBaseUrl(req));
    res.json({ studio, drive });
  });

  // =========================================================================
  // STAFF MANAGEMENT (staff_members table: PIN LOGIN / LOCK / UNLOCK / UPDATE)
  // =========================================================================
  router.post('/staff', (req, res) => {
    const parsed = createStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
      return;
    }
    const id = generateId('stf');
    const cleanPin = parsed.data.pin?.trim() || '';
    if (cleanPin && isPinUsedByOtherStaff(db, cleanPin)) {
      res.status(409).json({
        error: 'Mã PIN này đang được dùng bởi nhân viên khác. Vui lòng chọn mã PIN riêng.',
      });
      return;
    }
    const pinHash = cleanPin ? hashSecretValue(cleanPin) : null;
    const pinUpdatedAt = cleanPin ? new Date().toISOString() : null;
    const email =
      parsed.data.email && parsed.data.email.trim()
        ? parsed.data.email.trim().toLowerCase()
        : `${id}@staff.selfbooth.local`;

    db.prepare(
      `INSERT INTO staff_members (id, studio_id, name, email, pin_hash, pin_updated_at, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    ).run(
      id,
      DEFAULT_STUDIO_ID,
      parsed.data.name.trim(),
      email,
      pinHash,
      pinUpdatedAt
    );

    const row = db
      .prepare('SELECT * FROM staff_members WHERE id = ?')
      .get(id) as Record<string, unknown>;
    const user = sanitizeUserRow({ ...row, role: 'staff', avatar_url: null });
    res.status(201).json({ user });
  });

  router.patch('/staff/:id', (req, res) => {
    const target = db.prepare('SELECT * FROM staff_members WHERE id = ?').get(req.params.id) as
      | { id: string }
      | undefined;
    if (!target) {
      const ownerTarget = db.prepare(`SELECT id, role FROM users WHERE id = ?`).get(req.params.id) as
        | { id: string; role: string }
        | undefined;
      if (ownerTarget?.role === 'owner') {
        res.status(400).json({ error: 'Không thể khóa tài khoản Chủ Studio.' });
        return;
      }
      res.status(404).json({ error: 'Không tìm thấy tài khoản nhân viên.' });
      return;
    }
    const parsed = updateStaffSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
      return;
    }

    const updates: string[] = [];
    const values: Array<string | number | null> = [];

    if (parsed.data.name !== undefined) {
      updates.push('name = ?');
      values.push(parsed.data.name.trim());
    }
    if (parsed.data.email !== undefined) {
      updates.push('email = ?');
      values.push(parsed.data.email.trim().toLowerCase());
    }
    if (parsed.data.is_active !== undefined) {
      updates.push('is_active = ?');
      values.push(parsed.data.is_active ? 1 : 0);
    }
    if (parsed.data.pin !== undefined) {
      if (isPinUsedByOtherStaff(db, parsed.data.pin, target.id)) {
        res.status(409).json({
          error: 'Mã PIN này đang được dùng bởi nhân viên khác. Vui lòng chọn mã PIN riêng.',
        });
        return;
      }
      updates.push('pin_hash = ?');
      values.push(hashSecretValue(parsed.data.pin));
      updates.push('pin_updated_at = ?');
      values.push(new Date().toISOString());
    }

    if (updates.length > 0) {
      db.prepare(`UPDATE staff_members SET ${updates.join(', ')} WHERE id = ?`).run(
        ...values,
        req.params.id
      );
      // Keep legacy users row in sync if it exists
      db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ? AND role = 'staff'`).run(
        ...values,
        req.params.id
      );
    }

    const row = db
      .prepare('SELECT * FROM staff_members WHERE id = ?')
      .get(req.params.id) as Record<string, unknown>;
    const user = sanitizeUserRow({ ...row, role: 'staff', avatar_url: null });
    res.json({ user });
  });

  router.delete('/staff/:id', (req, res) => {
    const ownerCheck = db.prepare('SELECT role FROM users WHERE id = ?').get(req.params.id) as
      | { role: string }
      | undefined;
    if (ownerCheck?.role === 'owner') {
      res.status(400).json({ error: 'Không thể xóa tài khoản Chủ Studio.' });
      return;
    }
    const target = db.prepare('SELECT id FROM staff_members WHERE id = ?').get(req.params.id) as
      | { id: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản nhân viên.' });
      return;
    }
    db.prepare('DELETE FROM staff_members WHERE id = ?').run(req.params.id);
    db.prepare(`DELETE FROM users WHERE id = ? AND role = 'staff'`).run(req.params.id);
    res.json({ ok: true });
  });

  // =========================================================================
  // RESET TEST / DEMO TRANSACTIONAL DATA (PRESERVES ALL OPERATIONAL CONFIG)
  // =========================================================================
  router.post('/reset-orders', (req, res) => {
    const confirmText = String(req.body?.confirm_text ?? '').trim().toUpperCase();
    const staffPin = String(req.body?.staff_pin ?? '').trim();

    const studio = db
      .prepare('SELECT staff_pin FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as { staff_pin: string } | undefined;

    const validText = confirmText === 'XOA';
    const validPin = Boolean(staffPin && studio?.staff_pin && staffPin === studio.staff_pin);

    if (!validText && !validPin) {
      res.status(403).json({
        error:
          'Vui lòng nhập chính xác chữ "XOA" hoặc mã PIN Nhân viên/Admin để xác nhận xóa dữ liệu test.',
      });
      return;
    }

    const summary = resetTransactionalData(db, {
      cleanUploadFiles: process.env.NODE_ENV !== 'test',
    });

    const stats = getTodayRevenueStats(db);
    const rooms = getEnrichedRooms(db);
    realtimeHub.emitAdmin('order:updated', { reset: true });
    realtimeHub.emitAdmin('print_job:updated', { reset: true });
    realtimeHub.emitAdmin('revenue:updated', stats);
    realtimeHub.emitQueue('rooms:updated', rooms);

    res.json({ ok: true, summary, stats, rooms });
  });

  return router;
}
