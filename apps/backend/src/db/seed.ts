import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createDatabase, FRAMES_UPLOAD_DIR, LUTS_UPLOAD_DIR } from './connection.js';
import { createSampleFramePng, detectTransparentSlots } from '../services/frame-detector.service.js';
import { BUILT_IN_LUT_PRESETS, buildCubeFileText } from '../services/lut.service.js';
import { generatePairingCode, generateSessionToken } from '../services/pin.service.js';
import { nowVnIso } from '../services/time.service.js';

export const DEFAULT_STUDIO_ID = 'studio_main';

export function ensureDefaultColorPresets(db: DatabaseSync): void {
  const studio = db
    .prepare('SELECT id, default_luts_initialized FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { id: string; default_luts_initialized?: number } | undefined;
  if (!studio) return;

  fs.mkdirSync(LUTS_UPLOAD_DIR, { recursive: true });
  const insertPreset = db.prepare(
    `INSERT OR IGNORE INTO color_presets (
      id, studio_id, name, slug, cube_file_url, preview_css_filter, badge_color, is_active, sort_order, is_builtin, original_filename, lut_size
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, 17)`
  );
  const markBuiltin = db.prepare(
    `UPDATE color_presets
     SET is_builtin = 1,
         original_filename = COALESCE(original_filename, ?),
         lut_size = COALESCE(lut_size, 17)
     WHERE id = ?`
  );

  const ensureOne = (def: (typeof BUILT_IN_LUT_PRESETS)[number]) => {
    const diskPath = path.join(LUTS_UPLOAD_DIR, def.filename);
    if (!fs.existsSync(diskPath)) {
      fs.writeFileSync(diskPath, buildCubeFileText(def, 17), 'utf-8');
    }
    insertPreset.run(
      def.id,
      DEFAULT_STUDIO_ID,
      def.name,
      def.slug,
      `/uploads/luts/${def.filename}`,
      def.preview_css_filter,
      def.badge_color,
      def.sort_order,
      def.filename
    );
    markBuiltin.run(def.filename, def.id);
  };

  // Only seed all default LUTs once on a fresh database so deleted defaults never reappear after restart.
  // Always keep 'lut_original' (Ảnh gốc) present as the safe no-color fallback for 300 DPI rendering.
  if (Number(studio.default_luts_initialized ?? 0) === 1) {
    const originalDef = BUILT_IN_LUT_PRESETS.find((p) => p.id === 'lut_original');
    if (originalDef) {
      const hasOriginal = db
        .prepare('SELECT id FROM color_presets WHERE id = ?')
        .get(originalDef.id);
      if (!hasOriginal) {
        ensureOne(originalDef);
      }
    }
    return;
  }

  for (const def of BUILT_IN_LUT_PRESETS) {
    ensureOne(def);
  }

  db.prepare('UPDATE studios SET default_luts_initialized = 1 WHERE id = ?').run(DEFAULT_STUDIO_ID);
}

/**
 * Seeds ONLY essential operational configuration on a brand-new database:
 * Studio info, Owner/Staff accounts, Room 1 & Room 2 (both idle), Photo Packages,
 * Vouchers (used_count = 0), Sample Frames, and Built-in LUT Color Presets.
 * NEVER creates demo orders, print jobs, photos, or logs.
 */
export function ensureOperationalDefaults(
  db: DatabaseSync,
  options?: { force?: boolean }
): void {
  const existing = db.prepare('SELECT id FROM studios WHERE id = ?').get(DEFAULT_STUDIO_ID);
  if (existing && !options?.force) {
    ensureDefaultColorPresets(db);
    return;
  }

  // 1. Studio
  db.prepare(
    `INSERT OR REPLACE INTO studios (
      id, name, brand_short, address, phone, open_hours, album_expiry_days,
      staff_pin, bank_code, bank_account_no, bank_account_name, qr_expiry_minutes,
      drive_connected, drive_email, printer_name, printer_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    DEFAULT_STUDIO_ID,
    'SNAPPEAK · SELFBOOTH STUDIO',
    'SNAPPEAK',
    '39 Phùng Hưng, Hoàn Kiếm, Hà Nội',
    '0342 216 669',
    '09:00 - 22:00',
    7,
    '123456',
    'MB',
    '0342216669',
    'SNAPPEAK SELFBOOTH STUDIO',
    15,
    0,
    null,
    'Canon SELPHY / Epson L8050',
    'online'
  );

  // 2. Users (Owner & Staff)
  const insertUser = db.prepare(
    `INSERT OR IGNORE INTO users (id, studio_id, email, name, role, is_active)
     VALUES (?, ?, ?, ?, ?, 1)`
  );
  insertUser.run('usr_owner', DEFAULT_STUDIO_ID, 'chu.studio@gmail.com', 'Nguyễn Quốc Anh', 'owner');
  insertUser.run('usr_staff_1', DEFAULT_STUDIO_ID, 'minhanh.snappeak@gmail.com', 'Minh Anh', 'staff');

  // 3. Rooms (2 Canon EOS R50 Booths — both clean & idle by default)
  const insertRoom = db.prepare(
    `INSERT OR IGNORE INTO rooms (
      id, studio_id, code, name, accent_color, camera_model, camera_status,
      device_pairing_code, device_approved, device_online, device_name,
      last_heartbeat_at, live_status, current_order_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), ?, ?)`
  );

  insertRoom.run(
    'room_1',
    DEFAULT_STUDIO_ID,
    'room-1',
    'Phòng 1',
    '#FFE066',
    'Canon EOS R50',
    'connected',
    generatePairingCode(),
    1,
    1,
    'BOOTH-PC-01 (Phòng 1)',
    'idle',
    null
  );

  insertRoom.run(
    'room_2',
    DEFAULT_STUDIO_ID,
    'room-2',
    'Phòng 2',
    '#A5D8FF',
    'Canon EOS R50',
    'connected',
    generatePairingCode(),
    1,
    1,
    'BOOTH-PC-02 (Phòng 2)',
    'idle',
    null
  );

  // 4. Packages (clear starter pricing — owner can edit freely)
  const insertPkg = db.prepare(
    `INSERT OR IGNORE INTO packages (
      id, studio_id, name, description, mode, duration_minutes, max_shots,
      selectable_photos, included_prints, default_people, extra_person_fee,
      extra_print_fee, base_price, badge_color, status, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
  );

  insertPkg.run(
    'pkg_basic',
    DEFAULT_STUDIO_ID,
    'Gói Cơ Bản',
    'Chụp tự do 15 phút, phù hợp 1-2 người, tặng kèm ảnh gốc tải qua QR.',
    'time',
    15,
    40,
    4,
    2,
    2,
    30000,
    25000,
    100000,
    '#FFF8E7',
    1
  );
  insertPkg.run(
    'pkg_couple',
    DEFAULT_STUDIO_ID,
    'Gói Couple',
    '25 phút chụp thoải mái nhiều concept, chọn 8 ảnh & in 4 tờ sắc nét.',
    'time',
    25,
    60,
    8,
    4,
    2,
    30000,
    25000,
    180000,
    '#FFE4EC',
    2
  );
  insertPkg.run(
    'pkg_family',
    DEFAULT_STUDIO_ID,
    'Gói Gia Đình',
    '30 phút cho nhóm bạn & gia đình tới 5 người, tặng khung A4 4 ảnh.',
    'time',
    30,
    80,
    12,
    4,
    5,
    25000,
    20000,
    250000,
    '#E0F2FE',
    3
  );
  insertPkg.run(
    'pkg_shots20',
    DEFAULT_STUDIO_ID,
    'Gói Nhanh 20 Tấm',
    'Tính theo số lượt bấm máy (tối đa 20 tấm), không lo áp lực đồng hồ.',
    'count',
    12,
    20,
    4,
    2,
    2,
    30000,
    25000,
    90000,
    '#E6FBF0',
    4
  );

  // 5. Starter Vouchers (used_count = 0)
  const insertVoucher = db.prepare(
    `INSERT OR IGNORE INTO vouchers (
      id, studio_id, code, description, discount_type, discount_value,
      min_order_amount, max_discount_amount, usage_limit, used_count,
      expires_at, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  );

  insertVoucher.run(
    'vch_he2026',
    DEFAULT_STUDIO_ID,
    'HE2026',
    'Ưu đãi mùa hè giảm 15% tối đa 40.000đ',
    'percent',
    15,
    100000,
    40000,
    100,
    0,
    '2027-08-31T23:59:59'
  );
  insertVoucher.run(
    'vch_giam30k',
    DEFAULT_STUDIO_ID,
    'GIAM30K',
    'Giảm thẳng 30.000đ cho đơn từ 150.000đ',
    'fixed',
    30000,
    150000,
    null,
    50,
    0,
    '2027-12-31T23:59:59'
  );
  insertVoucher.run(
    'vch_sinhnhat',
    DEFAULT_STUDIO_ID,
    'SINHNHAT',
    'Giảm 20% mừng sinh nhật khách hàng',
    'percent',
    20,
    120000,
    60000,
    30,
    0,
    '2027-12-31T23:59:59'
  );

  // 6. Real Sample Transparent PNG Frames (auto-detected via alpha channel!)
  const sampleFrames = [
    {
      id: 'frm_4x6_4',
      filename: 'sample-4x6-pastel-grid.png',
      name: 'Pastel Pop 4x6 (4 ảnh)',
      category: 'Pastel',
      paper_format: '4x6' as const,
      width: 600,
      height: 900,
      bgRgb: [255, 228, 236] as [number, number, number],
      accentRgb: [255, 224, 102] as [number, number, number],
      cutouts: [
        { x: 40, y: 50, width: 245, height: 340 },
        { x: 315, y: 50, width: 245, height: 340 },
        { x: 40, y: 420, width: 245, height: 340 },
        { x: 315, y: 420, width: 245, height: 340 },
      ],
    },
    {
      id: 'frm_2x6_strip',
      filename: 'sample-2x6-strip-3.png',
      name: 'Dải 2x6 Classic (3 ảnh)',
      category: 'Strip 2x6',
      paper_format: '2x6' as const,
      width: 300,
      height: 900,
      bgRgb: [224, 242, 254] as [number, number, number],
      accentRgb: [216, 180, 254] as [number, number, number],
      cutouts: [
        { x: 30, y: 40, width: 240, height: 225 },
        { x: 30, y: 290, width: 240, height: 225 },
        { x: 30, y: 540, width: 240, height: 225 },
      ],
    },
    {
      id: 'frm_a4_4',
      filename: 'sample-a4-family-4.png',
      name: 'Khung Gia Đình A4 (4 ảnh)',
      category: 'Gia Đình',
      paper_format: 'a4_sheet' as const,
      width: 700,
      height: 990,
      bgRgb: [255, 248, 231] as [number, number, number],
      accentRgb: [167, 243, 208] as [number, number, number],
      cutouts: [
        { x: 48, y: 55, width: 288, height: 380 },
        { x: 364, y: 55, width: 288, height: 380 },
        { x: 48, y: 465, width: 288, height: 380 },
        { x: 364, y: 465, width: 288, height: 380 },
      ],
    },
  ];

  const insertFrame = db.prepare(
    `INSERT OR IGNORE INTO frames (
      id, studio_id, name, category, paper_format, image_url,
      width_px, height_px, slots_json, a4_copies_per_sheet, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
  );

  for (const sf of sampleFrames) {
    const filePath = path.join(FRAMES_UPLOAD_DIR, sf.filename);
    const pngBuf = createSampleFramePng({
      width: sf.width,
      height: sf.height,
      bgRgb: sf.bgRgb,
      accentRgb: sf.accentRgb,
      cutouts: sf.cutouts,
    });
    fs.writeFileSync(filePath, pngBuf);
    const detected = detectTransparentSlots(pngBuf);
    const copies = sf.paper_format === '2x6' ? 4 : sf.paper_format === '4x6' ? 2 : 1;
    insertFrame.run(
      sf.id,
      DEFAULT_STUDIO_ID,
      sf.name,
      sf.category,
      sf.paper_format,
      `/uploads/frames/${sf.filename}`,
      detected.width_px,
      detected.height_px,
      JSON.stringify(detected.slots),
      copies
    );
  }

  // 7. Built-in printer-calibrated .cube 3D LUT color presets
  ensureDefaultColorPresets(db);
}

/**
 * Seeds full demo dataset INCLUDING sample orders & print jobs.
 * ONLY invoked explicitly via `npm run seed` or unit tests — NEVER on `npm start`!
 */
export function seedDatabase(
  db: DatabaseSync,
  options?: { force?: boolean; includeDemoOrders?: boolean }
): void {
  ensureOperationalDefaults(db, { force: options?.force });

  const includeDemo = options?.includeDemoOrders !== false;
  if (!includeDemo) return;

  // Mark room_1 as shooting for demo scenario
  db.prepare(
    `UPDATE rooms SET live_status = 'shooting', current_order_id = 'ord_shooting_1' WHERE id = 'room_1'`
  ).run();

  const now = Date.now();
  const paidNow = nowVnIso(new Date(now));
  const in12m40s = new Date(now + (12 * 60 + 40) * 1000).toISOString();
  const started12mAgo = new Date(now - 12 * 60 * 1000).toISOString();

  const insertOrder = db.prepare(
    `INSERT OR IGNORE INTO orders (
      id, studio_id, order_code, pin_code, pin_status, session_token,
      customer_name, customer_phone, room_id, bound_room_id, locked_room_id,
      package_id, package_name_snapshot, package_mode_snapshot,
      duration_minutes, max_shots, included_prints,
      people_count, extra_people_fee, extra_prints_count, extra_prints_fee,
      subtotal, voucher_id, voucher_code, discount_amount, total_amount, final_amount,
      payment_method, payment_status, transfer_code, paid_at, approved_by,
      booking_type, queue_number, queue_priority,
      status, started_at, ends_at, printed_at, shots_taken, drive_synced_count,
      selected_frame_id, selected_frame_label, card_tint
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?
    )`
  );

  // Waiting (3)
  insertOrder.run(
    'ord_wait_1', DEFAULT_STUDIO_ID, '#CL-8403', '482109', 'UNUSED', generateSessionToken(),
    'Nguyễn Hoàng Nam', '0912884456', null, null, null,
    'pkg_basic', 'Gói Cơ Bản', 'time',
    15, 40, 2,
    2, 0, 0, 0,
    100000, null, null, 0, 100000, 100000,
    'VIETQR', 'PAID', 'SB8403', paidNow, 'Minh Anh',
    'walkin', 3, 10,
    'waiting', null, null, null, 0, 0,
    null, null, '#FFF8E7'
  );
  insertOrder.run(
    'ord_wait_2', DEFAULT_STUDIO_ID, '#CL-8404', '739521', 'UNUSED', generateSessionToken(),
    'Trần Thu Thảo', '0983551112', null, null, null,
    'pkg_couple', 'Gói Couple', 'time',
    25, 60, 4,
    2, 0, 0, 0,
    180000, 'vch_he2026', 'HE2026', 27000, 153000, 153000,
    'VIETQR', 'PAID', 'SB8404', paidNow, 'Minh Anh',
    'walkin', 4, 5,
    'waiting', null, null, null, 0, 0,
    null, null, '#FFE4EC'
  );
  insertOrder.run(
    'ord_wait_3', DEFAULT_STUDIO_ID, '#CL-8405', '154908', 'UNUSED', generateSessionToken(),
    'Lê Minh Đức', '0904667389', null, null, null,
    'pkg_family', 'Gói Gia Đình', 'time',
    30, 80, 4,
    4, 0, 0, 0,
    250000, null, null, 0, 250000, 250000,
    'CASH', 'PAID', null, paidNow, 'Minh Anh',
    'walkin', 5, 0,
    'waiting', null, null, null, 0, 0,
    null, null, '#E0F2FE'
  );

  // Shooting (1) — active in Room 1
  insertOrder.run(
    'ord_shooting_1', DEFAULT_STUDIO_ID, '#CL-8402', '582914', 'USED', generateSessionToken(),
    'Phạm Khánh Linh', '0934998812', 'room_1', 'room_1', 'room_1',
    'pkg_couple', 'Gói Couple', 'time',
    25, 40, 4,
    2, 0, 0, 0,
    180000, null, null, 0, 180000, 180000,
    'CASH', 'PAID', null, paidNow, 'Minh Anh',
    'walkin', 2, 0,
    'shooting', started12mAgo, in12m40s, null, 24, 18,
    null, null, '#FFF6CC'
  );

  // Waiting print (2)
  insertOrder.run(
    'ord_print_1', DEFAULT_STUDIO_ID, '#CL-8400', '249103', 'USED', generateSessionToken(),
    'Đặng Gia Huy', '0977234101', 'room_1', 'room_1', 'room_1',
    'pkg_family', 'Gói Gia Đình', 'time',
    30, 80, 4,
    4, 0, 0, 0,
    250000, null, null, 0, 250000, 250000,
    'VIETQR', 'PAID', 'SB8400', paidNow, 'Minh Anh',
    'walkin', 1, 0,
    'waiting_print', null, null, null, 14, 14,
    'frm_a4_4', 'A4 - 4 ảnh (2 bản)', '#E0F4FF'
  );
  insertOrder.run(
    'ord_print_2', DEFAULT_STUDIO_ID, '#CL-8401', '815304', 'USED', generateSessionToken(),
    'Bùi Hải Yến', '0968112209', 'room_2', 'room_2', 'room_2',
    'pkg_basic', 'Gói Cơ Bản', 'time',
    15, 40, 2,
    2, 0, 0, 0,
    100000, null, null, 0, 100000, 100000,
    'CASH', 'PAID', null, paidNow, 'Minh Anh',
    'walkin', 1, 0,
    'waiting_print', null, null, null, 12, 12,
    'frm_2x6_strip', 'Dải 2x6 (2 tờ)', '#FFE8EE'
  );

  // Printed (2)
  insertOrder.run(
    'ord_done_1', DEFAULT_STUDIO_ID, '#CL-8398', '395182', 'USED', generateSessionToken(),
    'Ngô Bảo Trân', '0919002311', 'room_1', 'room_1', 'room_1',
    'pkg_basic', 'Gói Cơ Bản', 'time',
    15, 40, 2,
    2, 0, 0, 0,
    100000, null, null, 0, 100000, 100000,
    'VIETQR', 'PAID', 'SB8398', nowVnIso(new Date(now - 50 * 60 * 1000)), 'Minh Anh',
    'walkin', 1, 0,
    'printed', null, null, new Date(now - 45 * 60 * 1000).toISOString(), 18, 18,
    'frm_4x6_4', '4x6 - 4 ảnh (2 bản)', '#E6FBF0'
  );
  insertOrder.run(
    'ord_done_2', DEFAULT_STUDIO_ID, '#CL-8399', '871294', 'USED', generateSessionToken(),
    'Nguyễn Tiến Dũng', '0908543219', 'room_2', 'room_2', 'room_2',
    'pkg_couple', 'Gói Couple', 'time',
    25, 60, 4,
    2, 0, 0, 0,
    180000, null, null, 0, 180000, 180000,
    'CASH', 'PAID', null, nowVnIso(new Date(now - 75 * 60 * 1000)), 'Minh Anh',
    'walkin', 1, 0,
    'printed', null, null, new Date(now - 70 * 60 * 1000).toISOString(), 28, 28,
    'frm_4x6_4', '4x6 - 4 ảnh (4 bản)', '#E6FBF0'
  );

  // Voucher usage log sample
  db.prepare(`UPDATE vouchers SET used_count = 1 WHERE id = 'vch_he2026'`).run();
  db.prepare(
    `INSERT OR IGNORE INTO voucher_usages (id, voucher_id, order_id, customer_name, customer_phone, discount_amount)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run('vu_1', 'vch_he2026', 'ord_wait_2', 'Trần Thu Thảo', '0983551112', 27000);

  // Central Print Queue jobs
  const insertJob = db.prepare(
    `INSERT OR IGNORE INTO print_jobs (
      id, order_id, room_id, room_name, frame_id, frame_name,
      paper_format, copies, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertJob.run('pj_1', 'ord_print_1', 'room_1', 'Phòng 1', 'frm_a4_4', 'Khung Gia Đình A4 (4 ảnh)', 'a4_sheet', 2, 'queued');
  insertJob.run('pj_2', 'ord_print_2', 'room_2', 'Phòng 2', 'frm_2x6_strip', 'Dải 2x6 Classic (3 ảnh)', '2x6', 2, 'queued');
}

// Run directly via `npm run seed`
const isDirectRun = process.argv[1] && process.argv[1].includes('seed');
if (isDirectRun) {
  const db = createDatabase();
  seedDatabase(db, { force: true, includeDemoOrders: true });
  console.log('✅ Seeded Selfbooth Studio database (including demo orders) successfully.');
  db.close();
}
