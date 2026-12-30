import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  Camera,
  CheckCircle2,
  Clock,
  KeyRound,
  MapPin,
  Minus,
  Phone,
  Plus,
  PlusCircle,
  QrCode,
  Sparkles,
  Tag,
  Users,
} from 'lucide-react';
import type { CustomerOrderSummary, CustomerProfile, Room } from '@selfbooth/shared';
import {
  customerApi,
  formatPin,
  formatVnPhoneClient,
  formatVnd,
  normalizeVnPhoneClient,
  type CustomerBootstrap,
} from '../lib/api';
import { getCustomerSocket } from '../lib/socket';
import { CustomerTopBar } from './mobile/CustomerTopBar';

type PortalMode = 'existing' | 'new_booking';

interface CustomerPortalHomeProps {
  onOpenSessionToken: (sessionToken: string) => void;
}

export function CustomerPortalHome({ onOpenSessionToken }: CustomerPortalHomeProps) {
  const [bootstrap, setBootstrap] = useState<CustomerBootstrap | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [orders, setOrders] = useState<CustomerOrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const initialShowNew =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('new') === '1';

  const [showAuthOrBooking, setShowAuthOrBooking] = useState<boolean>(initialShowNew);
  const [portalMode, setPortalMode] = useState<PortalMode>(
    initialShowNew ? 'new_booking' : 'existing'
  );

  // Case 2a: Login to existing paid order / 5-day Album
  const [loginPhone, setLoginPhone] = useState('');
  const [loginCode, setLoginCode] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Case 2b: Self-service Booking & Payment
  const [bookPhone, setBookPhone] = useState('');
  const [bookName, setBookName] = useState('');
  const [selectedPkgId, setSelectedPkgId] = useState('');
  const [peopleCount, setPeopleCount] = useState(2);
  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<{ code: string; discount: number } | null>(
    null
  );
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'VIETQR' | 'CASH'>('VIETQR');
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  const loadInitial = useCallback(async () => {
    try {
      const [boot, auth] = await Promise.all([customerApi.bootstrap(), customerApi.authMe()]);
      setBootstrap(boot);
      setRooms(boot.rooms ?? []);
      if (boot.packages.length > 0) {
        setSelectedPkgId((prev) => prev || boot.packages[0].id);
        setPeopleCount((prev) => prev || boot.packages[0].default_people || 2);
      }
      if (auth.authenticated && auth.customer) {
        setCustomer(auth.customer);
        setOrders(auth.orders ?? []);
        setBookPhone((prev) => prev || auth.customer!.phone);
        setBookName((prev) => prev || auth.customer!.name);
        if (!initialShowNew && (auth.orders ?? []).length > 0) {
          setShowAuthOrBooking(false);
        } else {
          setShowAuthOrBooking(true);
        }
      } else {
        setCustomer(null);
        setOrders([]);
        setShowAuthOrBooking(true);
      }
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Không thể tải dữ liệu Studio.');
    } finally {
      setLoading(false);
    }
  }, [initialShowNew]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    const socket = getCustomerSocket();
    const onRoomsUpdated = (updatedRooms: Room[]) => {
      if (Array.isArray(updatedRooms)) {
        setRooms(updatedRooms);
      }
    };
    socket.on('rooms:updated', onRoomsUpdated);
    return () => {
      socket.off('rooms:updated', onRoomsUpdated);
    };
  }, []);

  const packages = bootstrap?.packages ?? [];
  const selectedPkg = useMemo(
    () => packages.find((p) => p.id === selectedPkgId) ?? packages[0],
    [packages, selectedPkgId]
  );

  const extraPeople = selectedPkg ? Math.max(0, peopleCount - selectedPkg.default_people) : 0;
  const extraPeopleFee = selectedPkg ? extraPeople * selectedPkg.extra_person_fee : 0;
  const subtotal = (selectedPkg?.base_price ?? 0) + extraPeopleFee;
  const discountAmount = appliedVoucher?.discount ?? 0;
  const totalAmount = Math.max(0, subtotal - discountAmount);

  const normalizedLoginPhone = normalizeVnPhoneClient(loginPhone);
  const normalizedBookPhone = normalizeVnPhoneClient(bookPhone);

  async function handleLoginOrder(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    if (!normalizedLoginPhone) {
      setLoginError('Vui lòng nhập SĐT Việt Nam hợp lệ (10 số, VD: 0987 654 321).');
      return;
    }
    if (!loginCode.trim()) {
      setLoginError('Vui lòng nhập Mã đặt chỗ (#SB-...) hoặc 6 số PIN.');
      return;
    }
    setLoginBusy(true);
    try {
      const res = await customerApi.loginOrder(normalizedLoginPhone, loginCode.trim());
      setCustomer(res.customer);
      setOrders(res.orders ?? []);
      onOpenSessionToken(res.detail.order.session_token);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Không thể xác thực đơn hàng.');
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleApplyVoucher() {
    if (!voucherInput.trim()) {
      setAppliedVoucher(null);
      setVoucherError(null);
      return;
    }
    setVoucherError(null);
    try {
      const res = await customerApi.validateVoucher(voucherInput.trim(), subtotal);
      setAppliedVoucher({ code: res.voucher.code, discount: res.discount_amount });
    } catch (err) {
      setAppliedVoucher(null);
      setVoucherError(err instanceof Error ? err.message : 'Mã giảm giá không hợp lệ.');
    }
  }

  async function handleCreateBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPkg) return;
    setBookingError(null);
    if (!normalizedBookPhone) {
      setBookingError('Vui lòng nhập SĐT Việt Nam hợp lệ (10 số, VD: 0987 654 321).');
      return;
    }
    setBookingBusy(true);
    try {
      const res = await customerApi.createOrder({
        customer_phone: normalizedBookPhone,
        customer_name: bookName.trim() || undefined,
        room_id: bootstrap?.recommended_room_id ?? null,
        booking_type: 'queue',
        package_id: selectedPkg.id,
        people_count: peopleCount,
        voucher_code: appliedVoucher?.code ?? null,
        payment_method: paymentMethod,
      });
      if (res.customer) setCustomer(res.customer);
      if (res.orders) setOrders(res.orders);
      onOpenSessionToken(res.order.session_token);
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Không thể tạo đơn đặt gói.');
    } finally {
      setBookingBusy(false);
    }
  }

  async function handleLogout() {
    await customerApi.logout().catch(() => {});
    setCustomer(null);
    setOrders([]);
    setShowAuthOrBooking(true);
    setPortalMode('existing');
  }

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#F6F1E7] p-6">
        <div className="neo-card bg-[#FFE066] px-5 py-4 text-sm font-black">
          Đang mở trang khách hàng Selfbooth...
        </div>
      </div>
    );
  }

  if (loadError || !bootstrap) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#F6F1E7] p-5">
        <div className="neo-card bg-white p-6 max-w-sm w-full text-center space-y-3">
          <div className="text-base font-black">Không kết nối được Studio</div>
          <p className="text-xs font-semibold text-zinc-600">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadInitial()}
            className="neo-btn bg-[#FFE066] px-4 py-2 text-xs"
          >
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  const { studio } = bootstrap;

  return (
    <div className="min-h-dvh flex justify-center bg-[#F6F1E7]">
      <div className="mobile-shell w-full max-w-[480px] border-x-0 sm:border-x-2 border-[#18181B] shadow-xl flex flex-col">
        {customer && (
          <CustomerTopBar
            brandShort={studio.brand_short}
            customer={customer}
            orders={orders}
            onSelectOrder={(tok) => onOpenSessionToken(tok)}
            onGoHome={(openBooking) => {
              if (openBooking) {
                setShowAuthOrBooking(true);
                setPortalMode('new_booking');
              } else {
                setShowAuthOrBooking(orders.length === 0);
              }
            }}
            onLogout={() => void handleLogout()}
          />
        )}

        {/* Studio Hero Header */}
        <section className="bg-[#FFE066] border-b-2 border-[#18181B] px-4 pt-4 pb-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-white border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center shrink-0">
                <Camera className="w-5 h-5 text-[#18181B]" strokeWidth={2.5} />
              </div>
              <div>
                <div className="font-black text-base leading-tight text-[#18181B]">
                  {studio.brand_short} STUDIO
                </div>
                <div className="text-[11px] font-bold text-zinc-800">
                  Hàng chờ Realtime · Lưu ảnh 5 ngày · Ghép khung in ngay
                </div>
              </div>
            </div>
          </div>

          <div className="text-[11px] font-semibold text-zinc-800 flex flex-wrap gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <MapPin className="w-3 h-3" /> {studio.address}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" /> {studio.open_hours}
            </span>
          </div>

          {/* Live 2-room pill strip */}
          {rooms.length > 0 && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              {rooms.map((r) => {
                const isIdle = r.live_status === 'idle';
                return (
                  <div
                    key={r.id}
                    className="rounded-xl border-2 border-[#18181B] bg-white px-2.5 py-1.5 flex items-center justify-between text-[11px] font-black"
                  >
                    <span>{r.name}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                        isIdle
                          ? 'bg-[#A7F3D0] text-emerald-900'
                          : 'bg-[#FFE4EC] text-rose-900'
                      }`}
                    >
                      {isIdle ? 'Trống' : 'Đang chụp'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Main Content */}
        <main className="flex-1 p-4 space-y-4 pb-16">
          {/* Logged-in Dashboard: Active 5-day orders */}
          {customer && !showAuthOrBooking && orders.length > 0 ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h1 className="text-sm font-black uppercase text-[#18181B]">
                  Đơn hàng &amp; Album 5 ngày của bạn
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setShowAuthOrBooking(true);
                    setPortalMode('new_booking');
                  }}
                  className="neo-btn bg-[#A7F3D0] px-3 py-1.5 text-[11px] flex items-center gap-1"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>Đặt gói mới</span>
                </button>
              </div>

              <div className="space-y-2.5">
                {orders.map((ord) => (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() => onOpenSessionToken(ord.session_token)}
                    className="w-full text-left neo-card bg-white hover:bg-[#FFF8E7] p-4 space-y-2 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-sm text-[#18181B]">
                        {ord.order_code} · {ord.package_name_snapshot}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full border-2 border-[#18181B] bg-[#FFE066] text-[10px] font-black">
                        {ord.payment_status === 'PENDING_PAYMENT'
                          ? 'Chờ thanh toán'
                          : ord.status === 'waiting'
                            ? 'Chờ chụp'
                            : ord.status === 'shooting'
                              ? 'Đang chụp'
                              : ord.status === 'printed'
                                ? 'Đã in'
                                : 'Album & In'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-zinc-700">
                      {ord.pin_code && (
                        <span className="font-black text-[#18181B]">
                          PIN: {formatPin(ord.pin_code)}
                        </span>
                      )}
                      <span>{formatVnd(ord.final_amount)}</span>
                      <span>{ord.photos_count} ảnh</span>
                    </div>

                    <div className="flex items-center justify-between pt-1 border-t border-zinc-200 text-[11px]">
                      <span className="font-bold text-emerald-700 inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        Lưu trữ: {ord.days_remaining} ngày còn lại • Hết hạn {ord.expires_date_ddmm}
                      </span>
                      <span className="font-black text-[#18181B] inline-flex items-center gap-0.5">
                        Mở ngay <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Case 2: Two clear choices */
            <div className="space-y-4">
              {customer && orders.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAuthOrBooking(false)}
                  className="neo-btn bg-white px-3 py-1.5 text-xs"
                >
                  ← Quay lại danh sách {orders.length} đơn của tôi
                </button>
              )}

              {/* Mode Switcher: 2 Clear Options */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setPortalMode('existing')}
                  className={`neo-card-sm p-3 text-left cursor-pointer transition-all ${
                    portalMode === 'existing' ? 'bg-[#D8B4FE]' : 'bg-white'
                  }`}
                >
                  <KeyRound className="w-5 h-5 text-[#18181B] mb-1" />
                  <div className="text-xs font-black text-[#18181B] leading-snug">
                    Vào đơn đã thanh toán
                  </div>
                  <div className="text-[10px] font-semibold text-zinc-700 mt-0.5">
                    Mở hàng chờ &amp; Album 5 ngày
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPortalMode('new_booking')}
                  className={`neo-card-sm p-3 text-left cursor-pointer transition-all ${
                    portalMode === 'new_booking' ? 'bg-[#A7F3D0]' : 'bg-white'
                  }`}
                >
                  <Sparkles className="w-5 h-5 text-[#18181B] mb-1" />
                  <div className="text-xs font-black text-[#18181B] leading-snug">
                    Chưa có đơn? Đặt gói ngay
                  </div>
                  <div className="text-[10px] font-semibold text-zinc-700 mt-0.5">
                    Chọn gói • VietQR / Tiền mặt
                  </div>
                </button>
              </div>

              {/* OPTION 1: Existing Paid Order / Re-open 5-day Album */}
              {portalMode === 'existing' && (
                <form onSubmit={handleLoginOrder} className="neo-card bg-white p-4 space-y-3.5">
                  <div>
                    <h2 className="text-sm font-black uppercase text-[#18181B]">
                      Vào đơn đã thanh toán / Xem lại Album 5 ngày
                    </h2>
                    <p className="text-xs font-semibold text-zinc-600 mt-0.5">
                      Nhập Số điện thoại kèm Mã đặt chỗ hoặc 6 số PIN để bảo vệ riêng tư Album của bạn.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-black uppercase text-zinc-700 flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5" /> Số điện thoại
                    </label>
                    <input
                      type="tel"
                      inputMode="tel"
                      required
                      value={loginPhone}
                      onChange={(e) => {
                        setLoginPhone(e.target.value);
                        if (loginError) setLoginError(null);
                      }}
                      placeholder="VD: 0987 654 321 hoặc +84..."
                      className="neo-input w-full px-3.5 py-2.5 text-sm font-bold"
                    />
                    {normalizedLoginPhone && (
                      <div className="text-[11px] font-bold text-emerald-700">
                        ✓ {formatVnPhoneClient(normalizedLoginPhone)}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-black uppercase text-zinc-700 flex items-center gap-1">
                      <KeyRound className="w-3.5 h-3.5" /> Mã đặt chỗ (#SB-...) hoặc 6 số PIN
                    </label>
                    <input
                      type="text"
                      required
                      value={loginCode}
                      onChange={(e) => {
                        setLoginCode(e.target.value);
                        if (loginError) setLoginError(null);
                      }}
                      placeholder="VD: #SB-8429 hoặc 582914"
                      className="neo-input w-full px-3.5 py-2.5 text-sm font-black tracking-wider uppercase"
                    />
                  </div>

                  {loginError && (
                    <div className="neo-card-sm bg-[#FFE4EC] px-3 py-2 text-xs font-bold text-rose-800">
                      {loginError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loginBusy}
                    className="neo-btn w-full bg-[#FFE066] py-3 text-sm flex items-center justify-center gap-2"
                  >
                    <span>{loginBusy ? 'Đang xác thực...' : 'VÀO TRANG CỦA TÔI'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}

              {/* OPTION 2: Choose Package & Pay Now (VietQR or Cash at Counter) */}
              {portalMode === 'new_booking' && (
                <form onSubmit={handleCreateBooking} className="space-y-4">
                  {/* Step 1: Phone */}
                  <section className="neo-card bg-white p-4 space-y-2.5">
                    <h2 className="text-xs font-black uppercase text-[#18181B]">
                      1. Số điện thoại của bạn
                    </h2>
                    <input
                      type="tel"
                      inputMode="tel"
                      required
                      value={bookPhone}
                      onChange={(e) => {
                        setBookPhone(e.target.value);
                        if (bookingError) setBookingError(null);
                      }}
                      placeholder="Số điện thoại (10 số, VD: 0987 654 321)"
                      className="neo-input w-full px-3.5 py-2.5 text-sm font-bold"
                    />
                    {normalizedBookPhone && (
                      <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{formatVnPhoneClient(normalizedBookPhone)} · Lưu phiên 5 ngày</span>
                      </div>
                    )}
                    <input
                      type="text"
                      value={bookName}
                      onChange={(e) => setBookName(e.target.value)}
                      placeholder="Tên của bạn (không bắt buộc)"
                      className="neo-input w-full px-3.5 py-2 text-xs font-semibold"
                    />
                  </section>

                  {/* Step 2: Package + People */}
                  <section className="neo-card bg-white p-4 space-y-3">
                    <h2 className="text-xs font-black uppercase text-[#18181B]">
                      2. Chọn gói chụp &amp; số người
                    </h2>
                    <div className="space-y-2">
                      {packages.map((pkg) => {
                        const active = pkg.id === selectedPkg?.id;
                        return (
                          <button
                            key={pkg.id}
                            type="button"
                            onClick={() => {
                              setSelectedPkgId(pkg.id);
                              setPeopleCount(pkg.default_people || 2);
                              setAppliedVoucher(null);
                            }}
                            className={`w-full text-left neo-card-sm p-3 flex items-center justify-between gap-2 cursor-pointer transition-all ${
                              active ? 'bg-[#FFE066]' : 'bg-[#FFFDF9]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-black text-xs text-[#18181B]">{pkg.name}</div>
                              <div className="text-[11px] font-semibold text-zinc-700 mt-0.5">
                                {pkg.mode === 'time'
                                  ? `${pkg.duration_minutes} phút`
                                  : `Tối đa ${pkg.max_shots} ảnh`}{' '}
                                · {pkg.included_prints} tờ in · Mặc định {pkg.default_people} người
                              </div>
                            </div>
                            <div className="font-black text-sm text-[#18181B] shrink-0">
                              {formatVnd(pkg.base_price)}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* People Counter */}
                    <div className="neo-card-sm bg-[#FFF8E7] px-3.5 py-2.5 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-black flex items-center gap-1.5">
                          <Users className="w-4 h-4" /> Số người chụp
                        </div>
                        {extraPeople > 0 && selectedPkg && (
                          <div className="text-[10px] font-bold text-zinc-600">
                            Phụ thu +{extraPeople} người: {formatVnd(extraPeopleFee)}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setPeopleCount((v) => Math.max(1, v - 1))}
                          className="neo-btn bg-white p-1.5"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-black text-base w-6 text-center">{peopleCount}</span>
                        <button
                          type="button"
                          onClick={() => setPeopleCount((v) => Math.min(20, v + 1))}
                          className="neo-btn bg-white p-1.5"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Optional Voucher */}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={voucherInput}
                        onChange={(e) => setVoucherInput(e.target.value.toUpperCase())}
                        placeholder="Mã giảm giá (nếu có)"
                        className="neo-input flex-1 px-3 py-2 text-xs font-bold uppercase"
                      />
                      <button
                        type="button"
                        onClick={() => void handleApplyVoucher()}
                        className="neo-btn bg-[#E0F2FE] px-3 py-2 text-xs inline-flex items-center gap-1"
                      >
                        <Tag className="w-3.5 h-3.5" /> Áp dụng
                      </button>
                    </div>
                    {appliedVoucher && (
                      <div className="text-[11px] font-bold text-emerald-700">
                        ✓ Đã áp dụng {appliedVoucher.code}: -{formatVnd(appliedVoucher.discount)}
                      </div>
                    )}
                    {voucherError && (
                      <div className="text-[11px] font-bold text-rose-700">{voucherError}</div>
                    )}
                  </section>

                  {/* Step 3: Payment Method */}
                  <section className="neo-card bg-white p-4 space-y-3">
                    <h2 className="text-xs font-black uppercase text-[#18181B]">
                      3. Chọn hình thức thanh toán
                    </h2>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('VIETQR')}
                        className={`neo-card-sm p-3 text-left cursor-pointer ${
                          paymentMethod === 'VIETQR' ? 'bg-[#E0F2FE]' : 'bg-white'
                        }`}
                      >
                        <QrCode className="w-5 h-5 text-[#18181B] mb-1" />
                        <div className="text-xs font-black">Thanh toán VietQR</div>
                        <div className="text-[10px] font-semibold text-zinc-600 mt-0.5">
                          Quét QR chuyển khoản, chờ duyệt cấp PIN
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPaymentMethod('CASH')}
                        className={`neo-card-sm p-3 text-left cursor-pointer ${
                          paymentMethod === 'CASH' ? 'bg-[#A7F3D0]' : 'bg-white'
                        }`}
                      >
                        <Banknote className="w-5 h-5 text-[#18181B] mb-1" />
                        <div className="text-xs font-black">Trả tiền mặt tại quầy</div>
                        <div className="text-[10px] font-semibold text-zinc-600 mt-0.5">
                          Tạo đơn chờ thu tiền tại quầy
                        </div>
                      </button>
                    </div>

                    <div className="neo-card-sm bg-[#FFF8E7] px-3.5 py-2.5 flex items-center justify-between">
                      <span className="text-xs font-black uppercase text-zinc-700">Tổng thanh toán</span>
                      <span className="text-xl font-black text-[#18181B]">
                        {formatVnd(totalAmount)}
                      </span>
                    </div>

                    {bookingError && (
                      <div className="neo-card-sm bg-[#FFE4EC] px-3 py-2 text-xs font-bold text-rose-800">
                        {bookingError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={bookingBusy || !selectedPkg}
                      className="neo-btn w-full bg-[#FF9AA2] py-3.5 text-sm flex items-center justify-center gap-2"
                    >
                      <span>
                        {bookingBusy
                          ? 'Đang tạo đơn...'
                          : paymentMethod === 'VIETQR'
                            ? 'Tạo mã VietQR thanh toán'
                            : 'Đặt gói — Trả tiền mặt tại quầy'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </section>
                </form>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
