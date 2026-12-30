import type {
  AlbumEngagement,
  AlbumMessage,
  ColorPreset,
  CustomerAuthMeResponse,
  CustomerOrderDetail,
  CustomerOrderSummary,
  CustomerProfile,
  CustomerUploadedPhoto,
  Frame,
  MobileFilmLutItem,
  MobileSessionResponse,
  MobileSubmitPrintPayload,
  NonDestructiveEditConfig,
  Photo,
  PhotoPackage,
  PrintJob,
  PrintRequestNotification,
  Room,
  Studio,
} from '@selfbooth/shared';

const API_BASE = '/api';
const CUSTOMER_TOKEN_KEY = 'sb_customer_token';

export function getStoredCustomerToken(): string | null {
  try {
    return localStorage.getItem(CUSTOMER_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredCustomerToken(token: string | null | undefined): void {
  try {
    if (token && token.trim()) {
      localStorage.setItem(CUSTOMER_TOKEN_KEY, token.trim());
    } else {
      localStorage.removeItem(CUSTOMER_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function normalizeVnPhoneClient(raw: string): string | null {
  let cleaned = raw.trim().replace(/[\s.\-()]+/g, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('+84')) {
    cleaned = `0${cleaned.slice(3)}`;
  } else if (cleaned.startsWith('0084')) {
    cleaned = `0${cleaned.slice(4)}`;
  } else if (cleaned.startsWith('84') && cleaned.length === 11) {
    cleaned = `0${cleaned.slice(2)}`;
  }
  return /^0\d{9}$/.test(cleaned) ? cleaned : null;
}

export function formatVnPhoneClient(phone: string | null | undefined): string {
  const n = normalizeVnPhoneClient(String(phone ?? ''));
  if (!n) return String(phone ?? '').trim();
  return `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}`;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const customerToken = getStoredCustomerToken();
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(customerToken ? { 'X-Customer-Token': customerToken } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Lỗi kết nối (${res.status})`);
  }
  return data as T;
}

export interface CustomerBootstrap {
  studio: Studio;
  rooms: Room[];
  recommended_room_id: string | null;
  packages: PhotoPackage[];
  frames: Frame[];
  presets: ColorPreset[];
}

export const customerApi = {
  bootstrap: () => req<CustomerBootstrap>('/customer/bootstrap'),

  authMe: () => req<CustomerAuthMeResponse>('/customer/auth/me'),

  logout: async () => {
    setStoredCustomerToken(null);
    return req<{ ok: boolean }>('/customer/auth/logout', { method: 'POST' });
  },

  loginOrder: async (phone: string, code: string) => {
    const res = await req<{
      ok: boolean;
      customer: CustomerProfile;
      customer_token: string;
      detail: CustomerOrderDetail;
      orders: CustomerOrderSummary[];
    }>('/customer/auth/login-order', {
      method: 'POST',
      body: JSON.stringify({ phone, code }),
    });
    if (res.customer_token) {
      setStoredCustomerToken(res.customer_token);
    }
    return res;
  },

  validateVoucher: (code: string, subtotal: number) =>
    req<{ valid: boolean; discount_amount: number; final_amount: number; voucher: { code: string } }>(
      '/vouchers/validate',
      { method: 'POST', body: JSON.stringify({ code, subtotal }) }
    ),

  createOrder: async (payload: {
    customer_name?: string;
    customer_phone: string;
    room_id: string | null;
    booking_type: 'queue' | 'scheduled';
    scheduled_at?: string | null;
    package_id: string;
    people_count: number;
    voucher_code?: string | null;
    payment_method: 'VIETQR' | 'CASH';
  }) => {
    const res = await req<
      CustomerOrderDetail & {
        customer?: CustomerProfile | null;
        customer_token?: string | null;
        orders?: CustomerOrderSummary[];
      }
    >('/customer/orders', { method: 'POST', body: JSON.stringify(payload) });
    if (res.customer_token) {
      setStoredCustomerToken(res.customer_token);
    }
    return res;
  },

  upgradeOrder: (
    orderId: string,
    payload: {
      package_id?: string;
      people_count?: number;
      extra_prints_count?: number;
      session_token?: string;
    }
  ) =>
    req<{
      ok: boolean;
      mode: 'updated_pending' | 'created_addon';
      diff_amount?: number;
      detail: CustomerOrderDetail;
    }>(`/customer/orders/${encodeURIComponent(orderId)}/upgrade`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getOrder: (id: string) => req<CustomerOrderDetail>(`/customer/orders/${id}`),

  lookupByPin: (pin: string) =>
    req<CustomerOrderDetail>(`/customer/lookup?pin=${encodeURIComponent(pin)}`),

  lookupByToken: (token: string) =>
    req<CustomerOrderDetail>(`/customer/lookup?token=${encodeURIComponent(token)}`),

  confirmPayment: (orderId: string) =>
    req<CustomerOrderDetail>(`/customer/orders/${orderId}/confirm-payment`, { method: 'POST' }),

  toggleFavorite: (photoId: string) =>
    req<{ photo: Photo }>(`/photos/${photoId}/favorite`, { method: 'PATCH' }),

  submitPrint: (
    orderId: string,
    payload: {
      session_token: string;
      frame_id: string;
      copies: number;
      edit_config: NonDestructiveEditConfig;
    }
  ) =>
    req<{
      extra_prints_count: number;
      extra_prints_fee: number;
      render_meta?: { width: number; height: number; dpi: number } | null;
      detail: CustomerOrderDetail;
    }>(`/customer/orders/${orderId}/submit-print`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getZipDownloadUrl: (orderId: string) => `${API_BASE}/photos/order/${orderId}/download-zip`,
};

export const mobileSessionApi = {
  getSession: (token: string) =>
    req<MobileSessionResponse>(`/mobile/session/${encodeURIComponent(token)}`),

  bindPhone: async (token: string, phone: string, customerName?: string) => {
    const res = await req<{
      ok: boolean;
      customer: CustomerProfile;
      customer_token: string;
      customer_orders: CustomerOrderSummary[];
      session: MobileSessionResponse;
    }>(`/mobile/session/${encodeURIComponent(token)}/bind-phone`, {
      method: 'POST',
      body: JSON.stringify({ phone, customer_name: customerName }),
    });
    if (res.customer_token) {
      setStoredCustomerToken(res.customer_token);
    }
    return res;
  },

  getLuts: (token: string) =>
    req<{ luts: MobileFilmLutItem[] }>(`/mobile/session/${encodeURIComponent(token)}/luts`),

  getPhotoLutPreviewUrl: (
    token: string,
    photoId: string,
    lutId: string,
    intensity: number
  ) =>
    `${API_BASE}/mobile/session/${encodeURIComponent(token)}/photo-preview?photoId=${encodeURIComponent(
      photoId
    )}&lutId=${encodeURIComponent(lutId)}&intensity=${Math.max(0, Math.min(100, Math.round(intensity)))}`,

  uploadEditedPhotos: async (
    token: string,
    files: File[]
  ): Promise<{
    ok: boolean;
    uploaded: CustomerUploadedPhoto[];
    session: MobileSessionResponse;
  }> => {
    const formData = new FormData();
    for (const file of files) {
      formData.append('files', file);
    }
    const res = await fetch(`${API_BASE}/mobile/session/${encodeURIComponent(token)}/upload-edited`, {
      method: 'POST',
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Lỗi tải ảnh lên (${res.status})`);
    }
    return data as {
      ok: boolean;
      uploaded: CustomerUploadedPhoto[];
      session: MobileSessionResponse;
    };
  },

  deleteEditedPhoto: (token: string, uploadId: string) =>
    req<{ ok: boolean; session: MobileSessionResponse }>(
      `/mobile/session/${encodeURIComponent(token)}/upload-edited/${encodeURIComponent(uploadId)}`,
      { method: 'DELETE' }
    ),

  submitPrint: (token: string, payload: MobileSubmitPrintPayload) =>
    req<{
      ok: boolean;
      updated: boolean;
      print_job: PrintJob;
      render_meta: { width: number; height: number; dpi: number };
      notification: PrintRequestNotification;
      extra_prints_count: number;
      extra_prints_fee: number;
      session: MobileSessionResponse;
    }>(`/mobile/session/${encodeURIComponent(token)}/submit-print`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getZipDownloadUrl: (orderId: string) => `${API_BASE}/photos/order/${orderId}/download-zip`,

  recordAlbumView: (token: string) =>
    req<{ ok: boolean; view_count: number }>(
      `/mobile/session/${encodeURIComponent(token)}/view`,
      { method: 'POST' }
    ),

  toggleAlbumHeart: (token: string, action: 'add' | 'remove') =>
    req<{ ok: boolean; heart_count: number }>(
      `/mobile/session/${encodeURIComponent(token)}/heart`,
      { method: 'POST', body: JSON.stringify({ action }) }
    ),

  postAlbumMessage: (token: string, payload: { author_name?: string; content: string }) =>
    req<{ ok: boolean; message: AlbumMessage; engagement: AlbumEngagement }>(
      `/mobile/session/${encodeURIComponent(token)}/messages`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
};

export function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} đ`;
}

export function formatPin(pin: string | null | undefined): string {
  if (!pin) return '--- ---';
  const clean = pin.replace(/\D/g, '').slice(0, 6);
  return clean.length === 6 ? `${clean.slice(0, 3)} ${clean.slice(3)}` : pin;
}
