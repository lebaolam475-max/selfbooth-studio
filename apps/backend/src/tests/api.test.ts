import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import sharp from 'sharp';
import { PNG } from 'pngjs';

sharp.cache(false);

process.env.NODE_ENV = 'test';
import { createDatabase, FRAMES_UPLOAD_DIR, LUTS_UPLOAD_DIR, STORAGE_ORDERS_DIR } from '../db/connection.js';
import { ensureDefaultColorPresets, ensureOperationalDefaults, seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';
import { renderNonDestructivePrint } from '../services/render-engine.service.js';
import { signSessionToken } from '../services/auth.service.js';
import {
  createSampleFramePng,
  detectTransparentSlots,
  suggestPaperFormat,
} from '../services/frame-detector.service.js';
import { BUILT_IN_LUT_PRESETS, buildCubeFileText } from '../services/lut.service.js';
import { getServerHost, isAllowedCorsOrigin, resolvePublicBaseUrl } from '../services/network.service.js';

// Map test server baseUrls to their OWNER session cookie so existing regression tests run authenticated as OWNER
const testOwnerCookies = new Map<string, string>();
const rawFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  for (const [base, cookie] of testOwnerCookies.entries()) {
    if (urlStr.startsWith(base)) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (!headers.has('cookie') && !headers.has('authorization')) {
        headers.set('cookie', cookie);
      }
      return rawFetch(input, { ...init, headers });
    }
  }
  return rawFetch(input, init);
}) as typeof fetch;

function registerOwnerCookieForServer(db: ReturnType<typeof createDatabase>, baseUrl: string): void {
  const token = signSessionToken(db, {
    id: 'usr_owner',
    name: 'Chủ Studio Test',
    role: 'OWNER',
    email: 'chu.studio@gmail.com',
  });
  testOwnerCookies.set(baseUrl, `sb_owner_session=${encodeURIComponent(token)}`);
}

function startTestServer() {
  const db = createDatabase(':memory:');
  seedDatabase(db, { force: true });
  const app = createApp(db);
  const server = http.createServer(app);
  return new Promise<{ baseUrl: string; db: ReturnType<typeof createDatabase>; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const baseUrl = `http://127.0.0.1:${port}`;
      registerOwnerCookieForServer(db, baseUrl);
      resolve({
        baseUrl,
        db,
        close: () =>
          new Promise<void>((res) => {
            testOwnerCookies.delete(baseUrl);
            server.closeAllConnections();
            server.close(() => {
              db.close();
              res();
            });
          }),
      });
    });
  });
}

test('PNG Alpha-Channel Detector finds exact transparent cutouts in reading order', () => {
  const pngBuf = createSampleFramePng({
    width: 600,
    height: 900,
    bgRgb: [255, 228, 236],
    accentRgb: [255, 224, 102],
    cutouts: [
      { x: 40, y: 50, width: 240, height: 320 },
      { x: 320, y: 50, width: 240, height: 320 },
      { x: 40, y: 410, width: 240, height: 320 },
      { x: 320, y: 410, width: 240, height: 320 },
    ],
  });

  const detected = detectTransparentSlots(pngBuf);
  assert.equal(detected.width_px, 600);
  assert.equal(detected.height_px, 900);
  assert.equal(detected.suggested_format, '4x6');
  assert.equal(detected.slots.length, 4);

  // Check accuracy within ±4px (due to downsampling tolerance)
  assert.ok(Math.abs(detected.slots[0].x - 40) <= 4);
  assert.ok(Math.abs(detected.slots[0].y - 50) <= 4);
  assert.ok(Math.abs(detected.slots[0].width - 240) <= 4);
  assert.ok(Math.abs(detected.slots[1].x - 320) <= 4);
  assert.ok(Math.abs(detected.slots[3].y - 410) <= 4);
});

test('PNG Alpha-Channel Detector uses alpha < 30, filters noise < 2%, sorts reading order and detects paper formats', () => {
  const png = new PNG({ width: 300, height: 450 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 255;
    png.data[i + 1] = 220;
    png.data[i + 2] = 230;
    png.data[i + 3] = 255;
  }
  const fillRectAlpha = (x: number, y: number, w: number, h: number, alpha: number) => {
    for (let py = y; py < y + h; py++) {
      for (let px = x; px < x + w; px++) {
        const idx = (py * 300 + px) * 4;
        png.data[idx + 3] = alpha;
      }
    }
  };

  // Valid transparent slots (alpha < 30): top-right (alpha=20) and bottom-left (alpha=0)
  fillRectAlpha(160, 40, 100, 120, 20);
  fillRectAlpha(40, 230, 100, 140, 0);
  // Semi-opaque region (alpha=60) must NOT count as transparent
  fillRectAlpha(40, 40, 90, 120, 60);
  // Tiny transparent specks (< 2% of 300x450 = 2700px) must be ignored
  fillRectAlpha(10, 420, 20, 20, 0);
  fillRectAlpha(270, 10, 20, 20, 0);

  const detected = detectTransparentSlots(PNG.sync.write(png));
  assert.equal(detected.suggested_format, '4x6');
  assert.equal(detected.slots.length, 2);
  // Reading order: top-right (y~40) before bottom-left (y~230)
  assert.ok(detected.slots[0].y < 80);
  assert.ok(detected.slots[0].x > 140);
  assert.ok(detected.slots[1].y > 200);
  assert.ok(detected.slots[1].x < 80);

  // Auto-detect paper formats by aspect ratio
  assert.equal(suggestPaperFormat(300, 900), '2x6'); // 1:3
  assert.equal(suggestPaperFormat(900, 300), '2x6');
  assert.equal(suggestPaperFormat(600, 900), '4x6'); // 2:3
  assert.equal(suggestPaperFormat(900, 600), '4x6'); // 3:2
  assert.equal(suggestPaperFormat(700, 990), 'a4_sheet'); // ~1:1.41
  assert.equal(suggestPaperFormat(990, 700), 'a4_sheet');

  // Fully opaque PNG (forgot transparent background) -> 0 slots
  const opaque = new PNG({ width: 300, height: 450 });
  for (let i = 0; i < opaque.data.length; i += 4) {
    opaque.data[i] = 255;
    opaque.data[i + 1] = 200;
    opaque.data[i + 2] = 220;
    opaque.data[i + 3] = 255;
  }
  assert.equal(detectTransparentSlots(PNG.sync.write(opaque)).slots.length, 0);
});

test('Frames Drop-Zone API: auto-naming, auto-format, Vietnamese errors, hard & soft delete', async () => {
  const srv = await startTestServer();
  const createdFilePaths: string[] = [];
  try {
    // 1. Upload PNG without name/format -> auto-name from filename, auto-format, active immediately
    const png4x6 = createSampleFramePng({
      width: 600,
      height: 900,
      bgRgb: [255, 228, 236],
      accentRgb: [255, 224, 102],
      cutouts: [
        { x: 40, y: 50, width: 240, height: 320 },
        { x: 320, y: 50, width: 240, height: 320 },
        { x: 40, y: 410, width: 240, height: 320 },
        { x: 320, y: 410, width: 240, height: 320 },
      ],
    });
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(png4x6)], { type: 'image/png' }),
      'Canva_Summer-Trip_4x6.png'
    );
    const upRes = await fetch(`${srv.baseUrl}/api/frames/upload`, { method: 'POST', body: form });
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json();
    assert.equal(upJson.frame.name, 'Canva Summer Trip 4x6');
    assert.equal(upJson.frame.status, 'active');
    assert.equal(upJson.frame.paper_format, '4x6');
    assert.equal(upJson.frame.a4_copies_per_sheet, 2);
    assert.equal(upJson.detected_count, 4);
    createdFilePaths.push(path.join(FRAMES_UPLOAD_DIR, path.basename(upJson.frame.image_url)));

    // Appears immediately on customer bootstrap for selection
    const boot = await fetch(`${srv.baseUrl}/api/customer/bootstrap`).then((r) => r.json());
    assert.ok(boot.frames.some((f: { id: string }) => f.id === upJson.frame.id));

    // 2. Fixed paper_format override (2x6) on a 4x6 PNG
    const formOverride = new FormData();
    formOverride.append(
      'file',
      new Blob([new Uint8Array(png4x6)], { type: 'image/png' }),
      'Ép_khổ-2x6.png'
    );
    formOverride.append('paper_format', '2x6');
    const ovRes = await fetch(`${srv.baseUrl}/api/frames/upload`, {
      method: 'POST',
      body: formOverride,
    });
    assert.equal(ovRes.status, 201);
    const ovJson = await ovRes.json();
    assert.equal(ovJson.frame.name, 'Ép khổ 2x6');
    assert.equal(ovJson.frame.paper_format, '2x6');
    assert.equal(ovJson.frame.a4_copies_per_sheet, 4);
    createdFilePaths.push(path.join(FRAMES_UPLOAD_DIR, path.basename(ovJson.frame.image_url)));

    // 3. Opaque PNG (no transparent cutouts) -> concise Vietnamese error
    const opaquePng = createSampleFramePng({
      width: 600,
      height: 900,
      bgRgb: [255, 255, 255],
      accentRgb: [255, 224, 102],
      cutouts: [],
    });
    const formOpaque = new FormData();
    formOpaque.append(
      'file',
      new Blob([new Uint8Array(opaquePng)], { type: 'image/png' }),
      'quen_nen.png'
    );
    const opaqueRes = await fetch(`${srv.baseUrl}/api/frames/upload`, {
      method: 'POST',
      body: formOpaque,
    });
    assert.equal(opaqueRes.status, 400);
    const opaqueJson = await opaqueRes.json();
    assert.equal(
      opaqueJson.error,
      "File 'quen_nen.png' chưa có ô ảnh trong suốt — khi xuất từ Canva hãy chọn PNG và bật Nền trong suốt."
    );

    // 4. Non-PNG file -> clear Vietnamese error
    const formNonPng = new FormData();
    formNonPng.append(
      'file',
      new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], { type: 'image/jpeg' }),
      'anh_chup.jpg'
    );
    const nonPngRes = await fetch(`${srv.baseUrl}/api/frames/upload`, {
      method: 'POST',
      body: formNonPng,
    });
    assert.equal(nonPngRes.status, 400);
    const nonPngJson = await nonPngRes.json();
    assert.ok(nonPngJson.error.includes('không phải file PNG'));

    // 5. Hard delete unreferenced frame -> removed from DB and disk
    const delHardRes = await fetch(`${srv.baseUrl}/api/frames/${upJson.frame.id}`, {
      method: 'DELETE',
    });
    assert.equal(delHardRes.status, 200);
    const delHardJson = await delHardRes.json();
    assert.equal(delHardJson.mode, 'hard');
    assert.equal(fs.existsSync(createdFilePaths[0]), false);

    // 6. Soft delete frame referenced by historical orders -> hidden, preserved for print history
    const delSoftRes = await fetch(`${srv.baseUrl}/api/frames/frm_4x6_4`, {
      method: 'DELETE',
    });
    assert.equal(delSoftRes.status, 200);
    const delSoftJson = await delSoftRes.json();
    assert.equal(delSoftJson.mode, 'soft');
    assert.equal(delSoftJson.frame.status, 'hidden');
    const framesAfter = await fetch(`${srv.baseUrl}/api/frames`).then((r) => r.json());
    const kept = framesAfter.frames.find((f: { id: string }) => f.id === 'frm_4x6_4');
    assert.ok(kept);
    assert.equal(kept.status, 'hidden');
  } finally {
    for (const p of createdFilePaths) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore cleanup errors
      }
    }
    await srv.close();
  }
});

