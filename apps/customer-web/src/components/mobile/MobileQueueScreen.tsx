import { useState } from 'react';
import {
  ArrowUpCircle,
  Banknote,
  BellRing,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  Minus,
  Plus,
  QrCode,
  RefreshCw,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { CustomerOrderDetail, MobileSessionResponse, PhotoPackage, Room } from '@selfbooth/shared';
import { customerApi, formatPin, formatVnd } from '../../lib/api';

interface MobileQueueScreenProps {
  session: MobileSessionResponse;
  liveRooms: Room[];
  onRefresh: () => void;
  onToast: (msg: string) => void;
  onOpenOrderToken?: (token: string) => void;
}

export function MobileQueueScreen({
  session,
  liveRooms,
  onRefresh,
  onToast,
  onOpenOrderToken,
}: MobileQueueScreenProps) {
  const { order, queue, vietqr, packages = [] } = session;
  const rooms = liveRooms.length > 0 ? liveRooms : (session.rooms ?? []);

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState(false);

  // Upgrade modal state
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradePkgId, setUpgradePkgId] = useState<string>(order.package_id);
  const [upgradePeople, setUpgradePeople] = useState<number>(order.people_count || 2);
  const [upgradeExtraPrints, setUpgradeExtraPrints] = useState<number>(order.extra_prints_count || 0);
  const [upgrading, setUpgrading] = useState(false);
  const [upgradeError, setUpgradeError] = useState<string | null>(null);
  const [upgradeResult, setUpgradeResult] = useState<{
    mode: 'updated_pending' | 'created_addon';
    diff_amount?: number;
    detail: CustomerOrderDetail;
  } | null>(null);

  async function handleCopy(label: string, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(label);
      onToast('Đã sao chép vào bộ nhớ tạm!');
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      window.prompt('Sao chép:', val);
    }
  }

  const isPendingPayment = order.payment_status === 'PENDING_PAYMENT';
  const isTurn = Boolean(queue?.is_your_turn) || order.status === 'shooting';

  const selectedUpgradePkg: PhotoPackage | undefined =
    packages.find((p) => p.id === upgradePkgId) ?? packages[0];

  const estimatedNewTotal = selectedUpgradePkg
    ? selectedUpgradePkg.base_price +
      Math.max(0, upgradePeople - selectedUpgradePkg.default_people) *
        selectedUpgradePkg.extra_person_fee +
      upgradeExtraPrints * selectedUpgradePkg.extra_print_fee
    : order.final_amount;
  const upgradeDiff = Math.max(0, estimatedNewTotal - order.final_amount);

  async function handleConfirmUpgrade() {
    setUpgradeError(null);
    setUpgrading(true);
    try {
      const res = await customerApi.upgradeOrder(order.id, {
        package_id: upgradePkgId,
        people_count: upgradePeople,
        extra_prints_count: upgradeExtraPrints,
        session_token: order.session_token,
      });
      setUpgradeResult({
        mode: res.mode,
        diff_amount: res.diff_amount,
        detail: res.detail,
      });
      onRefresh();
      onToast(
        res.mode === 'updated_pending'
          ? 'Đã cập nhật gói chụp & mã VietQR mới!'
          : 'Đã tạo mã VietQR thanh toán thêm!'
      );
    } catch (err) {
      setUpgradeError(err instanceof Error ? err.message : 'Không thể tạo yêu cầu nâng cấp.');
    } finally {
      setUpgrading(false);
    }
  }

  return (
    <div className="p-4 space-y-4 pb-16">
      {/* CASE A: PENDING PAYMENT (VIETQR or CASH AT COUNTER) */}
      {isPendingPayment ? (
        <>
          <div className="neo-card bg-[#FFE066] p-4 text-center space-y-1">
            <div className="text-[11px] font-black uppercase text-zinc-700">
              Mã đặt chỗ {order.order_code} · Chờ xác nhận thanh toán
            </div>
            <div className="text-3xl font-black text-[#18181B]">
              {formatVnd(order.final_amount)}
            </div>
            <div className="text-xs font-bold text-zinc-800">
              {order.package_name_snapshot} · {order.people_count} người
            </div>
          </div>

          {order.payment_method === 'VIETQR' && vietqr ? (
            <section className="neo-card bg-white p-4 space-y-4 text-center">
              <div className="flex items-center justify-center gap-1.5 font-black text-sm text-[#18181B]">
                <QrCode className="w-4 h-4" />
                <span>QUÉT MÃ VIETQR ĐỂ NHẬN MÃ PIN 6 SỐ</span>
              </div>

              <div className="mx-auto w-60 h-60 rounded-2xl border-2 border-[#18181B] bg-[#FFFDF9] flex items-center justify-center overflow-hidden p-2">
                {vietqr.qr_image_url && !qrFailed ? (
                  <img
                    src={vietqr.qr_image_url}
                    alt="VietQR thanh toán"
                    onError={() => setQrFailed(true)}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="p-4 text-center space-y-2">
                    <QrCode className="w-16 h-16 mx-auto text-[#18181B]" />
                    <div className="text-xs font-bold">
                      Chuyển khoản đúng số tiền &amp; nội dung bên dưới
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2 text-left text-xs">
                <div className="neo-card-sm bg-[#FFF8E7] px-3 py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold text-zinc-500">NGÂN HÀNG · SỐ TÀI KHOẢN</div>
                    <div className="font-black text-sm">
                      {vietqr.bank_code} · {vietqr.bank_account_no}
                    </div>
                    <div className="text-[11px] font-semibold">{vietqr.bank_account_name}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('stk', vietqr.bank_account_no)}
                    className="neo-btn bg-white px-2.5 py-1.5 text-[11px] flex items-center gap-1 shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedField === 'stk' ? 'Đã chép' : 'Copy'}
                  </button>
                </div>

                <div className="neo-card-sm bg-[#E0F2FE] px-3 py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold text-zinc-500">NỘI DUNG CHUYỂN KHOẢN</div>
                    <div className="font-black text-sm">{vietqr.transfer_content}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('memo', vietqr.transfer_content)}
                    className="neo-btn bg-white px-2.5 py-1.5 text-[11px] flex items-center gap-1 shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedField === 'memo' ? 'Đã chép' : 'Copy'}
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-[#A7F3D0]/45 border-2 border-[#18181B] px-3.5 py-2.5 text-xs font-bold text-zinc-800 text-left flex items-start gap-2">
                <RefreshCw className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5 animate-spin" />
                <span>
                  Đang chờ quầy duyệt chuyển khoản. Ngay khi duyệt xong, màn hình tự động hiện{' '}
                  <strong>Mã PIN 6 số &amp; Hàng chờ realtime</strong>!
                </span>
              </div>
            </section>
          ) : (
            <section className="neo-card bg-white p-5 space-y-3 text-center">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#A7F3D0] border-2 border-[#18181B] flex items-center justify-center">
                <Banknote className="w-7 h-7 text-[#18181B]" />
              </div>
              <h2 className="font-black text-lg text-[#18181B]">
                Thanh toán tiền mặt tại quầy
              </h2>
              <p className="text-xs font-semibold text-zinc-600 leading-relaxed">
                Đơn <strong>{order.order_code}</strong> đã được gửi về quầy lễ tân. Vui lòng thanh toán{' '}
                <strong>{formatVnd(order.final_amount)}</strong> tại quầy để nhân viên duyệt và cấp{' '}
                <strong>Mã PIN 6 số</strong> ngay trên màn hình này!
              </p>
              <button
                type="button"
                onClick={onRefresh}
                className="neo-btn bg-[#FFE066] px-4 py-2 text-xs inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Kiểm tra trạng thái thanh toán
              </button>
            </section>
          )}
        </>
      ) : (
        /* CASE B: PAID & WAITING IN QUEUE (MÀN 1) */
        <>
          {isTurn ? (
            <div className="neo-card bg-[#A7F3D0] p-4 text-center space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border-2 border-[#18181B] text-[11px] font-black">
                <BellRing className="w-3.5 h-3.5 text-emerald-700" />
                <span>ĐÃ TỚI LƯỢT CỦA BẠN!</span>
              </div>
              <h1 className="text-xl font-black uppercase tracking-tight text-[#18181B]">
                Mời bạn vào phòng trống ngay!
              </h1>
              <p className="text-xs font-bold text-zinc-800">
                Nhập Mã PIN 6 số bên dưới trên màn hình Kiosk tại <strong>Phòng 1</strong> hoặc{' '}
                <strong>Phòng 2</strong> (tự động hủy nguyên tử khi bấm BẮT ĐẦU CHỤP).
              </p>
            </div>
          ) : (
            <div className="neo-card bg-[#D8B4FE] p-4 text-center space-y-1">
              <div className="text-[11px] font-black uppercase text-[#18181B]">
                Hàng chờ Realtime · Cập nhật tự động
              </div>
              <div className="text-lg font-black text-[#18181B]">
                Đang chờ đến lượt chụp
              </div>
              <div className="text-xs font-semibold text-zinc-800">
                Mã PIN dùng chung cho cả Phòng 1 &amp; Phòng 2 — phòng nào trống trước vào trước!
              </div>
            </div>
          )}

          {/* Booking Code + Shared 6-digit PIN + Queue Stats */}
          <section className="neo-card bg-white p-4 space-y-3.5 text-center">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="neo-card-sm bg-[#FFF8E7] p-3">
                <div className="text-[10px] font-black uppercase text-zinc-500">Số thứ tự</div>
                <div className="text-3xl font-black text-[#18181B] mt-0.5">
                  #{String(queue?.queue_number ?? order.queue_number).padStart(2, '0')}
                </div>
              </div>
              <div className="neo-card-sm bg-[#E0F2FE] p-3">
                <div className="text-[10px] font-black uppercase text-zinc-500">Mã đặt chỗ</div>
                <div className="text-lg font-black text-[#18181B] mt-1.5">{order.order_code}</div>
              </div>
            </div>

            {/* Big Shared 6-digit PIN */}
            <div className="rounded-2xl border-2 border-dashed border-[#18181B] bg-[#FFFDF9] py-4 px-3">
              <div className="text-[11px] font-black uppercase text-zinc-600">
                MÃ PIN 6 SỐ (DÙNG CHUNG PHÒNG 1 &amp; PHÒNG 2)
              </div>
              <div className="text-4xl font-black tracking-[0.14em] mt-1 flex items-center justify-center gap-2 text-[#18181B]">
                <Sparkles className="w-5 h-5 text-amber-500" />
                <span>{formatPin(order.pin_code)}</span>
                <Sparkles className="w-5 h-5 text-amber-500" />
              </div>
              <div className="text-[11px] font-bold text-emerald-700 mt-1 flex items-center justify-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Đã thanh toán · Lưu ảnh 5 ngày</span>
              </div>
            </div>

            {/* Queue Metrics */}
            <div className="grid grid-cols-2 gap-2.5 text-left">
              <div className="neo-card-sm bg-[#FFE4EC] p-3">
                <div className="text-[11px] font-bold text-zinc-700 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5" /> Phía trước bạn
                </div>
                <div className="text-xl font-black text-[#18181B] mt-0.5">
                  {isTurn ? '0 người' : `${queue?.people_ahead ?? 0} người`}
                </div>
              </div>
              <div className="neo-card-sm bg-[#FFF3BF] p-3">
                <div className="text-[11px] font-bold text-zinc-700 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> Dự kiến chờ
                </div>
                <div className="text-xl font-black text-[#18181B] mt-0.5">
                  {isTurn ? 'Vào ngay!' : `~${queue?.estimated_wait_minutes ?? 0} phút`}
                </div>
              </div>
            </div>
          </section>
        </>
      )}

      {/* Realtime Status of Room 1 & Room 2 (WebSocket live) */}
      {rooms.length > 0 && (
        <section className="neo-card bg-white p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-black uppercase text-[#18181B] flex items-center gap-1.5">
              <Camera className="w-4 h-4" />
              <span>Trạng thái phòng chụp Realtime</span>
            </h2>
            <span className="inline-flex items-center gap-1 text-[10px] font-black text-emerald-700">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              LIVE
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {rooms.map((room) => {
              const isIdle = room.live_status === 'idle';
              const isMaint = room.live_status === 'maintenance';
              const minsLeft = room.active_order?.ends_at
                ? Math.max(1, Math.ceil((Date.parse(room.active_order.ends_at) - Date.now()) / 60000))
                : null;
              return (
                <div
                  key={room.id}
                  className={`neo-card-sm p-3 space-y-1 ${
                    isIdle
                      ? 'bg-[#A7F3D0]/55'
                      : isMaint
                        ? 'bg-zinc-100'
                        : 'bg-[#FFE4EC]/65'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-black text-[#18181B]">{room.name}</span>
                    <span
                      className={`w-2.5 h-2.5 rounded-full border border-[#18181B] ${
                        isIdle ? 'bg-emerald-500' : isMaint ? 'bg-zinc-400' : 'bg-rose-500'
                      }`}
                    />
                  </div>
                  <div className="text-[11px] font-extrabold text-[#18181B]">
                    {isIdle
                      ? 'Sẵn sàng — Vào ngay'
                      : isMaint
                        ? 'Đang bảo trì'
                        : minsLeft
                          ? `Đang chụp (~${minsLeft}p)`
                          : 'Đang có khách'}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Selected Package Card + Upgrade / Add-on VietQR Button */}
      <section className="neo-card bg-[#FFF8E7] p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[10px] font-black uppercase text-zinc-500">Gói chụp đã chọn</div>
            <div className="text-sm font-black text-[#18181B] mt-0.5">
              {order.package_name_snapshot}
            </div>
            <div className="text-xs font-semibold text-zinc-700 mt-0.5">
              {order.package_mode_snapshot === 'time'
                ? `${order.duration_minutes} phút chụp`
                : `Tối đa ${order.max_shots} ảnh`}{' '}
              · {order.people_count} người · {order.included_prints} tờ in
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-sm font-black text-[#18181B]">
              {formatVnd(order.final_amount)}
            </div>
            <div className="text-[10px] font-bold text-zinc-500">{order.payment_method}</div>
          </div>
        </div>

        {packages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setUpgradeError(null);
              setUpgradeResult(null);
              setUpgradePkgId(order.package_id);
              setUpgradePeople(order.people_count || 2);
              setUpgradeExtraPrints(order.extra_prints_count || 0);
              setUpgradeOpen(true);
            }}
            className="neo-btn w-full bg-white py-2.5 px-3 text-xs text-[#18181B] flex items-center justify-center gap-1.5"
          >
            <ArrowUpCircle className="w-4 h-4 text-indigo-700" />
            <span>Nâng cấp gói / Thanh toán thêm qua VietQR</span>
          </button>
        )}
      </section>

      {/* Upgrade / Add-on Modal */}
      {upgradeOpen && (
        <div className="fixed inset-0 z-[75] bg-black/50 flex items-end sm:items-center justify-center p-3">
          <div className="neo-card bg-[#FFFDF9] w-full max-w-[440px] max-h-[88dvh] flex flex-col overflow-hidden">
            <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-4 py-3 flex items-center justify-between">
              <div className="font-black text-sm text-[#18181B]">
                Nâng cấp gói / Thanh toán thêm VietQR
              </div>
              <button
                type="button"
                onClick={() => setUpgradeOpen(false)}
                className="neo-btn bg-white p-1"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 overflow-y-auto">
              {upgradeResult ? (
                <div className="space-y-3 text-center">
                  <div className="neo-card-sm bg-[#A7F3D0] p-3 text-xs font-black text-[#18181B]">
                    {upgradeResult.mode === 'updated_pending'
                      ? `Đã cập nhật đơn ${upgradeResult.detail.order.order_code}!`
                      : `Đã tạo mã VietQR bổ sung ${upgradeResult.detail.order.order_code} (${formatVnd(
                          upgradeResult.diff_amount ?? upgradeResult.detail.order.final_amount
                        )})`}
                  </div>

                  {upgradeResult.detail.vietqr.qr_image_url && (
                    <div className="mx-auto w-52 h-52 rounded-2xl border-2 border-[#18181B] bg-white p-2 flex items-center justify-center">
                      <img
                        src={upgradeResult.detail.vietqr.qr_image_url}
                        alt="VietQR nâng cấp"
                        className="w-full h-full object-contain"
                      />
                    </div>
                  )}

                  <div className="neo-card-sm bg-[#E0F2FE] px-3 py-2 text-left text-xs flex items-center justify-between">
                    <div>
                      <div className="text-[10px] font-bold text-zinc-500">NỘI DUNG CK</div>
                      <div className="font-black">{upgradeResult.detail.vietqr.transfer_content}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy('up_memo', upgradeResult.detail.vietqr.transfer_content)
                      }
                      className="neo-btn bg-white px-2.5 py-1 text-[11px]"
                    >
                      Copy
                    </button>
                  </div>

                  <div className="flex gap-2">
                    {upgradeResult.mode === 'created_addon' && onOpenOrderToken && (
                      <button
                        type="button"
                        onClick={() => {
                          setUpgradeOpen(false);
                          onOpenOrderToken(upgradeResult.detail.order.session_token);
                        }}
                        className="neo-btn flex-1 bg-[#FFE066] py-2.5 text-xs"
                      >
                        Mở đơn bổ sung
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setUpgradeOpen(false)}
                      className="neo-btn flex-1 bg-white py-2.5 text-xs"
                    >
                      Đóng
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    <div className="text-[11px] font-black uppercase text-zinc-600">
                      Chọn gói chụp
                    </div>
                    <div className="space-y-1.5">
                      {packages.map((pkg) => {
                        const selected = pkg.id === upgradePkgId;
                        return (
                          <button
                            key={pkg.id}
                            type="button"
                            onClick={() => setUpgradePkgId(pkg.id)}
                            className={`w-full text-left neo-card-sm p-2.5 flex items-center justify-between gap-2 cursor-pointer ${
                              selected ? 'bg-[#FFE066]' : 'bg-white'
                            }`}
                          >
                            <div>
                              <div className="text-xs font-black text-[#18181B]">{pkg.name}</div>
                              <div className="text-[10px] font-semibold text-zinc-600">
                                {pkg.mode === 'time' ? `${pkg.duration_minutes} phút` : `${pkg.max_shots} ảnh`} ·{' '}
                                {pkg.included_prints} tờ in
                              </div>
                            </div>
                            <div className="text-xs font-black text-[#18181B] shrink-0">
                              {formatVnd(pkg.base_price)}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="neo-card-sm bg-white p-2.5 space-y-1.5">
                      <div className="text-[10px] font-black uppercase text-zinc-500">Số người</div>
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setUpgradePeople((v) => Math.max(1, v - 1))}
                          className="neo-btn bg-[#FFF8E7] p-1"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-black text-sm">{upgradePeople}</span>
                        <button
                          type="button"
                          onClick={() => setUpgradePeople((v) => Math.min(20, v + 1))}
                          className="neo-btn bg-[#FFF8E7] p-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="neo-card-sm bg-white p-2.5 space-y-1.5">
                      <div className="text-[10px] font-black uppercase text-zinc-500">In thêm (tờ)</div>
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setUpgradeExtraPrints((v) => Math.max(0, v - 1))}
                          className="neo-btn bg-[#FFF8E7] p-1"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-black text-sm">{upgradeExtraPrints}</span>
                        <button
                          type="button"
                          onClick={() => setUpgradeExtraPrints((v) => Math.min(20, v + 1))}
                          className="neo-btn bg-[#FFF8E7] p-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="neo-card-sm bg-[#E0F2FE] p-3 flex items-center justify-between text-xs font-black">
                    <span>
                      {isPendingPayment ? 'Tổng thanh toán mới:' : 'Cần thanh toán thêm:'}
                    </span>
                    <span className="text-base">
                      {formatVnd(isPendingPayment ? estimatedNewTotal : upgradeDiff)}
                    </span>
                  </div>

                  {upgradeError && (
                    <div className="neo-card-sm bg-[#FFE4EC] p-2.5 text-xs font-bold text-rose-800">
                      {upgradeError}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={upgrading || (!isPendingPayment && upgradeDiff <= 0)}
                    onClick={handleConfirmUpgrade}
                    className="neo-btn w-full bg-[#A7F3D0] py-3 text-xs flex items-center justify-center gap-1.5"
                  >
                    <QrCode className="w-4 h-4" />
                    <span>
                      {upgrading ? 'Đang tạo mã VietQR...' : 'Tạo mã VietQR thanh toán thêm'}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
