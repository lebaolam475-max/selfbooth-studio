import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NODE_ENV = 'test';
import { createDatabase } from '../db/connection.js';
import { ensureOperationalDefaults } from '../db/seed.js';
import { createApp } from '../app.js';

function extractCookie(res: Response, name: string): string | null {
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie') ?? ''];
  for (const raw of setCookies) {
    if (!raw) continue;
    const m = raw.match(new RegExp(`^${name}=([^;]+)`));
    if (m && m[1]) {
      return `${name}=${m[1]}`;
    }
  }
  return null;
}

async function startFreshServer() {
  const db = createDatabase(':memory:');
  ensureOperationalDefaults(db, { force: true });
  const app = createApp(db);
  const server = http.createServer(app);
  const baseUrl = await new Promise<string>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });

  return {
    db,
    baseUrl,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

test('RBAC: Owner setup (scrypt hash), login, password change, Staff PIN CRUD/lock, VietQR approved_by & strict 401/403 enforcement', async () => {
  const prevOwnerEnv = process.env.OWNER_PASSWORD;
  delete process.env.OWNER_PASSWORD;

  const srv = await startFreshServer();
  try {
    // 1. Unauthenticated requests to Owner & Staff APIs MUST return 401
    const unauthChecks = [
      `${srv.baseUrl}/api/revenue/summary`,
      `${srv.baseUrl}/api/orders`,
      `${srv.baseUrl}/api/studio`,
      `${srv.baseUrl}/api/rooms`,
      `${srv.baseUrl}/api/print-jobs`,
      `${srv.baseUrl}/api/staff/overview`,
      `${srv.baseUrl}/api/booth/room_1/camera-logs`,
      `${srv.baseUrl}/api/kiosk/recoverable-sessions`,
    ];
    for (const url of unauthChecks) {
      const r = await fetch(url);
      assert.equal(r.status, 401, `Expected 401 unauthenticated for ${url}, got ${r.status}`);
    }

    // 2. Public auth status reports first-time setup required (zero secrets leaked)
    const status0 = await fetch(`${srv.baseUrl}/api/auth/status`).then((r) => r.json());
    assert.equal(status0.owner_setup_required, true);
    assert.equal(status0.staff_pin, undefined);

    // 3. First-time Owner password setup -> hashes with scrypt (NOT plain text) & sets HttpOnly SameSite=Lax cookie
    const setupRes = await fetch(`${srv.baseUrl}/api/auth/owner/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'OwnerSecret#2026', staff_pin: '123456' }),
    });
    assert.equal(setupRes.status, 201);
    const setCookieHeader = setupRes.headers.get('set-cookie') ?? '';
    assert.ok(setCookieHeader.includes('HttpOnly'), 'Owner session cookie must be HttpOnly');
    assert.ok(setCookieHeader.includes('SameSite=Lax'), 'Owner session cookie must be SameSite=Lax');

    const ownerCookie = extractCookie(setupRes, 'sb_owner_session');
    assert.ok(ownerCookie, 'Must receive sb_owner_session cookie');

    // Verify stored hash in SQLite is scrypt and never plain text
    const studioRow = srv.db
      .prepare('SELECT owner_password_hash FROM studios WHERE id = ?')
      .get('studio_main') as { owner_password_hash: string };
    assert.ok(studioRow.owner_password_hash.startsWith('scrypt:'));
    assert.ok(!studioRow.owner_password_hash.includes('OwnerSecret#2026'));

    // Second setup attempt must be rejected (409)
    const setupAgain = await fetch(`${srv.baseUrl}/api/auth/owner/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'HijackPassword' }),
    });
    assert.equal(setupAgain.status, 409);

    // 4. Owner changes Owner password -> old password fails (401), new password succeeds (200)
    const chPass = await fetch(`${srv.baseUrl}/api/auth/owner/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        current_password: 'OwnerSecret#2026',
        new_password: 'NewOwnerPass#99',
      }),
    });
    assert.equal(chPass.status, 200);

    const oldLogin = await fetch(`${srv.baseUrl}/api/auth/owner/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'OwnerSecret#2026' }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await fetch(`${srv.baseUrl}/api/auth/owner/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'NewOwnerPass#99' }),
    });
    assert.equal(newLogin.status, 200);
    const freshOwnerCookie = extractCookie(newLogin, 'sb_owner_session')!;
    assert.ok(freshOwnerCookie);

    // 5. Owner creates a dedicated Staff account with individual PIN (hashed via scrypt)
    const createStaffRes = await fetch(`${srv.baseUrl}/api/studio/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: freshOwnerCookie },
      body: JSON.stringify({ name: 'Lan Hương', pin: '558899', role: 'staff' }),
    });
    assert.equal(createStaffRes.status, 201);
    const createdStaff = (await createStaffRes.json()).user;
    assert.equal(createdStaff.name, 'Lan Hương');
    assert.equal(createdStaff.has_pin, true);
    assert.equal(createdStaff.pin_hash, undefined);

    // 6. Staff logs in with personal PIN -> sets HttpOnly SameSite=Lax sb_staff_session cookie
    const staffLoginRes = await fetch(`${srv.baseUrl}/api/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '558899' }),
    });
    assert.equal(staffLoginRes.status, 200);
    const staffLoginBody = await staffLoginRes.json();
    assert.equal(staffLoginBody.role, 'STAFF');
    assert.equal(staffLoginBody.user.name, 'Lan Hương');
    const staffCookie = extractCookie(staffLoginRes, 'sb_staff_session')!;
    assert.ok(staffCookie);

    // 7. Staff overview returns rooms, waiting_orders, pending_qr_orders, active packages — ZERO revenue stats!
    const staffOv = await fetch(`${srv.baseUrl}/api/staff/overview`, {
      headers: { Cookie: staffCookie },
    }).then((r) => r.json());
    assert.equal(staffOv.rooms.length, 2);
    assert.ok(staffOv.packages.length >= 4);
    assert.equal(staffOv.stats, undefined);
    assert.equal(staffOv.total_revenue, undefined);
    assert.equal(staffOv.studio.staff_pin, undefined);

    // 8. Staff creates CASH order with optional blank name/phone -> immediate 6-digit UNUSED PIN, no revenue stats
    const staffCashRes = await fetch(`${srv.baseUrl}/api/staff/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({
        package_id: 'pkg_basic',
        people_count: 3,
        payment_method: 'CASH',
      }),
    });
    assert.equal(staffCashRes.status, 201);
    const staffCash = await staffCashRes.json();
    assert.equal(staffCash.stats, undefined);
    assert.match(staffCash.order.pin_code, /^\d{6}$/);
    assert.equal(staffCash.order.pin_status, 'UNUSED');
    assert.equal(staffCash.order.customer_name, 'Khách vãng lai');
    assert.equal(staffCash.order.final_amount, 130000); // 100k + 1 extra person (30k)

    // Staff can reprint receipt while PIN is UNUSED
    const receiptOk = await fetch(
      `${srv.baseUrl}/api/staff/orders/${staffCash.order.id}/receipt`,
      { headers: { Cookie: staffCookie } }
    );
    assert.equal(receiptOk.status, 200);

    // Kiosk burns the PIN (no login needed for Kiosk) -> Staff can NO LONGER reprint used receipt (403)
    const burnRes = await fetch(`${srv.baseUrl}/api/kiosk/start-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: staffCash.order.pin_code, room_id: 'room_1' }),
    });
    assert.equal(burnRes.status, 200);
    const burnData = await burnRes.json();

    const receiptUsed = await fetch(
      `${srv.baseUrl}/api/staff/orders/${staffCash.order.id}/receipt`,
      { headers: { Cookie: staffCookie } }
    );
    assert.equal(receiptUsed.status, 403);

    // Customer Mobile QR session (/m/s/:sessionToken) STILL works without ANY auth cookie!
    const mobileRes = await fetch(
      `${srv.baseUrl}/api/mobile/session/${burnData.session_token}`
    );
    assert.equal(mobileRes.status, 200);

    // 9. Staff creates VietQR order (locked, no PIN) -> approves atomically -> approved_by = 'Lan Hương'
    const staffQrCreate = await fetch(`${srv.baseUrl}/api/staff/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({
        customer_name: 'Khách QR Quầy',
        package_id: 'pkg_couple',
        people_count: 2,
        payment_method: 'VIETQR',
      }),
    });
    assert.equal(staffQrCreate.status, 201);
    const qrCreated = await staffQrCreate.json();
    assert.equal(qrCreated.order.payment_status, 'PENDING_PAYMENT');
    assert.equal(qrCreated.order.pin_code, null);
    assert.ok(qrCreated.vietqr.transfer_content.startsWith('SB'));

    const staffQrApprove = await fetch(
      `${srv.baseUrl}/api/staff/orders/${qrCreated.order.id}/approve-payment`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
        body: JSON.stringify({ payment_reference: 'MB-TEST-123' }),
      }
    );
    assert.equal(staffQrApprove.status, 200);
    const qrApproved = await staffQrApprove.json();
    assert.equal(qrApproved.stats, undefined);
    assert.equal(qrApproved.order.payment_status, 'PAID');
    assert.match(qrApproved.order.pin_code, /^\d{6}$/);
    assert.equal(qrApproved.order.approved_by, 'Lan Hương');

    // Staff CANNOT cancel an already PAID order (409)
    const cancelPaidTry = await fetch(
      `${srv.baseUrl}/api/staff/orders/${qrCreated.order.id}/cancel-qr`,
      { method: 'POST', headers: { Cookie: staffCookie } }
    );
    assert.equal(cancelPaidTry.status, 409);

    // Staff CAN cancel an unpaid PENDING_PAYMENT QR order
    const qrToCancel = (
      await fetch(`${srv.baseUrl}/api/staff/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
        body: JSON.stringify({
          package_id: 'pkg_basic',
          people_count: 2,
          payment_method: 'VIETQR',
        }),
      }).then((r) => r.json())
    ).order;
    const cancelOk = await fetch(
      `${srv.baseUrl}/api/staff/orders/${qrToCancel.id}/cancel-qr`,
      { method: 'POST', headers: { Cookie: staffCookie } }
    );
    assert.equal(cancelOk.status, 200);

    // 10. STRICT SERVER-SIDE 403 BLOCKS: STAFF cannot access ANY Owner API!
    const staffForbiddenChecks: Array<{ method: string; url: string; body?: unknown }> = [
      { method: 'GET', url: `${srv.baseUrl}/api/revenue/summary` },
      { method: 'GET', url: `${srv.baseUrl}/api/revenue/export-csv` },
      { method: 'GET', url: `${srv.baseUrl}/api/orders` },
      { method: 'GET', url: `${srv.baseUrl}/api/orders/trash` },
      { method: 'POST', url: `${srv.baseUrl}/api/orders/${qrCreated.order.id}/soft-delete`, body: {} },
      { method: 'POST', url: `${srv.baseUrl}/api/orders/${qrCreated.order.id}/archive` },
      { method: 'POST', url: `${srv.baseUrl}/api/orders/${qrCreated.order.id}/cancel-pin` },
      { method: 'POST', url: `${srv.baseUrl}/api/orders/${staffCash.order.id}/recover-session` },
      { method: 'DELETE', url: `${srv.baseUrl}/api/orders/${qrCreated.order.id}/permanent`, body: { confirm: true } },
      { method: 'GET', url: `${srv.baseUrl}/api/print-jobs` },
      { method: 'GET', url: `${srv.baseUrl}/api/studio` },
      { method: 'PATCH', url: `${srv.baseUrl}/api/studio`, body: { name: 'Hacked' } },
      { method: 'POST', url: `${srv.baseUrl}/api/studio/reset-orders`, body: { confirm_text: 'XOA' } },
      { method: 'GET', url: `${srv.baseUrl}/api/rooms` },
      { method: 'PATCH', url: `${srv.baseUrl}/api/rooms/room_1`, body: { name: 'Hacked' } },
      { method: 'GET', url: `${srv.baseUrl}/api/packages` },
      { method: 'GET', url: `${srv.baseUrl}/api/vouchers` },
      { method: 'GET', url: `${srv.baseUrl}/api/frames` },
      { method: 'GET', url: `${srv.baseUrl}/api/presets` },
      { method: 'GET', url: `${srv.baseUrl}/api/admin/luts` },
      { method: 'DELETE', url: `${srv.baseUrl}/api/admin/luts/lut_warm_film` },
      { method: 'POST', url: `${srv.baseUrl}/api/admin/luts/sample-image` },
      { method: 'GET', url: `${srv.baseUrl}/api/booth/room_1/camera-logs` },
      { method: 'POST', url: `${srv.baseUrl}/api/booth/room_1/reconnect-camera` },
      { method: 'GET', url: `${srv.baseUrl}/api/kiosk/recoverable-sessions` },
    ];

    for (const check of staffForbiddenChecks) {
      const r = await fetch(check.url, {
        method: check.method,
        headers: {
          Cookie: staffCookie,
          ...(check.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: check.body ? JSON.stringify(check.body) : undefined,
      });
      assert.equal(
        r.status,
        403,
        `Expected 403 Forbidden for STAFF on ${check.method} ${check.url}, got ${r.status}`
      );
    }

    // 11. Owner audits VietQR approval history -> sees Lan Hương approved qrCreated!
    const auditRes = await fetch(`${srv.baseUrl}/api/studio/vietqr-approvals`, {
      headers: { Cookie: freshOwnerCookie },
    }).then((r) => r.json());
    assert.ok(
      auditRes.approvals.some(
        (a: { id: string; approved_by: string }) =>
          a.id === qrCreated.order.id && a.approved_by === 'Lan Hương'
      ),
      'VietQR approval audit log must record exact staff name in approved_by'
    );

    // 12. Owner locks staff account -> existing staff session cookie is revoked immediately (401) & re-login blocked (403)
    const lockRes = await fetch(`${srv.baseUrl}/api/studio/staff/${createdStaff.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: freshOwnerCookie },
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(lockRes.status, 200);

    const revokedOverview = await fetch(`${srv.baseUrl}/api/staff/overview`, {
      headers: { Cookie: staffCookie },
    });
    assert.equal(revokedOverview.status, 401);

    const lockedLogin = await fetch(`${srv.baseUrl}/api/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '558899' }),
    });
    assert.equal(lockedLogin.status, 403);

    // 13. Kiosk Staff Override can still access camera-logs & recoverable-sessions with X-Kiosk-Staff-Pin
    const kioskLogs = await fetch(`${srv.baseUrl}/api/booth/room_1/camera-logs`, {
      headers: { 'X-Kiosk-Staff-Pin': '123456' },
    });
    assert.equal(kioskLogs.status, 200);

    const kioskRecoverable = await fetch(`${srv.baseUrl}/api/kiosk/recoverable-sessions`, {
      headers: { 'X-Kiosk-Staff-Pin': '123456' },
    });
    assert.equal(kioskRecoverable.status, 200);
  } finally {
    if (prevOwnerEnv === undefined) delete process.env.OWNER_PASSWORD;
    else process.env.OWNER_PASSWORD = prevOwnerEnv;
    await srv.close();
  }
});

test('RBAC: OWNER_PASSWORD in .env auto-initializes hashed owner password on startup', async () => {
  const prevOwnerEnv = process.env.OWNER_PASSWORD;
  process.env.OWNER_PASSWORD = 'EnvInitOwner2026!';
  const srv = await startFreshServer();
  try {
    const status = await fetch(`${srv.baseUrl}/api/auth/status`).then((r) => r.json());
    assert.equal(status.owner_setup_required, false);

    const loginRes = await fetch(`${srv.baseUrl}/api/auth/owner/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'EnvInitOwner2026!' }),
    });
    assert.equal(loginRes.status, 200);
  } finally {
    if (prevOwnerEnv === undefined) delete process.env.OWNER_PASSWORD;
    else process.env.OWNER_PASSWORD = prevOwnerEnv;
    await srv.close();
  }
});