test('Phase 1 Backend REST API: Rooms, Packages, Vouchers, POS Order + 6-digit PIN, Room Isolation, Frame Upload', async () => {
  const srv = await startTestServer();
  try {
    // 1. Health & Rooms
    const roomsRes = await fetch(`${srv.baseUrl}/api/rooms`).then((r) => r.json());
    assert.equal(roomsRes.rooms.length, 2);
    assert.equal(roomsRes.rooms[0].name, 'Phòng 1');
    assert.equal(roomsRes.rooms[1].name, 'Phòng 2');

    // 2. Device Pairing XXXX-XXXX approve & revoke
    const genRes = await fetch(`${srv.baseUrl}/api/rooms/room_2/pairing-code`, { method: 'POST' }).then((r) =>
      r.json()
    );
    assert.match(genRes.pairing_code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const approveRes = await fetch(`${srv.baseUrl}/api/rooms/room_2/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairing_code: genRes.pairing_code, device_name: 'TEST-KIOSK-2' }),
    });
    assert.equal(approveRes.status, 200);

    // 3. Create POS Order with extra person fee + Voucher HE2026
    // Gói Cơ Bản: 100k (2 người mặc định), 4 người -> +2*30k = 160k, HE2026 (15%) -> -24k = 136k
    const createOrderRes = await fetch(`${srv.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Nguyễn Test',
        customer_phone: '0911222333',
        room_id: 'room_2',
        package_id: 'pkg_basic',
        people_count: 4,
        voucher_code: 'HE2026',
        payment_method: 'CASH',
      }),
    });
    assert.equal(createOrderRes.status, 201);
    const created = await createOrderRes.json();
    assert.match(created.order.pin_code, /^\d{6}$/);
    assert.equal(created.order.payment_status, 'PAID');
    assert.equal(created.order.extra_people_fee, 60000);
    assert.equal(created.order.discount_amount, 24000);
    assert.equal(created.order.total_amount, 136000);
    assert.equal(created.order.final_amount, 136000);

    // 4. Verify PIN Room Isolation: lock PIN into room_2, then reject same PIN in room_1
    const pinOk = await fetch(`${srv.baseUrl}/api/orders/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: created.order.pin_code, room_id: 'room_2' }),
    });
    assert.equal(pinOk.status, 200);

    const pinConflict = await fetch(`${srv.baseUrl}/api/orders/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: created.order.pin_code, room_id: 'room_1' }),
    });
    assert.equal(pinConflict.status, 409);

    // 5. Upload PNG Frame & verify Alpha-channel auto-detection via multipart/form-data
    const stripPng = createSampleFramePng({
      width: 300,
      height: 900,
      bgRgb: [255, 255, 255],
      accentRgb: [255, 180, 200],
      cutouts: [
        { x: 25, y: 40, width: 250, height: 220 },
        { x: 25, y: 280, width: 250, height: 220 },
        { x: 25, y: 520, width: 250, height: 220 },
      ],
    });
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(stripPng)], { type: 'image/png' }), 'canva-strip.png');
    form.append('name', 'Canva Test Strip');

    const uploadRes = await fetch(`${srv.baseUrl}/api/frames/upload`, {
      method: 'POST',
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = await uploadRes.json();
    assert.equal(uploaded.detected_count, 3);
    assert.equal(uploaded.frame.paper_format, '2x6');
    assert.equal(uploaded.frame.a4_copies_per_sheet, 4);
  } finally {
    await srv.close();
  }
});

test('Phase 2 Customer Flow: Smart Room Recommendation, VietQR, Remote Shutter Isolation, ZIP Export & Central Print Render', async () => {
  const srv = await startTestServer();
  try {
    // 1. Bootstrap recommends idle room (Phòng 2 since Phòng 1 is shooting in seed)
    const boot = await fetch(`${srv.baseUrl}/api/customer/bootstrap`).then((r) => r.json());
    assert.equal(boot.recommended_room_id, 'room_2');
    assert.ok(boot.packages.length >= 4);
    assert.ok(boot.frames.length >= 3);

    // 2. Customer creates online queue booking with VietQR + Voucher GIAM30K
    const createRes = await fetch(`${srv.baseUrl}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Lê Thanh Trúc',
        customer_phone: '0988776655',
        room_id: 'room_2',
        booking_type: 'queue',
        package_id: 'pkg_couple',
        people_count: 2,
        voucher_code: 'GIAM30K',
        payment_method: 'vietqr',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.order.payment_status, 'PENDING_PAYMENT');
    assert.equal(created.order.pin_code, null);
    assert.equal(created.order.pin_status, 'LOCKED_UNPAID');
    assert.equal(created.order.total_amount, 150000);
    assert.ok(created.vietqr.qr_image_url.includes('amount=150000'));

    // 3. Confirm payment -> unlocks PIN & turn in idle Room 2
    const paidRes = await fetch(
      `${srv.baseUrl}/api/customer/orders/${created.order.id}/confirm-payment`,
      { method: 'POST' }
    ).then((r) => r.json());
    assert.equal(paidRes.order.payment_status, 'PAID');
    assert.match(paidRes.order.pin_code, /^\d{6}$/);
    assert.equal(paidRes.order.pin_status, 'UNUSED');

    // 4. Remote Shutter from Mobile is DISABLED (410) — photos are captured directly on Kiosk
    const disabledShutter = await fetch(
      `${srv.baseUrl}/api/customer/orders/${created.order.id}/remote-shutter`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_token: created.order.session_token, simulate_capture: true }),
      }
    );
    assert.equal(disabledShutter.status, 410);
    const disabledJson = await disabledShutter.json();
    assert.equal(disabledJson.code, 'REMOTE_SHUTTER_DISABLED');

    // Capture 2 photos directly on Kiosk for this order
    const shot1 = await fetch(`${srv.baseUrl}/api/photos/simulate-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: created.order.id }),
    }).then((r) => r.json());
    assert.ok(shot1.photo?.file_url);

    await fetch(`${srv.baseUrl}/api/photos/simulate-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: created.order.id }),
    });

    // 5. Toggle favorite ❤️ and verify ZIP download returns valid PKZIP header
    const fav = await fetch(`${srv.baseUrl}/api/photos/${shot1.photo.id}/favorite`, {
      method: 'PATCH',
    }).then((r) => r.json());
    assert.equal(fav.photo.is_favorite, 1);

    const zipRes = await fetch(`${srv.baseUrl}/api/photos/order/${created.order.id}/download-zip`);
    assert.equal(zipRes.status, 200);
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBuf[0], 0x50); // 'P'
    assert.equal(zipBuf[1], 0x4b); // 'K'
    assert.equal(zipBuf[2], 0x03);
    assert.equal(zipBuf[3], 0x04);

    // 6. Submit composed frame to Central Print Queue (6 copies vs 4 included -> +2 extra prints * 25k = +50k)
    const fakeRenderPng = createSampleFramePng({
      width: 200,
      height: 300,
      bgRgb: [255, 240, 245],
      accentRgb: [255, 224, 102],
      cutouts: [],
    });
    const printRes = await fetch(
      `${srv.baseUrl}/api/customer/orders/${created.order.id}/submit-print`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_token: created.order.session_token,
          frame_id: 'frm_4x6_4',
          copies: 6,
          rendered_image_base64: `data:image/png;base64,${fakeRenderPng.toString('base64')}`,
          layout_payload: { filterId: 'bright' },
        }),
      }
    );
    assert.equal(printRes.status, 201);
    const printData = await printRes.json();
    assert.equal(printData.extra_prints_count, 2);
    assert.equal(printData.extra_prints_fee, 50000);
    assert.ok(printData.print_job.rendered_image_url.startsWith('/uploads/renders/'));
    assert.equal(printData.detail.order.status, 'waiting_print');
  } finally {
    await srv.close();
  }
});

test('Section 8 Non-Destructive Mobile Editor: Dual-Res 1280px Preview, .cube 3D LUTs, Server 300 DPI Render & Capture One Folder', async () => {
  const srv = await startTestServer();
  try {
    // 1. Verify 7 built-in printer-calibrated .cube LUTs are returned
    const presetsRes = await fetch(`${srv.baseUrl}/api/presets`).then((r) => r.json());
    assert.equal(presetsRes.presets.length, 7);

    // 2. Upload custom .cube LUT file as Admin
    const customCube = buildCubeFileText(BUILT_IN_LUT_PRESETS[2], 9);
    const lutForm = new FormData();
    lutForm.append('file', new Blob([customCube], { type: 'text/plain' }), 'studio-printer-v1.cube');
    lutForm.append('name', 'Studio Canon Warm LUT');
    const lutUploadRes = await fetch(`${srv.baseUrl}/api/presets/upload`, {
      method: 'POST',
      body: lutForm,
    });
    assert.equal(lutUploadRes.status, 201);
    const lutUploaded = await lutUploadRes.json();
    assert.equal(lutUploaded.lut_size, 9);

    // 3. Create order & upload a high-res 2400x1600 Canon R50 original -> verify Dual-Resolution Pipeline!
    const created = await fetch(`${srv.baseUrl}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Trần Bảo Ngọc',
        customer_phone: '0909123456',
        room_id: 'room_2',
        package_id: 'pkg_basic',
        people_count: 2,
        payment_method: 'vietqr',
      }),
    }).then((r) => r.json());

    await fetch(`${srv.baseUrl}/api/customer/orders/${created.order.id}/confirm-payment`, {
      method: 'POST',
    });

    const highResBuf = await sharp({
      create: { width: 2400, height: 1600, channels: 3, background: { r: 230, g: 185, b: 165 } },
    })
      .jpeg({ quality: 92 })
      .toBuffer();

    const phoForm = new FormData();
    phoForm.append('order_id', created.order.id);
    phoForm.append('file', new Blob([new Uint8Array(highResBuf)], { type: 'image/jpeg' }), 'IMG_0001.jpg');
    const phoRes = await fetch(`${srv.baseUrl}/api/photos/upload`, {
      method: 'POST',
      body: phoForm,
    }).then((r) => r.json());

    assert.ok(phoRes.photo.file_url.includes('/originals/'));
    assert.ok(phoRes.photo.thumb_url.includes('/previews/'));

    // Fetch generated preview & verify max width is 1280px (lightweight for mobile!)
    const prevBuf = Buffer.from(
      await (await fetch(`${srv.baseUrl}${phoRes.photo.thumb_url}`)).arrayBuffer()
    );
    const prevMeta = await sharp(prevBuf).metadata();
    assert.equal(prevMeta.width, 1280);

    // 4. Submit lightweight Non-Destructive JSON edit_config (NO base64!) -> Server renders 300 DPI PNG!
    const submitRes = await fetch(
      `${srv.baseUrl}/api/customer/orders/${created.order.id}/submit-print`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_token: created.order.session_token,
          frame_id: 'frm_4x6_4',
          copies: 2,
          edit_config: {
            preset_id: lutUploaded.preset.id,
            apply_to_all: true,
            sliders: { brightness: 10, contrast: 6, temperature: 5, skin_smooth: 3 },
            slots: [
              { slot_id: 'slot-1', photo_id: phoRes.photo.id, zoom: 1.2, offset_x: 5, offset_y: -5, rotation: 0 },
              { slot_id: 'slot-2', photo_id: phoRes.photo.id, zoom: 1.0, offset_x: 0, offset_y: 0, rotation: 90 },
            ],
          },
        }),
      }
    );
    assert.equal(submitRes.status, 201);
    const submitData = await submitRes.json();
    assert.equal(submitData.render_meta.width, 1200);
    assert.equal(submitData.render_meta.height, 1800);
    assert.equal(submitData.render_meta.dpi, 300);

    // Verify rendered PNG actually exists & has 1200x1800px @ 300 DPI metadata!
    const renderedBuf = Buffer.from(
      await (await fetch(`${srv.baseUrl}${submitData.print_job.rendered_image_url}`)).arrayBuffer()
    );
    const renderedMeta = await sharp(renderedBuf).metadata();
    assert.equal(renderedMeta.width, 1200);
    assert.equal(renderedMeta.height, 1800);
    assert.equal(renderedMeta.density, 300);

    // 5. Verify Capture One Escape Hatch endpoint returns originals folder path
    const openDir = await fetch(
      `${srv.baseUrl}/api/orders/${created.order.id}/open-originals-folder?dryRun=true`,
      { method: 'POST' }
    ).then((r) => r.json());
    assert.equal(openDir.ok, true);
    assert.ok(openDir.folder_path.endsWith('originals'));
  } finally {
    await srv.close();
  }
});

