export type RoomLiveStatus = 'idle' | 'shooting' | 'selecting' | 'maintenance';
export type CameraStatus = 'connected' | 'disconnected' | 'fallback_webcam' | 'error';
export type PackageMode = 'time' | 'count';
export type EntityStatus = 'active' | 'hidden';
export type DiscountType = 'percent' | 'fixed';
export type PaperFormat = '4x6' | '2x6' | 'a4_sheet';
export type OrderStatus =
  | 'awaiting_payment'
  | 'waiting'
  | 'shooting'
  | 'editing'
  | 'waiting_print'
  | 'printed'
  | 'cancelled'
  | 'expired'
  | 'deleted';
export type PinStatus = 'LOCKED_UNPAID' | 'UNUSED' | 'USED' | 'CANCELLED' | 'VOIDED';
export type PaymentMethod = 'CASH' | 'VIETQR';
export type PaymentStatus = 'PENDING_PAYMENT' | 'PAID' | 'CANCELLED' | 'EXPIRED' | 'REFUNDED' | 'VOIDED';
export type PrintJobStatus = 'queued' | 'rendering' | 'printing' | 'printed' | 'failed';
export type PhotoPaperSize = '4x6' | '2x6' | 'A4';
export type PrinterHealthStatus = 'ready' | 'offline' | 'error';

export interface SystemPrinterInfo {
  name: string;
  status: PrinterHealthStatus;
  raw_status: string;
  port_name: string;
  is_default: boolean;
}

export interface PrinterSettings {
  photo_printer_name: string;
  photo_paper_size: PhotoPaperSize;
  auto_print_photo: boolean;
  receipt_printer_name: string;
  auto_print_receipt: boolean;
}

export interface PrintersResponse {
  printers: SystemPrinterInfo[];
  settings: PrinterSettings;
  scanned_at: string;
  warning?: string | null;
}

export interface PrintExecutionResult {
  ok: boolean;
  mode: 'spooler' | 'browser_fallback' | 'error';
  printer_name?: string;
  message: string;
  error?: string;
  code?: 'PRINT_ERROR' | 'NO_PRINTER_CONFIGURED' | 'NO_RENDERED_FILE';
}

export type DriveSyncMode = 'disabled' | 'local_folder' | 'google_oauth';
export type AuthRole = 'OWNER' | 'STAFF';
export type ShiftStatus = 'OPEN' | 'CLOSED';

export interface OpenShiftHint {
  id: string;
  staff_id: string | null;
  staff_name: string;
  shift_label: string;
  started_at: string;
}

export interface StaffShiftSummary {
  id: string;
  staff_id: string | null;
  staff_name: string;
  shift_label: string;
  started_at: string;
  opening_cash: number;
  total_orders: number;
  status: ShiftStatus;
}

export interface ShiftReportItem {
  id: string;
  staff_id: string | null;
  staff_name: string;
  shift_label: string;
  started_at: string;
  ended_at: string | null;
  opening_cash: number;
  cash_orders_revenue: number;
  expected_cash: number;
  expected_vietqr: number;
  total_revenue: number;
  total_orders: number;
  cash_orders_count: number;
  vietqr_orders_count: number;
  actual_cash_counted: number | null;
  cash_diff: number | null;
  handoff_note: string;
  status: ShiftStatus;
}

export interface ShiftReportListResponse {
  range: {
    from: string;
    to: string;
    timezone: string;
  };
  summary: {
    total_shifts: number;
    open_shifts: number;
    closed_shifts: number;
    total_orders: number;
    total_cash_revenue: number;
    total_vietqr_revenue: number;
    total_revenue: number;
    total_cash_diff: number;
  };
  shifts: ShiftReportItem[];
  staff_options: Array<{ id: string; name: string; is_active: number }>;
}

export interface ShiftDetailResponse {
  shift: ShiftReportItem;
  orders: Array<Order & { paid_time_vn?: string }>;
}

export interface AuthUser {
  id: string;
  name: string;
  role: AuthRole;
  email?: string | null;
}

export interface AuthStatusResponse {
  owner_setup_required: boolean;
  studio_name: string;
  brand_short: string;
  open_shift_hint?: OpenShiftHint | null;
}

export interface AuthMeResponse {
  authenticated: boolean;
  role: AuthRole | null;
  user: AuthUser | null;
  owner_setup_required: boolean;
}

