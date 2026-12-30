-- Selfbooth Studio Master Database Schema (SQLite 3 WAL)
-- Covers Phase 1 (Core + Admin), Phase 2 (Customer + Central Print), Phase 3 (Kiosk + Canon R50), Phase 4 (Drive + Events + Analytics)

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS studios (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'SNAPPEAK · SELFBOOTH STUDIO',
  brand_short TEXT NOT NULL DEFAULT 'SNAPPEAK',
  address TEXT NOT NULL DEFAULT '39 Phùng Hưng, Hoàn Kiếm, Hà Nội',
  phone TEXT NOT NULL DEFAULT '0342 216 669',
  open_hours TEXT NOT NULL DEFAULT '09:00 - 22:00',
  album_expiry_days INTEGER NOT NULL DEFAULT 5,
  edit_session_minutes INTEGER NOT NULL DEFAULT 60,
  staff_pin TEXT NOT NULL DEFAULT '123456',
  owner_password_hash TEXT,
  auth_secret TEXT,
  bank_code TEXT NOT NULL DEFAULT 'MB',
  bank_account_no TEXT NOT NULL DEFAULT '0342216669',
  bank_account_name TEXT NOT NULL DEFAULT 'SELFBOOTH STUDIO',
  qr_expiry_minutes INTEGER NOT NULL DEFAULT 15,
  drive_connected INTEGER NOT NULL DEFAULT 0,
  drive_mode TEXT NOT NULL DEFAULT 'disabled',
  drive_local_folder TEXT,
  drive_root_folder_id TEXT,
  drive_root_folder_name TEXT DEFAULT 'Selfbooth Studio',
  drive_email TEXT,
  drive_oauth_client_id TEXT,
  drive_oauth_client_secret TEXT,
  drive_refresh_token TEXT,
  drive_last_sync_at TEXT,
  drive_last_error TEXT,
  printer_name TEXT NOT NULL DEFAULT 'Canon SELPHY / Epson L8050',
  printer_status TEXT NOT NULL DEFAULT 'online',
  photo_printer_name TEXT NOT NULL DEFAULT '',
  photo_paper_size TEXT NOT NULL DEFAULT '4x6',
  auto_print_photo INTEGER NOT NULL DEFAULT 0,
  receipt_printer_name TEXT NOT NULL DEFAULT '',
  auto_print_receipt INTEGER NOT NULL DEFAULT 0,
  telegram_bot_token TEXT,
  telegram_chat_id TEXT,
  default_luts_initialized INTEGER NOT NULL DEFAULT 0,
  album_theme TEXT NOT NULL DEFAULT 'new_year',
  album_cover_url TEXT,
  album_title_template TEXT NOT NULL DEFAULT 'Những mảnh ghép xinh xẻo ngày {DD/MM} tại {studioName}',
  album_music_enabled INTEGER NOT NULL DEFAULT 1,
  album_enable_slideshow INTEGER NOT NULL DEFAULT 1,
  album_enable_interactions INTEGER NOT NULL DEFAULT 1,
  album_enable_share INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'staff')),
  avatar_url TEXT,
  pin_hash TEXT,
  pin_updated_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS staff_members (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL DEFAULT 'studio_main' REFERENCES studios(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT,
  pin_hash TEXT,
  pin_updated_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS shifts (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL DEFAULT 'studio_main' REFERENCES studios(id) ON DELETE CASCADE,
  staff_id TEXT REFERENCES staff_members(id) ON DELETE SET NULL,
  staff_name_snapshot TEXT NOT NULL,
  shift_label TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  opening_cash INTEGER NOT NULL DEFAULT 0,
  expected_cash INTEGER NOT NULL DEFAULT 0,
  expected_vietqr INTEGER NOT NULL DEFAULT 0,
  total_orders INTEGER NOT NULL DEFAULT 0,
  actual_cash_counted INTEGER,
  cash_diff INTEGER,
  handoff_note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,             -- 'room-1', 'room-2'
  name TEXT NOT NULL,                    -- 'Phòng 1', 'Phòng 2'
  accent_color TEXT NOT NULL DEFAULT '#A5D8FF',
  camera_model TEXT NOT NULL DEFAULT 'Canon EOS R50',
  camera_status TEXT NOT NULL DEFAULT 'connected' CHECK (camera_status IN ('connected', 'disconnected', 'fallback_webcam', 'error')),
  device_pairing_code TEXT,              -- XXXX-XXXX
  device_approved INTEGER NOT NULL DEFAULT 0,
  device_online INTEGER NOT NULL DEFAULT 0,
  device_name TEXT,
  last_heartbeat_at TEXT,
  live_status TEXT NOT NULL DEFAULT 'idle' CHECK (live_status IN ('idle', 'shooting', 'selecting', 'maintenance')),
  current_order_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS packages (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  mode TEXT NOT NULL CHECK (mode IN ('time', 'count')), -- 'time' (phút) | 'count' (số ảnh chụp)
  duration_minutes INTEGER NOT NULL DEFAULT 15,         -- dùng khi mode='time' (hoặc ước lượng queue)
  max_shots INTEGER NOT NULL DEFAULT 40,                -- dùng khi mode='count' hoặc giới hạn tối đa
  selectable_photos INTEGER NOT NULL DEFAULT 4,         -- số ảnh chọn để ghép khung/tải
  included_prints INTEGER NOT NULL DEFAULT 2,           -- số tờ in mặc định
  default_people INTEGER NOT NULL DEFAULT 2,            -- số người mặc định
  extra_person_fee INTEGER NOT NULL DEFAULT 30000,      -- phụ thu mỗi người thêm (VND)
  extra_print_fee INTEGER NOT NULL DEFAULT 25000,       -- phí in thêm mỗi tờ (VND)
  base_price INTEGER NOT NULL,                          -- giá gốc (VND)
  badge_color TEXT NOT NULL DEFAULT '#FFE4EC',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS vouchers (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  description TEXT DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value INTEGER NOT NULL,                      -- % (1-100) hoặc VND
  min_order_amount INTEGER NOT NULL DEFAULT 0,
  max_discount_amount INTEGER,                          -- trần giảm tối đa cho loại %
  usage_limit INTEGER,                                  -- NULL = không giới hạn
  used_count INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  expires_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS frames (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Basic',
  paper_format TEXT NOT NULL CHECK (paper_format IN ('4x6', '2x6', 'a4_sheet')),
  image_url TEXT NOT NULL,                              -- đường dẫn tương đối /uploads/frames/xxx.png
  width_px INTEGER NOT NULL,
  height_px INTEGER NOT NULL,
  slots_json TEXT NOT NULL DEFAULT '[]',                -- JSON Array of {id, x, y, width, height, rotation}
  a4_copies_per_sheet INTEGER NOT NULL DEFAULT 2,       -- số khung tự động dàn lên tờ A4
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  event_code TEXT NOT NULL UNIQUE,
  fixed_frame_id TEXT REFERENCES frames(id) ON DELETE SET NULL,
  custom_caption TEXT DEFAULT '',
  max_prints INTEGER,
  printed_count INTEGER NOT NULL DEFAULT 0,
  drive_folder_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  order_code TEXT NOT NULL UNIQUE,                      -- VD: #CL-8429
  pin_code TEXT,                                        -- NULL khi chưa thanh toán; 6 số duy nhất khi PAID
  pin_status TEXT NOT NULL DEFAULT 'LOCKED_UNPAID' CHECK (pin_status IN ('LOCKED_UNPAID', 'UNUSED', 'USED', 'CANCELLED', 'VOIDED')),
  session_token TEXT NOT NULL UNIQUE,                   -- Token cô lập WebSocket cho phòng & remote
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
  bound_room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL, -- NULL khi mới tạo; chỉ gán khi Atomic Burn
  locked_room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
  recovery_token TEXT,                                  -- Token khôi phục phiên khi treo app (không dùng lại PIN gốc)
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
  final_amount INTEGER NOT NULL DEFAULT 0,              -- Số tiền thực thu sau phụ thu & voucher
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'VIETQR')),
  payment_status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (payment_status IN ('PENDING_PAYMENT', 'PAID', 'CANCELLED', 'EXPIRED', 'REFUNDED', 'VOIDED')),
  transfer_code TEXT UNIQUE,                            -- Nội dung chuyển khoản ngắn duy nhất (VD: SB8429)
  qr_expires_at TEXT,                                   -- Thời điểm hết hạn mã VietQR (mặc định +15 phút)
  paid_at TEXT,                                         -- Thời điểm thu tiền thực tế (ISO +07:00 Asia/Ho_Chi_Minh)
  expires_at TEXT,                                      -- Thời điểm hết hạn lưu trữ Album (mặc định paid_at + 5 ngày)
  approved_by TEXT,                                     -- Tên/vai trò người duyệt hoặc WEBHOOK_AUTO
  payment_reference TEXT,                               -- Mã giao dịch ngân hàng / ghi chú đối soát
  provider_tx_id TEXT UNIQUE,                           -- ID giao dịch chống trùng lặp cho Webhook
  booking_type TEXT NOT NULL DEFAULT 'walkin' CHECK (booking_type IN ('walkin', 'queue', 'scheduled')),
  scheduled_at TEXT,
  queue_number INTEGER NOT NULL,
  queue_priority INTEGER NOT NULL DEFAULT 0,            -- Admin có thể tăng/giảm độ ưu tiên hàng chờ
  status TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment', 'waiting', 'shooting', 'editing', 'waiting_print', 'printed', 'cancelled', 'expired', 'deleted')),
  started_at TEXT,
  ends_at TEXT,
  completed_at TEXT,
  printed_at TEXT,
  shots_taken INTEGER NOT NULL DEFAULT 0,
  drive_synced_count INTEGER NOT NULL DEFAULT 0,
  drive_folder_id TEXT,
  drive_folder_url TEXT,
  selected_frame_id TEXT REFERENCES frames(id) ON DELETE SET NULL,
  selected_frame_label TEXT,
  kiosk_finished_at TEXT,
  mobile_session_expires_at TEXT,
  edit_token TEXT,
  edit_token_expires_at TEXT,
  photos_locked_at TEXT,
  mobile_edit_json TEXT,
  card_tint TEXT NOT NULL DEFAULT '#FFF8E7',
  notes TEXT DEFAULT '',
  event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
  hidden_from_board INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  deleted_at TEXT,
  previous_status TEXT,
  previous_payment_status TEXT,
  previous_pin_status TEXT,
  shift_id TEXT REFERENCES shifts(id) ON DELETE SET NULL,
  staff_id TEXT REFERENCES staff_members(id) ON DELETE SET NULL,
  album_view_count INTEGER NOT NULL DEFAULT 0,
  album_heart_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id TEXT PRIMARY KEY,
  provider_tx_id TEXT NOT NULL UNIQUE,
  transfer_code TEXT,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  amount INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS voucher_usages (
  id TEXT PRIMARY KEY,
  voucher_id TEXT NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  discount_amount INTEGER NOT NULL,
  used_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
  file_url TEXT NOT NULL,
  thumb_url TEXT NOT NULL,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  drive_file_id TEXT,
  drive_status TEXT NOT NULL DEFAULT 'pending' CHECK (drive_status IN ('pending', 'uploading', 'synced', 'failed')),
  captured_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS customer_uploads (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  original_filename TEXT NOT NULL,
  file_url TEXT NOT NULL,
  thumb_url TEXT NOT NULL,
  disk_path TEXT NOT NULL,
  width_px INTEGER NOT NULL DEFAULT 0,
  height_px INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS print_jobs (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
  room_name TEXT NOT NULL DEFAULT 'Phòng 1',
  frame_id TEXT REFERENCES frames(id) ON DELETE SET NULL,
  frame_name TEXT NOT NULL DEFAULT 'Khung 4x6 - 4 ảnh',
  paper_format TEXT NOT NULL DEFAULT '4x6',
  copies INTEGER NOT NULL DEFAULT 1,
  rendered_image_url TEXT,
  layout_payload_json TEXT DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'rendering', 'printing', 'printed', 'failed')),
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  printed_at TEXT
);

CREATE TABLE IF NOT EXISTS camera_logs (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS color_presets (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  cube_file_url TEXT NOT NULL,
  preview_css_filter TEXT NOT NULL DEFAULT 'none',
  badge_color TEXT NOT NULL DEFAULT '#FFF8E7',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_builtin INTEGER NOT NULL DEFAULT 0,
  original_filename TEXT,
  lut_size INTEGER,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS album_tracks (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL DEFAULT 'studio_main' REFERENCES studios(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  file_url TEXT NOT NULL,
  disk_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS album_messages (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL DEFAULT 'Khách ghé thăm',
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_pin ON orders(pin_code);
CREATE INDEX IF NOT EXISTS idx_orders_room ON orders(room_id);
-- idx_orders_shift is created in connection.ts after migrating legacy orders.shift_id
CREATE INDEX IF NOT EXISTS idx_shifts_status ON shifts(status);
CREATE INDEX IF NOT EXISTS idx_shifts_started_at ON shifts(started_at);
CREATE INDEX IF NOT EXISTS idx_shifts_staff_id ON shifts(staff_id);
CREATE INDEX IF NOT EXISTS idx_print_jobs_status ON print_jobs(status);
CREATE INDEX IF NOT EXISTS idx_voucher_usages_voucher ON voucher_usages(voucher_id);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_orders_customer_phone ON orders(customer_phone);