test('Section 9 Shared 2-Room One-Time PIN: Preview Verify, Atomic Burn Race, Session Recovery & Cancel PIN', async () => {
  const srv = await startTestServer();
  try {
    // Free room_1 first so BOTH Room 1 and Room 2 are idle for the race test
    await fetch(`${srv.baseUrl}/api/orders/ord_shooting_1/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'waiting_print' }),
    });

    // 1. Walk-in POS creates order with NO room assigned (pin_status=UNUSED, bound_room_id=null)
    const posRes = await fetch(`${srv.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách Vãng Lai 01',
        customer_phone: '0911000222',
        package_id: 'pkg_couple',
        people_count: 2,
        payment_method: 'cash',
      }),
    }).then((r) => r.json());

    assert.equal(posRes.order.pin_status, 'UNUSED');
    assert.equal(posRes.order.bound_room_id, null);
    assert.equal(posRes.order.room_id, null);
    const pin = posRes.order.pin_code;

    // 2. Step 2 Preview Verify in Room 1 -> valid & NOT burned -> verify again in Room 2 -> still valid!
    const v1 = await fetch(`${srv.baseUrl}/api/kiosk/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: pin, room_id: 'room_1' }),
    }).then((r) => r.json());
    assert.equal(v1.valid, true);
    assert.equal(v1.burned, false);

    const v2 = await fetch(`${srv.baseUrl}/api/kiosk/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: pin, room_id: 'room_2' }),
    }).then((r) => r.json());
    assert.equal(v2.valid, true);
    assert.equal(v2.burned, false);

    // 3. Step 3 Atomic Burn Race: Room 1 & Room 2 submit start-session at the exact same time!
    const [r1, r2] = await Promise.all([
      fetch(`${srv.baseUrl}/api/kiosk/start-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin_code: pin, room_id: 'room_1' }),
      }),
      fetch(`${srv.baseUrl}/api/kiosk/start-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin_code: pin, room_id: 'room_2' }),
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const winnerRes = r1.status === 200 ? await r1.json() : await r2.json();
    const loserRes = r1.status === 409 ? await r1.json() : await r2.json();

    assert.equal(winnerRes.burned, true);
    assert.equal(winnerRes.order.pin_status, 'USED');
    assert.ok(winnerRes.order.bound_room_id === 'room_1' || winnerRes.order.bound_room_id === 'room_2');
    assert.equal(loserRes.error, 'Mã đã được sử dụng hoặc không hợp lệ');

    // 4. Attempting to re-enter the burned PIN in the SAME room MUST FAIL (409)
    const retrySameRoom = await fetch(`${srv.baseUrl}/api/kiosk/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: pin, room_id: winnerRes.order.bound_room_id }),
    });
    assert.equal(retrySameRoom.status, 409);

    // 5. Session Recovery via Admin recovery_token -> resumes session, keeps original PIN = USED!
    const rec = await fetch(`${srv.baseUrl}/api/orders/${posRes.order.id}/recover-session`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(rec.ok, true);
    assert.match(rec.recovery_token, /^REC-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const resumed = await fetch(`${srv.baseUrl}/api/kiosk/resume-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room_id: winnerRes.order.bound_room_id,
        recovery_token: rec.recovery_token,
      }),
    }).then((r) => r.json());
    assert.equal(resumed.ok, true);
    assert.equal(resumed.order.pin_status, 'USED'); // Original PIN stays permanently USED
    assert.notEqual(resumed.session_token, winnerRes.session_token);

    // Consumed recovery_token cannot be reused
    const reuseRec = await fetch(`${srv.baseUrl}/api/kiosk/resume-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room_id: winnerRes.order.bound_room_id,
        recovery_token: rec.recovery_token,
      }),
    });
    assert.equal(reuseRec.status, 404);

    // 6. Cancel Unused PIN (refund before entering room)
    const pos2 = await fetch(`${srv.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách Hoàn Tiền',
        customer_phone: '0911000333',
        package_id: 'pkg_basic',
        people_count: 2,
        payment_method: 'cash',
      }),
    }).then((r) => r.json());

    const cancelled = await fetch(`${srv.baseUrl}/api/orders/${pos2.order.id}/cancel-pin`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.order.pin_status, 'CANCELLED');
    assert.equal(cancelled.order.payment_status, 'REFUNDED');

    const checkCancelled = await fetch(`${srv.baseUrl}/api/kiosk/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: pos2.order.pin_code, room_id: 'room_1' }),
    });
    assert.equal(checkCancelled.status, 409);
  } finally {
    await srv.close();
  }
});

test('3-Machine Architecture: Server 0.0.0.0, LAN/Tunnel CORS, PUBLIC_BASE_URL & Room Client Camera Sync', async () => {
  const prevPublic = process.env.PUBLIC_BASE_URL;
  const prevHost = process.env.HOST;
  const prevCors = process.env.CORS_ALLOWED_ORIGINS;

  const srv = await startTestServer();
  try {
    // 1. Server host never locks to localhost/127.0.0.1 by default
    process.env.HOST = '127.0.0.1';
    assert.equal(getServerHost(), '0.0.0.0');
    delete process.env.HOST;
    assert.equal(getServerHost(), '0.0.0.0');

    // 2. CORS allows LAN IPv4 & Tunnel domains even when wildcard is removed
    process.env.CORS_ALLOWED_ORIGINS = 'https://custom-studio.vn';
    assert.equal(isAllowedCorsOrigin('http://192.168.1.50:4175'), true);
    assert.equal(isAllowedCorsOrigin('https://demo-studio.trycloudflare.com'), true);
    assert.equal(isAllowedCorsOrigin('https://abc.ngrok-free.app'), true);
    assert.equal(isAllowedCorsOrigin('https://custom-studio.vn'), true);
    assert.equal(isAllowedCorsOrigin('https://evil-domain.example'), false);

    // 3. HTTP CORS headers + Private Network Access preflight
    const preflightRes = await fetch(`${srv.baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://demo-studio.trycloudflare.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(
      preflightRes.headers.get('access-control-allow-origin'),
      'https://demo-studio.trycloudflare.com'
    );
    assert.equal(preflightRes.headers.get('access-control-allow-private-network'), 'true');

    // 4. PUBLIC_BASE_URL override vs automatic LAN IPv4 detection
    process.env.PUBLIC_BASE_URL = 'https://snappeak.trycloudflare.com/';
    const netEnv = await fetch(`${srv.baseUrl}/api/studio/network`).then((r) => r.json());
    assert.equal(netEnv.network.public_base_url, 'https://snappeak.trycloudflare.com');
    assert.equal(netEnv.network.public_base_url_source, 'env');
    assert.equal(netEnv.network.customer_base_url, 'https://snappeak.trycloudflare.com/m');

    const autoCheck = await fetch(`${srv.baseUrl}/api/booth/room_1/auto-check`).then((r) => r.json());
    assert.equal(autoCheck.network.public_base_url, 'https://snappeak.trycloudflare.com');

    delete process.env.PUBLIC_BASE_URL;
    const autoResolved = resolvePublicBaseUrl(4000);
    assert.ok(autoResolved.url.startsWith('http://'));
    assert.ok(autoResolved.url.endsWith(':4000'));

    // 5. Room Client pushes local Canon EOS R50 / Webcam status & heartbeat to Counter Server
    const camSync = await fetch(`${srv.baseUrl}/api/booth/room_2/camera-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        camera_status: 'fallback_webcam',
        camera_model: 'Webcam Test Room 2',
        device_name: 'ROOM2-PC',
        message: 'Local webcam fallback active on Room 2',
      }),
    });
    assert.equal(camSync.status, 200);
    const camData = await camSync.json();
    assert.equal(camData.room.camera_status, 'fallback_webcam');
    assert.equal(camData.room.camera_model, 'Webcam Test Room 2');
    assert.equal(camData.room.device_name, 'ROOM2-PC');

    const hb = await fetch(`${srv.baseUrl}/api/booth/room_2/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_name: 'ROOM2-PC-UPDATED' }),
    });
    assert.equal(hb.status, 200);
    const roomsAfter = await fetch(`${srv.baseUrl}/api/rooms`).then((r) => r.json());
    const r2 = roomsAfter.rooms.find((r: { id: string }) => r.id === 'room_2');
    assert.equal(r2.device_name, 'ROOM2-PC-UPDATED');
    assert.equal(r2.device_online, 1);
  } finally {
    if (prevPublic === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevPublic;
    if (prevHost === undefined) delete process.env.HOST;
    else process.env.HOST = prevHost;
    if (prevCors === undefined) delete process.env.CORS_ALLOWED_ORIGINS;
    else process.env.CORS_ALLOWED_ORIGINS = prevCors;
    await srv.close();
  }
});

test('Google Drive Sync: starts unconfigured (no fake account), supports local folder sync, OAuth redaction, and disconnect', async () => {
  const srv = await startTestServer();
  const tempDriveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'selfbooth-drive-test-'));
  try {
    // 1. Starts disconnected without fake seeded account
    const studioRes = await fetch(`${srv.baseUrl}/api/studio`).then((r) => r.json());
    assert.equal(studioRes.studio.drive_connected, 0);
    assert.equal(studioRes.studio.drive_email, null);
    assert.equal(studioRes.studio.drive_mode, 'disabled');

    const status0 = await fetch(`${srv.baseUrl}/api/studio/drive/status`).then((r) => r.json());
    assert.equal(status0.drive.connected, false);
    assert.equal(status0.drive.email, null);

    // 2. Capture a photo while Drive is disconnected -> stays pending (not fake synced)
    const packages = (await fetch(`${srv.baseUrl}/api/packages`).then((r) => r.json())).packages;
    const orderRes = await fetch(`${srv.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khach Drive Test',
        customer_phone: '0901234567',
        package_id: packages[0].id,
        people_count: 2,
        payment_method: 'cash',
        payment_status: 'paid',
      }),
    }).then((r) => r.json());
    const orderId = orderRes.order.id;

    const cap = await fetch(`${srv.baseUrl}/api/photos/simulate-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: orderId }),
    }).then((r) => r.json());
    assert.equal(cap.photo.drive_status, 'pending');
    assert.equal(cap.order.drive_synced_count, 0);

    // 3. Configure local Google Drive Desktop folder with user's own email
    const localRes = await fetch(`${srv.baseUrl}/api/studio/drive/local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        folder_path: tempDriveDir,
        email: 'my.own.studio@gmail.com',
      }),
    });
    assert.equal(localRes.status, 200);
    const localData = await localRes.json();
    assert.equal(localData.drive.connected, true);
    assert.equal(localData.drive.mode, 'local_folder');
    assert.equal(localData.drive.email, 'my.own.studio@gmail.com');

    // 4. Sync now -> actually copies original photo into tempDriveDir subfolder
    const syncRes = await fetch(`${srv.baseUrl}/api/studio/drive/sync-now`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.result.synced, 1);
    assert.equal(syncRes.result.failed, 0);
    assert.equal(syncRes.drive.stats.synced, 1);

    const photosAfter = await fetch(`${srv.baseUrl}/api/photos/order/${orderId}`).then((r) => r.json());
    assert.equal(photosAfter.photos[0].drive_status, 'synced');
    assert.ok(fs.existsSync(photosAfter.photos[0].drive_file_id));

    // 5. Save OAuth credentials -> secret must NEVER be returned in API responses
    const oauthRes = await fetch(`${srv.baseUrl}/api/studio/drive/oauth/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'test-client-id.apps.googleusercontent.com',
        client_secret: 'SUPER_SECRET_SHOULD_NOT_LEAK',
        root_folder_name: 'My Selfbooth Backup',
      }),
    }).then((r) => r.json());
    assert.equal(oauthRes.drive.oauth_client_id, 'test-client-id.apps.googleusercontent.com');
    assert.equal(oauthRes.drive.has_client_secret, true);
    assert.equal('drive_oauth_client_secret' in oauthRes.studio, false);
    assert.equal('drive_refresh_token' in oauthRes.studio, false);

    // 6. Disconnect -> resets cleanly
    const disc = await fetch(`${srv.baseUrl}/api/studio/drive/disconnect`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(disc.drive.connected, false);
    assert.equal(disc.drive.email, null);
    assert.equal(disc.drive.mode, 'disabled');
    assert.equal(disc.studio.drive_connected, 0);
  } finally {
    fs.rmSync(tempDriveDir, { recursive: true, force: true });
    await srv.close();
  }
});

