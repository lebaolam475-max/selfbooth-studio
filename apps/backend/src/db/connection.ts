import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = process.env.SELFBOOTH_DATA_DIR
  ? path.resolve(process.env.SELFBOOTH_DATA_DIR)
  : path.resolve(__dirname, '../../data');

export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const FRAMES_UPLOAD_DIR = path.join(UPLOADS_DIR, 'frames');
export const PHOTOS_UPLOAD_DIR = path.join(UPLOADS_DIR, 'photos');
export const RENDERS_UPLOAD_DIR = path.join(UPLOADS_DIR, 'renders');
export const LUTS_UPLOAD_DIR = path.join(UPLOADS_DIR, 'luts');
export const LUT_PREVIEW_CACHE_DIR = path.join(LUTS_UPLOAD_DIR, '_cache');
export const ALBUM_ASSETS_DIR = path.join(UPLOADS_DIR, 'album');
export const ALBUM_COVERS_DIR = path.join(ALBUM_ASSETS_DIR, 'covers');
export const ALBUM_MUSIC_DIR = path.join(ALBUM_ASSETS_DIR, 'music');
export const STORAGE_ORDERS_DIR = process.env.SELFBOOTH_STORAGE_ORDERS_DIR
  ? path.resolve(process.env.SELFBOOTH_STORAGE_ORDERS_DIR)
  : path.resolve(__dirname, '../../../../Storage/Orders');

