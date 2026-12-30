import type { DatabaseSync } from 'node:sqlite';

export interface PackageRow {
  id: string;
  name: string;
  mode: 'time' | 'count';
  duration_minutes: number;
  max_shots: number;
  selectable_photos: number;
  included_prints: number;
  default_people: number;
  extra_person_fee: number;
  extra_print_fee: number;
  base_price: number;
  status: 'active' | 'hidden';
}

export interface VoucherRow {
  id: string;
  code: string;
  discount_type: 'percent' | 'fixed';
  discount_value: number;
  min_order_amount: number;
  max_discount_amount: number | null;
  usage_limit: number | null;
  used_count: number;
  starts_at: string | null;
  expires_at: string | null;
  is_active: number;
}

export interface PriceBreakdown {
  base_price: number;
  extra_people_count: number;
  extra_people_fee: number;
  extra_prints_count: number;
  extra_prints_fee: number;
  subtotal: number;
  voucher_id: string | null;
  voucher_code: string | null;
  discount_amount: number;
  total_amount: number;
  voucher_error?: string;
}

export function validateVoucher(
  db: DatabaseSync,
  rawCode: string,
  subtotal: number
): { valid: true; voucher: VoucherRow; discountAmount: number } | { valid: false; error: string } {
  const code = rawCode.trim().toUpperCase();
  if (!code) {
    return { valid: false, error: 'Vui lòng nhập mã giảm giá.' };
  }

  const voucher = db
    .prepare('SELECT * FROM vouchers WHERE UPPER(code) = ?')
    .get(code) as VoucherRow | undefined;

  if (!voucher) {
    return { valid: false, error: `Mã "${code}" không tồn tại.` };
  }
  if (!voucher.is_active) {
    return { valid: false, error: `Mã "${code}" đang tạm khóa.` };
  }

  const now = Date.now();
  if (voucher.starts_at && Date.parse(voucher.starts_at) > now) {
    return { valid: false, error: `Mã "${code}" chưa đến thời gian áp dụng.` };
  }
  if (voucher.expires_at && Date.parse(voucher.expires_at) < now) {
    return { valid: false, error: `Mã "${code}" đã hết hạn sử dụng.` };
  }
  if (voucher.usage_limit !== null && voucher.used_count >= voucher.usage_limit) {
    return { valid: false, error: `Mã "${code}" đã hết lượt sử dụng.` };
  }
  if (subtotal < voucher.min_order_amount) {
    return {
      valid: false,
      error: `Đơn tối thiểu ${voucher.min_order_amount.toLocaleString('vi-VN')} đ để dùng mã "${code}".`,
    };
  }

  let discountAmount = 0;
  if (voucher.discount_type === 'percent') {
    discountAmount = Math.round((subtotal * voucher.discount_value) / 100);
    if (voucher.max_discount_amount !== null) {
      discountAmount = Math.min(discountAmount, voucher.max_discount_amount);
    }
  } else {
    discountAmount = voucher.discount_value;
  }

  discountAmount = Math.max(0, Math.min(discountAmount, subtotal));
  return { valid: true, voucher, discountAmount };
}

export function calculateOrderPricing(
  db: DatabaseSync,
  pkg: PackageRow,
  peopleCount: number,
  extraPrintsCount: number,
  voucherCode?: string | null
): PriceBreakdown {
  const safePeople = Math.max(1, Math.floor(peopleCount));
  const safeExtraPrints = Math.max(0, Math.floor(extraPrintsCount));

  const extraPeopleCount = Math.max(0, safePeople - pkg.default_people);
  const extraPeopleFee = extraPeopleCount * pkg.extra_person_fee;
  const extraPrintsFee = safeExtraPrints * pkg.extra_print_fee;
  const subtotal = pkg.base_price + extraPeopleFee + extraPrintsFee;

  let voucherId: string | null = null;
  let appliedCode: string | null = null;
  let discountAmount = 0;
  let voucherError: string | undefined;

  if (voucherCode && voucherCode.trim()) {
    const res = validateVoucher(db, voucherCode, subtotal);
    if (res.valid) {
      voucherId = res.voucher.id;
      appliedCode = res.voucher.code;
      discountAmount = res.discountAmount;
    } else {
      voucherError = res.error;
    }
  }

  const totalAmount = Math.max(0, subtotal - discountAmount);

  return {
    base_price: pkg.base_price,
    extra_people_count: extraPeopleCount,
    extra_people_fee: extraPeopleFee,
    extra_prints_count: safeExtraPrints,
    extra_prints_fee: extraPrintsFee,
    subtotal,
    voucher_id: voucherId,
    voucher_code: appliedCode,
    discount_amount: discountAmount,
    total_amount: totalAmount,
    voucher_error: voucherError,
  };
}