export interface Studio {
  id: string;
  name: string;
  brand_short: string;
  address: string;
  phone: string;
  open_hours: string;
  album_expiry_days: number;
  edit_session_minutes?: number;
  staff_pin: string;
  has_owner_password?: boolean;
  bank_code: string;
  bank_account_no: string;
  bank_account_name: string;
  qr_expiry_minutes: number;
  drive_connected: number;
  drive_mode?: DriveSyncMode;
  drive_local_folder?: string | null;
  drive_root_folder_id: string | null;
  drive_root_folder_name?: string | null;
  drive_email: string | null;
  drive_oauth_client_id?: string | null;
  drive_has_client_secret?: boolean;
  drive_oauth_connected?: boolean;
  drive_last_sync_at?: string | null;
  drive_last_error?: string | null;
  printer_name: string;
  printer_status: string;
  photo_printer_name?: string;
  photo_paper_size?: PhotoPaperSize;
  auto_print_photo?: number | boolean;
  receipt_printer_name?: string;
  auto_print_receipt?: number | boolean;
  telegram_chat_id?: string | null;
  telegram_bot_token?: string | null;
  telegram_bot_token_configured?: boolean;
  album_theme?: AlbumThemePreset;
  album_cover_url?: string | null;
  album_title_template?: string;
  album_music_enabled?: number | boolean;
  album_enable_slideshow?: number | boolean;
  album_enable_interactions?: number | boolean;
  album_enable_share?: number | boolean;
}

export interface DriveStatusResponse {
  connected: boolean;
  mode: DriveSyncMode;
  email: string | null;
  local_folder: string | null;
  root_folder_id: string | null;
  root_folder_name: string;
  oauth_client_id: string | null;
  has_client_secret: boolean;
  oauth_connected: boolean;
  oauth_callback_url: string;
  last_sync_at: string | null;
  last_error: string | null;
  stats: {
    total: number;
    synced: number;
    pending: number;
    uploading: number;
    failed: number;
  };
  detected_local_folders: Array<{
    label: string;
    path: string;
    exists: boolean;
  }>;
}

export interface ServerNetworkInfo {
  mode: 'server';
  host: string;
  port: number;
  lan_ip: string | null;
  lan_ips: string[];
  server_lan_url: string;
  public_base_url: string;
  public_base_url_source: 'env' | 'lan_auto' | 'localhost_fallback';
  admin_url: string;
  staff_url?: string;
  customer_base_url: string;
  room_1_url: string;
  room_2_url: string;
}

export interface StaffUser {
  id: string;
  studio_id: string;
  email: string;
  name: string;
  role: 'owner' | 'staff';
  avatar_url: string | null;
  is_active: number;
  has_pin?: boolean;
  pin_updated_at?: string | null;
  created_at: string;
}

export interface StaffRoomSummary {
  id: string;
  code: string;
  name: string;
  accent_color: string;
  device_online: number;
  live_status: RoomLiveStatus;
  active_order: {
    ends_at: string | null;
    duration_minutes: number;
    package_name_snapshot: string;
  } | null;
}

export interface StaffWaitingOrder {
  id: string;
  order_code: string;
  pin_code: string;
  pin_status: PinStatus;
  session_token: string;
  customer_name: string;
  customer_phone: string;
  package_name_snapshot: string;
  duration_minutes: number;
  included_prints: number;
  people_count: number;
  final_amount: number;
  payment_method: PaymentMethod;
  approved_by: string | null;
  created_at: string;
  paid_at: string | null;
}

export interface StaffPendingQrOrder {
  id: string;
  order_code: string;
  customer_name: string;
  customer_phone: string;
  package_name_snapshot: string;
  people_count: number;
  final_amount: number;
  transfer_code: string | null;
  qr_expires_at: string | null;
  created_at: string;
  vietqr: VietQrInfo;
}

export interface StaffOverviewResponse {
  studio: {
    name: string;
    brand_short: string;
    address: string;
    phone: string;
    bank_configured: boolean;
    bank_code: string;
    bank_account_no: string;
    bank_account_name: string;
    qr_expiry_minutes: number;
    public_base_url: string;
  };
  current_shift: StaffShiftSummary | null;
  rooms: StaffRoomSummary[];
  waiting_orders: StaffWaitingOrder[];
  shift_issued_orders: StaffWaitingOrder[];
  pending_qr_orders: StaffPendingQrOrder[];
  packages: PhotoPackage[];
}

export interface VietQrApprovalLogItem {
  id: string;
  order_code: string;
  customer_name: string;
  package_name_snapshot: string;
  final_amount: number;
  transfer_code: string | null;
  payment_reference: string | null;
  approved_by: string | null;
  paid_at: string | null;
  status: OrderStatus;
}

