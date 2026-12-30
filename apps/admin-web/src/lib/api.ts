import type {
  AlbumThemeConfig,
  AlbumThemePreset,
  AlbumTrack,
  AuthMeResponse,
  AuthStatusResponse,
  AuthUser,
  ColorPreset,
  DriveStatusResponse,
  Frame,
  FrameSlot,
  LutSampleImageInfo,
  Order,
  OrderStatus,
  PaperFormat,
  PaymentMethod,
  PhotoPackage,
  PhotoPaperSize,
  PrintExecutionResult,
  PrintJob,
  PrintJobStatus,
  PrinterSettings,
  PrintersResponse,
  RevenueSummaryResponse,
  Room,
  ServerNetworkInfo,
  ShiftDetailResponse,
  ShiftReportListResponse,
  StaffUser,
  Studio,
  VietQrApprovalLogItem,
  VietQrInfo,
  Voucher,
  VoucherUsage,
} from '@selfbooth/shared';

const API_BASE = '/api';

export class AdminAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new AdminAuthError(data.error || `Không có quyền truy cập (${res.status})`, res.status);
    }
    throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
  }
  return data as T;
}

export interface TodayStats {
  date_vn?: string;
  total_orders: number;
  total_revenue: number;
  cash_revenue: number;
  vietqr_revenue: number;
  pending_qr_count?: number;
}

export interface TrashCounts {
  total: number;
  archived: number;
  deleted: number;
}

export interface PendingQrOrder extends Order {
  vietqr: VietQrInfo;
}

export interface RevenueDayOrder extends Order {
  paid_time_vn?: string;
}

export interface RevenueDayResponse {
  date: string;
  timezone: string;
  summary: {
    order_count: number;
    total_revenue: number;
    cash_revenue: number;
    vietqr_revenue: number;
  };
  orders: RevenueDayOrder[];
}

