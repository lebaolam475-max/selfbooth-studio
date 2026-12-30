import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { AuthUser } from '@selfbooth/shared';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import {
  clearSessionCookie,
  ensureAuthBootstrap,
  findStaffByPin,
  hashSecretValue,
  isOwnerSetupRequired,
  OWNER_COOKIE_NAME,
  requireOwner,
  resolveRequestAuth,
  setSessionCookie,
  signSessionToken,
  STAFF_COOKIE_NAME,
  verifySecretValue,
  type AuthenticatedRequest,
} from '../services/auth.service.js';
import { getOpenShiftHint, openOrResumeShift, toStaffShiftSummary } from '../services/shift.service.js';
import { realtimeHub } from '../services/realtime.service.js';

const ownerSetupSchema = z.object({
  password: z.string().min(6, 'Mật khẩu Chủ studio phải có ít nhất 6 ký tự.').max(128),
  staff_pin: z
    .string()
    .regex(/^\d{4,8}$/, 'Mã PIN nhân viên phải gồm 4–8 chữ số.')
    .optional(),
});

const ownerLoginSchema = z.object({
  password: z.string().min(1, 'Vui lòng nhập Mật khẩu Chủ studio.').max(128),
});

const changeOwnerPasswordSchema = z.object({
  current_password: z.string().min(1, 'Vui lòng nhập mật khẩu hiện tại.').max(128),
  new_password: z.string().min(6, 'Mật khẩu mới phải có ít nhất 6 ký tự.').max(128),
});

const staffLoginSchema = z.object({
  pin: z.string().regex(/^\d{4,8}$/, 'Mã PIN nhân viên phải gồm 4–8 chữ số.'),
  shift_name: z.string().max(60).optional(),
  shift_label: z.string().max(60).optional(),
  opening_cash: z.number().int().min(0).max(500_000_000).optional(),
  open_shift: z.boolean().optional(),
});

function getOwnerUserProfile(db: DatabaseSync): AuthUser {
  const ownerRow = db
    .prepare(
      `SELECT id, name, email FROM users WHERE studio_id = ? AND role = 'owner' ORDER BY created_at ASC LIMIT 1`
    )
    .get(DEFAULT_STUDIO_ID) as { id: string; name: string; email: string | null } | undefined;
  return {
    id: ownerRow?.id ?? 'usr_owner',
    name: ownerRow?.name ?? 'Chủ Studio',
    role: 'OWNER',
    email: ownerRow?.email ?? null,
  };
}