export interface Room {
  id: string;
  studio_id: string;
  code: string;
  name: string;
  accent_color: string;
  camera_model: string;
  camera_status: CameraStatus;
  device_pairing_code: string | null;
  device_approved: number;
  device_online: number;
  device_name: string | null;
  last_heartbeat_at: string | null;
  live_status: RoomLiveStatus;
  current_order_id: string | null;
  active_order?: {
    id: string;
    order_code: string;
    pin_code: string;
    customer_name: string;
    ends_at: string | null;
    shots_taken: number;
    max_shots: number;
  } | null;
  waiting_count?: number;
  estimated_wait_minutes?: number;
}

export interface PhotoPackage {
  id: string;
  studio_id: string;
  name: string;
  description: string;
  mode: PackageMode;
  duration_minutes: number;
  max_shots: number;
  selectable_photos: number;
  included_prints: number;
  default_people: number;
  extra_person_fee: number;
  extra_print_fee: number;
  base_price: number;
  badge_color: string;
  status: EntityStatus;
  sort_order: number;
}

export interface Voucher {
  id: string;
  studio_id: string;
  code: string;
  description: string;
  discount_type: DiscountType;
  discount_value: number;
  min_order_amount: number;
  max_discount_amount: number | null;
  usage_limit: number | null;
  used_count: number;
  starts_at: string | null;
  expires_at: string | null;
  is_active: number;
  created_at: string;
}

export interface VoucherUsage {
  id: string;
  voucher_id: string;
  order_id: string;
  customer_name: string;
  customer_phone: string;
  discount_amount: number;
  used_at: string;
  order_code?: string;
}

