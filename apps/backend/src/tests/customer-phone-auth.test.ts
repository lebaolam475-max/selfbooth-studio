import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NODE_ENV = 'test';
import { createDatabase } from '../db/connection.js';
import { ensureOperationalDefaults } from '../db/seed.js';
import { createApp } from '../app.js';
import { signSessionToken } from '../services/auth.service.js';
import { formatVnPhone, normalizeVnPhone } from '../services/customer-auth.service.js';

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

  const ownerToken = signSessionToken(db, {
    id: 'usr_owner',
    name: 'Chủ Studio Test',
    role: 'OWNER',
    email: 'chu.studio@gmail.com',
  });
  const ownerCookie = `sb_owner_session=${encodeURIComponent(ownerToken)}`;

  return {
    db,
    baseUrl,
    ownerCookie,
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

test('VN Phone normalization handles spaces, +84, 84 and rejects invalid numbers', () => {
  assert.equal(normalizeVnPhone('0987 654 321'), '0987654321');
  assert.equal(normalizeVnPhone('+84 987.654-321'), '0987654321');
  assert.equal(normalizeVnPhone('84987654321'), '0987654321');
  assert.equal(formatVnPhone('0987654321'), '0987 654 321');
  assert.equal(normalizeVnPhone('098765432'), null);
  assert.equal(normalizeVnPhone('1234567890'), null);
  assert.equal(normalizeVnPhone('---'), null);
});

test('Customer Phone Login (Case 1 QR bind, Case 2a login-order, Case 2b self-booking, 5-day expiry, multi-order & upgrade)', async () => {
  const srv = await startFreshServer();
  try {
    // 1. Counter creates a CASH paid order with blank phone ('---') -> expires_at = paid_at + 5 days
    const packages = (
      await fetch(`${srv.baseUrl}/api/customer/bootstrap`).then((r) => r.json())
    ).packages;
    assert.ok(packages.length >= 2);
    const pkgBasic = packages[0];
    const pkgHigher = packages[packages.length - 1];

    const posRes = await fetch(`${srv.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: srv.ownerCookie },
      body: JSON.stringify({
        customer_name: 'Khách vãng lai',
        customer_phone: '',
        package_id: pkgBasic.id,
        people_count: 2,
        payment_method: 'CASH',
      }),
    });
    assert.equal(posRes.status, 201);
    const posData = await posRes.json();
    const ord1 = posData.order;
    assert.equal(ord1.payment_status, 'PAID');
    assert.ok(ord1.expires_at, 'Paid order must have expires_at set');
    const diffDays = (Date.parse(ord1.expires_at) - Date.parse(ord1.paid_at)) / 86400000;
    assert.ok(diffDays >= 4.99 && diffDays <= 5.01, `Expected 5-day expiry, got ${diffDays}`);

    // 2. Case 1: Customer scans QR /m/s/:sessionToken before phone login -> needs_phone_login = true
    const sessBefore = await fetch(
      `${srv.baseUrl}/api/mobile/session/${ord1.session_token}`
    ).then((r) => r.json());
    assert.equal(sessBefore.needs_phone_login, true);
    assert.equal(sessBefore.album.expiry_days, 5);
    assert.equal(sessBefore.album.days_remaining, 5);
    assert.ok(sessBefore.queue);
    assert.ok(Array.isArray(sessBefore.rooms) && sessBefore.rooms.length >= 2);

    // Invalid phone rejected with 400
    const badBind = await fetch(
      `${srv.baseUrl}/api/mobile/session/${ord1.session_token}/bind-phone`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '09876' }),
      }
    );
    assert.equal(badBind.status, 400);

    // Valid +84 phone -> binds to order, creates customers row, issues 5-day cookie & token
    const bindRes = await fetch(
      `${srv.baseUrl}/api/mobile/session/${ord1.session_token}/bind-phone`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+84 987 654 321' }),
      }
    );
    assert.equal(bindRes.status, 200);
    const cusCookie = extractCookie(bindRes, 'sb_customer_session');
    assert.ok(cusCookie, 'Must set sb_customer_session cookie');
    const bindData = await bindRes.json();
    assert.equal(bindData.customer.phone, '0987654321');
    assert.equal(bindData.customer.formatted_phone, '0987 654 321');
    assert.equal(bindData.session.needs_phone_login, false);
    assert.equal(bindData.session.order.customer_phone, '0987654321');

    // Stranger trying to bind a DIFFERENT phone to ord1 is blocked (403)
    const hijackRes = await fetch(
      `${srv.baseUrl}/api/mobile/session/${ord1.session_token}/bind-phone`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '0911222333' }),
      }
    );
    assert.equal(hijackRes.status, 403);

    // 3. Case 2a: Login via /api/customer/auth/login-order with Phone + PIN or Order Code
    const wrongPhoneLogin = await fetch(`${srv.baseUrl}/api/customer/auth/login-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '0911222333', code: ord1.pin_code }),
    });
    assert.equal(wrongPhoneLogin.status, 403);

    const goodLogin = await fetch(`${srv.baseUrl}/api/customer/auth/login-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '0987 654 321', code: ord1.order_code }),
    });
    assert.equal(goodLogin.status, 200);
    const loginData = await goodLogin.json();
    assert.equal(loginData.detail.order.id, ord1.id);
    assert.equal(loginData.orders.length, 1);

    // 4. Case 2b: Same phone creates a 2nd self-booking order (VietQR) -> multi-order switcher shows 2 orders
    const selfBookRes = await fetch(`${srv.baseUrl}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_phone: '+84987654321',
        package_id: pkgBasic.id,
        people_count: 2,
        payment_method: 'VIETQR',
      }),
    });
    assert.equal(selfBookRes.status, 201);
    const selfBookData = await selfBookRes.json();
    assert.equal(selfBookData.order.payment_status, 'PENDING_PAYMENT');
    assert.ok(selfBookData.vietqr.transfer_content.startsWith('SB'));
    assert.equal(selfBookData.orders.length, 2);

    // GET /api/customer/auth/me with cookie returns both active orders within 5 days
    const meData = await fetch(`${srv.baseUrl}/api/customer/auth/me`, {
      headers: { Cookie: cusCookie },
    }).then((r) => r.json());
    assert.equal(meData.authenticated, true);
    assert.equal(meData.customer.phone, '0987654321');
    assert.equal(meData.orders.length, 2);

    // 5. Upgrade package via VietQR on paid order creates add-on VietQR order when price > current
    if (pkgHigher.base_price > pkgBasic.base_price) {
      const upgRes = await fetch(`${srv.baseUrl}/api/customer/orders/${ord1.id}/upgrade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cusCookie },
        body: JSON.stringify({
          package_id: pkgHigher.id,
          people_count: 2,
        }),
      });
      assert.equal(upgRes.status, 201);
      const upgData = await upgRes.json();
      assert.equal(upgData.mode, 'created_addon');
      assert.equal(upgData.diff_amount, pkgHigher.base_price - pkgBasic.base_price);
      assert.ok(upgData.detail.vietqr.transfer_content.startsWith('SB'));
    }

    // 6. Expired order (> 5 days) is rejected on login-order (410) and marked mobile_expired
    const expiredIso = new Date(Date.now() - 60 * 1000).toISOString();
    srv.db.prepare('UPDATE orders SET expires_at = ? WHERE id = ?').run(expiredIso, ord1.id);

    const expLogin = await fetch(`${srv.baseUrl}/api/customer/auth/login-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '0987654321', code: ord1.pin_code }),
    });
    assert.equal(expLogin.status, 410);

    const expSess = await fetch(`${srv.baseUrl}/api/mobile/session/${ord1.session_token}`, {
      headers: { Cookie: cusCookie },
    }).then((r) => r.json());
    assert.equal(expSess.mobile_expired, true);
    assert.equal(expSess.album.is_expired, true);
  } finally {
    await srv.close();
  }
});