test('Production Startup, Reset Orders, VietQR State Machine, Webhook Idempotency & Daily Revenue + UTF-8 BOM CSV', async () => {
  const prevSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  process.env.PAYMENT_WEBHOOK_SECRET = 'test_secret_selfbooth_2026';

  const db = createDatabase(':memory:');
  // Startup uses ensureOperationalDefaults — MUST NOT create demo orders!
  ensureOperationalDefaults(db);
  const app = createApp(db);
  const server = http.createServer(app);
  const baseUrl = await new Promise<string>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
  registerOwnerCookieForServer(db, baseUrl);

  try {
    // 1. Clean production startup: 0 orders, 0 revenue, rooms/packages/frames preserved
    const initOrders = await fetch(`${baseUrl}/api/orders`).then((r) => r.json());
    assert.equal(initOrders.orders.length, 0);
    assert.equal(initOrders.pending_qr_orders.length, 0);
    assert.equal(initOrders.stats.total_orders, 0);
    assert.equal(initOrders.stats.total_revenue, 0);

    const initRooms = await fetch(`${baseUrl}/api/rooms`).then((r) => r.json());
    assert.equal(initRooms.rooms.length, 2);
    assert.equal(initRooms.rooms[0].live_status, 'idle');
    assert.equal(initRooms.rooms[1].live_status, 'idle');

    // 2. VietQR Order Step 1 (PENDING_PAYMENT): no PIN, excluded from Kanban & Revenue
    const qrRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách QR 01',
        customer_phone: '0911111111',
        package_id: 'pkg_couple',
        people_count: 2,
        voucher_code: 'GIAM30K',
        payment_method: 'VIETQR',
      }),
    });
    assert.equal(qrRes.status, 201);
    const qrData = await qrRes.json();
    assert.equal(qrData.order.payment_status, 'PENDING_PAYMENT');
    assert.equal(qrData.order.status, 'awaiting_payment');
    assert.equal(qrData.order.pin_code, null);
    assert.equal(qrData.order.pin_status, 'LOCKED_UNPAID');
    assert.match(qrData.order.transfer_code, /^SB\d+$/);
    assert.ok(qrData.order.qr_expires_at);
    assert.equal(qrData.order.final_amount, 150000);
    assert.ok(qrData.vietqr.qr_image_url.includes('amount=150000'));

    // Must NOT appear in Kanban orders or today's revenue!
    const afterQrList = await fetch(`${baseUrl}/api/orders`).then((r) => r.json());
    assert.equal(afterQrList.orders.length, 0);
    assert.equal(afterQrList.pending_qr_orders.length, 1);
    assert.equal(afterQrList.stats.total_orders, 0);
    assert.equal(afterQrList.stats.total_revenue, 0);

    // 3. Atomic Double-Approve Race: only ONE approval wins (200), duplicate gets 409
    const [app1, app2] = await Promise.all([
      fetch(`${baseUrl}/api/orders/${qrData.order.id}/approve-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved_by: 'Minh Anh', payment_reference: 'FT123456' }),
      }),
      fetch(`${baseUrl}/api/orders/${qrData.order.id}/approve-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved_by: 'Minh Anh', payment_reference: 'FT123456' }),
      }),
    ]);
    assert.deepEqual([app1.status, app2.status].sort(), [200, 409]);
    const approvedData = app1.status === 200 ? await app1.json() : await app2.json();
    assert.equal(approvedData.order.payment_status, 'PAID');
    assert.equal(approvedData.order.status, 'waiting');
    assert.equal(approvedData.order.pin_status, 'UNUSED');
    assert.match(approvedData.order.pin_code, /^\d{6}$/);
    assert.ok(approvedData.order.paid_at);
    assert.equal(approvedData.order.approved_by, 'Minh Anh');

    // Now it appears in Kanban "Đang chờ" and counts in Today's revenue (150k VietQR)
    const afterApproveList = await fetch(`${baseUrl}/api/orders`).then((r) => r.json());
    assert.equal(afterApproveList.orders.length, 1);
    assert.equal(afterApproveList.pending_qr_orders.length, 0);
    assert.equal(afterApproveList.stats.total_orders, 1);
    assert.equal(afterApproveList.stats.total_revenue, 150000);
    assert.equal(afterApproveList.stats.vietqr_revenue, 150000);

    // 4. Cash POS fast path -> immediately PAID with 6-digit UNUSED PIN & revenue updated
    const cashRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách Tiền Mặt',
        customer_phone: '0922222222',
        package_id: 'pkg_basic',
        people_count: 3, // +1 extra person = 130,000đ
        payment_method: 'CASH',
      }),
    }).then((r) => r.json());
    assert.equal(cashRes.order.payment_status, 'PAID');
    assert.equal(cashRes.order.pin_status, 'UNUSED');
    assert.match(cashRes.order.pin_code, /^\d{6}$/);
    assert.equal(cashRes.order.final_amount, 130000);

    // 5. Cancelled QR order & Expired QR order -> NEVER counted in revenue, NO PIN
    const cancelQr = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách Hủy QR',
        customer_phone: '0933333333',
        package_id: 'pkg_family',
        people_count: 4,
        payment_method: 'VIETQR',
      }),
    }).then((r) => r.json());
    const cancelRes = await fetch(`${baseUrl}/api/orders/${cancelQr.order.id}/cancel-qr`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(cancelRes.order.payment_status, 'CANCELLED');
    assert.equal(cancelRes.order.pin_code, null);

    // Expired QR order
    const expQr = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách Hết Hạn QR',
        customer_phone: '0944444444',
        package_id: 'pkg_basic',
        people_count: 2,
        payment_method: 'VIETQR',
      }),
    }).then((r) => r.json());
    db.prepare(`UPDATE orders SET qr_expires_at = ? WHERE id = ?`).run(
      new Date(Date.now() - 60_000).toISOString(),
      expQr.order.id
    );
    const approveExp = await fetch(`${baseUrl}/api/orders/${expQr.order.id}/approve-payment`, {
      method: 'POST',
    });
    assert.equal(approveExp.status, 410);

    // 6. Webhook Auto-Approval + Secret Auth + Amount Check + Strict Idempotency
    const whQr = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách Webhook',
        customer_phone: '0955555555',
        package_id: 'pkg_basic',
        people_count: 2,
        payment_method: 'VIETQR',
      }),
    }).then((r) => r.json());

    // Wrong secret -> 401
    const badSec = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-secret': 'wrong' },
      body: JSON.stringify({
        provider_tx_id: 'TX_001',
        transfer_code: whQr.order.transfer_code,
        amount: 100000,
      }),
    });
    assert.equal(badSec.status, 401);

    // Underpayment -> 422
    const underPay = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-secret': 'test_secret_selfbooth_2026',
      },
      body: JSON.stringify({
        provider_tx_id: 'TX_UNDER_001',
        transfer_code: whQr.order.transfer_code,
        amount: 50000,
      }),
    });
    assert.equal(underPay.status, 422);

    // Exact payment -> 200 approved & generates PIN
    const whOk = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test_secret_selfbooth_2026',
      },
      body: JSON.stringify({
        provider_tx_id: 'TX_VALID_001',
        content: `KHACH CHUYEN ${whQr.order.transfer_code} THANH TOAN`,
        amount: 100000,
      }),
    });
    assert.equal(whOk.status, 200);
    const whData = await whOk.json();
    assert.equal(whData.approved, true);
    assert.equal(whData.order.payment_status, 'PAID');
    assert.equal(whData.order.approved_by, 'WEBHOOK_AUTO');
    assert.match(whData.order.pin_code, /^\d{6}$/);

    // Duplicate webhook with same provider_tx_id -> idempotent 200, keeps exact same PIN
    const whDup = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-secret': 'test_secret_selfbooth_2026',
      },
      body: JSON.stringify({
        provider_tx_id: 'TX_VALID_001',
        transfer_code: whQr.order.transfer_code,
        amount: 100000,
      }),
    }).then((r) => r.json());
    assert.equal(whDup.idempotent, true);
    assert.equal(whDup.order.pin_code, whData.order.pin_code);

    // 7. Revenue Summary, Day Drill-down & UTF-8 BOM CSV
    // Paid orders today: qrData (150k VIETQR, 30k voucher) + cashRes (130k CASH) + whQr (100k VIETQR) = 380k (3 orders)
    const todayDate = afterApproveList.stats.date_vn;
    const rev = await fetch(
      `${baseUrl}/api/revenue/summary?from=${todayDate}&to=${todayDate}`
    ).then((r) => r.json());
    assert.equal(rev.overview.paid_orders_count, 3);
    assert.equal(rev.overview.total_revenue, 380000);
    assert.equal(rev.overview.cash_revenue, 130000);
    assert.equal(rev.overview.vietqr_revenue, 250000);
    assert.equal(rev.overview.total_voucher_discount, 30000);
    assert.equal(rev.daily.length, 1);
    assert.equal(rev.daily[0].total_revenue, 380000);
    assert.ok(rev.by_package.length >= 2);

    const dayDetail = await fetch(`${baseUrl}/api/revenue/day/${todayDate}`).then((r) => r.json());
    assert.equal(dayDetail.orders.length, 3);

    const csvRes = await fetch(
      `${baseUrl}/api/revenue/export-csv?from=${todayDate}&to=${todayDate}`
    );
    assert.equal(csvRes.status, 200);
    const csvBuf = Buffer.from(await csvRes.arrayBuffer());
    // Verify UTF-8 BOM (EF BB BF) for Vietnamese Excel
    assert.equal(csvBuf[0], 0xef);
    assert.equal(csvBuf[1], 0xbb);
    assert.equal(csvBuf[2], 0xbf);
    const csvText = csvBuf.toString('utf-8');
    assert.ok(csvText.includes('380000'));
    assert.ok(csvText.includes('Khách Tiền Mặt'));

    // 8. Reset Test Data Endpoint: rejects wrong confirm, succeeds with "XOA", keeps config!
    const badReset = await fetch(`${baseUrl}/api/studio/reset-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm_text: 'NOPE' }),
    });
    assert.equal(badReset.status, 403);

    const okReset = await fetch(`${baseUrl}/api/studio/reset-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm_text: 'XOA' }),
    }).then((r) => r.json());
    assert.equal(okReset.ok, true);
    assert.equal(okReset.summary.deleted_orders, 5);
    assert.equal(okReset.stats.total_orders, 0);
    assert.equal(okReset.stats.total_revenue, 0);

    // Rooms, packages, frames still intact after reset
    const roomsPost = await fetch(`${baseUrl}/api/rooms`).then((r) => r.json());
    const pkgsPost = await fetch(`${baseUrl}/api/packages`).then((r) => r.json());
    assert.equal(roomsPost.rooms.length, 2);
    assert.equal(pkgsPost.packages.length, 4);
  } finally {
    if (prevSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = prevSecret;
    testOwnerCookies.delete(baseUrl);
    server.closeAllConnections();
    await new Promise<void>((res) =>
      server.close(() => {
        db.close();
        res();
      })
    );
  }
});