export interface FrameSlot {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface Frame {
  id: string;
  studio_id: string;
  name: string;
  category: string;
  paper_format: PaperFormat;
  image_url: string;
  width_px: number;
  height_px: number;
  slots: FrameSlot[];
  a4_copies_per_sheet: number;
  status: EntityStatus;
  created_at: string;
}

export interface Order {
  id: string;
  studio_id: string;
  order_code: string;
  pin_code: string | null;
  pin_status: PinStatus;
  session_token: string;
  customer_name: string;
  customer_phone: string;
  room_id: string | null;
  bound_room_id: string | null;
  room_name?: string | null;
  locked_room_id: string | null;
  recovery_token?: string | null;
  recovery_expires_at?: string | null;
  package_id: string;
  package_name_snapshot: string;
  package_mode_snapshot: PackageMode;
  duration_minutes: number;
  max_shots: number;
  included_prints: number;
  people_count: number;
  extra_people_fee: number;
  extra_prints_count: number;
  extra_prints_fee: number;
  subtotal: number;
  voucher_id: string | null;
  voucher_code: string | null;
  discount_amount: number;
  total_amount: number;
  final_amount: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  transfer_code: string | null;
  qr_expires_at: string | null;
  paid_at: string | null;
  expires_at?: string | null;
  approved_by: string | null;
  payment_reference: string | null;
  provider_tx_id?: string | null;
  booking_type: 'walkin' | 'queue' | 'scheduled';
  scheduled_at: string | null;
  queue_number: number;
  queue_priority: number;
  status: OrderStatus;
  order_status?: string;
  started_at: string | null;
  ends_at: string | null;
  completed_at: string | null;
  printed_at: string | null;
  shots_taken: number;
  drive_synced_count: number;
  drive_folder_id?: string | null;
  drive_folder_url?: string | null;
  selected_frame_id: string | null;
  selected_frame_label: string | null;
  kiosk_finished_at?: string | null;
  mobile_session_expires_at?: string | null;
  edit_token?: string | null;
  edit_token_expires_at?: string | null;
  photos_locked_at?: string | null;
  mobile_edit_json?: string | null;
  card_tint: string;
  notes: string;
  hidden_from_board?: boolean;
  archived_at?: string | null;
  deleted_at?: string | null;
  previous_status?: OrderStatus | null;
  previous_payment_status?: PaymentStatus | null;
  previous_pin_status?: PinStatus | null;
  shift_id?: string | null;
  staff_id?: string | null;
  photos_total?: number;
  photos_unsynced?: number;
  latest_print_job_id?: string | null;
  latest_print_job_status?: PrintJobStatus | null;
  print_error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PrintJob {
  id: string;
  order_id: string;
  order_code?: string;
  pin_code?: string;
  customer_name?: string;
  room_id: string | null;
  room_name: string;
  frame_id: string | null;
  frame_name: string;
  paper_format: PaperFormat;
  copies: number;
  rendered_image_url: string | null;
  status: PrintJobStatus;
  error_message: string | null;
  created_at: string;
  printed_at: string | null;
}

export interface Photo {
  id: string;
  order_id: string;
  room_id: string | null;
  file_url: string;
  thumb_url: string;
  is_favorite: number;
  drive_file_id: string | null;
  drive_status: 'pending' | 'uploading' | 'synced' | 'failed';
  captured_at: string;
}

export interface VietQrInfo {
  bank_code: string;
  bank_account_no: string;
  bank_account_name: string;
  amount: number;
  transfer_content: string;
  qr_image_url: string;
  expires_at?: string | null;
  configured?: boolean;
}

export interface RevenueOverview {
  total_revenue: number;
  paid_orders_count: number;
  cash_revenue: number;
  cash_orders_count: number;
  vietqr_revenue: number;
  vietqr_orders_count: number;
  total_voucher_discount: number;
  voucher_orders_count: number;
  average_order_value: number;
}

export interface DailyRevenueRow {
  date: string;
  order_count: number;
  cash_revenue: number;
  vietqr_revenue: number;
  voucher_discount: number;
  total_revenue: number;
}

export interface PackageRevenueRow {
  package_id: string;
  package_name: string;
  order_count: number;
  cash_revenue: number;
  vietqr_revenue: number;
  total_revenue: number;
}

export interface RevenueSummaryResponse {
  range: {
    from: string;
    to: string;
    timezone: string;
  };
  overview: RevenueOverview;
  daily: DailyRevenueRow[];
  by_package: PackageRevenueRow[];
}

export interface CustomerOrderDetail {
  order: Order & { extra_print_fee?: number; selectable_photos?: number };
  queue: {
    queue_number: number;
    people_ahead: number;
    estimated_wait_minutes: number;
    is_your_turn: boolean;
  };
  vietqr: VietQrInfo;
  photos: Photo[];
  print_jobs: PrintJob[];
  album: {
    expiry_days: number;
    expires_at: string;
    days_remaining?: number;
    is_expired?: boolean;
    expires_date_ddmm?: string;
    countdown_label?: string;
  };
  customer?: CustomerProfile | null;
  customer_token?: string | null;
}

export interface CustomerProfile {
  id: string;
  phone: string;
  formatted_phone: string;
  name: string;
  last_login_at?: string | null;
  created_at?: string;
}

export interface CustomerOrderSummary {
  id: string;
  order_code: string;
  pin_code: string | null;
  pin_status: PinStatus;
  session_token: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  payment_method: PaymentMethod;
  package_name_snapshot: string;
  people_count: number;
  final_amount: number;
  queue_number: number;
  room_name: string | null;
  photos_count: number;
  paid_at: string | null;
  created_at: string;
  expires_at: string;
  days_remaining: number;
  expires_date_ddmm: string;
}

export interface CustomerAuthMeResponse {
  authenticated: boolean;
  customer: CustomerProfile | null;
  orders: CustomerOrderSummary[];
}

export interface ColorPreset {
  id: string;
  studio_id: string;
  name: string;
  slug: string;
  cube_file_url: string;
  preview_css_filter: string;
  badge_color: string;
  is_active: number;
  sort_order: number;
  is_builtin?: boolean;
  is_protected?: boolean;
  original_filename?: string | null;
  cube_filename?: string;
  lut_size?: number | null;
  preview_thumb_url?: string;
  preview_full_url?: string;
  deleted_at?: string | null;
}

export interface LutSampleImageInfo {
  url: string;
  hash: string;
  is_custom: boolean;
}

export interface NonDestructiveSliders {
  brightness: number;   // -20 to +20
  contrast: number;     // -15 to +15
  temperature: number;  // -15 to +15
  skin_smooth: number;  // 0 to 5
  mirror?: boolean;     // horizontal flip
}

export interface NonDestructiveSlotEdit {
  slot_id: string;
  photo_id: string;
  zoom: number;
  offset_x: number;
  offset_y: number;
  rotation: number;
  mirror?: boolean;
  preset_id?: string;
  lut_intensity?: number; // 0 to 100
  sliders?: NonDestructiveSliders;
}

export interface NonDestructiveEditConfig {
  preset_id: string;
  lut_intensity?: number; // 0 to 100
  apply_to_all: boolean;
  sliders: NonDestructiveSliders;
  slots: NonDestructiveSlotEdit[];
}

export interface MobilePhotoEdit {
  preset_id: string;
  brightness: number;   // -20 to +20
  contrast: number;     // -15 to +15
  temperature: number;  // -15 to +15
  skin_smooth: number;  // 0 to 5
  mirror: boolean;
}

export type MobileFilmMode = 'all' | 'per_slot';

export interface MobileFilmLutItem {
  id: string | null;
  name: string;
  thumbnail_url: string;
  is_default: boolean;
  badge_color?: string;
  preview_css_filter?: string;
}

export interface MobileSlotTransform {
  slot_id: string;
  photo_id: string;
  zoom: number;
  offset_x: number;
  offset_y: number;
  rotation: number;
  lut_id?: string | null;
  lut_intensity?: number; // 0 to 100
}

export interface MobileSubmitPrintPayload {
  selected_photo_ids: string[];
  edits_per_photo: Record<string, MobilePhotoEdit>;
  frame_id: string;
  slot_transforms: MobileSlotTransform[];
  print_copies: number;
  film_mode?: MobileFilmMode;
  frame_lut_id?: string | null;
  frame_lut_intensity?: number; // 0 to 100
}

export type MobileSessionPhase = 'shooting' | 'editing' | 'waiting_print' | 'printed';

export interface CustomerUploadedPhoto {
  id: string;
  order_id: string;
  original_filename: string;
  file_url: string;
  thumb_url: string;
  width_px: number;
  height_px: number;
  size_bytes: number;
  created_at: string;
}

export interface MobileDriveSyncInfo {
  connected: boolean;
  mode: DriveSyncMode;
  folder_url: string | null;
  total_photos: number;
  synced_photos: number;
  uploading_photos: number;
  pending_photos: number;
  failed_photos: number;
  is_syncing: boolean;
}

export type AlbumThemePreset = 'default' | 'new_year' | 'christmas' | 'valentine' | 'none';

export interface AlbumTrack {
  id: string;
  studio_id: string;
  title: string;
  artist: string;
  file_url: string;
  size_bytes: number;
  is_default: number;
  created_at: string;
}

export interface AlbumThemeConfig {
  album_theme: AlbumThemePreset;
  album_cover_url: string | null;
  album_title_template: string;
  album_music_enabled: boolean;
  album_enable_slideshow: boolean;
  album_enable_interactions: boolean;
  album_enable_share: boolean;
  default_track: AlbumTrack | null;
}

export interface AlbumMessage {
  id: string;
  order_id: string;
  author_name: string;
  content: string;
  created_at: string;
}

export interface AlbumEngagement {
  view_count: number;
  heart_count: number;
  message_count: number;
  messages: AlbumMessage[];
}

export interface MobileSessionResponse {
  order: Order & { extra_print_fee?: number; selectable_photos?: number };
  studio: {
    id: string;
    name: string;
    brand_short: string;
    phone: string;
  };
  mobile_phase: MobileSessionPhase;
  mobile_expired: boolean;
  mobile_session_expires_at: string | null;
  edit_token: string | null;
  edit_token_expires_at: string | null;
  mobile_edit_ttl_minutes: number;
  photos: Photo[];
  customer_uploads: CustomerUploadedPhoto[];
  drive_sync: MobileDriveSyncInfo;
  frames: Frame[];
  presets: ColorPreset[];
  luts?: MobileFilmLutItem[];
  print_jobs: PrintJob[];
  saved_edit: MobileSubmitPrintPayload | null;
  album: {
    expiry_days: number;
    expires_at: string;
    days_remaining?: number;
    is_expired?: boolean;
    expires_date_ddmm?: string;
    countdown_label?: string;
  };
  album_theme: AlbumThemeConfig;
  album_engagement: AlbumEngagement;
  queue?: {
    queue_number: number;
    people_ahead: number;
    estimated_wait_minutes: number;
    is_your_turn: boolean;
  };
  rooms?: Room[];
  vietqr?: VietQrInfo | null;
  needs_phone_login?: boolean;
  customer?: CustomerProfile | null;
  customer_orders?: CustomerOrderSummary[];
  packages?: PhotoPackage[];
}

export interface PrintRequestNotification {
  order_id: string;
  order_code: string;
  customer_name: string;
  room_name: string;
  copies: number;
  frame_name: string;
  is_update: boolean;
  message: string;
  created_at: string;
}