export function createAuthRouter(db: DatabaseSync): Router {
  const router = Router();

  /**
   * Public status check for login/setup screens (never returns sensitive data).
   */
  router.get('/status', (_req, res) => {
    ensureAuthBootstrap(db);
    const studio = db
      .prepare('SELECT name, brand_short FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as { name?: string; brand_short?: string } | undefined;

    res.json({
      owner_setup_required: isOwnerSetupRequired(db),
      studio_name: studio?.name ?? 'SELFBOOTH STUDIO',
      brand_short: studio?.brand_short ?? 'SELFBOOTH',
      open_shift_hint: getOpenShiftHint(db),
    });
  });

  /**
   * Returns current authenticated session for requested scope ('owner' | 'staff' | 'any').
   */
  router.get('/me', (req, res) => {
    ensureAuthBootstrap(db);
    const rawScope = String(req.query.scope ?? 'any').toLowerCase();
    const scope = rawScope === 'owner' ? 'owner' : rawScope === 'staff' ? 'staff' : 'any';
    const user = resolveRequestAuth(db, req, scope);

    res.json({
      authenticated: Boolean(user),
      role: user?.role ?? null,
      user: user ?? null,
      owner_setup_required: isOwnerSetupRequired(db),
    });
  });

  /**
   * First-time setup of Owner Password (ONLY allowed when owner_password_hash is not set yet).
   */
  router.post('/owner/setup', (req, res) => {
    ensureAuthBootstrap(db);
    if (!isOwnerSetupRequired(db)) {
      res.status(409).json({
        error: 'Mật khẩu Chủ studio đã được thiết lập trước đó. Vui lòng đăng nhập.',
      });
      return;
    }

    const parsed = ownerSetupSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Dữ liệu thiết lập không hợp lệ.',
      });
      return;
    }

    const hash = hashSecretValue(parsed.data.password);
    if (parsed.data.staff_pin) {
      db.prepare(
        `UPDATE studios
         SET owner_password_hash = ?, staff_pin = ?, updated_at = datetime('now', 'localtime')
         WHERE id = ? AND (owner_password_hash IS NULL OR owner_password_hash = '')`
      ).run(hash, parsed.data.staff_pin, DEFAULT_STUDIO_ID);
    } else {
      db.prepare(
        `UPDATE studios
         SET owner_password_hash = ?, updated_at = datetime('now', 'localtime')
         WHERE id = ? AND (owner_password_hash IS NULL OR owner_password_hash = '')`
      ).run(hash, DEFAULT_STUDIO_ID);
    }

    const ownerUser = getOwnerUserProfile(db);
    const token = signSessionToken(db, ownerUser);
    setSessionCookie(req, res, OWNER_COOKIE_NAME, token, 24 * 60 * 60);

    res.status(201).json({
      ok: true,
      user: ownerUser,
      role: 'OWNER',
    });
  });

  /**
   * Owner Login (/admin) — verifies scrypt password hash, sets HttpOnly SameSite=Lax cookie.
   */
  router.post('/owner/login', (req, res) => {
    ensureAuthBootstrap(db);
    if (isOwnerSetupRequired(db)) {
      res.status(409).json({
        error: 'Chưa thiết lập Mật khẩu Chủ studio. Vui lòng tạo mật khẩu lần đầu.',
        owner_setup_required: true,
      });
      return;
    }

    const parsed = ownerLoginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thiếu mật khẩu.' });
      return;
    }

    const studio = db
      .prepare('SELECT owner_password_hash FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as { owner_password_hash: string | null } | undefined;

    if (!verifySecretValue(parsed.data.password, studio?.owner_password_hash)) {
      res.status(401).json({ error: 'Mật khẩu Chủ studio không chính xác.' });
      return;
    }

    const ownerUser = getOwnerUserProfile(db);
    const token = signSessionToken(db, ownerUser);
    setSessionCookie(req, res, OWNER_COOKIE_NAME, token, 24 * 60 * 60);

    res.json({
      ok: true,
      user: ownerUser,
      role: 'OWNER',
    });
  });

  /**
   * Owner Logout (/admin).
   */
  router.post('/owner/logout', (req, res) => {
    clearSessionCookie(req, res, OWNER_COOKIE_NAME);
    res.json({ ok: true });
  });

  /**
   * Change Owner Password (OWNER only).
   */
  router.post('/owner/change-password', requireOwner(db), (req, res) => {
    const parsed = changeOwnerPasswordSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Mật khẩu không hợp lệ.',
      });
      return;
    }

    const studio = db
      .prepare('SELECT owner_password_hash FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as { owner_password_hash: string | null } | undefined;

    if (!verifySecretValue(parsed.data.current_password, studio?.owner_password_hash)) {
      res.status(401).json({ error: 'Mật khẩu Chủ hiện tại không chính xác.' });
      return;
    }

    const newHash = hashSecretValue(parsed.data.new_password);
    db.prepare(
      `UPDATE studios SET owner_password_hash = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
    ).run(newHash, DEFAULT_STUDIO_ID);

    const authUser = (req as AuthenticatedRequest).auth ?? getOwnerUserProfile(db);
    const refreshedToken = signSessionToken(db, authUser);
    setSessionCookie(req, res, OWNER_COOKIE_NAME, refreshedToken, 24 * 60 * 60);

    res.json({ ok: true });
  });

  /**
   * Staff Login (/staff) — logs in via individual staff PIN or studio counter PIN.
   * Clears any stale owner cookie on that browser so a staff-operated device cannot open /admin.
   */
  router.post('/staff/login', (req, res) => {
    ensureAuthBootstrap(db);
    const parsed = staffLoginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Mã PIN nhân viên phải gồm 4–8 chữ số.',
      });
      return;
    }

    const match = findStaffByPin(db, parsed.data.pin);
    if (match.matched === 'staff_locked') {
      res.status(403).json({
        error: `Tài khoản nhân viên "${match.user.name}" đang bị khóa. Vui lòng liên hệ Chủ studio.`,
      });
      return;
    }

    if (match.matched === 'none') {
      res.status(401).json({ error: 'Mã PIN nhân viên không chính xác.' });
      return;
    }

    const staffUser: AuthUser =
      match.matched === 'staff_active'
        ? {
            id: match.user.id,
            name: match.user.name,
            role: 'STAFF',
            email: match.user.email,
          }
        : {
            id: 'staff_counter',
            name: parsed.data.shift_name?.trim() || 'Nhân viên quầy',
            role: 'STAFF',
            email: null,
          };

    let activeShiftSummary = null;
    if (parsed.data.open_shift || parsed.data.opening_cash !== undefined) {
      const shiftRes = openOrResumeShift(db, {
        staffId: match.matched === 'staff_active' ? match.user.id : null,
        staffName: staffUser.name,
        openingCash: 0,
        shiftLabel: parsed.data.shift_label,
      });
      if (!shiftRes.ok) {
        res.status(shiftRes.statusCode).json({ error: shiftRes.error });
        return;
      }
      activeShiftSummary = toStaffShiftSummary(db, shiftRes.shift);
      realtimeHub.emitAdmin('shift:updated', { shift_id: shiftRes.shift.id, action: shiftRes.resumed ? 'resumed' : 'opened' });
    }

    const token = signSessionToken(db, staffUser);
    clearSessionCookie(req, res, OWNER_COOKIE_NAME);
    setSessionCookie(req, res, STAFF_COOKIE_NAME, token, 14 * 60 * 60);

    res.json({
      ok: true,
      user: staffUser,
      role: 'STAFF',
      shift: activeShiftSummary,
    });
  });

  /**
   * Staff Logout / Lock Shift ("Khóa ca" on /staff).
   * Always clears staff cookie; also clears owner cookie if requested (default true) so "Khóa ca"
   * unconditionally locks the counter device back to the PIN screen.
   */
  router.post('/staff/logout', (req, res) => {
    clearSessionCookie(req, res, STAFF_COOKIE_NAME);
    if (req.body?.preserve_owner !== true) {
      clearSessionCookie(req, res, OWNER_COOKIE_NAME);
    }
    res.json({ ok: true });
  });

  return router;
}