test('Kanban Card Delete / Archive (2-Mode), Bulk Archive Printed, Trash Restore & Owner Permanent Delete', async () => {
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
  registerOwnerCookieForServer(db, baseUrl);

  try {
    // Create 3 CASH PAID orders:
    // A: 100k (will become 'printed' -> Mode 1 Archive)
    // B: 180k (stays 'waiting' with UNUSED PIN -> Mode 2 Soft-Delete)
    // C: 250k (starts 'shooting' in room_1 -> Mode 2 Soft-Delete freeing room_1 & invalidating session_token)
    const ordA = (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: 'Khách Đã In A',
          customer_phone: '0911111111',
          package_id: 'pkg_basic',
          people_count: 2,
          payment_method: 'CASH',
        }),
      }).then((r) => r.json())
    ).order;

    const ordB = (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: 'Khách Hủy Nhầm B',
          customer_phone: '0922222222',
          package_id: 'pkg_couple',
          people_count: 2,
          payment_method: 'CASH',
        }),
      }).then((r) => r.json())
    ).order;

    const ordC = (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: 'Khách Đang Chụp C',
          customer_phone: '0933333333',
          package_id: 'pkg_family',
          people_count: 5,
          payment_method: 'CASH',
        }),
      }).then((r) => r.json())
    ).order;

    // Move A to printed
    await fetch(`${baseUrl}/api/orders/${ordA.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'printed' }),
    });

    // Start C shooting in room_1 via Kiosk Atomic Burn
    const startC = await fetch(`${baseUrl}/api/kiosk/start-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: ordC.pin_code, room_id: 'room_1' }),
    }).then((r) => r.json());
    assert.equal(startC.ok, true);
    const activeTokenC = startC.session_token;

    // Simulate a photo capture for C so local photo exists
    const capC = await fetch(`${baseUrl}/api/photos/simulate-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: ordC.id }),
    }).then((r) => r.json());
    assert.ok(capC.photo?.id);

    // Baseline Today stats: 3 orders, 100k + 180k + 250k = 530k
    const list0 = await fetch(`${baseUrl}/api/orders`).then((r) => r.json());
    assert.equal(list0.orders.length, 3);
    assert.equal(list0.stats.total_orders, 3);
    assert.equal(list0.stats.total_revenue, 530000);

    // 1. Mode 1: Archive A ("Xóa khỏi bảng - Giữ doanh thu")
    const archA = await fetch(`${baseUrl}/api/orders/${ordA.id}/archive`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(archA.ok, true);
    assert.equal(archA.order.hidden_from_board, true);
    assert.ok(archA.order.archived_at);
    // Revenue MUST remain 530k (3 orders)!
    assert.equal(archA.stats.total_orders, 3);
    assert.equal(archA.stats.total_revenue, 530000);

    // Kanban hides A, trash_counts.archived = 1
    const list1 = await fetch(`${baseUrl}/api/orders`).then((r) => r.json());
    assert.equal(list1.orders.length, 2);
    assert.equal(list1.trash_counts.archived, 1);

    // Revenue API still includes archived A
    const todayDate = list1.stats.date_vn;
    const rev1 = await fetch(
      `${baseUrl}/api/revenue/summary?from=${todayDate}&to=${todayDate}`
    ).then((r) => r.json());
    assert.equal(rev1.overview.paid_orders_count, 3);
    assert.equal(rev1.overview.total_revenue, 530000);

    // Restore A back to 'printed', then test Bulk "Dọn tất cả" cột Đã in
    const restoreA = await fetch(`${baseUrl}/api/orders/${ordA.id}/restore`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(restoreA.ok, true);
    assert.equal(restoreA.order.hidden_from_board, false);
    assert.equal(restoreA.order.status, 'printed');

    const bulkPrinted = await fetch(`${baseUrl}/api/orders/archive-printed`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(bulkPrinted.ok, true);
    assert.equal(bulkPrinted.archived_count, 1);
    assert.equal(bulkPrinted.stats.total_revenue, 530000);

    // 2. Mode 2: Soft-Delete B (waiting with UNUSED PIN) -> deducts 180k, voids PIN
    const delB = await fetch(`${baseUrl}/api/orders/${ordB.id}/soft-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delete_temp_files: false }),
    }).then((r) => r.json());
    assert.equal(delB.ok, true);
    assert.equal(delB.order.order_status, 'DELETED');
    assert.equal(delB.order.payment_status, 'VOIDED');
    assert.equal(delB.order.pin_status, 'VOIDED');
    assert.ok(delB.order.deleted_at);
    // Revenue immediately drops by 180k -> 350k (2 orders)
    assert.equal(delB.stats.total_orders, 2);
    assert.equal(delB.stats.total_revenue, 350000);

    // Voided PIN cannot be used on Room 1 or Room 2 Kiosk!
    const pinTryB = await fetch(`${baseUrl}/api/kiosk/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: ordB.pin_code, room_id: 'room_2' }),
    });
    assert.equal(pinTryB.status, 409);

    // 3. Mode 2: Soft-Delete C (shooting in room_1) -> frees room_1, invalidates session_token, keeps photo by default!
    const delC = await fetch(`${baseUrl}/api/orders/${ordC.id}/soft-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delete_temp_files: false }),
    }).then((r) => r.json());
    assert.equal(delC.ok, true);
    assert.deepEqual(delC.freed_room_ids, ['room_1']);
    assert.equal(delC.stats.total_orders, 1);
    assert.equal(delC.stats.total_revenue, 100000);

    // Room 1 is now idle
    const roomsAfterDelC = await fetch(`${baseUrl}/api/rooms`).then((r) => r.json());
    const room1 = roomsAfterDelC.rooms.find((r: { id: string }) => r.id === 'room_1');
    assert.equal(room1.live_status, 'idle');
    assert.equal(room1.current_order_id, null);

    // Old session_token for C is invalidated (404 on mobile session)
    const oldSessionC = await fetch(`${baseUrl}/api/mobile/session/${activeTokenC}`);
    assert.equal(oldSessionC.status, 404);

    // Photos of C were NOT deleted because delete_temp_files was false
    const photosC = await fetch(`${baseUrl}/api/photos/order/${ordC.id}`).then((r) => r.json());
    assert.equal(photosC.photos.length, 1);

    // 4. Trash listing shows 3 items (1 archived + 2 soft-deleted)
    const trashRes = await fetch(`${baseUrl}/api/orders/trash`).then((r) => r.json());
    assert.equal(trashRes.counts.total, 3);
    assert.equal(trashRes.counts.archived, 1);
    assert.equal(trashRes.counts.deleted, 2);

    // 5. Restore soft-deleted B -> returns to 'waiting', UNUSED PIN, restores +180k revenue!
    const restoreB = await fetch(`${baseUrl}/api/orders/${ordB.id}/restore`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(restoreB.ok, true);
    assert.equal(restoreB.order.status, 'waiting');
    assert.equal(restoreB.order.payment_status, 'PAID');
    assert.equal(restoreB.order.pin_status, 'UNUSED');
    assert.equal(restoreB.order.deleted_at, null);
    assert.equal(restoreB.stats.total_orders, 2);
    assert.equal(restoreB.stats.total_revenue, 280000);

    // Restored PIN works again on Kiosk
    const pinRetryB = await fetch(`${baseUrl}/api/kiosk/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: restoreB.order.pin_code, room_id: 'room_2' }),
    });
    assert.equal(pinRetryB.status, 200);

    // 6. Permanent delete C from DB: staff blocked (403), bad PIN blocked (401), owner + valid PIN succeeds!
    const staffTry = await fetch(`${baseUrl}/api/orders/${ordC.id}/permanent`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor_role: 'staff', confirm: true, staff_pin: '123456' }),
    });
    assert.equal(staffTry.status, 403);

    const badPinTry = await fetch(`${baseUrl}/api/orders/${ordC.id}/permanent`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor_role: 'owner', confirm: true, staff_pin: '999999' }),
    });
    assert.equal(badPinTry.status, 401);

    const ownerPerm = await fetch(`${baseUrl}/api/orders/${ordC.id}/permanent`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor_role: 'owner',
        confirm: true,
        staff_pin: '123456',
        delete_temp_files: true,
      }),
    }).then((r) => r.json());
    assert.equal(ownerPerm.ok, true);
    assert.equal(ownerPerm.deleted_id, ordC.id);

    const trashAfterPerm = await fetch(`${baseUrl}/api/orders/trash`).then((r) => r.json());
    assert.equal(trashAfterPerm.counts.total, 1); // only archived A remains in trash
  } finally {
    testOwnerCookies.delete(baseUrl);
    server.closeAllConnections();
    await new Promise<void>((res) =>
      server.close(() => {
        db.close();
        res();
      })
    );
  }
});

test('Mobile QR Session (/m/s/:token): Kiosk Release Keeps Phone Alive >=60m, 300 DPI Mirror+LUT Submit, Anti-Duplicate Update & Printed Lock', async () => {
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
  registerOwnerCookieForServer(db, baseUrl);

  try {
    // 1. Create two CASH PAID orders (Order 1 and Order 2)
    const ord1 = (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: 'Khách Mobile 1',
          customer_phone: '0933111222',
          package_id: 'pkg_basic',
          people_count: 2,
          payment_method: 'CASH',
        }),
      }).then((r) => r.json())
    ).order;

    const ord2 = (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: 'Khách Tiếp Theo 2',
          customer_phone: '0933444555',
          package_id: 'pkg_basic',
          people_count: 2,
          payment_method: 'CASH',
        }),
      }).then((r) => r.json())
    ).order;

    // 2. Start Order 1 in room_1 (Atomic Burn PIN)
    const started1 = await fetch(`${baseUrl}/api/kiosk/start-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: ord1.pin_code, room_id: 'room_1' }),
    }).then((r) => r.json());
    assert.equal(started1.ok, true);
    const token1: string = started1.session_token;

    // 3. Phone loads /api/mobile/session/:token while shooting -> mobile_phase='shooting', remote shutter is DISABLED (410)
    const stageA = await fetch(`${baseUrl}/api/mobile/session/${token1}`).then((r) => r.json());
    assert.equal(stageA.mobile_phase, 'shooting');
    assert.ok(stageA.presets.length >= 5);
    assert.ok(stageA.frames.length >= 3);

    const blockedShutter = await fetch(`${baseUrl}/api/mobile/session/${token1}/shutter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulate_capture: true }),
    });
    assert.equal(blockedShutter.status, 410);
    const blockedShutterJson = await blockedShutter.json();
    assert.equal(blockedShutterJson.code, 'REMOTE_SHUTTER_DISABLED');

    // Kiosk captures 2 photos directly in the room
    const s1 = await fetch(`${baseUrl}/api/photos/simulate-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: ord1.id }),
    }).then((r) => r.json());
    const s2 = await fetch(`${baseUrl}/api/photos/simulate-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: ord1.id }),
    }).then((r) => r.json());
    assert.ok(s1.photo?.id);
    assert.ok(s2.photo?.id);

    // 4. Kiosk finishes shooting -> transitions to 'editing', creates edit_token & QR URL, locks photos, frees room_1 IMMEDIATELY!
    const finRes = await fetch(`${baseUrl}/api/kiosk/finish-shooting`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: ord1.id, room_id: 'room_1' }),
    }).then((r) => r.json());
    assert.equal(finRes.ok, true);
    assert.equal(finRes.order.status, 'editing');
    assert.ok(finRes.edit_token);
    assert.ok(String(finRes.qr_url).includes(`/m/s/${finRes.edit_token}`));
    const ttlRemainingMs = Date.parse(finRes.edit_token_expires_at) - Date.now();
    assert.ok(ttlRemainingMs >= 59 * 60 * 1000, 'Edit QR link must stay valid for at least 60 minutes');

    // Photos are now locked — attempting to capture more photos for ord1 returns 409
    const lockedCapture = await fetch(`${baseUrl}/api/photos/simulate-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: ord1.id }),
    });
    assert.equal(lockedCapture.status, 409);

    const roomsAfterFinish = await fetch(`${baseUrl}/api/rooms`).then((r) => r.json());
    const room1 = roomsAfterFinish.rooms.find((r: { id: string }) => r.id === 'room_1');
    assert.equal(room1.live_status, 'idle');
    assert.equal(room1.active_order, null);

    // Order 2 immediately starts shooting in room_1 without conflict!
    const started2 = await fetch(`${baseUrl}/api/kiosk/start-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: ord2.pin_code, room_id: 'room_1' }),
    });
    assert.equal(started2.status, 200);

    // Order 1 opens post-shoot edit QR link (/m/s/:edit_token) -> goes straight into editing!
    const editToken: string = finRes.edit_token;
    const stageB = await fetch(`${baseUrl}/api/mobile/session/${editToken}`).then((r) => r.json());
    assert.equal(stageB.mobile_phase, 'editing');
    assert.equal(stageB.mobile_expired, false);
    assert.equal(stageB.photos.length, 2);

    // 5. Order 1 submits lightweight JSON edits (LUT + bounded sliders + mirror + pan/zoom + 3 copies)
    const frame4x6 = stageB.frames.find((f: { id: string }) => f.id === 'frm_4x6_4');
    const submitRes = await fetch(`${baseUrl}/api/mobile/session/${editToken}/submit-print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selected_photo_ids: [s1.photo.id, s2.photo.id],
        edits_per_photo: {
          [s1.photo.id]: {
            preset_id: 'lut_korea_bright',
            brightness: 10,
            contrast: 5,
            temperature: 4,
            skin_smooth: 3,
            mirror: true,
          },
          [s2.photo.id]: {
            preset_id: 'lut_warm_film',
            brightness: -4,
            contrast: 6,
            temperature: -3,
            skin_smooth: 2,
            mirror: false,
          },
        },
        frame_id: frame4x6.id,
        slot_transforms: frame4x6.slots.map((slot: { id: string }, idx: number) => ({
          slot_id: slot.id,
          photo_id: idx % 2 === 0 ? s1.photo.id : s2.photo.id,
          zoom: 1.25,
          offset_x: 10,
          offset_y: -8,
          rotation: 0,
        })),
        print_copies: 3,
      }),
    });
    assert.equal(submitRes.status, 201);
    const submitted1 = await submitRes.json();
    assert.equal(submitted1.ok, true);
    assert.equal(submitted1.updated, false);
    assert.equal(submitted1.render_meta.dpi, 300);
    assert.equal(submitted1.render_meta.width, 1200);
    assert.equal(submitted1.render_meta.height, 1800);
    assert.equal(submitted1.extra_prints_count, 1);
    assert.equal(submitted1.extra_prints_fee, 25000);
    assert.equal(submitted1.session.order.status, 'waiting_print');
    assert.ok(submitted1.notification.message.includes('vừa gửi yêu cầu in — 3 tờ'));

    const firstRenderUrl: string = submitted1.print_job.rendered_image_url;
    const renderImgRes = await fetch(`${baseUrl}${firstRenderUrl}`);
    assert.equal(renderImgRes.status, 200);
    const renderMeta = await sharp(Buffer.from(await renderImgRes.arrayBuffer())).metadata();
    assert.equal(renderMeta.density, 300);
    assert.equal(renderMeta.width, 1200);
    assert.equal(renderMeta.height, 1800);

    // 6. Anti-duplicate update: edit again while in waiting_print -> overwrites existing job, NO duplicate!
    const frame2x6 = stageB.frames.find((f: { id: string }) => f.id === 'frm_2x6_strip');
    const updateRes = await fetch(`${baseUrl}/api/mobile/session/${editToken}/submit-print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selected_photo_ids: [s1.photo.id, s2.photo.id],
        edits_per_photo: {
          [s1.photo.id]: {
            preset_id: 'lut_classic_bw',
            brightness: 2,
            contrast: 8,
            temperature: 0,
            skin_smooth: 1,
            mirror: true,
          },
          [s2.photo.id]: {
            preset_id: 'lut_classic_bw',
            brightness: 2,
            contrast: 8,
            temperature: 0,
            skin_smooth: 1,
            mirror: false,
          },
        },
        frame_id: frame2x6.id,
        slot_transforms: frame2x6.slots.map((slot: { id: string }, idx: number) => ({
          slot_id: slot.id,
          photo_id: idx % 2 === 0 ? s1.photo.id : s2.photo.id,
          zoom: 1.1,
          offset_x: 0,
          offset_y: 0,
          rotation: 0,
        })),
        print_copies: 4,
      }),
    });
    assert.equal(updateRes.status, 200);
    const updatedPrint = await updateRes.json();
    assert.equal(updatedPrint.updated, true);
    assert.equal(updatedPrint.print_job.id, submitted1.print_job.id);
    assert.equal(updatedPrint.print_job.copies, 4);
    assert.equal(updatedPrint.session.print_jobs.length, 1);
    assert.notEqual(updatedPrint.print_job.rendered_image_url, firstRenderUrl);

    // 7. Counter marks job printed -> mobile submit is LOCKED (409), while downloads unlock!
    const markPrinted = await fetch(
      `${baseUrl}/api/print-jobs/${submitted1.print_job.id}/status`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'printed' }),
      }
    );
    assert.equal(markPrinted.status, 200);

    const lockedTry = await fetch(`${baseUrl}/api/mobile/session/${editToken}/submit-print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selected_photo_ids: [s1.photo.id],
        edits_per_photo: {},
        frame_id: frame2x6.id,
        slot_transforms: [{ slot_id: frame2x6.slots[0].id, photo_id: s1.photo.id, zoom: 1, offset_x: 0, offset_y: 0, rotation: 0 }],
        print_copies: 2,
      }),
    });
    assert.equal(lockedTry.status, 409);
    const lockedJson = await lockedTry.json();
    assert.ok(lockedJson.error.includes('Đơn của bạn đã được in'));

    const printedSession = await fetch(`${baseUrl}/api/mobile/session/${editToken}`).then((r) => r.json());
    assert.equal(printedSession.mobile_phase, 'printed');
    assert.equal(printedSession.photos.length, 2);

    const zipRes = await fetch(`${baseUrl}/api/photos/order/${ord1.id}/download-zip`);
    assert.equal(zipRes.status, 200);
  } finally {
    testOwnerCookies.delete(baseUrl);
    server.closeAllConnections();
    await new Promise<void>((res) =>
      server.close(() => {
        db.close();
        res();
      })
    );
  }
});

