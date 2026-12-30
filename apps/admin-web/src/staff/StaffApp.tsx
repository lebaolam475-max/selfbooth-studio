import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Banknote,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  EyeOff,
  Lock,
  LogOut,
  Minus,
  Plus,
  Printer,
  QrCode,
  ShieldCheck,
  Sparkles,
  Tag,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  OpenShiftHint,
  Order,
  PaymentMethod,
  StaffOverviewResponse,
  StaffPendingQrOrder,
  StaffShiftSummary,
  VietQrInfo,
} from '@selfbooth/shared';
import { formatClockTime, formatCountdown, formatPin, formatVnd } from '../lib/format';
import { staffApi, StaffAuthError } from './staffApi';
import { connectStaffSocket, disconnectStaffSocket } from './staffSocket';
import { StaffLoginScreen } from './StaffLoginScreen';
import { StaffReceiptModal } from './StaffReceiptModal';
import { StaffQrModal } from './StaffQrModal';

type BottomTab = 'issued_pins' | 'pending_qr';

export function StaffApp() {
  const [authChecked, setAuthChecked] = useState(false);
  const [brandShort, setBrandShort] = useState('SELFBOOTH');
  const [openShiftHint, setOpenShiftHint] = useState<OpenShiftHint | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [overview, setOverview] = useState<StaffOverviewResponse | null>(null);
  const [socketOnline, setSocketOnline] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [toast, setToast] = useState<string | null>(null);

  // POS form state
  const [selectedPkgId, setSelectedPkgId] = useState<string>('');
  const [peopleCount, setPeopleCount] = useState<number>(2);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<{ code: string; discount: number } | null>(
    null
  );
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [posBusy, setPosBusy] = useState(false);
  const [posError, setPosError] = useState<string | null>(null);

  // Right-bottom tabs: Issued PINs & Pending VietQR
  const [bottomTab, setBottomTab] = useState<BottomTab>('issued_pins');
  const [expandedQrId, setExpandedQrId] = useState<string | null>(null);
  const [qrActionBusyId, setQrActionBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Modals
  const [activeQrModal, setActiveQrModal] = useState<{ order: Order; vietqr: VietQrInfo } | null>(
    null
  );
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [receiptStudio, setReceiptStudio] = useState<{
    name: string;
    brand_short: string;
    address: string;
    phone: string;
  } | null>(null);
  const [receiptBaseUrl, setReceiptBaseUrl] = useState<string | undefined>(undefined);

  // Close Shift Modal (Blind Mode)
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [actualCashRaw, setActualCashRaw] = useState('');
  const [handoffNote, setHandoffNote] = useState('');
  const [closingShift, setClosingShift] = useState(false);
  const [closeShiftError, setCloseShiftError] = useState<string | null>(null);

  // Quick Open Shift state (when already authenticated e.g. Owner visiting /staff with no OPEN shift)
  const [quickShiftLabel, setQuickShiftLabel] = useState(() => {
    const h = new Date().getHours();
    if (h < 12) return 'Ca sáng';
    if (h < 18) return 'Ca chiều';
    return 'Ca tối';
  });
  const [quickOpeningBusy, setQuickOpeningBusy] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    document.title = 'Quầy nhân viên (/staff) · Selfbooth Studio';
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // 1-second timer for room shooting countdowns & QR expiry
  useEffect(() => {
    const iv = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(iv);
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    const statusRes = await staffApi.getAuthStatus().catch(() => null);
    if (statusRes?.brand_short) setBrandShort(statusRes.brand_short);
    setOpenShiftHint(statusRes?.open_shift_hint ?? null);
  }, []);

  // Check authentication status on mount (auto-restores OPEN shift on page reload!)
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [statusRes, meRes] = await Promise.all([
          staffApi.getAuthStatus().catch(() => null),
          staffApi.getMe().catch(() => null),
        ]);
        if (!alive) return;
        if (statusRes?.brand_short) setBrandShort(statusRes.brand_short);
        setOpenShiftHint(statusRes?.open_shift_hint ?? null);
        if (meRes?.authenticated && meRes.user) {
          setUser(meRes.user);
        }
      } finally {
        if (alive) setAuthChecked(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const data = await staffApi.getOverview();
      setOverview(data);
      setBrandShort(data.studio.brand_short || 'SELFBOOTH');
      setSelectedPkgId((prev) => {
        if (prev && data.packages.some((p) => p.id === prev)) return prev;
        const first = data.packages[0];
        if (first) setPeopleCount(first.default_people);
        return first?.id ?? '';
      });
    } catch (err) {
      if (err instanceof StaffAuthError && (err.status === 401 || err.status === 403)) {
        setUser(null);
        setOverview(null);
        disconnectStaffSocket();
        setSocketOnline(false);
        void refreshAuthStatus();
        return;
      }
      showToast(err instanceof Error ? err.message : 'Không tải được dữ liệu quầy.');
    }
  }, [showToast, refreshAuthStatus]);

  // Load overview & subscribe to realtime Socket.IO when authenticated
  useEffect(() => {
    if (!user) return;
    loadOverview();

    const socket = connectStaffSocket();
    setSocketOnline(socket.connected);

    const onConnect = () => {
      setSocketOnline(true);
      loadOverview();
    };
    const onDisconnect = () => {
      setSocketOnline(false);
    };
    const onStaffUpdated = () => {
      loadOverview();
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('staff:updated', onStaffUpdated);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('staff:updated', onStaffUpdated);
    };
  }, [user, loadOverview]);

  const packages = overview?.packages ?? [];
  const selectedPkg = useMemo(
    () => packages.find((p) => p.id === selectedPkgId) ?? packages[0] ?? null,
    [packages, selectedPkgId]
  );

  const extraPeople = selectedPkg ? Math.max(0, peopleCount - selectedPkg.default_people) : 0;
  const extraPeopleFee = selectedPkg ? extraPeople * selectedPkg.extra_person_fee : 0;
  const subtotal = (selectedPkg?.base_price ?? 0) + extraPeopleFee;
  const discountAmount = appliedVoucher?.discount ?? 0;
  const totalAmount = Math.max(0, subtotal - discountAmount);

  const actualCashNumeric = useMemo(() => {
    const cleaned = actualCashRaw.replace(/\D/g, '');
    return cleaned ? Number(cleaned) : 0;
  }, [actualCashRaw]);

  async function handleTemporaryLock() {
    try {
      await staffApi.lockScreen();
    } catch {
      // ignore
    }
    disconnectStaffSocket();
    setSocketOnline(false);
    setUser(null);
    setOverview(null);
    setActiveQrModal(null);
    setReceiptOrder(null);
    await refreshAuthStatus();
  }

  async function handleQuickOpenShift(e: React.FormEvent) {
    e.preventDefault();
    setQuickOpeningBusy(true);
    try {
      await staffApi.openShift({
        shift_label: quickShiftLabel,
      });
      await loadOverview();
      showToast(`✅ Đã mở ${quickShiftLabel}!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể mở ca.');
    } finally {
      setQuickOpeningBusy(false);
    }
  }

  async function handleConfirmCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!actualCashRaw.trim()) {
      setCloseShiftError('Vui lòng nhập số tiền mặt thực tế đếm được trong két.');
      return;
    }
    setClosingShift(true);
    setCloseShiftError(null);
    try {
      await staffApi.closeShift({
        actual_cash_counted: actualCashNumeric,
        handoff_note: handoffNote.trim(),
      });
      setCloseModalOpen(false);
      setActualCashRaw('');
      setHandoffNote('');
      disconnectStaffSocket();
      setSocketOnline(false);
      setUser(null);
      setOverview(null);
      setActiveQrModal(null);
      setReceiptOrder(null);
      await refreshAuthStatus();
      showToast('✅ Đã chốt ca & gửi báo cáo cho Chủ studio thành công!');
    } catch (err) {
      setCloseShiftError(err instanceof Error ? err.message : 'Không thể chốt ca.');
    } finally {
      setClosingShift(false);
    }
  }

  async function handleApplyVoucher() {
    setVoucherError(null);
    if (!voucherInput.trim()) {
      setAppliedVoucher(null);
      return;
    }
    try {
      const res = await staffApi.validateVoucher(voucherInput.trim(), subtotal);
      setAppliedVoucher({ code: res.voucher.code, discount: res.discount_amount });
      showToast(`✓ Áp dụng mã ${res.voucher.code}: giảm ${formatVnd(res.discount_amount)}`);
    } catch (err) {
      setAppliedVoucher(null);
      setVoucherError(err instanceof Error ? err.message : 'Mã giảm giá không hợp lệ.');
    }
  }

  function resetPosForm() {
    setCustomerName('');
    setCustomerPhone('');
    setVoucherInput('');
    setAppliedVoucher(null);
    setVoucherError(null);
    setPosError(null);
    if (selectedPkg) {
      setPeopleCount(selectedPkg.default_people);
    }
  }

  async function handleCreatePosOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPkg) return;
    if (paymentMethod === 'VIETQR' && !overview?.studio.bank_configured) {
      setPosError('Chủ studio chưa cài đặt số tài khoản nhận VietQR.');
      return;
    }

    setPosBusy(true);
    setPosError(null);
    try {
      const res = await staffApi.createOrder({
        customer_name: customerName.trim(),
        customer_phone: customerPhone.trim(),
        package_id: selectedPkg.id,
        people_count: peopleCount,
        voucher_code: appliedVoucher?.code ?? null,
        payment_method: paymentMethod,
      });

      resetPosForm();

      if (paymentMethod === 'VIETQR' && res.vietqr) {
        setActiveQrModal({ order: res.order, vietqr: res.vietqr });
        setBottomTab('pending_qr');
        showToast(`📱 Đã tạo mã VietQR ${res.order.order_code} — Chờ khách chuyển khoản`);
      } else {
        setReceiptOrder(res.order);
        setReceiptStudio(overview?.studio ?? null);
        setReceiptBaseUrl(overview?.studio.public_base_url);
        setBottomTab('issued_pins');
        showToast(`✅ Đã thu tiền mặt ${res.order.order_code} · Mã PIN: ${res.order.pin_code}`);
      }
      await loadOverview();
    } catch (err) {
      setPosError(err instanceof Error ? err.message : 'Không thể tạo đơn tại quầy.');
    } finally {
      setPosBusy(false);
    }
  }

  async function handleApproveQr(orderId: string, paymentRef?: string) {
    setQrActionBusyId(orderId);
    try {
      const res = await staffApi.approveQrPayment(orderId, paymentRef);
      setActiveQrModal(null);
      setReceiptOrder(res.order);
      setReceiptStudio(overview?.studio ?? null);
      setReceiptBaseUrl(overview?.studio.public_base_url);
      setBottomTab('issued_pins');
      showToast(`✅ Đã duyệt nhận tiền · Mã PIN 6 số: ${res.order.pin_code}`);
      await loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể duyệt đơn VietQR.');
    } finally {
      setQrActionBusyId(null);
    }
  }

  async function handleCancelQr(orderId: string) {
    if (!window.confirm('Xác nhận hủy đơn QR chưa thanh toán này?')) return;
    setQrActionBusyId(orderId);
    try {
      const res = await staffApi.cancelQrOrder(orderId);
      setActiveQrModal(null);
      showToast(`✕ Đã hủy đơn QR ${res.order.order_code}`);
      await loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể hủy đơn QR.');
    } finally {
      setQrActionBusyId(null);
    }
  }

  async function handleReprintReceipt(orderId: string) {
    try {
      const res = await staffApi.getReceipt(orderId);
      setReceiptOrder(res.order);
      setReceiptStudio(res.studio);
      setReceiptBaseUrl(res.public_base_url);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể mở lại phiếu PIN.');
    }
  }

  async function handleCopyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  }

  if (!authChecked) {
    return (
      <div className="min-h-dvh bg-[#FFFDF9] flex items-center justify-center p-6">
        <div className="neo-card bg-[#FFE066] px-6 py-4 text-sm font-black">
          Đang kiểm tra ca làm việc...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <StaffLoginScreen
          brandShort={brandShort}
          openShiftHint={openShiftHint}
          onShiftReady={(u, shift: StaffShiftSummary) => {
            setUser(u);
            setOpenShiftHint({
              id: shift.id,
              staff_id: shift.staff_id,
              staff_name: shift.staff_name,
              shift_label: shift.shift_label,
              started_at: shift.started_at,
            });
          }}
        />
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 neo-card bg-[#18181B] text-white px-4 py-3 text-xs font-black">
            {toast}
          </div>
        )}
      </>
    );
  }

  // If authenticated (e.g. Owner browsing /staff directly) but no shift is OPEN yet
  if (overview && !overview.current_shift) {
    return (
      <div className="min-h-dvh bg-[#FFFDF9] flex items-center justify-center p-4">
        <div className="neo-card bg-white w-full max-w-md overflow-hidden">
          <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-6 py-4 text-center">
            <h1 className="text-xl font-black uppercase">MỞ CA LÀM VIỆC</h1>
            <p className="text-xs font-bold text-zinc-800 mt-0.5">
              Xin chào <strong>{user.name}</strong> — Chưa có ca nào đang mở trên quầy.
            </p>
          </div>
          <form onSubmit={handleQuickOpenShift} className="p-5 space-y-4">
            <div>
              <label className="block text-xs font-black uppercase mb-1.5">Ca làm việc</label>
              <div className="grid grid-cols-3 gap-2">
                {['Ca sáng', 'Ca chiều', 'Ca tối'].map((lbl) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => setQuickShiftLabel(lbl)}
                    className={`neo-btn py-2 text-xs font-black ${
                      quickShiftLabel === lbl ? 'bg-[#D8B4FE]' : 'bg-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleTemporaryLock}
                className="neo-btn bg-white px-4 py-3 text-xs font-black"
              >
                Đổi tài khoản
              </button>
              <button
                type="submit"
                disabled={quickOpeningBusy}
                className="neo-btn flex-1 bg-[#A7F3D0] py-3 text-sm font-black"
              >
                {quickOpeningBusy ? 'Đang mở ca...' : 'Bắt đầu ca'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const currentShift = overview?.current_shift ?? null;
  const rooms = overview?.rooms ?? [];
  const waitingOrders = overview?.waiting_orders ?? [];
  const shiftIssuedOrders = overview?.shift_issued_orders ?? waitingOrders;
  const pendingQrOrders: StaffPendingQrOrder[] = overview?.pending_qr_orders ?? [];
  const bankConfigured = Boolean(overview?.studio.bank_configured);

  return (
    <div className="min-h-dvh flex flex-col bg-[#FFFDF9]">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-[#FFE066] border-b-2 border-[#18181B]">
        <div className="max-w-[1440px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          {/* Left: Title + Shift Pill + Online Dot */}
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-white border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center shrink-0">
                <Camera className="w-5 h-5 text-[#18181B]" strokeWidth={2.5} />
              </div>
              <h1 className="text-base sm:text-lg font-black uppercase tracking-tight whitespace-nowrap">
                QUẦY NHÂN VIÊN (/staff)
              </h1>
            </div>

            {currentShift && (
              <div className="px-3 py-1.5 rounded-full bg-[#A7F3D0] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] text-xs font-black text-[#18181B] flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {currentShift.shift_label}: {currentShift.staff_name} · Từ{' '}
                  {formatClockTime(currentShift.started_at)}
                </span>
              </div>
            )}

            <span
              className={`px-2.5 py-1 rounded-full border-2 border-[#18181B] text-[11px] font-black inline-flex items-center gap-1.5 ${
                socketOnline ? 'bg-white text-emerald-800' : 'bg-[#FFE4EC] text-rose-800'
              }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  socketOnline ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
                }`}
              />
              <span>{socketOnline ? 'Online' : 'Mất kết nối'}</span>
            </span>
          </div>

          {/* Right: Tạm khóa + CHỐT CA */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleTemporaryLock}
              className="neo-btn bg-white hover:bg-[#E0F2FE] px-3.5 py-2 text-xs sm:text-sm font-black flex items-center gap-1.5"
            >
              <Lock className="w-4 h-4" />
              <span>Tạm khóa</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActualCashRaw('');
                setHandoffNote('');
                setCloseShiftError(null);
                setCloseModalOpen(true);
              }}
              className="neo-btn bg-[#FF9AA2] hover:bg-[#FF6B81] hover:text-white px-4 py-2 text-xs sm:text-sm font-black flex items-center gap-1.5"
            >
              <LogOut className="w-4 h-4" />
              <span>CHỐT CA</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 2-Column Touch-Friendly Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 py-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* ===============================================================
              LEFT COLUMN (5/12): ROOMS & WAITING + CURRENT SHIFT SUMMARY
             =============================================================== */}
          <div className="lg:col-span-5 space-y-5">
            {/* Left Top: TRẠNG THÁI PHÒNG & KHÁCH CHỜ */}
            <section className="neo-card bg-white overflow-hidden">
              <div className="bg-[#E0F2FE] border-b-2 border-[#18181B] px-4 py-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-black uppercase tracking-tight">
                  TRẠNG THÁI PHÒNG &amp; KHÁCH CHỜ
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-white border border-[#18181B] text-[10px] font-black">
                  Realtime
                </span>
              </div>

              <div className="p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
                  {rooms.map((room) => {
                    const isOffline = !room.device_online;
                    const isShooting = !isOffline && room.live_status === 'shooting';
                    const isMaintenance = !isOffline && room.live_status === 'maintenance';
                    const countdown =
                      isShooting && room.active_order?.ends_at
                        ? formatCountdown(room.active_order.ends_at, nowMs).label
                        : null;

                    const cardBg = isOffline
                      ? 'bg-[#E4E4E7]'
                      : isShooting
                        ? 'bg-[#FFE066]'
                        : isMaintenance
                          ? 'bg-[#FFE4EC]'
                          : 'bg-[#A7F3D0]';

                    return (
                      <div key={room.id} className={`neo-card-sm ${cardBg} p-4 space-y-2`}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-lg font-black text-[#18181B]">{room.name}</div>
                          <span className="px-2 py-0.5 rounded-lg bg-white/90 border border-[#18181B] text-[10px] font-black uppercase">
                            {isOffline
                              ? 'OFFLINE'
                              : isShooting
                                ? 'BẬN'
                                : isMaintenance
                                  ? 'BẢO TRÌ'
                                  : 'SẴN SÀNG'}
                          </span>
                        </div>
                        <div className="text-sm font-black text-[#18181B] flex items-center gap-1.5">
                          {isOffline ? (
                            <>
                              <WifiOff className="w-4 h-4 text-zinc-700 shrink-0" />
                              <span className="text-zinc-700">Mất kết nối</span>
                            </>
                          ) : isShooting ? (
                            <>
                              <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse shrink-0" />
                              <span>
                                Đang chụp{countdown ? ` · Còn ${countdown}` : ''}
                              </span>
                            </>
                          ) : isMaintenance ? (
                            <span>Đang bảo trì</span>
                          ) : (
                            <>
                              <CheckCircle2 className="w-4 h-4 text-emerald-800 shrink-0" />
                              <span>Trống · Vào ngay</span>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Read-only waiting customers list (PAID + UNUSED) */}
                <div className="neo-card-sm bg-[#FFF8E7] overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-[#18181B] flex items-center justify-between">
                    <div className="text-xs font-black uppercase flex items-center gap-1.5">
                      <Users className="w-4 h-4" />
                      <span>Khách chờ vào phòng ({waitingOrders.length} đơn)</span>
                    </div>
                    <span className="text-[10px] font-bold text-zinc-600">Chỉ xem</span>
                  </div>

                  <div className="bg-white p-2.5 space-y-2 max-h-64 overflow-y-auto">
                    {waitingOrders.length === 0 ? (
                      <div className="text-center py-5 text-xs font-semibold text-zinc-400">
                        Hiện chưa có khách nào đang chờ vào phòng.
                      </div>
                    ) : (
                      waitingOrders.map((ord) => (
                        <div
                          key={ord.id}
                          className="rounded-xl border border-[#18181B] bg-[#FFFDF9] px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-black text-sm text-[#18181B] truncate">
                              {ord.customer_name}
                            </div>
                            <div className="text-[11px] font-bold text-zinc-600 truncate">
                              {ord.package_name_snapshot} · {ord.people_count} người
                            </div>
                          </div>
                          <div className="px-2.5 py-1 rounded-lg bg-[#FFE066] border border-[#18181B] font-mono text-sm font-black tracking-wider shrink-0">
                            {formatPin(ord.pin_code)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* Left Bottom: TỔNG KẾT CA HIỆN TẠI (BLIND MODE - NO REVENUE SHOWN) */}
            <section className="neo-card bg-white overflow-hidden">
              <div className="bg-[#D8B4FE] border-b-2 border-[#18181B] px-4 py-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-black uppercase tracking-tight flex items-center gap-1.5">
                  <ClipboardCheck className="w-4 h-4" />
                  <span>TỔNG KẾT CA HIỆN TẠI</span>
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-white border border-[#18181B] text-[10px] font-black inline-flex items-center gap-1">
                  <EyeOff className="w-3 h-3" /> Chốt ca mù
                </span>
              </div>

              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="neo-card-sm bg-[#FFFDF9] p-3">
                    <div className="text-[10px] font-black uppercase text-zinc-500">
                      Nhân viên trực ca
                    </div>
                    <div className="text-base font-black text-[#18181B] mt-0.5 truncate">
                      {currentShift?.staff_name ?? user.name}
                    </div>
                    <div className="text-[11px] font-bold text-zinc-600">
                      {currentShift?.shift_label ?? 'Ca làm việc'} · Từ{' '}
                      {currentShift ? formatClockTime(currentShift.started_at) : '--:--'}
                    </div>
                  </div>

                  <div className="neo-card-sm bg-[#E6FBF0] p-3">
                    <div className="text-[10px] font-black uppercase text-emerald-800">
                      Đơn đã thu trong ca
                    </div>
                    <div className="text-2xl font-black text-[#18181B] mt-0.5">
                      {currentShift?.total_orders ?? 0} đơn
                    </div>
                    <div className="text-[11px] font-bold text-emerald-800">
                      Sẵn sàng bàn giao
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-dashed border-zinc-400 bg-zinc-50 px-3 py-2 text-[11px] font-semibold text-zinc-600 flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-zinc-700 shrink-0 mt-0.5" />
                  <span>
                    Hệ thống bật chế độ <strong>Chốt ca mù</strong>: tổng tiền mặt &amp; doanh thu ca được ẩn tại quầy. Cuối ca bấm <strong>CHỐT CA</strong> và nhập số tiền thực tế đếm trong két.
                  </span>
                </div>
              </div>
            </section>
          </div>

          {/* ===============================================================
              RIGHT COLUMN (7/12): POS ORDER CREATION + ISSUED PINS / VIETQR
             =============================================================== */}
          <div className="lg:col-span-7 space-y-5">
            {/* Right Top: TẠO ĐƠN & THU TIỀN TẠI QUẦY */}
            <section className="neo-card bg-white overflow-hidden">
              <div className="bg-[#FFE4EC] border-b-2 border-[#18181B] px-4 sm:px-5 py-3 flex items-center justify-between gap-2">
                <h2 className="text-sm sm:text-base font-black uppercase tracking-tight">
                  TẠO ĐƠN &amp; THU TIỀN TẠI QUẦY
                </h2>
                <span className="text-[11px] font-black text-zinc-700">
                  PIN 6 số dùng chung 2 phòng
                </span>
              </div>

              <form onSubmit={handleCreatePosOrder} className="p-4 sm:p-5 space-y-4">
                {/* 1. Chọn gói chụp */}
                <div>
                  <label className="block text-xs font-black uppercase mb-2">
                    1. Chọn gói chụp
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {packages.map((pkg) => {
                      const active = selectedPkg?.id === pkg.id;
                      return (
                        <button
                          key={pkg.id}
                          type="button"
                          onClick={() => {
                            setSelectedPkgId(pkg.id);
                            setPeopleCount(pkg.default_people);
                            setAppliedVoucher(null);
                            setVoucherError(null);
                          }}
                          className={`neo-card-sm p-3 text-left cursor-pointer transition-all ${
                            active
                              ? 'bg-[#FFE066] ring-2 ring-[#18181B] -translate-y-0.5'
                              : 'bg-[#FFFDF9] hover:bg-[#FFF8E7]'
                          }`}
                        >
                          <div className="font-black text-sm leading-tight text-[#18181B]">
                            {pkg.name}
                          </div>
                          <div className="text-[11px] font-bold text-zinc-700 mt-1">
                            {pkg.mode === 'time'
                              ? `${pkg.duration_minutes} phút`
                              : `${pkg.max_shots} tấm`}{' '}
                            · {pkg.included_prints} tờ in
                          </div>
                          <div className="text-base font-black text-[#18181B] mt-1.5">
                            {formatVnd(pkg.base_price)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Tùy chọn bổ sung */}
                <div className="space-y-3">
                  <div className="text-xs font-black uppercase">2. Tùy chọn bổ sung</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="neo-card-sm bg-[#FFFDF9] p-3 space-y-2">
                      <div className="text-[11px] font-black uppercase text-zinc-600">
                        Số người vào phòng
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setPeopleCount((c) => Math.max(1, c - 1))}
                            className="neo-btn bg-[#FFF8E7] w-10 h-10 flex items-center justify-center"
                          >
                            <Minus className="w-5 h-5" />
                          </button>
                          <span className="text-2xl font-black w-9 text-center">{peopleCount}</span>
                          <button
                            type="button"
                            onClick={() => setPeopleCount((c) => Math.min(20, c + 1))}
                            className="neo-btn bg-[#FFF8E7] w-10 h-10 flex items-center justify-center"
                          >
                            <Plus className="w-5 h-5" />
                          </button>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-black text-[#18181B]">
                            {extraPeople > 0 ? `+${formatVnd(extraPeopleFee)}` : 'Không phụ thu'}
                          </div>
                          <div className="text-[10px] font-semibold text-zinc-500">
                            Mặc định {selectedPkg?.default_people ?? 2} người
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="neo-card-sm bg-[#FFFDF9] p-3 space-y-2">
                      <div className="text-[11px] font-black uppercase text-zinc-600 flex items-center gap-1">
                        <Tag className="w-3.5 h-3.5" />
                        <span>Mã Voucher (tùy chọn)</span>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={voucherInput}
                          onChange={(e) => setVoucherInput(e.target.value.toUpperCase())}
                          placeholder="VD: HE2026"
                          className="neo-input flex-1 px-3 py-2 text-sm font-black uppercase"
                        />
                        <button
                          type="button"
                          onClick={handleApplyVoucher}
                          className="neo-btn bg-[#D8B4FE] px-3.5 py-2 text-xs font-black shrink-0"
                        >
                          Áp dụng
                        </button>
                      </div>
                      {appliedVoucher && (
                        <div className="text-xs font-black text-emerald-700">
                          ✓ {appliedVoucher.code}: -{formatVnd(appliedVoucher.discount)}
                        </div>
                      )}
                      {voucherError && (
                        <div className="text-xs font-black text-rose-600">{voucherError}</div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Tên khách (mặc định: Khách vãng lai)"
                      className="neo-input w-full px-3.5 py-2.5 text-sm font-bold"
                    />
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="Số điện thoại (tùy chọn)"
                      className="neo-input w-full px-3.5 py-2.5 text-sm font-bold"
                    />
                  </div>
                </div>

                {/* 3. Phương thức thanh toán */}
                <div className="space-y-2">
                  <label className="block text-xs font-black uppercase">
                    3. Phương thức thanh toán
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('CASH');
                        setPosError(null);
                      }}
                      className={`neo-btn py-3 px-3 text-xs sm:text-sm font-black flex items-center justify-center gap-2 ${
                        paymentMethod === 'CASH' ? 'bg-[#A7F3D0]' : 'bg-white'
                      }`}
                    >
                      <Banknote className="w-5 h-5 shrink-0" />
                      <span>Tiền mặt (Thu trực tiếp)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('VIETQR');
                        setPosError(null);
                      }}
                      className={`neo-btn py-3 px-3 text-xs sm:text-sm font-black flex items-center justify-center gap-2 ${
                        paymentMethod === 'VIETQR' ? 'bg-[#A5D8FF]' : 'bg-white'
                      }`}
                    >
                      <QrCode className="w-5 h-5 shrink-0" />
                      <span>Chuyển khoản VietQR</span>
                    </button>
                  </div>

                  {paymentMethod === 'VIETQR' && !bankConfigured && (
                    <div className="p-2.5 rounded-xl bg-rose-50 border-2 border-rose-500 text-rose-800 text-xs font-black flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>
                        Chủ studio chưa cài đặt số tài khoản VietQR trong /admin.
                      </span>
                    </div>
                  )}
                </div>

                {/* Total & Main Submit Button */}
                <div className="neo-card-sm bg-[#FFF3BF] px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-black uppercase text-zinc-700">Tổng thu khách</div>
                    {discountAmount > 0 && (
                      <div className="text-xs font-bold text-zinc-500 line-through">
                        {formatVnd(subtotal)}
                      </div>
                    )}
                  </div>
                  <div className="text-2xl sm:text-3xl font-black text-[#18181B]">
                    {formatVnd(totalAmount)}
                  </div>
                </div>

                {posError && (
                  <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-black">
                    {posError}
                  </div>
                )}

                {paymentMethod === 'CASH' ? (
                  <button
                    type="submit"
                    disabled={posBusy || !selectedPkg}
                    className="neo-btn w-full bg-[#A7F3D0] py-4 text-base sm:text-lg font-black flex items-center justify-center gap-2"
                  >
                    <Sparkles className="w-5 h-5" />
                    <span>
                      {posBusy ? 'ĐANG CẤP MÃ PIN...' : 'THU TIỀN & CẤP MÃ PIN 6 SỐ'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={posBusy || !selectedPkg || !bankConfigured}
                    className="neo-btn w-full bg-[#A5D8FF] py-4 text-base sm:text-lg font-black flex items-center justify-center gap-2"
                  >
                    <QrCode className="w-5 h-5" />
                    <span>
                      {posBusy ? 'ĐANG TẠO MÃ VIETQR...' : 'TẠO MÃ VIETQR THANH TOÁN'}
                    </span>
                  </button>
                )}
              </form>
            </section>

            {/* Right Bottom: MÃ PIN VỪA CẤP & CHỜ DUYỆT VIETQR */}
            <section className="neo-card bg-white overflow-hidden">
              <div className="bg-[#FFF8E7] border-b-2 border-[#18181B] px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-black uppercase tracking-tight">
                  MÃ PIN VỪA CẤP &amp; CHỜ DUYỆT VIETQR
                </h2>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBottomTab('issued_pins')}
                    className={`neo-btn px-3 py-1.5 text-xs font-black ${
                      bottomTab === 'issued_pins' ? 'bg-[#A7F3D0]' : 'bg-white'
                    }`}
                  >
                    PIN Vừa Cấp ({shiftIssuedOrders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setBottomTab('pending_qr')}
                    className={`neo-btn px-3 py-1.5 text-xs font-black flex items-center gap-1.5 ${
                      bottomTab === 'pending_qr' ? 'bg-[#FFE066]' : 'bg-white'
                    }`}
                  >
                    {pendingQrOrders.length > 0 && (
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
                    )}
                    <span>Chờ Duyệt VietQR ({pendingQrOrders.length})</span>
                  </button>
                </div>
              </div>

              <div className="p-4 space-y-3">
                {bottomTab === 'issued_pins' ? (
                  shiftIssuedOrders.length === 0 ? (
                    <div className="border-2 border-dashed border-zinc-300 rounded-xl p-6 text-center text-xs font-bold text-zinc-500">
                      Chưa có đơn nào được thu trong ca này.
                    </div>
                  ) : (
                    shiftIssuedOrders.map((ord) => {
                      const isUnused = ord.pin_status === 'UNUSED';
                      return (
                        <div
                          key={ord.id}
                          className="neo-card-sm bg-[#FFFDF9] p-3.5 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-black text-sm">{ord.order_code}</span>
                              <span className="px-2 py-0.5 rounded-md bg-[#FFE066] border border-[#18181B] font-mono text-sm font-black tracking-wider">
                                PIN: {formatPin(ord.pin_code)}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md border border-[#18181B] text-[10px] font-black ${
                                  ord.payment_method === 'VIETQR' ? 'bg-[#A5D8FF]' : 'bg-[#A7F3D0]'
                                }`}
                              >
                                {ord.payment_method === 'VIETQR' ? 'VietQR' : 'Tiền mặt'}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md border border-[#18181B] text-[10px] font-black ${
                                  isUnused ? 'bg-[#E6FBF0] text-emerald-900' : 'bg-zinc-200 text-zinc-700'
                                }`}
                              >
                                {isUnused ? 'Chưa chụp' : 'Đã vào phòng'}
                              </span>
                            </div>
                            <div className="text-xs font-bold text-zinc-600">
                              {ord.customer_name} · {ord.package_name_snapshot} ({ord.people_count}{' '}
                              người) · {formatClockTime(ord.paid_at || ord.created_at)}
                            </div>
                          </div>

                          {isUnused && (
                            <button
                              type="button"
                              onClick={() => handleReprintReceipt(ord.id)}
                              className="neo-btn bg-[#FFE066] px-3.5 py-2 text-xs font-black flex items-center gap-1.5 shrink-0"
                            >
                              <Printer className="w-4 h-4" />
                              <span>In lại phiếu PIN</span>
                            </button>
                          )}
                        </div>
                      );
                    })
                  )
                ) : pendingQrOrders.length === 0 ? (
                  <div className="border-2 border-dashed border-zinc-300 rounded-xl p-6 text-center text-xs font-bold text-zinc-500">
                    Không có đơn VietQR nào đang chờ duyệt.
                  </div>
                ) : (
                  pendingQrOrders.map((ord) => {
                    const countdown = formatCountdown(ord.qr_expires_at, nowMs);
                    const expired = countdown.remainingSec === 0;
                    const isExpanded = expandedQrId === ord.id;
                    const isBusy = qrActionBusyId === ord.id;
                    const transferCode = ord.transfer_code || ord.vietqr.transfer_content;

                    return (
                      <article key={ord.id} className="neo-card-sm bg-[#FFFDF9] p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-black text-base">{ord.order_code}</span>
                              <span className="px-2 py-0.5 rounded-md bg-[#FFE066] border border-[#18181B] text-[11px] font-black">
                                Chờ chuyển khoản
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md border border-[#18181B] text-[11px] font-black inline-flex items-center gap-1 ${
                                  expired ? 'bg-[#FF9AA2]' : 'bg-[#E0F2FE]'
                                }`}
                              >
                                <Clock className="w-3 h-3" />
                                {expired ? 'Hết hạn' : `Còn ${countdown.label}`}
                              </span>
                            </div>
                            <div className="text-xs font-bold text-zinc-700">
                              {ord.customer_name} · {ord.package_name_snapshot} ({ord.people_count}{' '}
                              người)
                            </div>
                          </div>

                          <div className="text-right">
                            <div className="text-xl font-black text-[#18181B]">
                              {formatVnd(ord.final_amount)}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopyText(ord.id, transferCode)}
                              className="inline-flex items-center gap-1 text-[11px] font-black text-sky-800 hover:underline cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              <span>
                                {copiedId === ord.id ? 'Đã copy!' : `ND: ${transferCode}`}
                              </span>
                            </button>
                          </div>
                        </div>

                        {isExpanded && ord.vietqr.qr_image_url && (
                          <div className="p-3 rounded-xl bg-white border-2 border-[#18181B] flex flex-col sm:flex-row items-center gap-3">
                            <img
                              src={ord.vietqr.qr_image_url}
                              alt={`VietQR ${transferCode}`}
                              className="w-40 h-40 object-contain rounded-lg border border-zinc-200 bg-white"
                            />
                            <div className="text-xs font-bold space-y-1 text-zinc-700">
                              <div>
                                Ngân hàng: <strong>{ord.vietqr.bank_code}</strong>
                              </div>
                              <div>
                                STK: <strong>{ord.vietqr.bank_account_no}</strong>
                              </div>
                              <div>
                                Chủ TK: <strong>{ord.vietqr.bank_account_name}</strong>
                              </div>
                              <div>
                                Nội dung CK:{' '}
                                <span className="px-1.5 py-0.5 rounded bg-[#FFE066] border border-[#18181B] font-black">
                                  {transferCode}
                                </span>
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setExpandedQrId(isExpanded ? null : ord.id)}
                            className="neo-btn bg-white px-3 py-2 text-xs font-black flex items-center gap-1"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>{isExpanded ? 'Ẩn mã QR' : 'Hiện mã QR'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy || expired}
                            onClick={() => handleApproveQr(ord.id)}
                            className="neo-btn flex-1 bg-[#A7F3D0] px-3 py-2.5 text-xs sm:text-sm font-black flex items-center justify-center gap-1.5"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>
                              {isBusy ? 'Đang duyệt...' : 'Duyệt đã nhận tiền'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleCancelQr(ord.id)}
                            className="neo-btn bg-[#FFE4EC] px-3 py-2.5 text-xs font-black flex items-center gap-1"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Hủy QR</span>
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        </div>
      </main>

      {/* Modals: VietQR Popup & Thermal PIN Receipt */}
      {activeQrModal && (
        <StaffQrModal
          order={activeQrModal.order}
          vietqr={activeQrModal.vietqr}
          nowMs={nowMs}
          busy={qrActionBusyId === activeQrModal.order.id}
          onClose={() => setActiveQrModal(null)}
          onApprove={(ref) => handleApproveQr(activeQrModal.order.id, ref)}
          onCancel={() => handleCancelQr(activeQrModal.order.id)}
        />
      )}

      {receiptOrder && (
        <StaffReceiptModal
          order={receiptOrder}
          studio={receiptStudio}
          publicBaseUrl={receiptBaseUrl}
          onNotify={showToast}
          onClose={() => setReceiptOrder(null)}
        />
      )}

      {/* Close Shift Modal (CHỐT CA — Blind Cash Count) */}
      {closeModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !closingShift && setCloseModalOpen(false)}
        >
          <div
            className="neo-card bg-[#FFFDF9] w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#FF9AA2] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between">
              <div className="font-black text-base uppercase flex items-center gap-2">
                <LogOut className="w-5 h-5" />
                <span>CHỐT CA &amp; BÀN GIAO KÉT</span>
              </div>
              <button
                type="button"
                onClick={() => !closingShift && setCloseModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmCloseShift} className="p-5 space-y-4">
              <div className="neo-card-sm bg-[#FFF8E7] p-3.5 space-y-1.5 text-xs font-bold">
                <div className="flex justify-between">
                  <span className="text-zinc-600">Ca làm việc:</span>
                  <span className="font-black">
                    {currentShift?.shift_label} · {currentShift?.staff_name}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Bắt đầu từ:</span>
                  <span className="font-black">
                    {currentShift ? formatClockTime(currentShift.started_at) : '--:--'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Số đơn đã xử lý:</span>
                  <span className="font-black text-emerald-800">
                    {currentShift?.total_orders ?? 0} đơn
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-black uppercase mb-1.5 flex items-center justify-between">
                  <span>Tiền mặt thực tế đếm được trong két *</span>
                  <span className="text-emerald-700">{formatVnd(actualCashNumeric)}</span>
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  autoFocus
                  value={actualCashRaw}
                  onChange={(e) => {
                    setCloseShiftError(null);
                    setActualCashRaw(e.target.value.replace(/\D/g, '').slice(0, 9));
                  }}
                  placeholder="Nhập tổng tiền mặt đếm trong két (VD: 850000)"
                  className="neo-input w-full px-3.5 py-3 text-lg font-black text-right bg-white"
                />
                <p className="text-[11px] font-semibold text-zinc-500 mt-1">
                  Toàn bộ tiền mặt thu từ khách trong ca đếm được trong két.
                </p>
              </div>

              <div>
                <label className="block text-xs font-black uppercase mb-1.5">
                  Ghi chú bàn giao (tùy chọn)
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={handoffNote}
                  onChange={(e) => setHandoffNote(e.target.value)}
                  placeholder="VD: Giấy in còn 1 cuộn, bàn giao thiết bị ổn định..."
                  className="neo-input w-full px-3 py-2 text-xs font-bold bg-white resize-none"
                />
              </div>

              {closeShiftError && (
                <div className="p-2.5 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-black">
                  {closeShiftError}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={closingShift}
                  onClick={() => setCloseModalOpen(false)}
                  className="neo-btn bg-white px-4 py-3 text-xs font-black"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={closingShift}
                  className="neo-btn flex-1 bg-[#FF9AA2] py-3 text-sm font-black flex items-center justify-center gap-1.5"
                >
                  <LogOut className="w-4 h-4" />
                  <span>
                    {closingShift ? 'ĐANG CHỐT CA...' : 'Xác nhận chốt ca & Đăng xuất'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 neo-card bg-[#18181B] text-white px-4 py-3 text-xs sm:text-sm font-black max-w-sm">
          {toast}
        </div>
      )}
    </div>
  );
}