export const api = {
  // Owner Authentication & Security
  getAuthStatus: () => request<AuthStatusResponse>('/auth/status'),
  getOwnerMe: () => request<AuthMeResponse>('/auth/me?scope=owner'),
  setupOwnerPassword: (payload: { password: string; staff_pin?: string }) =>
    request<{ ok: boolean; user: AuthUser; role: 'OWNER' }>('/auth/owner/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  loginOwner: (password: string) =>
    request<{ ok: boolean; user: AuthUser; role: 'OWNER' }>('/auth/owner/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  logoutOwner: () => request<{ ok: boolean }>('/auth/owner/logout', { method: 'POST' }),
  changeOwnerPassword: (payload: { current_password: string; new_password: string }) =>
    request<{ ok: boolean }>('/auth/owner/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Studio & Staff
  getStudio: () =>
    request<{ studio: Studio; staff: StaffUser[]; network?: ServerNetworkInfo }>('/studio'),
  getNetworkInfo: () => request<{ network: ServerNetworkInfo }>('/studio/network'),
  getVietQrApprovals: (limit = 50) =>
    request<{ approvals: VietQrApprovalLogItem[] }>(`/studio/vietqr-approvals?limit=${limit}`),
  updateStudio: (payload: Partial<Studio>) =>
    request<{ studio: Studio }>('/studio', { method: 'PATCH', body: JSON.stringify(payload) }),
  testTelegramNotification: (payload?: {
    telegram_bot_token?: string;
    telegram_chat_id?: string;
  }) =>
    request<{ ok: boolean; message: string }>('/studio/telegram/test', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  // Customer Album Theme & Music (.mp3) — OWNER only
  getAlbumConfig: () =>
    request<{ config: AlbumThemeConfig; tracks: AlbumTrack[] }>('/studio/album-config'),
  updateAlbumConfig: (payload: {
    album_theme?: AlbumThemePreset;
    album_title_template?: string;
    album_music_enabled?: boolean;
    album_enable_slideshow?: boolean;
    album_enable_interactions?: boolean;
    album_enable_share?: boolean;
  }) =>
    request<{ config: AlbumThemeConfig; tracks: AlbumTrack[]; studio: Studio }>(
      '/studio/album-config',
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),
  uploadAlbumCover: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ config: AlbumThemeConfig; tracks: AlbumTrack[]; studio: Studio }>(
      '/studio/album-cover',
      { method: 'POST', body: form }
    );
  },
  deleteAlbumCover: () =>
    request<{ config: AlbumThemeConfig; tracks: AlbumTrack[]; studio: Studio }>(
      '/studio/album-cover',
      { method: 'DELETE' }
    ),
  uploadAlbumTrack: (payload: {
    file: File;
    title: string;
    artist?: string;
    is_default?: boolean;
  }) => {
    const form = new FormData();
    form.append('file', payload.file);
    form.append('title', payload.title);
    if (payload.artist) form.append('artist', payload.artist);
    if (payload.is_default) form.append('is_default', 'true');
    return request<{ track: AlbumTrack; config: AlbumThemeConfig; tracks: AlbumTrack[] }>(
      '/studio/album-tracks',
      { method: 'POST', body: form }
    );
  },
  setDefaultAlbumTrack: (id: string) =>
    request<{ config: AlbumThemeConfig; tracks: AlbumTrack[] }>(
      `/studio/album-tracks/${encodeURIComponent(id)}/default`,
      { method: 'PATCH' }
    ),
  deleteAlbumTrack: (id: string) =>
    request<{ ok: boolean; config: AlbumThemeConfig; tracks: AlbumTrack[] }>(
      `/studio/album-tracks/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
  addStaff: (payload: { name: string; email?: string; pin?: string; role: 'owner' | 'staff' }) =>
    request<{ user: StaffUser }>('/studio/staff', { method: 'POST', body: JSON.stringify(payload) }),
  updateStaff: (
    id: string,
    payload: { name?: string; email?: string; pin?: string; is_active?: boolean | number }
  ) =>
    request<{ user: StaffUser }>(`/studio/staff/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteStaff: (id: string) => request<{ ok: boolean }>(`/studio/staff/${id}`, { method: 'DELETE' }),

  // Google Drive Sync
  getDriveStatus: () => request<{ drive: DriveStatusResponse }>('/studio/drive/status'),
  configureLocalDrive: (payload: { folder_path: string; email?: string | null }) =>
    request<{ studio: Studio; drive: DriveStatusResponse }>('/studio/drive/local', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  openLocalDriveFolder: () =>
    request<{ ok: boolean; folder_path: string }>('/studio/drive/open-local-folder', {
      method: 'POST',
    }),
  saveDriveOAuthConfig: (payload: {
    client_id?: string | null;
    client_secret?: string | null;
    root_folder_id?: string | null;
    root_folder_name?: string | null;
  }) =>
    request<{ studio: Studio; drive: DriveStatusResponse }>('/studio/drive/oauth/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncDriveNow: () =>
    request<{
      ok: boolean;
      result: { attempted: number; synced: number; failed: number; last_error: string | null };
      drive: DriveStatusResponse;
    }>('/studio/drive/sync-now', { method: 'POST' }),
  disconnectDrive: () =>
    request<{ studio: Studio; drive: DriveStatusResponse }>('/studio/drive/disconnect', {
      method: 'POST',
    }),
  resetOrders: (payload: { confirm_text?: string; staff_pin?: string }) =>
    request<{
      ok: boolean;
      summary: {
        deleted_orders: number;
        deleted_print_jobs: number;
        deleted_photos: number;
        removed_photo_entries: number;
        removed_render_entries: number;
      };
      stats: TodayStats;
    }>('/studio/reset-orders', { method: 'POST', body: JSON.stringify(payload) }),

  // Rooms & Device Pairing
  getRooms: () => request<{ rooms: Room[] }>('/rooms'),
  updateRoom: (id: string, payload: Partial<Room>) =>
    request<{ room: Room; rooms: Room[] }>(`/rooms/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  generatePairingCode: (id: string) =>
    request<{ pairing_code: string; room: Room }>(`/rooms/${id}/pairing-code`, { method: 'POST' }),
  approveRoomDevice: (id: string, pairing_code: string, device_name: string) =>
    request<{ room: Room }>(`/rooms/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ pairing_code, device_name }),
    }),
  revokeRoomDevice: (id: string) =>
    request<{ room: Room }>(`/rooms/${id}/revoke`, { method: 'POST' }),
  forceUnlockRoom: (id: string) =>
    request<{
      ok: boolean;
      room: Room;
      rooms: Room[];
      released_orders: Array<{ id: string; order_code: string }>;
    }>(`/rooms/${id}/force-unlock`, { method: 'POST' }),

  // Packages
  getPackages: (includeHidden = true) =>
    request<{ packages: PhotoPackage[] }>(`/packages?includeHidden=${includeHidden}`),
  createPackage: (payload: Omit<PhotoPackage, 'id' | 'studio_id'>) =>
    request<{ package: PhotoPackage }>('/packages', { method: 'POST', body: JSON.stringify(payload) }),
  updatePackage: (id: string, payload: Partial<PhotoPackage>) =>
    request<{ package: PhotoPackage }>(`/packages/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  togglePackageStatus: (id: string, status: 'active' | 'hidden') =>
    request<{ package: PhotoPackage }>(`/packages/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  // Vouchers
  getVouchers: () => request<{ vouchers: Voucher[] }>('/vouchers'),
  createVoucher: (payload: Partial<Voucher>) =>
    request<{ voucher: Voucher }>('/vouchers', { method: 'POST', body: JSON.stringify(payload) }),
  updateVoucher: (id: string, payload: Partial<Voucher>) =>
    request<{ voucher: Voucher }>(`/vouchers/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  validateVoucher: (code: string, subtotal: number) =>
    request<{ valid: boolean; voucher: Voucher; discount_amount: number; final_amount: number }>(
      '/vouchers/validate',
      { method: 'POST', body: JSON.stringify({ code, subtotal }) }
    ),
  getVoucherUsages: (id: string) => request<{ usages: VoucherUsage[] }>(`/vouchers/${id}/usages`),

  // Frames (Canva PNG Alpha-Channel Auto-Detect)
  getFrames: () => request<{ frames: Frame[] }>('/frames'),
  uploadFrame: (file: File, name?: string, category?: string, paper_format?: PaperFormat) => {
    const form = new FormData();
    form.append('file', file);
    if (name) form.append('name', name);
    if (category) form.append('category', category);
    if (paper_format) form.append('paper_format', paper_format);
    return request<{ frame: Frame; detected_count: number }>('/frames/upload', {
      method: 'POST',
      body: form,
    });
  },
  updateFrame: (
    id: string,
    payload: {
      name?: string;
      category?: string;
      paper_format?: PaperFormat;
      a4_copies_per_sheet?: number;
      slots?: FrameSlot[];
      status?: 'active' | 'hidden';
    }
  ) => request<{ frame: Frame }>(`/frames/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  redetectFrame: (id: string) =>
    request<{ frame: Frame; detected_count: number }>(`/frames/${id}/redetect`, { method: 'POST' }),
  deleteFrame: (id: string) =>
    request<{
      ok: boolean;
      mode: 'hard' | 'soft';
      frame?: Frame;
      deleted_id?: string;
      message?: string;
    }>(`/frames/${id}`, { method: 'DELETE' }),

  // Orders, VietQR Approval & Kanban
  getOrders: (search = '') =>
    request<{
      orders: Order[];
      pending_qr_orders: PendingQrOrder[];
      stats: TodayStats;
      trash_counts?: TrashCounts;
    }>(`/orders${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  getTrashOrders: (filter: 'all' | 'archived' | 'deleted' = 'all', search = '') => {
    const params = new URLSearchParams({ filter });
    if (search.trim()) params.set('search', search.trim());
    return request<{ orders: Order[]; counts: TrashCounts }>(`/orders/trash?${params.toString()}`);
  },
  archiveOrder: (id: string) =>
    request<{ ok: boolean; order: Order; stats: TodayStats }>(`/orders/${id}/archive`, {
      method: 'POST',
    }),
  archiveAllPrinted: () =>
    request<{ ok: boolean; archived_count: number; archived_ids: string[]; stats: TodayStats }>(
      '/orders/archive-printed',
      { method: 'POST' }
    ),
  softDeleteOrder: (id: string, delete_temp_files = false) =>
    request<{
      ok: boolean;
      order: Order;
      freed_room_ids: string[];
      deleted_temp_files: boolean;
      stats: TodayStats;
      rooms: Room[];
    }>(`/orders/${id}/soft-delete`, {
      method: 'POST',
      body: JSON.stringify({ delete_temp_files }),
    }),
  restoreOrder: (id: string) =>
    request<{
      ok: boolean;
      order: Order;
      restore_note: string | null;
      stats: TodayStats;
      rooms: Room[];
    }>(`/orders/${id}/restore`, {
      method: 'POST',
    }),
  permanentDeleteOrder: (
    id: string,
    payload: {
      actor_role: 'owner' | 'staff';
      confirm: boolean;
      staff_pin: string;
      delete_temp_files?: boolean;
    }
  ) =>
    request<{ ok: boolean; deleted_id: string; stats: TodayStats }>(`/orders/${id}/permanent`, {
      method: 'DELETE',
      body: JSON.stringify(payload),
    }),
  previewPrice: (payload: {
    package_id: string;
    people_count: number;
    extra_prints_count?: number;
    voucher_code?: string;
  }) =>
    request<{
      pricing: {
        base_price: number;
        extra_people_count: number;
        extra_people_fee: number;
        extra_prints_fee: number;
        subtotal: number;
        discount_amount: number;
        total_amount: number;
        voucher_code: string | null;
        voucher_error?: string;
      };
    }>('/orders/preview-price', { method: 'POST', body: JSON.stringify(payload) }),
  createOrder: (payload: {
    customer_name: string;
    customer_phone: string;
    room_id: string | null;
    package_id: string;
    people_count: number;
    extra_prints_count?: number;
    voucher_code?: string | null;
    payment_method: PaymentMethod;
    approved_by?: string;
    notes?: string;
  }) =>
    request<{ order: Order; vietqr?: VietQrInfo | null; stats?: TodayStats }>('/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  approveOrderPayment: (
    id: string,
    payload?: { approved_by?: string; payment_reference?: string | null }
  ) =>
    request<{ ok: boolean; order: Order; stats: TodayStats }>(`/orders/${id}/approve-payment`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),
  cancelQrOrder: (id: string) =>
    request<{ ok: boolean; order: Order }>(`/orders/${id}/cancel-qr`, { method: 'POST' }),
  updateOrderStatus: (id: string, status: OrderStatus, room_id?: string | null) =>
    request<{ order: Order; rooms: Room[] }>(`/orders/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, room_id }),
    }),
  transferOrderRoom: (id: string, target_room_id: string) =>
    request<{ order: Order; rooms: Room[] }>(`/orders/${id}/transfer-room`, {
      method: 'PATCH',
      body: JSON.stringify({ target_room_id }),
    }),
  bumpOrderPriority: (id: string, delta: number) =>
    request<{ order: Order }>(`/orders/${id}/priority`, {
      method: 'PATCH',
      body: JSON.stringify({ delta }),
    }),
  openOriginalsFolder: (id: string) =>
    request<{ ok: boolean; folder_path: string; order_code: string }>(
      `/orders/${id}/open-originals-folder`,
      { method: 'POST' }
    ),
  recoverOrderSession: (id: string) =>
    request<{
      ok: boolean;
      recovery_token: string;
      room_id: string;
      resume_url: string;
      order: Order;
    }>(`/orders/${id}/recover-session`, { method: 'POST' }),
  cancelOrderPin: (id: string) =>
    request<{ ok: boolean; order: Order }>(`/orders/${id}/cancel-pin`, { method: 'POST' }),

  // Revenue Analytics & CSV Export
  getRevenueSummary: (from: string, to: string) =>
    request<RevenueSummaryResponse>(
      `/revenue/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    ),
  getRevenueDayOrders: (date: string) =>
    request<RevenueDayResponse>(`/revenue/day/${encodeURIComponent(date)}`),
  getRevenueCsvUrl: (from: string, to: string) =>
    `${API_BASE}/revenue/export-csv?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  getShiftReports: (from: string, to: string, staffId?: string) => {
    const params = new URLSearchParams({ from, to });
    if (staffId) params.set('staff_id', staffId);
    return request<ShiftReportListResponse>(`/revenue/shifts?${params.toString()}`);
  },
  getShiftDetail: (shiftId: string) =>
    request<ShiftDetailResponse>(`/revenue/shifts/${encodeURIComponent(shiftId)}`),
  getShiftsCsvUrl: (from: string, to: string, staffId?: string) => {
    const params = new URLSearchParams({ from, to });
    if (staffId) params.set('staff_id', staffId);
    return `${API_BASE}/revenue/shifts/export-csv?${params.toString()}`;
  },
  getSingleShiftCsvUrl: (shiftId: string) =>
    `${API_BASE}/revenue/shifts/${encodeURIComponent(shiftId)}/export-csv`,

  // Color Presets (.cube 3D LUTs)
  getPresets: () =>
    request<{ presets: ColorPreset[]; sample_image?: LutSampleImageInfo }>(
      '/admin/luts?includeInactive=true'
    ),
  getLutSampleImage: () =>
    request<{ sample_image: LutSampleImageInfo }>('/admin/luts/sample-image'),
  uploadLutSampleImage: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ ok: boolean; sample_image: LutSampleImageInfo }>('/admin/luts/sample-image', {
      method: 'POST',
      body: form,
    });
  },
  uploadPresetCube: (file: File, name?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (name) form.append('name', name);
    return request<{
      preset: ColorPreset;
      lut_size: number;
      sample_image?: LutSampleImageInfo;
    }>('/admin/luts/upload', {
      method: 'POST',
      body: form,
    });
  },
  updatePreset: (id: string, payload: { name?: string; is_active?: number }) =>
    request<{ preset: ColorPreset }>(`/admin/luts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteLut: (id: string) =>
    request<{
      ok: boolean;
      mode: 'hard' | 'soft' | 'hidden';
      deleted_id?: string;
      active_refs?: number;
      preset?: ColorPreset;
      message?: string;
    }>(`/admin/luts/${id}`, {
      method: 'DELETE',
    }),

  // Central Print Queue & Windows Direct Printers
  getPrintJobs: () => request<{ jobs: PrintJob[] }>('/print-jobs'),
  updatePrintJobStatus: (id: string, status: PrintJobStatus) =>
    request<{ job: PrintJob }>(`/print-jobs/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  executePrintJob: (id: string) =>
    request<{
      ok: boolean;
      mode: 'spooler' | 'browser_fallback' | 'error';
      message: string;
      job: PrintJob;
      result: PrintExecutionResult;
    }>(`/print-jobs/${id}/print`, { method: 'POST' }),
  printOrderPhoto: (orderId: string) =>
    request<{
      ok: boolean;
      mode: 'spooler' | 'browser_fallback' | 'error';
      message: string;
      job?: PrintJob;
      result?: PrintExecutionResult;
    }>(`/orders/${orderId}/print-photo`, { method: 'POST' }),
  printOrderReceipt: (orderId: string) =>
    request<{
      ok: boolean;
      mode: 'spooler' | 'browser_fallback' | 'error';
      message: string;
      result: PrintExecutionResult;
    }>(`/orders/${orderId}/print-receipt`, { method: 'POST' }),
  getPrinters: () => request<PrintersResponse>('/admin/printers'),
  updatePrinterSettings: (payload: Partial<PrinterSettings>) =>
    request<{ ok: boolean; settings: PrinterSettings }>('/admin/printers/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testPhotoPrinter: (payload?: { printer_name?: string; paper_size?: PhotoPaperSize }) =>
    request<{ ok: boolean; message: string; result: PrintExecutionResult }>(
      '/admin/printers/test-photo',
      { method: 'POST', body: JSON.stringify(payload ?? {}) }
    ),
  testReceiptPrinter: (payload?: { printer_name?: string }) =>
    request<{ ok: boolean; message: string; result: PrintExecutionResult }>(
      '/admin/printers/test-receipt',
      { method: 'POST', body: JSON.stringify(payload ?? {}) }
    ),
};