test('Admin 3D LUT Manager: Real .cube Preview Cache, Sample Portrait Upload & Safe Delete (Hard vs Soft)', async () => {
  const srv = await startTestServer();
  const customSamplePath = path.join(LUTS_UPLOAD_DIR, '_sample_custom.jpg');
  const hadCustomSample = fs.existsSync(customSamplePath);
  const prevCustomSample = hadCustomSample ? fs.readFileSync(customSamplePath) : null;
  const warmFilmCubePath = path.join(LUTS_UPLOAD_DIR, 'warm-film.cube');
  const hadWarmFilmCube = fs.existsSync(warmFilmCubePath);
  const prevWarmFilmCube = hadWarmFilmCube ? fs.readFileSync(warmFilmCubePath) : null;
  const createdCubePaths: string[] = [];
  try {
    // 1. Fetch LUT list & default sample image via /api/admin/luts
    const initialRes = await fetch(`${srv.baseUrl}/api/admin/luts?includeInactive=true`).then((r) =>
      r.json()
    );
    assert.equal(initialRes.presets.length, 7);
    assert.ok(initialRes.sample_image?.url);
    assert.ok(initialRes.sample_image?.hash);
    assert.equal(initialRes.presets[0].is_builtin, true);
    assert.ok(initialRes.presets[0].preview_thumb_url.includes('/api/admin/luts/'));

    // 2. Upload custom studio portrait sample image
    const portraitBuf = await sharp({
      create: { width: 400, height: 500, channels: 3, background: { r: 224, g: 180, b: 155 } },
    })
      .jpeg({ quality: 90 })
      .toBuffer();
    const sampleForm = new FormData();
    sampleForm.append(
      'file',
      new Blob([new Uint8Array(portraitBuf)], { type: 'image/jpeg' }),
      'studio-portrait.jpg'
    );
    const sampleUpload = await fetch(`${srv.baseUrl}/api/admin/luts/sample-image`, {
      method: 'POST',
      body: sampleForm,
    });
    assert.equal(sampleUpload.status, 200);
    const sampleData = await sampleUpload.json();
    assert.equal(sampleData.ok, true);
    assert.equal(sampleData.sample_image.is_custom, true);

    // 3. Upload two custom .cube LUTs: one unused (for hard-delete) and one active in editing order (for soft-delete)
    const blueCube = buildCubeFileText(BUILT_IN_LUT_PRESETS[6], 9); // B&W LUT -> clearly alters skin pixels
    const uploadLut = async (name: string, fileName: string) => {
      const f = new FormData();
      f.append('file', new Blob([blueCube], { type: 'text/plain' }), fileName);
      f.append('name', name);
      const r = await fetch(`${srv.baseUrl}/api/admin/luts/upload`, { method: 'POST', body: f });
      assert.equal(r.status, 201);
      return r.json();
    };

    const unusedLut = await uploadLut('Blue Dream', 'Blue_Dream.cube');
    const inUseLut = await uploadLut('Warm Sunset', 'Warm_Sunset.cube');
    assert.equal(unusedLut.preset.is_builtin, false);
    assert.equal(unusedLut.preset.lut_size, 9);
    assert.equal(unusedLut.preset.cube_filename, 'Blue_Dream.cube');

    // 4. Request real .cube 3D LUT preview thumbnail & full preview -> verify valid JPEG & real color transformation
    const origPreviewRes = await fetch(
      `${srv.baseUrl}/api/admin/luts/lut_original/preview?mode=thumb`
    );
    assert.equal(origPreviewRes.status, 200);
    assert.equal(origPreviewRes.headers.get('content-type'), 'image/jpeg');
    const origPreviewBuf = Buffer.from(await origPreviewRes.arrayBuffer());

    const lutPreviewRes = await fetch(`${srv.baseUrl}${unusedLut.preset.preview_thumb_url}`);
    assert.equal(lutPreviewRes.status, 200);
    assert.equal(lutPreviewRes.headers.get('content-type'), 'image/jpeg');
    const lutPreviewBuf = Buffer.from(await lutPreviewRes.arrayBuffer());
    assert.notDeepEqual(
      origPreviewBuf,
      lutPreviewBuf,
      'Real .cube LUT preview must differ from original sample image'
    );

    // 5. Hard-delete unused custom LUT -> removes from DB & deletes .cube file on disk
    const unusedCubeDiskPath = path.join(LUTS_UPLOAD_DIR, path.basename(unusedLut.preset.cube_file_url));
    createdCubePaths.push(unusedCubeDiskPath);
    assert.equal(fs.existsSync(unusedCubeDiskPath), true);

    const hardDelRes = await fetch(`${srv.baseUrl}/api/admin/luts/${unusedLut.preset.id}`, {
      method: 'DELETE',
    });
    assert.equal(hardDelRes.status, 200);
    const hardDelJson = await hardDelRes.json();
    assert.equal(hardDelJson.ok, true);
    assert.equal(hardDelJson.mode, 'hard');
    assert.equal(fs.existsSync(unusedCubeDiskPath), false, '.cube file should be removed on hard delete');

    // 6. Attach inUseLut to an active WAITING_PRINT order via real mobile submit-print -> DELETE must soft-delete & preserve .cube on disk
    const ordCreated = await fetch(`${srv.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách test LUT',
        customer_phone: '0911222333',
        room_id: null,
        package_id: 'pkg_basic',
        people_count: 2,
        payment_method: 'CASH',
      }),
    }).then((r) => r.json());

    const phoForm = new FormData();
    phoForm.append('order_id', ordCreated.order.id);
    phoForm.append(
      'file',
      new Blob([new Uint8Array(portraitBuf)], { type: 'image/jpeg' }),
      'LUT_TEST_01.jpg'
    );
    const phoRes = await fetch(`${srv.baseUrl}/api/photos/upload`, {
      method: 'POST',
      body: phoForm,
    }).then((r) => r.json());

    const submitLutPrint = await fetch(
      `${srv.baseUrl}/api/mobile/session/${ordCreated.order.session_token}/submit-print`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selected_photo_ids: [phoRes.photo.id],
          edits_per_photo: {
            [phoRes.photo.id]: {
              preset_id: inUseLut.preset.id,
              brightness: 0,
              contrast: 0,
              temperature: 0,
              skin_smooth: 0,
              mirror: false,
            },
          },
          frame_id: 'frm_4x6_4',
          slot_transforms: [
            { slot_id: 'slot-1', photo_id: phoRes.photo.id, zoom: 1, offset_x: 0, offset_y: 0, rotation: 0 },
          ],
          print_copies: 1,
        }),
      }
    );
    assert.equal(submitLutPrint.status, 201);

    const inUseCubeDiskPath = path.join(LUTS_UPLOAD_DIR, path.basename(inUseLut.preset.cube_file_url));
    createdCubePaths.push(inUseCubeDiskPath);
    const softDelRes = await fetch(`${srv.baseUrl}/api/admin/luts/${inUseLut.preset.id}`, {
      method: 'DELETE',
    });
    assert.equal(softDelRes.status, 200);
    const softDelJson = await softDelRes.json();
    assert.equal(softDelJson.ok, true);
    assert.equal(softDelJson.mode, 'soft');
    assert.equal(fs.existsSync(inUseCubeDiskPath), true, '.cube file must remain on disk for active order');

    // Soft-deleted LUT must disappear from both Admin list & Customer mobile session
    const afterList = await fetch(`${srv.baseUrl}/api/admin/luts?includeInactive=true`).then((r) =>
      r.json()
    );
    assert.equal(afterList.presets.length, 7);
    assert.equal(
      afterList.presets.some((p: { id: string }) => p.id === inUseLut.preset.id),
      false
    );

    const mobileSess = await fetch(
      `${srv.baseUrl}/api/mobile/session/${ordCreated.order.session_token}`
    ).then((r) => r.json());
    assert.equal(
      mobileSess.presets.some((p: { id: string }) => p.id === inUseLut.preset.id),
      false
    );

    // 7. Built-in presets: only lut_original protected (400); other defaults can be permanently deleted
    const delOrig = await fetch(`${srv.baseUrl}/api/admin/luts/lut_original`, {
      method: 'DELETE',
    });
    assert.equal(delOrig.status, 400);

    const delBuiltin = await fetch(`${srv.baseUrl}/api/admin/luts/lut_warm_film`, {
      method: 'DELETE',
    });
    assert.equal(delBuiltin.status, 200);
    const delBuiltinJson = await delBuiltin.json();
    assert.equal(delBuiltinJson.ok, true);
    assert.equal(delBuiltinJson.mode, 'hard');
    assert.equal(delBuiltinJson.deleted_id, 'lut_warm_film');
    assert.equal(fs.existsSync(warmFilmCubePath), false, 'Deleted default .cube file should be removed');

    // Simulate server restart: ensureDefaultColorPresets must NOT re-insert deleted default LUTs
    ensureDefaultColorPresets(srv.db);
    const afterRestartList = await fetch(`${srv.baseUrl}/api/admin/luts?includeInactive=true`).then((r) =>
      r.json()
    );
    assert.equal(afterRestartList.presets.length, 6);
    assert.equal(
      afterRestartList.presets.some((p: { id: string }) => p.id === 'lut_warm_film'),
      false,
      'Deleted default LUT must not reappear after server restart'
    );
    assert.equal(
      afterRestartList.presets.some((p: { id: string }) => p.id === 'lut_original'),
      true,
      'Original fallback LUT must remain present'
    );

    // 8. 300 DPI render referencing a deleted LUT must safely fallback to original without throwing
    const fallbackRender = await renderNonDestructivePrint(srv.db, {
      jobId: 'job_deleted_lut_fallback',
      frameId: 'frm_4x6_4',
      editConfig: {
        preset_id: 'lut_warm_film',
        apply_to_all: true,
        sliders: { brightness: 0, contrast: 0, temperature: 0, skin_smooth: 0, mirror: false },
        slots: [
          { slot_id: 'slot-1', photo_id: phoRes.photo.id, zoom: 1, offset_x: 0, offset_y: 0, rotation: 0 },
        ],
      },
    });
    assert.equal(fallbackRender.dpi, 300);
    assert.equal(fs.existsSync(fallbackRender.diskPath), true);
    try {
      fs.unlinkSync(fallbackRender.diskPath);
    } catch {
      // ignore
    }
  } finally {
    await srv.close();
    for (const p of createdCubePaths) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
    if (hadWarmFilmCube && prevWarmFilmCube) {
      try {
        fs.writeFileSync(warmFilmCubePath, prevWarmFilmCube);
      } catch {
        // ignore
      }
    }
    if (hadCustomSample && prevCustomSample) {
      try {
        fs.writeFileSync(customSamplePath, prevCustomSample);
      } catch {
        // ignore Windows file lock during test teardown
      }
    } else if (!hadCustomSample && fs.existsSync(customSamplePath)) {
      try {
        fs.unlinkSync(customSamplePath);
      } catch {
        // ignore
      }
    }
  }
});

test('Ghost Session prevention: soft-delete, editing transition, archive, and force-unlock release room consistently', async () => {
  const srv = await startTestServer();
  try {
    // Ensure seeded demo shooting sessions are cleared first so room_1 starts idle
    const initUnlock = await fetch(`${srv.baseUrl}/api/rooms/room_1/force-unlock`, {
      method: 'POST',
    });
    assert.equal(initUnlock.status, 200);

    const createCashOrder = async (name: string) => {
      const res = await fetch(`${srv.baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: name,
          customer_phone: '0901234567',
          room_id: null,
          package_id: 'pkg_basic',
          people_count: 2,
          payment_method: 'CASH',
        }),
      });
      assert.equal(res.status, 201);
      return (await res.json()).order as { id: string; order_code: string; pin_code: string };
    };

    const getRoom1 = async () => {
      const res = await fetch(`${srv.baseUrl}/api/rooms`);
      assert.equal(res.status, 200);
      const data = await res.json();
      return data.rooms.find((r: { id: string }) => r.id === 'room_1') as {
        id: string;
        live_status: string;
        active_order: { id: string; order_code: string } | null;
      };
    };

    // --- Case 1: Soft-deleting an active shooting order frees room_1 so a new order can enter PIN on room_1 ---
    const ord1 = await createCashOrder('Khách Ghost 1');
    const start1 = await fetch(`${srv.baseUrl}/api/kiosk/start-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: ord1.pin_code, room_id: 'room_1' }),
    });
    assert.equal(start1.status, 200);

    const roomBusy = await getRoom1();
    assert.equal(roomBusy.live_status, 'shooting');
    assert.equal(roomBusy.active_order?.id, ord1.id);

    const softDel = await fetch(`${srv.baseUrl}/api/orders/${ord1.id}/soft-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delete_temp_files: false }),
    });
    assert.equal(softDel.status, 200);

    const roomAfterDel = await getRoom1();
    assert.equal(roomAfterDel.live_status, 'idle');
    assert.equal(roomAfterDel.active_order, null);

    const shootingAfterDel = await fetch(`${srv.baseUrl}/api/orders?status=shooting`).then((r) => r.json());
    assert.equal(shootingAfterDel.orders.length, 0);

    // New order enters PIN on room_1 -> verify-pin and start-session must both succeed
    const ord2 = await createCashOrder('Khách Mới 2');
    const verify2 = await fetch(`${srv.baseUrl}/api/kiosk/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: ord2.pin_code, room_id: 'room_1' }),
    });
    assert.equal(verify2.status, 200);

    const start2 = await fetch(`${srv.baseUrl}/api/kiosk/start-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: ord2.pin_code, room_id: 'room_1' }),
    });
    assert.equal(start2.status, 200);

    // --- Case 2: Transitioning shooting order to 'editing' (Chờ chỉnh ảnh) must immediately release room_1 ---
    const toEditing = await fetch(`${srv.baseUrl}/api/orders/${ord2.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'editing' }),
    });
    assert.equal(toEditing.status, 200);

    const roomAfterEditing = await getRoom1();
    assert.equal(roomAfterEditing.live_status, 'idle');
    assert.equal(roomAfterEditing.active_order, null);

    const ord3 = await createCashOrder('Khách Mới 3');
    const adminStart3 = await fetch(`${srv.baseUrl}/api/orders/${ord3.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'shooting', room_id: 'room_1' }),
    });
    assert.equal(adminStart3.status, 200);

    // --- Case 3: Archiving an active shooting order must NOT leave a ghost session ---
    const archive3 = await fetch(`${srv.baseUrl}/api/orders/${ord3.id}/archive`, {
      method: 'POST',
    });
    assert.equal(archive3.status, 200);

    const roomAfterArchive = await getRoom1();
    assert.equal(roomAfterArchive.live_status, 'idle');
    assert.equal(roomAfterArchive.active_order, null);

    const ord4 = await createCashOrder('Khách Mới 4');
    const start4 = await fetch(`${srv.baseUrl}/api/kiosk/start-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: ord4.pin_code, room_id: 'room_1' }),
    });
    assert.equal(start4.status, 200);

    // --- Case 4: Force Unlock room_1 releases active shooting order & allows next order ---
    const unlockRes = await fetch(`${srv.baseUrl}/api/rooms/room_1/force-unlock`, {
      method: 'POST',
    });
    assert.equal(unlockRes.status, 200);
    const unlockJson = await unlockRes.json();
    assert.equal(unlockJson.ok, true);
    assert.equal(unlockJson.room.live_status, 'idle');
    assert.equal(unlockJson.room.active_order, null);
    assert.equal(unlockJson.released_orders.length, 1);
    assert.equal(unlockJson.released_orders[0].id, ord4.id);

    const ord5 = await createCashOrder('Khách Mới 5');
    const verify5 = await fetch(`${srv.baseUrl}/api/kiosk/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: ord5.pin_code, room_id: 'room_1' }),
    });
    assert.equal(verify5.status, 200);
  } finally {
    await srv.close();
  }
});

