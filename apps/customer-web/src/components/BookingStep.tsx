import { useMemo, useState } from 'react';
import {
  Banknote,
  Calendar,
  Camera,
  Check,
  Clock,
  KeyRound,
  MapPin,
  Minus,
  Plus,
  QrCode,
  Sparkles,
  Tag,
  Users,
  Zap,
} from 'lucide-react';
import type { CustomerOrderDetail } from '@selfbooth/shared';
import { customerApi, formatVnd, type CustomerBootstrap } from '../lib/api';

interface BookingStepProps {
  bootstrap: CustomerBootstrap;
  onOrderCreated: (detail: CustomerOrderDetail) => void;
  onLookupOrder: (detail: CustomerOrderDetail) => void;
}

export function BookingStep({ bootstrap, onOrderCreated, onLookupOrder }: BookingStepProps) {
  const { studio, rooms, recommended_room_id, packages } = bootstrap;

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(recommended_room_id);
  const [bookingType, setBookingType] = useState<'queue' | 'scheduled'>('queue');
  const [scheduledTime, setScheduledTime] = useState('19:30');
  const [selectedPkgId, setSelectedPkgId] = useState<string>(packages[0]?.id ?? '');
  const [peopleCount, setPeopleCount] = useState<number>(packages[0]?.default_people ?? 2);
  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<{ code: string; discount: number } | null>(null);
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'VIETQR' | 'CASH'>('VIETQR');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Quick PIN lookup drawer
  const [showPinLookup, setShowPinLookup] = useState(false);
  const [lookupPin, setLookupPin] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);

  const timePackages = useMemo(() => packages.filter((p) => p.mode === 'time'), [packages]);
  const countPackages = useMemo(() => packages.filter((p) => p.mode === 'count'), [packages]);
  const selectedPkg = packages.find((p) => p.id === selectedPkgId) ?? packages[0];

  const extraPeople = selectedPkg ? Math.max(0, peopleCount - selectedPkg.default_people) : 0;
  const extraPeopleFee = selectedPkg ? extraPeople * selectedPkg.extra_person_fee : 0;
  const subtotal = (selectedPkg?.base_price ?? 0) + extraPeopleFee;
  const discountAmount = appliedVoucher?.discount ?? 0;
  const totalAmount = Math.max(0, subtotal - discountAmount);

  async function handleApplyVoucher() {
    if (!voucherInput.trim()) {
      setAppliedVoucher(null);
      setVoucherError(null);
      return;
    }
    try {
      setVoucherError(null);
      const res = await customerApi.validateVoucher(voucherInput.trim(), subtotal);
      setAppliedVoucher({ code: res.voucher.code, discount: res.discount_amount });
    } catch (err) {
      setAppliedVoucher(null);
      setVoucherError(err instanceof Error ? err.message : 'Mã giảm giá không hợp lệ');
    }
  }

  async function handleLookupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLookupError(null);
    try {
      const detail = await customerApi.lookupByPin(lookupPin.trim());
      onLookupOrder(detail);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Không tìm thấy mã PIN');
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPkg) return;
    setError(null);
    setSubmitting(true);
    try {
      const todayIso = new Date().toISOString().slice(0, 10);
      const detail = await customerApi.createOrder({
        customer_name: customerName.trim(),
        customer_phone: customerPhone.trim(),
        room_id: selectedRoomId,
        booking_type: bookingType,
        scheduled_at: bookingType === 'scheduled' ? `${todayIso}T${scheduledTime}:00` : null,
        package_id: selectedPkg.id,
        people_count: peopleCount,
        voucher_code: appliedVoucher?.code ?? null,
        payment_method: paymentMethod,
      });
      onOrderCreated(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo đơn đặt lịch');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="pb-28">
      {/* Studio Hero Banner */}
      <section className="bg-[#FFE066] border-b-2 border-[#18181B] px-4 pt-5 pb-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-white border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center">
              <Camera className="w-5 h-5" strokeWidth={2.5} />
            </div>
            <div>
              <div className="font-black text-base leading-tight">{studio.brand_short} STUDIO</div>
              <div className="text-[11px] font-bold text-zinc-800">Tự chụp chuyên nghiệp · Canon EOS R50</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowPinLookup((v) => !v)}
            className="neo-btn bg-white px-2.5 py-1.5 text-[11px] flex items-center gap-1"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Đã có PIN</span>
          </button>
        </div>

        <div className="text-[11px] font-semibold text-zinc-800 flex flex-wrap gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1">
            <MapPin className="w-3 h-3" /> {studio.address}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="w-3 h-3" /> {studio.open_hours}
          </span>
        </div>

        {showPinLookup && (
          <form onSubmit={handleLookupSubmit} className="neo-card-sm bg-white p-3 space-y-2">
            <div className="text-xs font-black">Nhập Mã PIN 6 số để mở lại đơn / Bấm chụp từ xa</div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={lookupPin}
                onChange={(e) => setLookupPin(e.target.value.replace(/\D/g, ''))}
                placeholder="VD: 582914"
                className="neo-input flex-1 px-3 py-1.5 text-sm font-black tracking-widest"
              />
              <button type="submit" className="neo-btn bg-[#A7F3D0] px-4 py-1.5 text-xs">
                Mở đơn
              </button>
            </div>
            {lookupError && <div className="text-[11px] font-bold text-rose-600">{lookupError}</div>}
          </form>
        )}
      </section>

      <form onSubmit={handleSubmit} className="p-4 space-y-5">
        {/* 1. Customer Info */}
        <section className="neo-card bg-white p-4 space-y-3">
          <h2 className="text-sm font-black uppercase flex items-center gap-1.5">
            <span className="w-5 h-5 rounded-full bg-[#D8B4FE] border border-[#18181B] text-[11px] flex items-center justify-center">
              1
            </span>
            Thông tin của bạn
          </h2>
          <div className="space-y-2.5">
            <input
              required
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Họ và tên (VD: Nguyễn Minh Anh)"
              className="neo-input w-full px-3.5 py-2.5 text-sm font-semibold"
            />
            <input
              required
              type="tel"
              inputMode="tel"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Số điện thoại (VD: 0912 345 678)"
              className="neo-input w-full px-3.5 py-2.5 text-sm font-semibold"
            />
          </div>
        </section>

        {/* 2. Smart Room Picker + Booking Mode */}
        <section className="neo-card bg-white p-4 space-y-3">
          <h2 className="text-sm font-black uppercase flex items-center gap-1.5">
            <span className="w-5 h-5 rounded-full bg-[#A5D8FF] border border-[#18181B] text-[11px] flex items-center justify-center">
              2
            </span>
            Chọn phòng chụp Realtime
          </h2>

          <div className="grid grid-cols-2 gap-2.5">
            {rooms.map((room) => {
              const selected = selectedRoomId === room.id;
              const isRec = recommended_room_id === room.id;
              const isIdle = room.live_status === 'idle';
              const isMaint = room.live_status === 'maintenance';
              return (
                <button
                  key={room.id}
                  type="button"
                  disabled={isMaint}
                  onClick={() => setSelectedRoomId(room.id)}
                  className={`neo-card-sm p-3 text-left relative cursor-pointer transition-all ${
                    selected ? 'bg-[#FFF3BF] -translate-y-0.5' : 'bg-[#FFFDF9]'
                  } ${isMaint ? 'opacity-50' : ''}`}
                >
                  {isRec && !isMaint && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#A7F3D0] border border-[#18181B] text-[9px] font-black mb-1">
                      <Sparkles className="w-2.5 h-2.5" /> Ít khách nhất
                    </span>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="font-black text-sm">{room.name}</span>
                    {selected && (
                      <span className="w-4 h-4 rounded-full bg-[#18181B] text-white flex items-center justify-center">
                        <Check className="w-3 h-3" strokeWidth={3} />
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-bold mt-1 text-zinc-700">
                    {isMaint
                      ? 'Đang bảo trì'
                      : isIdle
                        ? '🟢 Trống — Vào ngay'
                        : '🔴 Đang có khách'}
                  </div>
                  <div className="text-[11px] text-zinc-600 mt-0.5">
                    Chờ: <strong>{room.waiting_count ?? 0} lượt</strong> (~{room.estimated_wait_minutes ?? 0}p)
                  </div>
                </button>
              );
            })}
          </div>

          {/* Now vs Scheduled */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => setBookingType('queue')}
              className={`neo-btn py-2 px-2 text-xs flex items-center justify-center gap-1 ${
                bookingType === 'queue' ? 'bg-[#FFE066]' : 'bg-white'
              }`}
            >
              <Zap className="w-3.5 h-3.5" /> Chụp ngay hôm nay
            </button>
            <button
              type="button"
              onClick={() => setBookingType('scheduled')}
              className={`neo-btn py-2 px-2 text-xs flex items-center justify-center gap-1 ${
                bookingType === 'scheduled' ? 'bg-[#D8B4FE]' : 'bg-white'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" /> Đặt giờ cụ thể
            </button>
          </div>

          {bookingType === 'scheduled' && (
            <div className="flex items-center justify-between bg-[#FFF8E7] border-2 border-[#18181B] rounded-xl px-3 py-2">
              <span className="text-xs font-bold">Khung giờ dự kiến hôm nay:</span>
              <input
                type="time"
                value={scheduledTime}
                onChange={(e) => setScheduledTime(e.target.value)}
                className="neo-input px-2.5 py-1 text-xs font-black"
              />
            </div>
          )}
        </section>

        {/* 3. Packages + People + Voucher */}
        <section className="neo-card bg-white p-4 space-y-3.5">
          <h2 className="text-sm font-black uppercase flex items-center gap-1.5">
            <span className="w-5 h-5 rounded-full bg-[#FF9AA2] border border-[#18181B] text-[11px] flex items-center justify-center">
              3
            </span>
            Chọn gói chụp &amp; Voucher
          </h2>

          {timePackages.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-black uppercase text-zinc-500">⏱️ Chụp theo phút</div>
              <div className="space-y-2">
                {timePackages.map((pkg) => {
                  const active = selectedPkg?.id === pkg.id;
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => {
                        setSelectedPkgId(pkg.id);
                        setPeopleCount(pkg.default_people);
                        setAppliedVoucher(null);
                      }}
                      style={{ backgroundColor: active ? '#FFE4EC' : '#FFFDF9' }}
                      className={`neo-card-sm w-full p-3 text-left flex items-center justify-between gap-2 cursor-pointer ${
                        active ? 'ring-2 ring-[#18181B]' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-black text-sm">{pkg.name}</div>
                        <div className="text-[11px] font-semibold text-zinc-600">
                          {pkg.duration_minutes} phút · Chọn {pkg.selectable_photos} ảnh · {pkg.included_prints} tờ in · {pkg.default_people} người
                        </div>
                      </div>
                      <div className="font-black text-sm shrink-0">{formatVnd(pkg.base_price)}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {countPackages.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-black uppercase text-zinc-500">📸 Chụp theo số lượng ảnh</div>
              <div className="space-y-2">
                {countPackages.map((pkg) => {
                  const active = selectedPkg?.id === pkg.id;
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => {
                        setSelectedPkgId(pkg.id);
                        setPeopleCount(pkg.default_people);
                        setAppliedVoucher(null);
                      }}
                      style={{ backgroundColor: active ? '#E6FBF0' : '#FFFDF9' }}
                      className={`neo-card-sm w-full p-3 text-left flex items-center justify-between gap-2 cursor-pointer ${
                        active ? 'ring-2 ring-[#18181B]' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-black text-sm">{pkg.name}</div>
                        <div className="text-[11px] font-semibold text-zinc-600">
                          Tối đa {pkg.max_shots} tấm · Chọn {pkg.selectable_photos} ảnh · {pkg.included_prints} tờ in
                        </div>
                      </div>
                      <div className="font-black text-sm shrink-0">{formatVnd(pkg.base_price)}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* People Stepper */}
          <div className="bg-[#FFF8E7] border-2 border-[#18181B] rounded-xl p-3 flex items-center justify-between">
            <div>
              <div className="text-xs font-black flex items-center gap-1">
                <Users className="w-3.5 h-3.5" /> Số người chụp
              </div>
              <div className="text-[11px] font-semibold text-zinc-600">
                {extraPeople > 0
                  ? `+${formatVnd(extraPeopleFee)} (${extraPeople} người thêm)`
                  : `Miễn phí tới ${selectedPkg?.default_people ?? 2} người`}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPeopleCount((c) => Math.max(1, c - 1))}
                className="neo-btn bg-white w-8 h-8 flex items-center justify-center"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="font-black text-base w-6 text-center">{peopleCount}</span>
              <button
                type="button"
                onClick={() => setPeopleCount((c) => Math.min(20, c + 1))}
                className="neo-btn bg-white w-8 h-8 flex items-center justify-center"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Voucher */}
          <div className="space-y-1.5">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Tag className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={voucherInput}
                  onChange={(e) => setVoucherInput(e.target.value.toUpperCase())}
                  placeholder="Nhập mã giảm giá (VD: HE2026)"
                  className="neo-input w-full pl-8 pr-3 py-2 text-xs font-bold uppercase"
                />
              </div>
              <button
                type="button"
                onClick={handleApplyVoucher}
                className="neo-btn bg-[#D8B4FE] px-3.5 py-2 text-xs"
              >
                Áp dụng
              </button>
            </div>
            {appliedVoucher && (
              <div className="text-xs font-bold text-emerald-700">
                ✓ Đã áp mã {appliedVoucher.code}: Giảm {formatVnd(appliedVoucher.discount)}
              </div>
            )}
            {voucherError && <div className="text-xs font-bold text-rose-600">{voucherError}</div>}
          </div>
        </section>

        {/* 4. Payment Method */}
        <section className="neo-card bg-white p-4 space-y-2.5">
          <h2 className="text-sm font-black uppercase flex items-center gap-1.5">
            <span className="w-5 h-5 rounded-full bg-[#A7F3D0] border border-[#18181B] text-[11px] flex items-center justify-center">
              4
            </span>
            Thanh toán nhanh
          </h2>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setPaymentMethod('VIETQR')}
              className={`neo-btn py-2.5 px-2 text-xs flex items-center justify-center gap-1.5 ${
                paymentMethod === 'VIETQR' ? 'bg-[#A5D8FF]' : 'bg-white'
              }`}
            >
              <QrCode className="w-4 h-4" /> Chuyển khoản VietQR
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('CASH')}
              className={`neo-btn py-2.5 px-2 text-xs flex items-center justify-center gap-1.5 ${
                paymentMethod === 'CASH' ? 'bg-[#A7F3D0]' : 'bg-white'
              }`}
            >
              <Banknote className="w-4 h-4" /> Tiền mặt tại quầy
            </button>
          </div>
        </section>

        {error && (
          <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
            {error}
          </div>
        )}

        {/* Fixed Bottom Checkout Bar */}
        <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#FFFDF9] border-t-2 border-[#18181B] px-4 py-3 flex items-center justify-between gap-3 z-30">
          <div>
            <div className="text-[11px] font-bold text-zinc-600">Tổng thanh toán</div>
            <div className="text-xl font-black leading-tight">{formatVnd(totalAmount)}</div>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="neo-btn bg-[#FF9AA2] px-5 py-3 text-sm"
          >
            {submitting ? 'Đang xử lý...' : 'Lấy số & Thanh toán →'}
          </button>
        </div>
      </form>
    </div>
  );
}
