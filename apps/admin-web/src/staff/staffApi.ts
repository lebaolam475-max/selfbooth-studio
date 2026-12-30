import type {
  AuthMeResponse,
  AuthStatusResponse,
  AuthUser,
  Order,
  PaymentMethod,
  StaffOverviewResponse,
  StaffShiftSummary,
  VietQrInfo,
} from '@selfbooth/shared';

const API_BASE = '/api';

export class StaffAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function staffRequest<T>(path: string, init?: RequestInit): Promise<T> {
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
      throw new StaffAuthError(data.error || 'Phiên đăng nhập đã hết hạn.', res.status);
    }
    throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
  }
  return data as T;
}

export const staffApi = {
  getAuthStatus: () => staffRequest<AuthStatusResponse>('/auth/status'),
  getMe: () => staffRequest<AuthMeResponse>('/auth/me?scope=staff'),
  openShift: (payload: {
    pin?: string;
    opening_cash?: number;
    shift_label?: string;
    shift_name?: string;
  }) =>
    staffRequest<{
      ok: boolean;
      resumed: boolean;
      user: AuthUser;
      role: 'STAFF' | 'OWNER';
      shift: StaffShiftSummary;
    }>('/staff/shifts/open', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  closeShift: (payload: { actual_cash_counted: number; handoff_note?: string }) =>
    staffRequest<{
      ok: boolean;
      closed_shift_id: string;
      total_orders: number;
      ended_at: string;
    }>('/staff/shifts/close', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  lockScreen: () =>
    staffRequest<{ ok: boolean }>('/auth/staff/logout', {
      method: 'POST',
      body: JSON.stringify({ preserve_owner: false }),
    }),

  getOverview: () => staffRequest<StaffOverviewResponse>('/staff/overview'),
  validateVoucher: (code: string, subtotal: number) =>
    staffRequest<{
      valid: boolean;
      voucher: { code: string; description: string };
      discount_amount: number;
      final_amount: number;
    }>('/staff/vouchers/validate', {
      method: 'POST',
      body: JSON.stringify({ code, subtotal }),
    }),
  createOrder: (payload: {
    customer_name?: string;
    customer_phone?: string;
    package_id: string;
    people_count: number;
    voucher_code?: string | null;
    payment_method: PaymentMethod;
  }) =>
    staffRequest<{
      order: Order;
      vietqr?: VietQrInfo | null;
    }>('/staff/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  approveQrPayment: (orderId: string, payment_reference?: string | null) =>
    staffRequest<{ ok: boolean; order: Order }>(`/staff/orders/${orderId}/approve-payment`, {
      method: 'POST',
      body: JSON.stringify({ payment_reference: payment_reference ?? null }),
    }),
  cancelQrOrder: (orderId: string) =>
    staffRequest<{ ok: boolean; order: Order }>(`/staff/orders/${orderId}/cancel-qr`, {
      method: 'POST',
    }),
  getReceipt: (orderId: string) =>
    staffRequest<{
      order: Order;
      studio: { name: string; brand_short: string; address: string; phone: string };
      public_base_url: string;
    }>(`/staff/orders/${orderId}/receipt`),
  printReceipt: (orderId: string) =>
    staffRequest<{
      ok: boolean;
      mode: 'spooler' | 'browser_fallback' | 'error';
      message: string;
    }>(`/staff/orders/${orderId}/print-receipt`, {
      method: 'POST',
    }),
};