test('Mobile QR upload-edited saves to Storage/Orders/{PIN}/CustomerUploaded, renders 300 DPI print & updates without duplicates', async () => {
  const srv = await startTestServer();
  let createdPin = '';
  try {
    const createRes = await fetch(`${srv.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách Chỉnh App Ngoài',
        customer_phone: '0909111222',
        package_id: 'pkg_basic',
        people_count: 2,
        payment_method: 'CASH',
      }),
    });
    assert.equal(createRes.status, 201);
    const { order } = await createRes.json();
    createdPin = String(order.pin_code);

    // Ensure room_1 is free from seeded demo order, start shooting, capture 1 studio photo, then finish
    await fetch(`${srv.baseUrl}/api/rooms/room_1/force-unlock`, { method: 'POST' });
    const startRes = await fetch(`${srv.baseUrl}/api/kiosk/start-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: order.pin_code, room_id: 'room_1' }),
    });
    assert.equal(startRes.status, 200);

    const capRes = await fetch(`${srv.baseUrl}/api/photos/simulate-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: order.id }),
    });
    assert.equal(capRes.status, 201);
    const { photo: studioPhoto } = await capRes.json();

    const finishRes = await fetch(`${srv.baseUrl}/api/kiosk/finish-shooting`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: order.id, room_id: 'room_1' }),
    });
    assert.equal(finishRes.status, 200);
    const finishJson = await finishRes.json();
    const editToken = String(finishJson.edit_token);

    // 1. Upload an edited photo from phone via FormData
    const editedJpg = await sharp({
      create: { width: 1200, height: 1600, channels: 3, background: { r: 245, g: 190, b: 210 } },
    })
      .jpeg({ quality: 92 })
      .toBuffer();

    const form = new FormData();
    form.append('files', new Blob([new Uint8Array(editedJpg)], { type: 'image/jpeg' }), 'edited_1.jpg');

    const upRes = await fetch(`${srv.baseUrl}/api/mobile/session/${editToken}/upload-edited`, {
      method: 'POST',
      body: form,
    });
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json();
    assert.equal(upJson.ok, true);
    assert.equal(upJson.uploaded.length, 1);
    const uploadedPhoto = upJson.uploaded[0];
    assert.ok(uploadedPhoto.file_url.includes(`/storage/orders/${createdPin}/CustomerUploaded/`));
    assert.ok(upJson.session.drive_sync);
    assert.equal(upJson.session.drive_sync.total_photos, 1);

    // Verify file actually exists on disk under Storage/Orders/{PIN}/CustomerUploaded
    const expectedDir = path.join(STORAGE_ORDERS_DIR, createdPin, 'CustomerUploaded');
    assert.ok(fs.existsSync(expectedDir));

    // 2. Submit print mixing uploaded edited photo + studio original photo
    const frame = upJson.session.frames[0];
    assert.ok(frame && frame.slots.length > 0);

    const slotTransforms = frame.slots.map((s: { id: string }, idx: number) => ({
      slot_id: s.id,
      photo_id: idx === 0 ? uploadedPhoto.id : studioPhoto.id,
      zoom: 1.1,
      offset_x: 0,
      offset_y: 0,
      rotation: 0,
    }));

    const submit1 = await fetch(`${srv.baseUrl}/api/mobile/session/${editToken}/submit-print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selected_photo_ids: [uploadedPhoto.id, studioPhoto.id],
        edits_per_photo: {},
        frame_id: frame.id,
        slot_transforms: slotTransforms,
        print_copies: 2,
      }),
    });
    assert.equal(submit1.status, 201);
    const submit1Json = await submit1.json();
    assert.equal(submit1Json.ok, true);
    assert.equal(submit1Json.updated, false);
    assert.equal(submit1Json.render_meta.dpi, 300);
    assert.equal(submit1Json.session.order.status, 'waiting_print');
    const firstJobId = submit1Json.print_job.id;

    // 3. Update print while still waiting_print -> must overwrite existing print_job, no duplicate!
    const submit2 = await fetch(`${srv.baseUrl}/api/mobile/session/${editToken}/submit-print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selected_photo_ids: [uploadedPhoto.id],
        edits_per_photo: {},
        frame_id: frame.id,
        slot_transforms: slotTransforms,
        print_copies: 3,
      }),
    });
    assert.equal(submit2.status, 200);
    const submit2Json = await submit2.json();
    assert.equal(submit2Json.ok, true);
    assert.equal(submit2Json.updated, true);
    assert.equal(submit2Json.print_job.id, firstJobId);
    assert.equal(submit2Json.print_job.copies, 3);
    assert.equal(submit2Json.session.print_jobs.length, 1);

    // 4. Delete uploaded photo works before printed
    const delRes = await fetch(
      `${srv.baseUrl}/api/mobile/session/${editToken}/upload-edited/${uploadedPhoto.id}`,
      { method: 'DELETE' }
    );
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.session.customer_uploads.length, 0);
  } finally {
    await srv.close();
    if (createdPin) {
      const cleanupDir = path.join(STORAGE_ORDERS_DIR, createdPin);
      if (fs.existsSync(cleanupDir)) {
        fs.rmSync(cleanupDir, { recursive: true, force: true });
      }
    }
  }
});

test('Mobile QR Studio Film 3D LUTs: public list, real .cube preview, 300 DPI intensity render & safe deleted-LUT fallback', async () => {
  const srv = await startTestServer();
  try {
    const createRes = await fetch(`${srv.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Khách Test Film LUT',
        customer_phone: '0909888777',
        package_id: 'pkg_basic',
        people_count: 1,
        payment_method: 'CASH',
      }),
    });
    assert.equal(createRes.status, 201);
    const { order } = await createRes.json();

    const orderId = order.id;
    const pin = order.pin_code;

    await fetch(`${srv.baseUrl}/api/rooms/room_1/force-unlock`, { method: 'POST' });
    const startRes = await fetch(`${srv.baseUrl}/api/kiosk/start-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_code: pin, room_id: 'room_1' }),
    });
    assert.equal(startRes.status, 200);

    const capRes = await fetch(`${srv.baseUrl}/api/photos/simulate-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: orderId }),
    });
    assert.equal(capRes.status, 201);

    const finishRes = await fetch(`${srv.baseUrl}/api/kiosk/finish-shooting`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: orderId, room_id: 'room_1' }),
    });
    assert.equal(finishRes.status, 200);
    const finished = await finishRes.json();
    const editToken = String(finished.edit_token);

    // 1. Public LUT list starts with fixed "Gốc" (id: null, is_default: true) + enabled studio LUTs
    const lutsRes = await fetch(`${srv.baseUrl}/api/mobile/session/${editToken}/luts`);
    assert.equal(lutsRes.status, 200);
    const lutsJson = await lutsRes.json();
    assert.ok(Array.isArray(lutsJson.luts) && lutsJson.luts.length >= 2);
    assert.equal(lutsJson.luts[0].id, null);
    assert.equal(lutsJson.luts[0].name, 'Gốc');
    assert.equal(lutsJson.luts[0].is_default, true);

    const bwLut = lutsJson.luts.find((l: { id: string | null }) => l.id === 'lut_classic_bw') ?? lutsJson.luts[1];
    assert.ok(bwLut?.id);

    // 2. Public LUT thumbnail works
    const thumbRes = await fetch(`${srv.baseUrl}${bwLut.thumbnail_url}`);
    assert.equal(thumbRes.status, 200);
    assert.equal(thumbRes.headers.get('content-type'), 'image/jpeg');

    // 3. Real .cube photo-preview endpoint returns valid JPEG and alters image vs original
    const sessionRes = await fetch(`${srv.baseUrl}/api/mobile/session/${editToken}`).then((r) => r.json());
    const photo = sessionRes.photos[0];
    const frame = sessionRes.frames[0];
    assert.ok(Array.isArray(sessionRes.luts) && sessionRes.luts[0].id === null);

    const origPrev = await fetch(
      `${srv.baseUrl}/api/mobile/session/${editToken}/photo-preview?photoId=${encodeURIComponent(photo.id)}&lutId=lut_original&intensity=100`
    );
    assert.equal(origPrev.status, 200);
    const origBuf = Buffer.from(await origPrev.arrayBuffer());

    const lutPrev = await fetch(
      `${srv.baseUrl}/api/mobile/session/${editToken}/photo-preview?photoId=${encodeURIComponent(photo.id)}&lutId=${encodeURIComponent(bwLut.id)}&intensity=85`
    );
    assert.equal(lutPrev.status, 200);
    const lutBuf = Buffer.from(await lutPrev.arrayBuffer());
    assert.notDeepEqual(origBuf, lutBuf);

    // 4. Submit print with film_mode='all', frame_lut_id, frame_lut_intensity=80 -> 300 DPI + saved_edit preserved
    const slotTransforms = frame.slots.map((s: { id: string }) => ({
      slot_id: s.id,
      photo_id: photo.id,
      zoom: 1,
      offset_x: 0,
      offset_y: 0,
      rotation: 0,
      lut_id: bwLut.id,
      lut_intensity: 80,
    }));

    const submitFilm = await fetch(`${srv.baseUrl}/api/mobile/session/${editToken}/submit-print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selected_photo_ids: [photo.id],
        edits_per_photo: {},
        frame_id: frame.id,
        slot_transforms: slotTransforms,
        print_copies: 2,
        film_mode: 'all',
        frame_lut_id: bwLut.id,
        frame_lut_intensity: 80,
      }),
    });
    assert.equal(submitFilm.status, 201);
    const submitFilmJson = await submitFilm.json();
    assert.equal(submitFilmJson.render_meta.dpi, 300);
    assert.equal(submitFilmJson.session.saved_edit.film_mode, 'all');
    assert.equal(submitFilmJson.session.saved_edit.frame_lut_id, bwLut.id);
    assert.equal(submitFilmJson.session.saved_edit.frame_lut_intensity, 80);

    // 5. Deleted/missing lut_id in per_slot mode falls back safely to original without error
    const submitFallback = await fetch(`${srv.baseUrl}/api/mobile/session/${editToken}/submit-print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selected_photo_ids: [photo.id],
        edits_per_photo: {},
        frame_id: frame.id,
        slot_transforms: frame.slots.map((s: { id: string }, idx: number) => ({
          slot_id: s.id,
          photo_id: photo.id,
          zoom: 1,
          offset_x: 0,
          offset_y: 0,
          rotation: 0,
          lut_id: idx === 0 ? 'lut_deleted_nonexistent' : null,
          lut_intensity: 100,
        })),
        print_copies: 2,
        film_mode: 'per_slot',
        frame_lut_id: null,
        frame_lut_intensity: 100,
      }),
    });
    assert.equal(submitFallback.status, 200);
    const submitFallbackJson = await submitFallback.json();
    assert.equal(submitFallbackJson.ok, true);
    assert.equal(submitFallbackJson.updated, true);
    assert.equal(submitFallbackJson.render_meta.dpi, 300);
  } finally {
    await srv.close();
  }
});