test('Shifts & Counter Workflow: /m redirect, Open Shift, Blind Mode, Lock/Resume, CASH+VietQR attachment, Close Shift diff, Owner Shift Report + CSV & 403 RBAC', async () => {
  const prevOwnerEnv = process.env.OWNER_PASSWORD;
  process.env.OWNER_PASSWORD = 'ShiftOwner#2026';
  const srv = await startFreshServer();
  try {
    // 1. /m and /my serve Customer Phone Portal (no longer redirecting to /staff)
    const mRes = await fetch(`${srv.baseUrl}/m`, { redirect: 'manual' });
    assert.notEqual(mRes.headers.get('location'), '/staff');
    const myRes = await fetch(`${srv.baseUrl}/my`, { redirect: 'manual' });
    assert.notEqual(myRes.headers.get('location'), '/staff');

    // 2. Owner logs in & creates 2 staff members in staff_members table
    const ownerLogin = await fetch(`${srv.baseUrl}/api/auth/owner/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'ShiftOwner#2026' }),
    });
    assert.equal(ownerLogin.status, 200);
    const ownerCookie = extractCookie(ownerLogin, 'sb_owner_session')!;

    const stf1 = (
      await fetch(`${srv.baseUrl}/api/studio/staff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Minh Anh', pin: '112233', role: 'staff' }),
      }).then((r) => r.json())
    ).user;
    assert.ok(stf1.id.startsWith('stf_'));

    const stf2 = (
      await fetch(`${srv.baseUrl}/api/studio/staff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Quốc Bảo', pin: '445566', role: 'staff' }),
      }).then((r) => r.json())
    ).user;
    assert.ok(stf2.id.startsWith('stf_'));

    // 3. Minh Anh opens shift without opening_cash (defaults to 0)
    const openRes = await fetch(`${srv.baseUrl}/api/staff/shifts/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '112233', shift_label: 'Ca sáng' }),
    });
    assert.equal(openRes.status, 201);
    const openBody = await openRes.json();
    assert.equal(openBody.shift.staff_name, 'Minh Anh');
    assert.equal(openBody.shift.opening_cash, 0);
    assert.equal(openBody.shift.expected_cash, undefined, 'Blind mode must NOT leak expected_cash to /staff');
    const stf1Cookie = extractCookie(openRes, 'sb_staff_session')!;
    assert.ok(stf1Cookie);

    // 4. Another staff (Quốc Bảo) CANNOT open a second shift while Minh Anh's shift is OPEN (409)
    const openConflict = await fetch(`${srv.baseUrl}/api/staff/shifts/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '445566', opening_cash: 0 }),
    });
    assert.equal(openConflict.status, 409);

    // 5. Temporary lock -> /api/auth/status shows open_shift_hint (no revenue), Minh Anh re-enters PIN to resume
    const statusLocked = await fetch(`${srv.baseUrl}/api/auth/status`).then((r) => r.json());
    assert.equal(statusLocked.open_shift_hint.staff_name, 'Minh Anh');
    assert.equal(statusLocked.open_shift_hint.expected_cash, undefined);

    const resumeRes = await fetch(`${srv.baseUrl}/api/staff/shifts/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '112233' }),
    });
    assert.equal(resumeRes.status, 200);
    const resumeBody = await resumeRes.json();
    assert.equal(resumeBody.resumed, true);
    assert.equal(resumeBody.shift.id, openBody.shift.id);

    // 6. Minh Anh creates 1 CASH order (100k) and 1 VietQR order (approved, 150k)
    const cashOrd = (
      await fetch(`${srv.baseUrl}/api/staff/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: stf1Cookie },
        body: JSON.stringify({ package_id: 'pkg_basic', people_count: 2, payment_method: 'CASH' }),
      }).then((r) => r.json())
    ).order;
    assert.equal(cashOrd.shift_id, openBody.shift.id);
    assert.equal(cashOrd.staff_id, stf1.id);

    const qrOrd = (
      await fetch(`${srv.baseUrl}/api/staff/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: stf1Cookie },
        body: JSON.stringify({ package_id: 'pkg_couple', people_count: 2, payment_method: 'VIETQR' }),
      }).then((r) => r.json())
    ).order;
    const qrApproved = (
      await fetch(`${srv.baseUrl}/api/staff/orders/${qrOrd.id}/approve-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: stf1Cookie },
        body: JSON.stringify({ payment_reference: 'QR-SHIFT-1' }),
      }).then((r) => r.json())
    ).order;
    assert.equal(qrApproved.shift_id, openBody.shift.id);

    // 7. STAFF overview shows blind shift summary (total_orders = 2, opening_cash = 0, NO expected_cash/revenue)
    const ov = await fetch(`${srv.baseUrl}/api/staff/overview`, {
      headers: { Cookie: stf1Cookie },
    }).then((r) => r.json());
    assert.equal(ov.current_shift.total_orders, 2);
    assert.equal(ov.current_shift.opening_cash, 0);
    assert.equal(ov.current_shift.expected_cash, undefined);
    assert.equal(ov.current_shift.total_revenue, undefined);
    assert.equal(ov.shift_issued_orders.length, 2);

    // 8. STAFF is strictly blocked (403) from Owner shift reports & Telegram test
    const staffShiftReportTry = await fetch(`${srv.baseUrl}/api/revenue/shifts`, {
      headers: { Cookie: stf1Cookie },
    });
    assert.equal(staffShiftReportTry.status, 403);

    const staffTgTry = await fetch(`${srv.baseUrl}/api/studio/telegram/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stf1Cookie },
      body: JSON.stringify({}),
    });
    assert.equal(staffTgTry.status, 403);

    // 9. Minh Anh closes shift with actual_cash_counted = 90,000 (expected = 100k cash orders -> diff = -10,000)
    const closeRes = await fetch(`${srv.baseUrl}/api/staff/shifts/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stf1Cookie },
      body: JSON.stringify({ actual_cash_counted: 90000, handoff_note: 'Thiếu 10k tiền mặt' }),
    });
    assert.equal(closeRes.status, 200);
    const closeBody = await closeRes.json();
    assert.equal(closeBody.ok, true);
    assert.equal(closeBody.cash_diff, undefined, 'Blind close must NOT leak cash_diff to /staff');

    // 10. Owner views Shift Reports -> sees closed shift with exact math & UTF-8 BOM CSV
    const todayVn = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    const reportRes = await fetch(
      `${srv.baseUrl}/api/revenue/shifts?from=${todayVn}&to=${todayVn}&staff_id=${stf1.id}`,
      { headers: { Cookie: ownerCookie } }
    );
    assert.equal(reportRes.status, 200);
    const report = await reportRes.json();
    assert.equal(report.shifts.length, 1);
    const sh = report.shifts[0];
    assert.equal(sh.status, 'CLOSED');
    assert.equal(sh.opening_cash, 0);
    assert.equal(sh.cash_orders_revenue, 100000);
    assert.equal(sh.expected_cash, 100000);
    assert.equal(sh.expected_vietqr, qrApproved.final_amount);
    assert.equal(sh.actual_cash_counted, 90000);
    assert.equal(sh.cash_diff, -10000);
    assert.equal(sh.handoff_note, 'Thiếu 10k tiền mặt');

    const detailRes = await fetch(`${srv.baseUrl}/api/revenue/shifts/${sh.id}`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.orders.length, 2);

    const csvRes = await fetch(`${srv.baseUrl}/api/revenue/shifts/${sh.id}/export-csv`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(csvRes.status, 200);
    const csvBuf = Buffer.from(await csvRes.arrayBuffer());
    assert.equal(csvBuf[0], 0xef, 'Shift CSV must include UTF-8 BOM (0xEF)');
    assert.equal(csvBuf[1], 0xbb, 'Shift CSV must include UTF-8 BOM (0xBB)');
    assert.equal(csvBuf[2], 0xbf, 'Shift CSV must include UTF-8 BOM (0xBF)');
    const csvText = csvBuf.toString('utf-8');
    assert.ok(csvText.includes('Minh Anh'));
  } finally {
    if (prevOwnerEnv === undefined) delete process.env.OWNER_PASSWORD;
    else process.env.OWNER_PASSWORD = prevOwnerEnv;
    await srv.close();
  }
});

test('Customer Album Theme RBAC (Owner-only config/MP3) & Mobile Session Engagement (view/heart/XSS messages)', async () => {
  const prevOwnerEnv = process.env.OWNER_PASSWORD;
  delete process.env.OWNER_PASSWORD;

  const srv = await startFreshServer();
  try {
    // 1. Unauthenticated access to album config must return 401
    const unauthGet = await fetch(`${srv.baseUrl}/api/studio/album-config`);
    assert.equal(unauthGet.status, 401);
    const unauthPatch = await fetch(`${srv.baseUrl}/api/studio/album-config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ album_theme: 'christmas' }),
    });
    assert.equal(unauthPatch.status, 401);

    // 2. Setup Owner & Staff accounts
    const setupRes = await fetch(`${srv.baseUrl}/api/auth/owner/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'OwnerAlbum#2026', staff_pin: '123456' }),
    });
    assert.equal(setupRes.status, 201);
    const ownerCookie = extractCookie(setupRes, 'sb_owner_session');
    assert.ok(ownerCookie);

    const createStaffRes = await fetch(`${srv.baseUrl}/api/studio/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ name: 'Thu Ngân', pin: '654321', role: 'staff' }),
    });
    assert.equal(createStaffRes.status, 201);

    const staffLoginRes = await fetch(`${srv.baseUrl}/api/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '654321' }),
    });
    assert.equal(staffLoginRes.status, 200);
    const staffCookie = extractCookie(staffLoginRes, 'sb_staff_session');
    assert.ok(staffCookie);

    // 3. STAFF trying to access or edit album config must be rejected (401/403)
    const staffGet = await fetch(`${srv.baseUrl}/api/studio/album-config`, {
      headers: { Cookie: staffCookie },
    });
    assert.ok(staffGet.status === 401 || staffGet.status === 403);

    // 4. OWNER updates album config & uploads an .mp3 track
    const patchRes = await fetch(`${srv.baseUrl}/api/studio/album-config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        album_theme: 'valentine',
        album_title_template: 'Kỷ niệm {DD/MM} tại {studioName}',
        album_music_enabled: true,
        album_enable_slideshow: true,
        album_enable_interactions: true,
        album_enable_share: true,
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchData = await patchRes.json();
    assert.equal(patchData.config.album_theme, 'valentine');
    assert.equal(patchData.config.album_title_template, 'Kỷ niệm {DD/MM} tại {studioName}');

    const mp3Form = new FormData();
    mp3Form.append('title', 'Ngày Xuân Vui Vẻ');
    mp3Form.append('artist', 'Selfbooth Band');
    mp3Form.append(
      'file',
      new Blob([new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00])], { type: 'audio/mpeg' }),
      'festive.mp3'
    );
    const uploadTrackRes = await fetch(`${srv.baseUrl}/api/studio/album-tracks`, {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: mp3Form,
    });
    assert.equal(uploadTrackRes.status, 201);
    const trackData = await uploadTrackRes.json();
    assert.equal(trackData.track.title, 'Ngày Xuân Vui Vẻ');
    assert.equal(trackData.config.default_track.id, trackData.track.id);

    // 5. Create a paid order & test mobile session payload + view/heart/message XSS sanitization
    const pkgsRes = await fetch(`${srv.baseUrl}/api/packages`, {
      headers: { Cookie: ownerCookie },
    });
    const pkgsData = await pkgsRes.json();
    const pkgId = pkgsData.packages[0].id;

    const posRes = await fetch(`${srv.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        customer_name: 'Lan Anh',
        customer_phone: '0901234567',
        package_id: pkgId,
        people_count: 2,
        payment_method: 'CASH',
      }),
    });
    assert.equal(posRes.status, 201);
    const { order } = await posRes.json();
    const token = order.session_token;

    const sessRes = await fetch(`${srv.baseUrl}/api/mobile/session/${token}`);
    assert.equal(sessRes.status, 200);
    const sess = await sessRes.json();
    assert.equal(sess.album_theme.album_theme, 'valentine');
    assert.equal(sess.album_theme.default_track.title, 'Ngày Xuân Vui Vẻ');
    assert.equal(sess.album_engagement.view_count, 0);

    // Increment view
    const viewRes = await fetch(`${srv.baseUrl}/api/mobile/session/${token}/view`, {
      method: 'POST',
    });
    assert.equal(viewRes.status, 200);
    assert.equal((await viewRes.json()).view_count, 1);

    // Toggle heart add & remove
    const heartAdd = await fetch(`${srv.baseUrl}/api/mobile/session/${token}/heart`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add' }),
    });
    assert.equal(heartAdd.status, 200);
    assert.equal((await heartAdd.json()).heart_count, 1);

    // Post message with XSS tags -> must be stripped & max 200 chars
    const msgRes = await fetch(`${srv.baseUrl}/api/mobile/session/${token}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        author_name: '<b>Minh</b>',
        content: '<script>alert(1)</script>Chụp xinh quá studio ơi! ' + 'a'.repeat(250),
      }),
    });
    assert.equal(msgRes.status, 201);
    const msgData = await msgRes.json();
    assert.equal(msgData.message.author_name, 'Minh');
    assert.ok(!msgData.message.content.includes('<script>'));
    assert.ok(msgData.message.content.length <= 200);
    assert.equal(msgData.engagement.message_count, 1);

    // Cleanup uploaded track
    const delTrack = await fetch(
      `${srv.baseUrl}/api/studio/album-tracks/${trackData.track.id}`,
      { method: 'DELETE', headers: { Cookie: ownerCookie } }
    );
    assert.equal(delTrack.status, 200);
    assert.equal((await delTrack.json()).tracks.length, 0);
  } finally {
    if (prevOwnerEnv === undefined) delete process.env.OWNER_PASSWORD;
    else process.env.OWNER_PASSWORD = prevOwnerEnv;
    await srv.close();
  }
});