export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(FRAMES_UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(PHOTOS_UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(RENDERS_UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(LUTS_UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(LUT_PREVIEW_CACHE_DIR, { recursive: true });
  fs.mkdirSync(ALBUM_COVERS_DIR, { recursive: true });
  fs.mkdirSync(ALBUM_MUSIC_DIR, { recursive: true });
  fs.mkdirSync(STORAGE_ORDERS_DIR, { recursive: true });
}

export function createDatabase(dbPath?: string): DatabaseSync {
  ensureDataDirs();
  const targetPath = dbPath ?? path.join(DATA_DIR, 'selfbooth.db');
  const db = new DatabaseSync(targetPath);

  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
  db.exec(schemaSql);

  // Safe incremental migration for existing selfbooth.db files
  const studioCols = (
    db.prepare('PRAGMA table_info(studios)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!studioCols.includes('qr_expiry_minutes')) {
    db.exec(`ALTER TABLE studios ADD COLUMN qr_expiry_minutes INTEGER NOT NULL DEFAULT 15;`);
  }
  if (!studioCols.includes('edit_session_minutes')) {
    db.exec(`ALTER TABLE studios ADD COLUMN edit_session_minutes INTEGER NOT NULL DEFAULT 60;`);
  }
  if (!studioCols.includes('drive_mode')) {
    db.exec(`ALTER TABLE studios ADD COLUMN drive_mode TEXT NOT NULL DEFAULT 'disabled';`);
  }
  if (!studioCols.includes('drive_local_folder')) {
    db.exec(`ALTER TABLE studios ADD COLUMN drive_local_folder TEXT;`);
  }
  if (!studioCols.includes('drive_root_folder_name')) {
    db.exec(`ALTER TABLE studios ADD COLUMN drive_root_folder_name TEXT DEFAULT 'Selfbooth Studio';`);
  }
  if (!studioCols.includes('drive_oauth_client_id')) {
    db.exec(`ALTER TABLE studios ADD COLUMN drive_oauth_client_id TEXT;`);
  }
  if (!studioCols.includes('drive_oauth_client_secret')) {
    db.exec(`ALTER TABLE studios ADD COLUMN drive_oauth_client_secret TEXT;`);
  }
  if (!studioCols.includes('drive_refresh_token')) {
    db.exec(`ALTER TABLE studios ADD COLUMN drive_refresh_token TEXT;`);
  }
  if (!studioCols.includes('drive_last_sync_at')) {
    db.exec(`ALTER TABLE studios ADD COLUMN drive_last_sync_at TEXT;`);
  }
  if (!studioCols.includes('drive_last_error')) {
    db.exec(`ALTER TABLE studios ADD COLUMN drive_last_error TEXT;`);
  }
  if (!studioCols.includes('owner_password_hash')) {
    db.exec(`ALTER TABLE studios ADD COLUMN owner_password_hash TEXT;`);
  }
  if (!studioCols.includes('auth_secret')) {
    db.exec(`ALTER TABLE studios ADD COLUMN auth_secret TEXT;`);
  }
  if (!studioCols.includes('telegram_bot_token')) {
    db.exec(`ALTER TABLE studios ADD COLUMN telegram_bot_token TEXT;`);
  }
  if (!studioCols.includes('telegram_chat_id')) {
    db.exec(`ALTER TABLE studios ADD COLUMN telegram_chat_id TEXT;`);
  }
  if (!studioCols.includes('photo_printer_name')) {
    db.exec(`ALTER TABLE studios ADD COLUMN photo_printer_name TEXT NOT NULL DEFAULT '';`);
  }
  if (!studioCols.includes('photo_paper_size')) {
    db.exec(`ALTER TABLE studios ADD COLUMN photo_paper_size TEXT NOT NULL DEFAULT '4x6';`);
  }
  if (!studioCols.includes('auto_print_photo')) {
    db.exec(`ALTER TABLE studios ADD COLUMN auto_print_photo INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!studioCols.includes('receipt_printer_name')) {
    db.exec(`ALTER TABLE studios ADD COLUMN receipt_printer_name TEXT NOT NULL DEFAULT '';`);
  }
  if (!studioCols.includes('auto_print_receipt')) {
    db.exec(`ALTER TABLE studios ADD COLUMN auto_print_receipt INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!studioCols.includes('default_luts_initialized')) {
    db.exec(`ALTER TABLE studios ADD COLUMN default_luts_initialized INTEGER NOT NULL DEFAULT 0;`);
    const hasOriginalLut = db
      .prepare(`SELECT 1 FROM color_presets WHERE id = 'lut_original' LIMIT 1`)
      .get();
    if (hasOriginalLut) {
      db.exec(`UPDATE studios SET default_luts_initialized = 1;`);
    }
  }
  if (!studioCols.includes('album_theme')) {
    db.exec(`ALTER TABLE studios ADD COLUMN album_theme TEXT NOT NULL DEFAULT 'new_year';`);
  }
  if (!studioCols.includes('album_cover_url')) {
    db.exec(`ALTER TABLE studios ADD COLUMN album_cover_url TEXT;`);
  }
  if (!studioCols.includes('album_title_template')) {
    db.exec(
      `ALTER TABLE studios ADD COLUMN album_title_template TEXT NOT NULL DEFAULT 'Những mảnh ghép xinh xẻo ngày {DD/MM} tại {studioName}';`
    );
  }
  if (!studioCols.includes('album_music_enabled')) {
    db.exec(`ALTER TABLE studios ADD COLUMN album_music_enabled INTEGER NOT NULL DEFAULT 1;`);
  }
  if (!studioCols.includes('album_enable_slideshow')) {
    db.exec(`ALTER TABLE studios ADD COLUMN album_enable_slideshow INTEGER NOT NULL DEFAULT 1;`);
  }
  if (!studioCols.includes('album_enable_interactions')) {
    db.exec(`ALTER TABLE studios ADD COLUMN album_enable_interactions INTEGER NOT NULL DEFAULT 1;`);
  }
  if (!studioCols.includes('album_enable_share')) {
    db.exec(`ALTER TABLE studios ADD COLUMN album_enable_share INTEGER NOT NULL DEFAULT 1;`);
  }

  // Migrate any legacy staff accounts from users table into staff_members
  db.exec(`
    INSERT OR IGNORE INTO staff_members (id, studio_id, name, email, pin_hash, pin_updated_at, is_active, created_at)
    SELECT id, studio_id, name, email, pin_hash, pin_updated_at, is_active, created_at
    FROM users
    WHERE role = 'staff';
  `);

  const userCols = (
    db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!userCols.includes('pin_hash')) {
    db.exec(`ALTER TABLE users ADD COLUMN pin_hash TEXT;`);
  }
  if (!userCols.includes('pin_updated_at')) {
    db.exec(`ALTER TABLE users ADD COLUMN pin_updated_at TEXT;`);
  }

  // Clear legacy fake seeded Google Drive placeholder if user hasn't configured real Drive sync
  db.exec(`
    UPDATE studios
    SET drive_connected = 0,
        drive_mode = 'disabled',
        drive_email = NULL,
        drive_root_folder_id = NULL
    WHERE drive_email = 'studio.snappeak@gmail.com'
      AND (drive_refresh_token IS NULL OR drive_refresh_token = '')
      AND (drive_local_folder IS NULL OR drive_local_folder = '');
  `);

  const orderCols = (
    db.prepare('PRAGMA table_info(orders)').all() as Array<{ name: string }>
  ).map((c) => c.name);

  if (!orderCols.includes('pin_status')) {
    db.exec(`ALTER TABLE orders ADD COLUMN pin_status TEXT NOT NULL DEFAULT 'UNUSED';`);
    db.exec(`UPDATE orders SET pin_status = 'USED' WHERE status IN ('shooting', 'waiting_print', 'printed');`);
    db.exec(`UPDATE orders SET pin_status = 'CANCELLED' WHERE status = 'cancelled';`);
  }
  if (!orderCols.includes('bound_room_id')) {
    db.exec(`ALTER TABLE orders ADD COLUMN bound_room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL;`);
    db.exec(`UPDATE orders SET bound_room_id = locked_room_id WHERE locked_room_id IS NOT NULL;`);
  }
  if (!orderCols.includes('recovery_token')) {
    db.exec(`ALTER TABLE orders ADD COLUMN recovery_token TEXT;`);
  }
  if (!orderCols.includes('recovery_expires_at')) {
    db.exec(`ALTER TABLE orders ADD COLUMN recovery_expires_at TEXT;`);
  }

  // Migrate orders table if still using legacy schema or missing archive/soft-delete columns & VOIDED/deleted CHECKs
  const ordersTableInfo = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'`)
    .get() as { sql?: string } | undefined;
  const ordersSql = ordersTableInfo?.sql ?? '';
  const hasTransferCode = orderCols.includes('transfer_code');
  const hasPaidAt = orderCols.includes('paid_at');
  const hasFinalAmount = orderCols.includes('final_amount');
  const hasHiddenFromBoard = orderCols.includes('hidden_from_board');
  const hasArchivedAt = orderCols.includes('archived_at');
  const hasDeletedAt = orderCols.includes('deleted_at');
  const hasPreviousStatus = orderCols.includes('previous_status');
  const hasPreviousPaymentStatus = orderCols.includes('previous_payment_status');
  const hasPreviousPinStatus = orderCols.includes('previous_pin_status');

  const needsOrdersRebuild =
    !hasTransferCode ||
    !hasPaidAt ||
    !hasFinalAmount ||
    !hasHiddenFromBoard ||
    !hasArchivedAt ||
    !hasDeletedAt ||
    !hasPreviousStatus ||
    !hasPreviousPaymentStatus ||
    !hasPreviousPinStatus ||
    !ordersSql.includes('PENDING_PAYMENT') ||
    !ordersSql.includes("'VOIDED'") ||
    !ordersSql.includes("'deleted'") ||
    !ordersSql.includes("'editing'");

  if (needsOrdersRebuild) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      const selFinalAmount = hasFinalAmount ? 'final_amount' : 'total_amount';
      const selTransferCode = hasTransferCode ? 'transfer_code' : 'NULL';
      const selQrExpiresAt = orderCols.includes('qr_expires_at') ? 'qr_expires_at' : 'NULL';
      const selPaidAt = hasPaidAt
        ? 'paid_at'
        : `CASE WHEN LOWER(payment_status) = 'paid' THEN replace(created_at, ' ', 'T') || '+07:00' ELSE NULL END`;
      const selApprovedBy = orderCols.includes('approved_by')
        ? 'approved_by'
        : `CASE WHEN LOWER(payment_status) = 'paid' THEN 'Hệ thống' ELSE NULL END`;
      const selPaymentRef = orderCols.includes('payment_reference') ? 'payment_reference' : 'NULL';
      const selProviderTxId = orderCols.includes('provider_tx_id') ? 'provider_tx_id' : 'NULL';
      const selHiddenFromBoard = hasHiddenFromBoard ? 'COALESCE(hidden_from_board, 0)' : '0';
      const selArchivedAt = hasArchivedAt ? 'archived_at' : 'NULL';
      const selDeletedAt = hasDeletedAt ? 'deleted_at' : 'NULL';
      const selPrevStatus = hasPreviousStatus ? 'previous_status' : 'NULL';
      const selPrevPaymentStatus = hasPreviousPaymentStatus ? 'previous_payment_status' : 'NULL';
      const selPrevPinStatus = hasPreviousPinStatus ? 'previous_pin_status' : 'NULL';

      db.exec(`
        CREATE TABLE orders_v3 (
          id TEXT PRIMARY KEY,
          studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
          order_code TEXT NOT NULL UNIQUE,
          pin_code TEXT,
          pin_status TEXT NOT NULL DEFAULT 'LOCKED_UNPAID' CHECK (pin_status IN ('LOCKED_UNPAID', 'UNUSED', 'USED', 'CANCELLED', 'VOIDED')),
          session_token TEXT NOT NULL UNIQUE,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
          bound_room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
          locked_room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
          recovery_token TEXT,
          recovery_expires_at TEXT,
          package_id TEXT NOT NULL REFERENCES packages(id),
          package_name_snapshot TEXT NOT NULL,
          package_mode_snapshot TEXT NOT NULL CHECK (package_mode_snapshot IN ('time', 'count')),
          duration_minutes INTEGER NOT NULL DEFAULT 15,
          max_shots INTEGER NOT NULL DEFAULT 40,
          included_prints INTEGER NOT NULL DEFAULT 2,
          people_count INTEGER NOT NULL DEFAULT 2,
          extra_people_fee INTEGER NOT NULL DEFAULT 0,
          extra_prints_count INTEGER NOT NULL DEFAULT 0,
          extra_prints_fee INTEGER NOT NULL DEFAULT 0,
          subtotal INTEGER NOT NULL,
          voucher_id TEXT REFERENCES vouchers(id) ON DELETE SET NULL,
          voucher_code TEXT,
          discount_amount INTEGER NOT NULL DEFAULT 0,
          total_amount INTEGER NOT NULL,
          final_amount INTEGER NOT NULL DEFAULT 0,
          payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'VIETQR')),
          payment_status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (payment_status IN ('PENDING_PAYMENT', 'PAID', 'CANCELLED', 'EXPIRED', 'REFUNDED', 'VOIDED')),
          transfer_code TEXT UNIQUE,
          qr_expires_at TEXT,
          paid_at TEXT,
          approved_by TEXT,
          payment_reference TEXT,
          provider_tx_id TEXT UNIQUE,
          booking_type TEXT NOT NULL DEFAULT 'walkin' CHECK (booking_type IN ('walkin', 'queue', 'scheduled')),
          scheduled_at TEXT,
          queue_number INTEGER NOT NULL,
          queue_priority INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment', 'waiting', 'shooting', 'editing', 'waiting_print', 'printed', 'cancelled', 'expired', 'deleted')),
          started_at TEXT,
          ends_at TEXT,
          completed_at TEXT,
          printed_at TEXT,
          shots_taken INTEGER NOT NULL DEFAULT 0,
          drive_synced_count INTEGER NOT NULL DEFAULT 0,
          drive_folder_id TEXT,
          selected_frame_id TEXT REFERENCES frames(id) ON DELETE SET NULL,
          selected_frame_label TEXT,
          card_tint TEXT NOT NULL DEFAULT '#FFF8E7',
          notes TEXT DEFAULT '',
          event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
          hidden_from_board INTEGER NOT NULL DEFAULT 0,
          archived_at TEXT,
          deleted_at TEXT,
          previous_status TEXT,
          previous_payment_status TEXT,
          previous_pin_status TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        INSERT INTO orders_v3 (
          id, studio_id, order_code, pin_code, pin_status, session_token,
          customer_name, customer_phone, room_id, bound_room_id, locked_room_id,
          recovery_token, recovery_expires_at,
          package_id, package_name_snapshot, package_mode_snapshot,
          duration_minutes, max_shots, included_prints,
          people_count, extra_people_fee, extra_prints_count, extra_prints_fee,
          subtotal, voucher_id, voucher_code, discount_amount, total_amount, final_amount,
          payment_method, payment_status, transfer_code, qr_expires_at, paid_at, approved_by, payment_reference, provider_tx_id,
          booking_type, scheduled_at, queue_number, queue_priority,
          status, started_at, ends_at, completed_at, printed_at,
          shots_taken, drive_synced_count, drive_folder_id,
          selected_frame_id, selected_frame_label, card_tint, notes, event_id,
          hidden_from_board, archived_at, deleted_at,
          previous_status, previous_payment_status, previous_pin_status,
          created_at, updated_at
        )
        SELECT
          id, studio_id, order_code,
          CASE WHEN LOWER(payment_status) = 'pending' THEN NULL ELSE pin_code END,
          CASE
            WHEN LOWER(payment_status) = 'pending' THEN 'LOCKED_UNPAID'
            WHEN pin_status IN ('LOCKED_UNPAID', 'UNUSED', 'USED', 'CANCELLED', 'VOIDED') THEN pin_status
            ELSE 'UNUSED'
          END,
          session_token,
          customer_name, customer_phone, room_id, bound_room_id, locked_room_id,
          recovery_token, recovery_expires_at,
          package_id, package_name_snapshot, package_mode_snapshot,
          duration_minutes, max_shots, included_prints,
          people_count, extra_people_fee, extra_prints_count, extra_prints_fee,
          subtotal, voucher_id, voucher_code, discount_amount, total_amount, ${selFinalAmount},
          CASE WHEN LOWER(payment_method) = 'vietqr' THEN 'VIETQR' ELSE 'CASH' END,
          CASE
            WHEN LOWER(payment_status) = 'paid' THEN 'PAID'
            WHEN LOWER(payment_status) = 'pending' THEN 'PENDING_PAYMENT'
            WHEN LOWER(payment_status) = 'refunded' THEN 'REFUNDED'
            WHEN UPPER(payment_status) IN ('PENDING_PAYMENT', 'PAID', 'CANCELLED', 'EXPIRED', 'REFUNDED', 'VOIDED') THEN UPPER(payment_status)
            ELSE 'PENDING_PAYMENT'
          END,
          ${selTransferCode}, ${selQrExpiresAt}, ${selPaidAt}, ${selApprovedBy}, ${selPaymentRef}, ${selProviderTxId},
          booking_type, scheduled_at, queue_number, queue_priority,
          CASE WHEN LOWER(payment_status) = 'pending' AND status = 'waiting' THEN 'awaiting_payment' ELSE status END,
          started_at, ends_at, completed_at, printed_at,
          shots_taken, drive_synced_count, drive_folder_id,
          selected_frame_id, selected_frame_label, card_tint, notes, event_id,
          ${selHiddenFromBoard}, ${selArchivedAt}, ${selDeletedAt},
          ${selPrevStatus}, ${selPrevPaymentStatus}, ${selPrevPinStatus},
          created_at, updated_at
        FROM orders;

        DROP TABLE orders;
        ALTER TABLE orders_v3 RENAME TO orders;

        CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
        CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON orders(payment_status);
        CREATE INDEX IF NOT EXISTS idx_orders_paid_at ON orders(paid_at);
        CREATE INDEX IF NOT EXISTS idx_orders_transfer_code ON orders(transfer_code);
        CREATE INDEX IF NOT EXISTS idx_orders_pin ON orders(pin_code);
        CREATE INDEX IF NOT EXISTS idx_orders_room ON orders(room_id);
        CREATE INDEX IF NOT EXISTS idx_orders_hidden_deleted ON orders(hidden_from_board, deleted_at);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_orders_paid_at ON orders(paid_at);
    CREATE INDEX IF NOT EXISTS idx_orders_transfer_code ON orders(transfer_code);
    CREATE INDEX IF NOT EXISTS idx_orders_hidden_deleted ON orders(hidden_from_board, deleted_at);
  `);

  // Safe incremental columns for independent Mobile Editing Session (/m/s/:sessionToken)
  const latestOrderCols = (
    db.prepare('PRAGMA table_info(orders)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!latestOrderCols.includes('kiosk_finished_at')) {
    db.exec(`ALTER TABLE orders ADD COLUMN kiosk_finished_at TEXT;`);
  }
  if (!latestOrderCols.includes('mobile_session_expires_at')) {
    db.exec(`ALTER TABLE orders ADD COLUMN mobile_session_expires_at TEXT;`);
  }
  if (!latestOrderCols.includes('mobile_edit_json')) {
    db.exec(`ALTER TABLE orders ADD COLUMN mobile_edit_json TEXT;`);
  }
  if (!latestOrderCols.includes('edit_token')) {
    db.exec(`ALTER TABLE orders ADD COLUMN edit_token TEXT;`);
  }
  if (!latestOrderCols.includes('edit_token_expires_at')) {
    db.exec(`ALTER TABLE orders ADD COLUMN edit_token_expires_at TEXT;`);
  }
  if (!latestOrderCols.includes('photos_locked_at')) {
    db.exec(`ALTER TABLE orders ADD COLUMN photos_locked_at TEXT;`);
  }
  if (!latestOrderCols.includes('shift_id')) {
    db.exec(`ALTER TABLE orders ADD COLUMN shift_id TEXT REFERENCES shifts(id) ON DELETE SET NULL;`);
  }
  if (!latestOrderCols.includes('staff_id')) {
    db.exec(`ALTER TABLE orders ADD COLUMN staff_id TEXT REFERENCES staff_members(id) ON DELETE SET NULL;`);
  }
  if (!latestOrderCols.includes('drive_folder_url')) {
    db.exec(`ALTER TABLE orders ADD COLUMN drive_folder_url TEXT;`);
  }
  if (!latestOrderCols.includes('album_view_count')) {
    db.exec(`ALTER TABLE orders ADD COLUMN album_view_count INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!latestOrderCols.includes('album_heart_count')) {
    db.exec(`ALTER TABLE orders ADD COLUMN album_heart_count INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!latestOrderCols.includes('expires_at')) {
    db.exec(`ALTER TABLE orders ADD COLUMN expires_at TEXT;`);
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
    CREATE INDEX IF NOT EXISTS idx_orders_customer_phone ON orders(customer_phone);
    CREATE INDEX IF NOT EXISTS idx_customer_uploads_order ON customer_uploads(order_id);
    CREATE INDEX IF NOT EXISTS idx_album_messages_order ON album_messages(order_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_album_tracks_studio ON album_tracks(studio_id, is_default DESC, created_at DESC);
  `);

  // Default 5-day Album retention migration (upgrade legacy default 7 -> 5 and backfill orders.expires_at)
  db.exec(`UPDATE studios SET album_expiry_days = 5 WHERE album_expiry_days = 7;`);
  const ordersNeedingExpiry = db
    .prepare(
      `SELECT id, paid_at, created_at
       FROM orders
       WHERE expires_at IS NULL AND payment_status = 'PAID' AND deleted_at IS NULL`
    )
    .all() as Array<{ id: string; paid_at: string | null; created_at: string }>;
  if (ordersNeedingExpiry.length > 0) {
    const updExp = db.prepare(`UPDATE orders SET expires_at = ? WHERE id = ?`);
    for (const row of ordersNeedingExpiry) {
      const baseStr = row.paid_at || row.created_at.replace(' ', 'T');
      const baseMs = Date.parse(baseStr);
      const expIso = new Date((Number.isNaN(baseMs) ? Date.now() : baseMs) + 5 * 86400000).toISOString();
      updExp.run(expIso, row.id);
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_orders_shift ON orders(shift_id);
    CREATE INDEX IF NOT EXISTS idx_shifts_status ON shifts(status);
    CREATE INDEX IF NOT EXISTS idx_shifts_started_at ON shifts(started_at);
    CREATE INDEX IF NOT EXISTS idx_shifts_staff_id ON shifts(staff_id);
  `);

  // Migrate legacy orders that finished shooting before the EDITING status existed
  db.exec(`
    UPDATE orders
    SET status = 'editing',
        edit_token = COALESCE(edit_token, session_token),
        edit_token_expires_at = COALESCE(edit_token_expires_at, mobile_session_expires_at),
        photos_locked_at = COALESCE(photos_locked_at, kiosk_finished_at)
    WHERE status = 'shooting'
      AND kiosk_finished_at IS NOT NULL
      AND deleted_at IS NULL;
  `);

  // Safe incremental columns for color_presets (LUT metadata & soft-delete)
  const presetCols = (
    db.prepare('PRAGMA table_info(color_presets)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!presetCols.includes('is_builtin')) {
    db.exec(`ALTER TABLE color_presets ADD COLUMN is_builtin INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!presetCols.includes('original_filename')) {
    db.exec(`ALTER TABLE color_presets ADD COLUMN original_filename TEXT;`);
  }
  if (!presetCols.includes('lut_size')) {
    db.exec(`ALTER TABLE color_presets ADD COLUMN lut_size INTEGER;`);
  }
  if (!presetCols.includes('deleted_at')) {
    db.exec(`ALTER TABLE color_presets ADD COLUMN deleted_at TEXT;`);
  }

  return db;
}
