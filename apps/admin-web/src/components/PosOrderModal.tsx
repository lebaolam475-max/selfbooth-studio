import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Banknote,
  CheckCircle2,
  Clock,
  Copy,
  Minus,
  Plus,
  Printer,
  QrCode,
  Settings,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import type { Order, PaymentMethod, PhotoPackage, Room, Studio, VietQrInfo } from '@selfbooth/shared';
import { api } from '../lib/api';
import { formatCountdown, formatVnd } from '../lib/format';

interface PosOrderModalProps {
  open: boolean;
  studio: Studio | null;
  rooms: Room[];
  packages: PhotoPackage[];
  nowMs: number;
  onClose: () => void;
  onOpenSettings: () => void;
  onOrderPaid: (order: Order) => void;
  onQrCreated: (order: Order) => void;
  onQrCancelled: (order: Order) => void;
}

export function PosOrderModal({
  open,
  studio,
  rooms,
  packages,
  nowMs,
  onClose,
  onOpenSettings,
  onOrderPaid,
  onQrCreated,
  onQrCancelled,
}: PosOrderModalProps) {
  const activePackages = useMemo(
    () => packages.filter((p) => p.status === 'active'),
    [packages]
  );

  const [selectedPackageId, setSelectedPackageId] = useState<string>(activePackages[0]?.id ?? '');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [peopleCount, setPeopleCount] = useState(2);
  const [voucherCode, setVoucherCode] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<{ code: string; discount: number } | null>(null);
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('VIETQR');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 2 state for freshly created PENDING_PAYMENT VietQR order
  const [pendingQr, setPendingQr] = useState<{ order: Order; vietqr: VietQrInfo } | null>(null);
  const [paymentReference, setPaymentReference] = useState('');
  const [qrImgError, setQrImgError] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      if (!selectedPackageId && activePackages[0]) {
        setSelectedPackageId(activePackages[0].id);
        setPeopleCount(activePackages[0].default_people);
      }
      setError(null);
      setVoucherError(null);
    } else {
      setPendingQr(null);
      setPaymentReference('');
      setQrImgError(false);
    }
  }, [open, activePackages, selectedPackageId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const selectedPkg = activePackages.find((p) => p.id === selectedPackageId) ?? activePackages[0];
  const extraPeople = selectedPkg ? Math.max(0, peopleCount - selectedPkg.default_people) : 0;
  const extraPeopleFee = selectedPkg ? extraPeople * selectedPkg.extra_person_fee : 0;
  const subtotal = (selectedPkg?.base_price ?? 0) + extraPeopleFee;
  const discountAmount = appliedVoucher?.discount ?? 0;
  const totalAmount = Math.max(0, subtotal - discountAmount);

  const bankConfigured = Boolean(
    studio?.bank_code?.trim() &&
      studio?.bank_account_no?.trim() &&
      studio?.bank_account_name?.trim()
  );

  const idleRoomNames = rooms.filter((r) => r.live_status === 'idle').map((r) => r.name);

  if (!open) return null;

  function resetFormFields() {
    setCustomerName('');
    setCustomerPhone('');
    setVoucherCode('');
    setAppliedVoucher(null);
    setVoucherError(null);
    setPaymentReference('');
    setQrImgError(false);
    setError(null);
  }

  async function handleCopy(key: string, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 1500);
    } catch {
      // ignore
    }
  }

  async function handleApplyVoucher() {
    if (!voucherCode.trim()) {
      setAppliedVoucher(null);
      setVoucherError(null);
      return;
    }
    try {
      setVoucherError(null);
      const res = await api.validateVoucher(voucherCode.trim(), subtotal);
      setAppliedVoucher({ code: res.voucher.code, discount: res.discount_amount });
    } catch (err) {
      setAppliedVoucher(null);
      setVoucherError(err instanceof Error ? err.message : 'Mã giảm giá không hợp lệ');
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPkg) return;
    if (paymentMethod === 'VIETQR' && !bankConfigured) {
      setError('Chưa cấu hình STK ngân hàng nhận VietQR. Vui lòng vào Cài đặt Studio điền trước.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await api.createOrder({
        customer_name: customerName.trim() || 'Khách vãng lai',
        customer_phone: customerPhone.trim() || '0900000000',
        room_id: null,
        package_id: selectedPkg.id,
        people_count: peopleCount,
        voucher_code: appliedVoucher?.code ?? null,
        payment_method: paymentMethod,
      });

      if (paymentMethod === 'VIETQR' && res.vietqr) {
        setPendingQr({ order: res.order, vietqr: res.vietqr });
        setQrImgError(false);
        setPaymentReference('');
        onQrCreated(res.order);
      } else {
        resetFormFields();
        onOrderPaid(res.order);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo đơn hàng');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApprovePendingQr() {
    if (!pendingQr) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.approveOrderPayment(pendingQr.order.id, {
        payment_reference: paymentReference.trim() || null,
      });
      setPendingQr(null);
      resetFormFields();
      onOrderPaid(res.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể duyệt thanh toán');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelPendingQr() {
    if (!pendingQr) return;
    if (!window.confirm('Hủy đơn VietQR này? Đơn sẽ không sinh mã PIN và không cộng vào doanh thu.')) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.cancelQrOrder(pendingQr.order.id);
      setPendingQr(null);
      resetFormFields();
      onQrCancelled(res.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể hủy đơn QR');
    } finally {
      setSubmitting(false);
    }
  }

  const qrCountdown = pendingQr ? formatCountdown(pendingQr.order.qr_expires_at, nowMs) : null;
  const qrExpired = Boolean(qrCountdown && qrCountdown.remainingSec === 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="neo-card bg-[#FFFDF9] w-full max-w-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`${
            pendingQr ? 'bg-[#A5D8FF]' : 'bg-[#FFE066]'
          } border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between`}
        >
          <div>
            <h2 className="text-lg font-black uppercase tracking-tight">
              {pendingQr
                ? `QUÉT VIETQR THANH TOÁN — ${pendingQr.order.order_code}`
                : 'QUẦY THU NGÂN — TẠO ĐƠN TẠI QUẦY (POS)'}
            </h2>
            <p className="text-xs font-semibold text-zinc-800">
              {pendingQr
                ? 'Chỉ cấp mã PIN 6 số & ghi nhận doanh thu SAU KHI bấm Xác nhận đã nhận tiền'
                : 'Tiền mặt: cấp PIN ngay · VietQR: tạo mã QR -> nhận tiền -> duyệt -> cấp PIN 6 số dùng chung 2 phòng'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer hover:bg-[#FF9AA2]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {pendingQr ? (
          /* STEP 2: VIETQR PAYMENT SCREEN (PENDING_PAYMENT — NO PIN YET) */
          <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
            <div className="neo-card-sm bg-[#FFF3BF] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span>
                Trạng thái: <strong className="text-rose-700">CHỜ THANH TOÁN QR (PENDING_PAYMENT)</strong> · Chưa cấp PIN
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#18181B] font-black">
                <Clock className="w-3.5 h-3.5" />
                {qrExpired ? 'Đã hết hạn' : `Hết hạn sau ${qrCountdown?.label}`}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
              {/* QR Code Image */}
              <div className="sm:col-span-5 flex flex-col items-center">
                <div className="w-56 h-56 rounded-2xl border-2 border-[#18181B] bg-white p-2 flex items-center justify-center shadow-[3px_3px_0_#18181B]">
                  {!qrImgError && pendingQr.vietqr.qr_image_url ? (
                    <img
                      src={pendingQr.vietqr.qr_image_url}
                      alt="VietQR thanh toán"
                      onError={() => setQrImgError(true)}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <div className="text-center p-3 space-y-1.5">
                      <QrCode className="w-12 h-12 mx-auto text-zinc-700" />
                      <div className="text-xs font-bold text-zinc-600">
                        Chuyển khoản theo đúng STK &amp; nội dung bên cạnh
                      </div>
                    </div>
                  )}
                </div>
                <div className="text-[11px] font-bold text-zinc-500 mt-2 text-center">
                  Mời khách quét mã bằng ứng dụng Ngân hàng / Ví điện tử
                </div>
              </div>

              {/* Bank Transfer Details */}
              <div className="sm:col-span-7 space-y-2.5">
                <div className="neo-card-sm bg-[#FFE066] px-3.5 py-2.5 flex items-center justify-between">
                  <div>
                    <div className="text-[10px] font-black uppercase text-zinc-700">Số tiền chính xác</div>
                    <div className="text-2xl font-black text-[#18181B]">
                      {formatVnd(pendingQr.order.final_amount ?? pendingQr.order.total_amount)}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-white border border-[#18181B] text-[11px] font-black">
                    {pendingQr.order.package_name_snapshot}
                  </span>
                </div>

                <div className="neo-card-sm bg-white px-3.5 py-2.5 space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-zinc-500 font-semibold">Ngân hàng:</span>
                    <strong className="font-black">{pendingQr.vietqr.bank_code}</strong>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-zinc-500 font-semibold">Số tài khoản:</span>
                    <div className="flex items-center gap-1.5">
                      <strong className="font-black text-sm">{pendingQr.vietqr.bank_account_no}</strong>
                      <button
                        type="button"
                        onClick={() => handleCopy('stk', pendingQr.vietqr.bank_account_no)}
                        className="px-1.5 py-0.5 rounded bg-zinc-100 border border-[#18181B] text-[10px] font-black cursor-pointer"
                      >
                        {copiedField === 'stk' ? 'Đã chép' : 'Copy'}
                      </button>
                    </div>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500 font-semibold">Chủ tài khoản:</span>
                    <strong className="font-black uppercase">{pendingQr.vietqr.bank_account_name}</strong>
                  </div>
                </div>

                <div className="neo-card-sm bg-[#E0F2FE] px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-black uppercase text-zinc-600">
                      Nội dung chuyển khoản (bắt buộc đúng mã này)
                    </div>
                    <div className="text-lg font-black tracking-wider text-[#18181B]">
                      {pendingQr.order.transfer_code || pendingQr.vietqr.transfer_content}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        'memo',
                        pendingQr.order.transfer_code || pendingQr.vietqr.transfer_content
                      )
                    }
                    className="neo-btn bg-white px-2.5 py-1.5 text-xs flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedField === 'memo' ? 'Đã chép' : 'Copy'}</span>
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-black uppercase mb-1">
                    Mã giao dịch / Ghi chú đối soát (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    placeholder="VD: FT2636312345 hoặc Đã thấy tiền về MB"
                    className="neo-input w-full px-3 py-1.5 text-xs font-semibold"
                  />
                </div>
              </div>
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
                {error}
              </div>
            )}

            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={submitting || qrExpired}
                onClick={handleApprovePendingQr}
                className="neo-btn w-full bg-[#A7F3D0] py-3 text-sm sm:text-base flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="w-5 h-5" />
                <span>
                  {submitting
                    ? 'ĐANG DUYỆT & SINH MÃ PIN...'
                    : 'XÁC NHẬN ĐÃ NHẬN TIỀN & CẤP MÃ PIN 6 SỐ'}
                </span>
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setPendingQr(null);
                    resetFormFields();
                    onClose();
                  }}
                  className="neo-btn bg-white py-2 text-xs"
                >
                  Đóng (Giữ ở mục Chờ thanh toán QR)
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleCancelPendingQr}
                  className="neo-btn bg-[#FF9AA2] py-2 text-xs flex items-center justify-center gap-1"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>Hủy đơn QR</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* STEP 1: CREATE ORDER FORM */
          <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
            {/* Shared 2-Room PIN Notice */}
            <div className="neo-card-sm bg-[#E6FBF0] px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-bold">
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Mã PIN 6 số dùng được tại cả Phòng 1 &amp; Phòng 2 — Chỉ có hiệu lực 1 lần</span>
              </span>
              <span className="px-2 py-0.5 rounded-md bg-white border border-[#18181B] text-[11px] font-black shrink-0">
                {idleRoomNames.length > 0
                  ? `Đang trống: ${idleRoomNames.join(', ')}`
                  : 'Cả 2 phòng đang chụp'}
              </span>
            </div>

            {/* Optional Customer Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-black uppercase mb-1">
                  Tên khách hàng (tùy chọn)
                </label>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Để trống = Khách vãng lai"
                  className="neo-input w-full px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-black uppercase mb-1">
                  Số điện thoại (tùy chọn)
                </label>
                <input
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="VD: 0912 345 678"
                  className="neo-input w-full px-3 py-2 text-sm font-semibold"
                />
              </div>
            </div>

            {/* 1. Package Selection */}
            <div>
              <label className="block text-xs font-black uppercase mb-1.5">1. Chọn gói chụp</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {activePackages.map((pkg) => {
                  const active = selectedPkg?.id === pkg.id;
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => {
                        setSelectedPackageId(pkg.id);
                        setPeopleCount(pkg.default_people);
                        setAppliedVoucher(null);
                      }}
                      style={{ backgroundColor: active ? '#FFE4EC' : '#FFFFFF' }}
                      className={`neo-card-sm p-2.5 text-left cursor-pointer transition-all ${
                        active ? 'ring-2 ring-[#18181B] -translate-y-0.5' : 'hover:bg-[#FFF8E7]'
                      }`}
                    >
                      <div className="font-black text-xs leading-tight">{pkg.name}</div>
                      <div className="text-[11px] font-semibold text-zinc-600 mt-1">
                        {pkg.mode === 'time' ? `${pkg.duration_minutes} phút` : `${pkg.max_shots} tấm`}
                      </div>
                      <div className="text-[11px] text-zinc-600">
                        {pkg.selectable_photos} ảnh · {pkg.included_prints} tờ in
                      </div>
                      <div className="font-black text-xs mt-1.5 text-[#18181B]">
                        {formatVnd(pkg.base_price)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. People Count + Voucher */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
              <div className="neo-card-sm bg-white p-3">
                <div className="text-xs font-black uppercase">2. Số người vào phòng</div>
                <div className="flex items-center justify-between mt-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPeopleCount((c) => Math.max(1, c - 1))}
                      className="neo-btn bg-[#FFF8E7] w-8 h-8 flex items-center justify-center"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="font-black text-base w-8 text-center">{peopleCount}</span>
                    <button
                      type="button"
                      onClick={() => setPeopleCount((c) => Math.min(20, c + 1))}
                      className="neo-btn bg-[#FFF8E7] w-8 h-8 flex items-center justify-center"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  <span className="text-xs font-bold text-zinc-600">
                    {extraPeople > 0
                      ? `+${formatVnd(extraPeopleFee)} (${extraPeople} thêm)`
                      : '+0 đ phụ thu'}
                  </span>
                </div>
              </div>

              <div className="neo-card-sm bg-white p-3">
                <div className="text-xs font-black uppercase flex items-center gap-1">
                  <Tag className="w-3.5 h-3.5" />
                  <span>Mã giảm giá (Voucher)</span>
                </div>
                <div className="flex gap-1.5 mt-2">
                  <input
                    type="text"
                    value={voucherCode}
                    onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                    placeholder="VD: HE2026"
                    className="neo-input flex-1 px-2.5 py-1.5 text-xs font-bold uppercase"
                  />
                  <button
                    type="button"
                    onClick={handleApplyVoucher}
                    className="neo-btn bg-[#D8B4FE] px-3 py-1.5 text-xs"
                  >
                    Áp dụng
                  </button>
                </div>
                {appliedVoucher && (
                  <div className="text-[11px] font-bold text-emerald-700 mt-1">
                    ✓ Đã áp dụng {appliedVoucher.code}: -{formatVnd(appliedVoucher.discount)}
                  </div>
                )}
                {voucherError && (
                  <div className="text-[11px] font-bold text-rose-600 mt-1">{voucherError}</div>
                )}
              </div>
            </div>

            {/* 3. Payment Method */}
            <div className="space-y-2">
              <label className="block text-xs font-black uppercase">3. Phương thức thanh toán</label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('CASH')}
                  className={`neo-btn py-2.5 px-3 text-sm flex items-center justify-center gap-2 ${
                    paymentMethod === 'CASH' ? 'bg-[#A7F3D0]' : 'bg-white'
                  }`}
                >
                  <Banknote className="w-4 h-4" />
                  <span>Tiền mặt</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('VIETQR')}
                  className={`neo-btn py-2.5 px-3 text-sm flex items-center justify-center gap-2 ${
                    paymentMethod === 'VIETQR' ? 'bg-[#A5D8FF]' : 'bg-white'
                  }`}
                >
                  <QrCode className="w-4 h-4" />
                  <span>Chuyển khoản VietQR</span>
                </button>
              </div>

              {paymentMethod === 'VIETQR' && !bankConfigured && (
                <div className="neo-card-sm bg-rose-50 border-rose-600 p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-rose-800">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Chưa cấu hình Ngân hàng / Số tài khoản nhận VietQR trong Cài đặt Studio!
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings();
                    }}
                    className="neo-btn bg-[#FFE066] text-[#18181B] px-2.5 py-1 text-[11px] flex items-center gap-1"
                  >
                    <Settings className="w-3 h-3" /> Điền STK ngay
                  </button>
                </div>
              )}

              {paymentMethod === 'VIETQR' && bankConfigured && (
                <div className="text-[11px] font-semibold text-zinc-600 bg-[#E0F2FE] border border-[#18181B] rounded-lg px-3 py-1.5">
                  Tài khoản nhận VietQR: <strong>{studio?.bank_code}</strong> ·{' '}
                  <strong>{studio?.bank_account_no}</strong> ({studio?.bank_account_name}). Mã PIN
                  chỉ được sinh sau khi bấm <strong>Xác nhận đã nhận tiền</strong>.
                </div>
              )}
            </div>

            {/* Total Bar */}
            <div className="neo-card-sm bg-[#FFF3BF] px-4 py-3 flex items-center justify-between">
              <div>
                <div className="text-xs font-black uppercase text-zinc-700">Tổng thanh toán</div>
                {discountAmount > 0 && (
                  <div className="text-[11px] font-semibold text-zinc-600 line-through">
                    {formatVnd(subtotal)}
                  </div>
                )}
              </div>
              <div className="text-2xl font-black text-[#18181B]">{formatVnd(totalAmount)}</div>
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
                {error}
              </div>
            )}

            {paymentMethod === 'VIETQR' ? (
              <button
                type="submit"
                disabled={submitting || !selectedPkg || !bankConfigured}
                className="neo-btn w-full bg-[#A5D8FF] py-3 text-sm sm:text-base flex items-center justify-center gap-2"
              >
                <QrCode className="w-5 h-5" />
                <span>{submitting ? 'ĐANG TẠO MÃ QR...' : 'TẠO MÃ QR THANH TOÁN'}</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting || !selectedPkg}
                className="neo-btn w-full bg-[#A7F3D0] py-3 text-sm sm:text-base flex items-center justify-center gap-2"
              >
                <Printer className="w-5 h-5" />
                <span>
                  {submitting ? 'ĐANG SINH MÃ PIN...' : 'ĐÃ THU TIỀN MẶT & CẤP MÃ PIN'}
                </span>
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
