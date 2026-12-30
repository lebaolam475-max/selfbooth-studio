import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  ArrowUp,
  Ban,
  CheckCircle2,
  Cloud,
  Copy,
  FolderOpen,
  Play,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Order, OrderStatus, Room } from '@selfbooth/shared';
import type { TodayStats } from '../lib/api';
import { formatClockTime, formatCountdown, formatPin, formatVnd, maskPhone } from '../lib/format';

interface KanbanBoardProps {
  orders: Order[];
  rooms: Room[];
  stats: TodayStats;
  search: string;
  onSearchChange: (q: string) => void;
  nowMs: number;
  pendingPrintCount: number;
  pendingQrCount: number;
  trashCount: number;
  onOpenPos: () => void;
  onOpenPendingQr: () => void;
  onOpenPrintQueue: () => void;
  onOpenTrash: () => void;
  onUpdateStatus: (orderId: string, nextStatus: OrderStatus, roomId?: string | null) => void;
  onTransferRoom: (orderId: string, targetRoomId: string) => void;
  onBumpPriority: (orderId: string, delta: number) => void;
  onOpenOriginals: (orderId: string) => void;
  onRecoverSession: (orderId: string) => void;
  onCancelPin: (orderId: string) => void;
  onShowReceipt: (order: Order) => void;
  onShowEditQr: (order: Order) => void;
  onCopyDriveLink: (order: Order) => void;
  onPrintOrderPhoto: (order: Order) => void;
  onRequestDeleteOrder: (order: Order) => void;
  onRequestArchiveAllPrinted: (printedOrders: Order[]) => void;
}

type BoardStatus = 'waiting' | 'shooting' | 'editing' | 'waiting_print' | 'printed';

const STATUS_TABS: Array<{
  status: BoardStatus;
  title: string;
  pastelBg: string;
  dotColor: string;
}> = [
  { status: 'waiting', title: 'Đang chờ', pastelBg: '#D8B4FE', dotColor: '#9333EA' },
  { status: 'shooting', title: 'Đang chụp', pastelBg: '#FFE066', dotColor: '#CA8A04' },
  { status: 'editing', title: 'Chờ chỉnh ảnh', pastelBg: '#FBCFE8', dotColor: '#DB2777' },
  { status: 'waiting_print', title: 'Chờ in', pastelBg: '#93C5FD', dotColor: '#2563EB' },
  { status: 'printed', title: 'Đã in', pastelBg: '#A7F3D0', dotColor: '#059669' },
];

const STATUS_META_MAP: Record<BoardStatus, (typeof STATUS_TABS)[number]> = {
  waiting: STATUS_TABS[0],
  shooting: STATUS_TABS[1],
  editing: STATUS_TABS[2],
  waiting_print: STATUS_TABS[3],
  printed: STATUS_TABS[4],
};

function isBoardStatus(status: OrderStatus): status is BoardStatus {
  return (
    status === 'waiting' ||
    status === 'shooting' ||
    status === 'editing' ||
    status === 'waiting_print' ||
    status === 'printed'
  );
}

function isDefaultEmptyPhone(phone: string | null | undefined): boolean {
  const digits = (phone || '').replace(/\D/g, '');
  return !digits || digits === '0900000000';
}

function formatOrderCode(code: string): string {
  return code.startsWith('#') ? code : `#${code}`;
}

export function KanbanBoard({
  orders,
  rooms,
  stats,
  search,
  onSearchChange,
  nowMs,
  pendingPrintCount,
  pendingQrCount,
  trashCount,
  onOpenPos,
  onOpenPendingQr,
  onOpenPrintQueue,
  onOpenTrash,
  onUpdateStatus,
  onTransferRoom,
  onBumpPriority,
  onOpenOriginals,
  onRecoverSession,
  onCancelPin,
  onShowReceipt,
  onShowEditQr,
  onCopyDriveLink,
  onPrintOrderPhoto,
  onRequestDeleteOrder,
  onRequestArchiveAllPrinted,
}: KanbanBoardProps) {
  const [activeStatus, setActiveStatus] = useState<BoardStatus>('waiting');
  const [roomFilter, setRoomFilter] = useState<string>('all');

  const trimmedSearch = search.trim();
  const isSearching = trimmedSearch.length > 0;

  // Group all PAID board orders (unfiltered by room) for archive-all-printed & global print alert
  const allPaidGrouped = useMemo(() => {
    const map: Record<BoardStatus, Order[]> = {
      waiting: [],
      shooting: [],
      editing: [],
      waiting_print: [],
      printed: [],
    };
    for (const order of orders) {
      if (order.payment_status !== 'PAID') continue;
      if (isBoardStatus(order.status)) {
        map[order.status].push(order);
      }
    }
    return map;
  }, [orders]);

  // Apply room filter for counts and display
  const filteredGrouped = useMemo(() => {
    const map: Record<BoardStatus, Order[]> = {
      waiting: [],
      shooting: [],
      editing: [],
      waiting_print: [],
      printed: [],
    };
    for (const tab of STATUS_TABS) {
      map[tab.status] = allPaidGrouped[tab.status].filter((order) => {
        if (roomFilter === 'all') return true;
        return order.room_id === roomFilter;
      });
    }
    return map;
  }, [allPaidGrouped, roomFilter]);

  // Displayed orders: cross-status when searching, otherwise selected tab
  const displayedOrders = useMemo(() => {
    if (isSearching) {
      return STATUS_TABS.flatMap((tab) => filteredGrouped[tab.status]);
    }
    return filteredGrouped[activeStatus];
  }, [isSearching, filteredGrouped, activeStatus]);

  const activeTabMeta = STATUS_META_MAP[activeStatus];
  const printedOrders = allPaidGrouped.printed;
  const hasWaitingPrintAlert =
    allPaidGrouped.waiting_print.length > 0 && (isSearching || activeStatus !== 'waiting_print');

  return (
    <div className="space-y-4">
      {/* Toolbar Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        <div>
          <h1 className="text-xl lg:text-2xl font-black tracking-tight uppercase">
            BẢNG ĐIỀU PHỐI ĐƠN HÀNG
          </h1>
          <p className="text-sm text-zinc-600 font-medium mt-0.5">
            Hôm nay: <strong className="text-[#18181B]">{stats.total_orders} đơn</strong> · Doanh thu:{' '}
            <strong className="text-[#18181B]">{formatVnd(stats.total_revenue)}</strong> · Phòng 1 &amp; Phòng 2
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[260px] sm:w-80 xl:w-[320px]">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Tìm mã PIN, tên, SĐT"
              className="neo-input w-full pl-9 pr-3 py-2 text-sm font-medium"
            />
          </div>

          <button
            type="button"
            onClick={onOpenPrintQueue}
            className="neo-btn bg-[#A5D8FF] px-3.5 py-2 text-sm flex items-center gap-2 whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>Hàng đợi in trung tâm ({pendingPrintCount})</span>
          </button>

          <button
            type="button"
            onClick={onOpenPendingQr}
            className={`neo-btn px-3.5 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap ${
              pendingQrCount > 0 ? 'bg-[#FFE066]' : 'bg-white'
            }`}
          >
            {pendingQrCount > 0 && (
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
            )}
            <QrCode className="w-4 h-4" />
            <span>Chờ thanh toán QR ({pendingQrCount})</span>
          </button>

          <button
            type="button"
            onClick={onOpenPos}
            className="neo-btn bg-[#FF9AA2] px-4 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" strokeWidth={3} />
            <span>Tạo đơn tại quầy</span>
          </button>
        </div>
      </div>

      {/* 5 Horizontal Status Tabs */}
      <div
        role="tablist"
        aria-label="Trạng thái đơn hàng"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5"
      >
        {STATUS_TABS.map((tab) => {
          const count = filteredGrouped[tab.status].length;
          const isSelected = !isSearching && activeStatus === tab.status;
          const isPrintAlertTab = tab.status === 'waiting_print' && hasWaitingPrintAlert;

          return (
            <button
              key={tab.status}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => {
                setActiveStatus(tab.status);
                if (isSearching) onSearchChange('');
              }}
              style={isSelected ? { backgroundColor: tab.pastelBg } : undefined}
              className={`relative px-4 py-3 rounded-xl border-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${
                isSelected
                  ? 'border-[#18181B] shadow-[3px_3px_0_#18181B] -translate-y-0.5'
                  : isPrintAlertTab
                    ? 'bg-white border-[#2563EB] shadow-[3px_3px_0_#2563EB] hover:bg-[#EFF6FF]'
                    : 'bg-white border-[#18181B] shadow-[2px_2px_0_#18181B] hover:bg-zinc-50 hover:-translate-y-0.5'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="relative flex h-3 w-3 shrink-0">
                  {isPrintAlertTab && (
                    <span
                      className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75"
                      style={{ backgroundColor: tab.dotColor }}
                    />
                  )}
                  <span
                    className="relative inline-flex rounded-full h-3 w-3 border border-[#18181B]"
                    style={{ backgroundColor: tab.dotColor }}
                  />
                </span>
                <span className="font-black text-sm lg:text-[15px] text-[#18181B] truncate">
                  {tab.title}
                </span>
              </div>

              <span
                className={`px-2 py-0.5 rounded-lg text-xs font-black border-[1.5px] border-[#18181B] shrink-0 ${
                  isSelected
                    ? 'bg-white text-[#18181B]'
                    : isPrintAlertTab
                      ? 'bg-[#93C5FD] text-[#18181B]'
                      : 'bg-[#FFFDF9] text-[#18181B]'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Sub-filter Bar */}
      <div className="neo-card-sm bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Active View Indicator */}
        <div className="flex items-center gap-2 text-sm font-bold text-[#18181B] flex-wrap">
          {isSearching ? (
            <>
              <Search className="w-4 h-4 text-zinc-600 shrink-0" />
              <span>
                Kết quả tìm kiếm <span className="px-1.5 py-0.5 rounded bg-[#FFE066] border border-[#18181B]">"{trimmedSearch}"</span> xuyên 5 trạng thái ({displayedOrders.length} đơn)
              </span>
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-[#18181B] text-xs font-extrabold cursor-pointer"
              >
                <X className="w-3 h-3" />
                <span>Xóa tìm kiếm</span>
              </button>
            </>
          ) : (
            <>
              <span
                className="w-3 h-3 rounded-full border border-[#18181B] shrink-0"
                style={{ backgroundColor: activeTabMeta.pastelBg }}
              />
              <span>
                Đang hiển thị: <strong>{activeTabMeta.title}</strong> ({displayedOrders.length} đơn)
              </span>
            </>
          )}
        </div>

        {/* Right: Room Filter + Trash + Archive All Printed */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Room Segmented Filter */}
          <div className="inline-flex items-center rounded-xl border-2 border-[#18181B] bg-[#FFFDF9] p-0.5">
            <button
              type="button"
              onClick={() => setRoomFilter('all')}
              className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                roomFilter === 'all'
                  ? 'bg-[#18181B] text-[#FFE066]'
                  : 'text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              Tất cả phòng
            </button>
            {rooms.map((room) => (
              <button
                key={room.id}
                type="button"
                onClick={() => setRoomFilter(room.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                  roomFilter === room.id
                    ? 'bg-[#18181B] text-[#FFE066]'
                    : 'text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                {room.name}
              </button>
            ))}
          </div>

          {/* Trash / Archive Button */}
          <button
            type="button"
            onClick={onOpenTrash}
            className={`neo-btn px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap ${
              trashCount > 0 ? 'bg-[#FFE4E6] text-rose-900' : 'bg-white text-[#18181B]'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Đã dọn / Thùng rác ({trashCount})</span>
          </button>

          {/* Archive All Printed Button (only shown when printed column has orders > 0) */}
          {printedOrders.length > 0 && (
            <button
              type="button"
              onClick={() => onRequestArchiveAllPrinted(printedOrders)}
              title="Ẩn toàn bộ thẻ đã giao ảnh xong khỏi bảng (Giữ nguyên doanh thu & file ảnh)"
              className="neo-btn bg-[#A7F3D0] hover:bg-[#FFE4E6] px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap text-[#18181B]"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Dọn tất cả cột Đã in ({printedOrders.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* 3-Column Wide White Cards Grid */}
      {displayedOrders.length === 0 ? (
        <div className="border-2 border-dashed border-zinc-300 rounded-2xl bg-white/75 py-14 px-6 text-center">
          <p className="text-sm font-bold text-zinc-500">
            {isSearching
              ? `Không tìm thấy đơn hàng nào khớp với "${trimmedSearch}"`
              : 'Chưa có đơn nào ở mục này'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
          {displayedOrders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              rooms={rooms}
              nowMs={nowMs}
              showStatusBadge={isSearching}
              onUpdateStatus={onUpdateStatus}
              onTransferRoom={onTransferRoom}
              onBumpPriority={onBumpPriority}
              onOpenOriginals={onOpenOriginals}
              onRecoverSession={onRecoverSession}
              onCancelPin={onCancelPin}
              onShowReceipt={onShowReceipt}
              onShowEditQr={onShowEditQr}
              onCopyDriveLink={onCopyDriveLink}
              onPrintOrderPhoto={onPrintOrderPhoto}
              onRequestDeleteOrder={onRequestDeleteOrder}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface OrderCardProps {
  order: Order;
  rooms: Room[];
  nowMs: number;
  showStatusBadge: boolean;
  onUpdateStatus: (orderId: string, nextStatus: OrderStatus, roomId?: string | null) => void;
  onTransferRoom: (orderId: string, targetRoomId: string) => void;
  onBumpPriority: (orderId: string, delta: number) => void;
  onOpenOriginals: (orderId: string) => void;
  onRecoverSession: (orderId: string) => void;
  onCancelPin: (orderId: string) => void;
  onShowReceipt: (order: Order) => void;
  onShowEditQr: (order: Order) => void;
  onCopyDriveLink: (order: Order) => void;
  onPrintOrderPhoto: (order: Order) => void;
  onRequestDeleteOrder: (order: Order) => void;
}

function OrderCard({
  order,
  rooms,
  nowMs,
  showStatusBadge,
  onUpdateStatus,
  onTransferRoom,
  onBumpPriority,
  onOpenOriginals,
  onRecoverSession,
  onCancelPin,
  onShowReceipt,
  onShowEditQr,
  onCopyDriveLink,
  onPrintOrderPhoto,
  onRequestDeleteOrder,
}: OrderCardProps) {
  const boardStatus: BoardStatus = isBoardStatus(order.status) ? order.status : 'waiting';
  const statusMeta = STATUS_META_MAP[boardStatus];
  const otherRoom = rooms.find((r) => r.id !== order.room_id);
  const isShooting = order.status === 'shooting';
  const countdown = isShooting ? formatCountdown(order.ends_at, nowMs) : null;
  const totalSec = Math.max(1, order.duration_minutes * 60);
  const elapsedPct = countdown
    ? Math.min(100, Math.max(5, Math.round(((totalSec - countdown.remainingSec) / totalSec) * 100)))
    : 0;
  const showPhone = !isDefaultEmptyPhone(order.customer_phone);
  const packageSummary = `${order.package_name_snapshot} (${
    order.package_mode_snapshot === 'time'
      ? `${order.duration_minutes} phút`
      : `${order.max_shots} tấm`
  })`;

  return (
    <article className="neo-card-sm bg-white overflow-hidden flex flex-col justify-between transition-transform hover:-translate-y-0.5">
      {/* Thin Pastel Top Strip */}
      <div
        className="h-2 w-full border-b-[1.5px] border-[#18181B]"
        style={{ backgroundColor: statusMeta.pastelBg }}
      />

      <div className="p-4 flex-1 flex flex-col justify-between gap-3.5">
        {/* ROW 1: Card Title (Single Horizontal Line, No PIN Wrap) */}
        <div className="flex items-center justify-between gap-2 flex-nowrap">
          <div className="flex items-baseline gap-2 min-w-0 flex-nowrap">
            <span className="text-lg font-black tracking-tight text-[#18181B] whitespace-nowrap">
              PIN {formatPin(order.pin_code)}
            </span>
            <span className="text-xs font-bold text-zinc-500 whitespace-nowrap truncate">
              {formatOrderCode(order.order_code)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-nowrap">
            {order.room_name && (
              <span className="px-2 py-0.5 rounded-lg bg-[#FFFDF9] border-[1.5px] border-[#18181B] text-xs font-extrabold whitespace-nowrap">
                {order.room_name}
              </span>
            )}
            <button
              type="button"
              title="Xem / In hóa đơn mã PIN"
              aria-label={`Xem hóa đơn đơn ${order.order_code}`}
              onClick={() => onShowReceipt(order)}
              className="w-8 h-8 rounded-lg bg-white border-[1.5px] border-[#18181B] flex items-center justify-center hover:bg-[#FFE066] cursor-pointer transition-colors"
            >
              <Receipt className="w-4 h-4" />
            </button>
            <button
              type="button"
              title="Xóa / Dọn gọn đơn hàng"
              aria-label={`Xóa hoặc dọn gọn đơn ${order.order_code}`}
              onClick={() => onRequestDeleteOrder(order)}
              className="w-8 h-8 rounded-lg bg-[#FFE4E6] hover:bg-[#FECDD3] text-rose-700 border-[1.5px] border-[#18181B] flex items-center justify-center cursor-pointer transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ROW 2: Spacious 1-2 Line Summary + Right Status/Progress Pill */}
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="text-sm leading-snug text-zinc-800">
                <strong className="font-bold text-[#18181B]">{order.customer_name}</strong>
                <span className="mx-1.5 text-zinc-400">·</span>
                <span className="font-semibold text-zinc-700">{packageSummary}</span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-zinc-600">
                {showStatusBadge && (
                  <span
                    style={{ backgroundColor: statusMeta.pastelBg }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#18181B] text-[11px] font-black text-[#18181B]"
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: statusMeta.dotColor }}
                    />
                    {statusMeta.title}
                  </span>
                )}

                {showPhone && <span>SĐT: {maskPhone(order.customer_phone)}</span>}

                {order.status === 'waiting' && (
                  <span>
                    STT #{String(order.queue_number).padStart(2, '0')} · {formatVnd(order.total_amount)} ·{' '}
                    {order.payment_method === 'VIETQR' ? 'VietQR' : 'Tiền mặt'}
                  </span>
                )}

                {order.status === 'waiting' && order.voucher_code && (
                  <span className="px-1.5 py-0.5 rounded bg-[#FFE066] border border-[#18181B] text-[11px] font-black text-[#18181B]">
                    Mã: {order.voucher_code}
                  </span>
                )}

                {order.status === 'shooting' && (
                  <span>
                    {order.kiosk_finished_at
                      ? 'Đã trả phòng · Đang chỉnh ảnh trên ĐT'
                      : `Drive: ${order.drive_synced_count}/${order.shots_taken} ảnh`}
                  </span>
                )}

                {order.status === 'editing' && <span>Khách đang chỉnh ảnh trên ĐT</span>}

                {order.status === 'waiting_print' && (
                  <span>
                    {order.selected_frame_label ? `Khung: ${order.selected_frame_label} · ` : ''}
                    Drive: {order.drive_synced_count}/{Math.max(order.shots_taken, order.drive_synced_count)} ảnh
                  </span>
                )}
              </div>
            </div>

            {/* Right Progress / Status Pill */}
            <div className="shrink-0 flex flex-col items-end gap-1">
              {order.status === 'waiting' && (
                <span className="px-2 py-0.5 rounded-lg bg-[#A7F3D0] border border-[#18181B] text-[11px] font-black whitespace-nowrap">
                  {order.pin_status === 'UNUSED' ? 'PIN Chưa dùng' : order.pin_status}
                </span>
              )}

              {order.status === 'shooting' && (
                <>
                  {!order.kiosk_finished_at && (
                    <span className="px-2 py-0.5 rounded-lg bg-[#FFE066] border border-[#18181B] text-xs font-black tabular-nums whitespace-nowrap">
                      {countdown?.label ?? '--:--'}
                    </span>
                  )}
                  <span className="text-[11px] font-extrabold text-zinc-700 whitespace-nowrap">
                    {order.shots_taken} ảnh
                  </span>
                </>
              )}

              {order.status === 'editing' && (
                <span className="px-2.5 py-0.5 rounded-lg bg-[#FBCFE8] border border-[#18181B] text-xs font-black whitespace-nowrap">
                  {order.shots_taken} ảnh
                </span>
              )}

              {order.status === 'waiting_print' && (
                <>
                  {order.latest_print_job_status === 'failed' || order.print_error ? (
                    <span
                      title={order.print_error || 'Lỗi máy in'}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#FF9AA2] border border-[#18181B] text-[11px] font-black text-rose-950 whitespace-nowrap"
                    >
                      <AlertTriangle className="w-3 h-3" />
                      <span>PRINT_ERROR</span>
                    </span>
                  ) : null}
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#93C5FD] border border-[#18181B] text-xs font-black whitespace-nowrap">
                    {order.shots_taken} ảnh
                  </span>
                </>
              )}

              {order.status === 'printed' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[#A7F3D0] border border-[#18181B] text-xs font-black text-emerald-950 whitespace-nowrap">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Đã nhận ảnh · {formatClockTime(order.printed_at)}</span>
                </span>
              )}
            </div>
          </div>

          {/* Live Shooting Progress Bar */}
          {order.status === 'shooting' && !order.kiosk_finished_at && (
            <div className="w-full h-2.5 rounded-full bg-zinc-100 border-[1.5px] border-[#18181B] overflow-hidden">
              <div
                className="h-full bg-[#18181B] transition-all duration-500"
                style={{ width: `${elapsedPct}%` }}
              />
            </div>
          )}

          {/* Google Drive Share Link Quick Copy (for sending to customer via Zalo) */}
          {order.drive_folder_url && (
            <div className="rounded-lg bg-[#E6FBF0] border border-[#18181B] px-2.5 py-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0 text-[11px] font-bold text-emerald-950">
                <Cloud className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <a
                  href={order.drive_folder_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={order.drive_folder_url}
                  className="truncate underline hover:text-emerald-700"
                >
                  Drive ({order.drive_synced_count}/{Math.max(order.shots_taken, order.drive_synced_count)} ảnh gốc)
                </a>
              </div>
              <button
                type="button"
                onClick={() => onCopyDriveLink(order)}
                className="px-2 py-0.5 rounded-md bg-white hover:bg-[#FFE066] border border-[#18181B] text-[11px] font-black text-[#18181B] inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>Copy link Drive</span>
              </button>
            </div>
          )}

          {/* Print Error Banner */}
          {order.status === 'waiting_print' &&
            (order.latest_print_job_status === 'failed' || order.print_error) && (
              <div className="rounded-lg bg-[#FFE4E6] border border-rose-700 px-2.5 py-1.5 text-[11px] font-bold text-rose-900 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-700" />
                <span className="line-clamp-2">
                  {(order.print_error || 'Lỗi máy in — kiểm tra cáp hoặc giấy rồi bấm in lại').replace(
                    /^PRINT_ERROR:\s*/i,
                    ''
                  )}
                </span>
              </div>
            )}
        </div>

        {/* ROW 3: Aligned Action Buttons */}
        <div className="pt-2.5 border-t border-zinc-200 flex items-center gap-2">
          {order.status === 'waiting' && (
            <>
              <button
                type="button"
                onClick={() => onUpdateStatus(order.id, 'shooting', order.room_id)}
                className="neo-btn flex-1 bg-[#FFE066] py-2 px-3 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Vào chụp</span>
              </button>

              <button
                type="button"
                title="Ưu tiên lên đầu hàng chờ"
                aria-label={`Ưu tiên đơn ${order.order_code}`}
                onClick={() => onBumpPriority(order.id, 10)}
                className="neo-btn bg-white py-2 px-2.5 text-xs flex items-center justify-center"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>

              {order.pin_status === 'UNUSED' && (
                <button
                  type="button"
                  title="Hủy mã PIN & Hoàn tiền trước khi vào chụp"
                  onClick={() => onCancelPin(order.id)}
                  className="neo-btn bg-[#FF9AA2] py-2 px-3 text-xs flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>Hủy mã</span>
                </button>
              )}
            </>
          )}

          {order.status === 'shooting' && (
            <>
              <button
                type="button"
                onClick={() => onUpdateStatus(order.id, 'editing')}
                className="neo-btn flex-1 bg-[#FBCFE8] py-2 px-3 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Chốt ảnh · QR</span>
              </button>

              <button
                type="button"
                title="Cấp recovery_token khôi phục phiên chụp nếu Kiosk bị treo/mất mạng (không dùng lại PIN gốc)"
                onClick={() => onRecoverSession(order.id)}
                className="neo-btn bg-[#D8B4FE] py-2 px-3 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Khôi phục phiên</span>
              </button>

              {otherRoom && (
                <button
                  type="button"
                  title={`Chuyển phòng khẩn cấp sang ${otherRoom.name}`}
                  aria-label={`Đổi phòng sang ${otherRoom.name}`}
                  onClick={() => onTransferRoom(order.id, otherRoom.id)}
                  className="neo-btn bg-white py-2 px-2.5 text-xs flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{otherRoom.name}</span>
                </button>
              )}
            </>
          )}

          {order.status === 'editing' && (
            <>
              <button
                type="button"
                onClick={() => onShowEditQr(order)}
                className="neo-btn flex-1 bg-[#FFE066] py-2 px-3 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Hiện lại QR</span>
              </button>

              <button
                type="button"
                onClick={() => onUpdateStatus(order.id, 'waiting_print')}
                className="neo-btn flex-1 bg-[#93C5FD] py-2 px-3 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Chuyển Chờ in</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenOriginals(order.id)}
                title="Mở thư mục ảnh gốc"
                className="neo-btn bg-white py-2 px-3 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Ảnh gốc</span>
              </button>
            </>
          )}

          {order.status === 'waiting_print' && (
            <>
              <button
                type="button"
                onClick={() => onPrintOrderPhoto(order)}
                className={`neo-btn flex-1 py-2 px-3 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  order.latest_print_job_status === 'failed' || order.print_error
                    ? 'bg-[#FF9AA2]'
                    : 'bg-[#FFE066]'
                }`}
              >
                <Printer className="w-4 h-4" />
                <span>
                  {order.latest_print_job_status === 'failed' || order.print_error
                    ? 'In lại ảnh ngay'
                    : 'In ảnh ngay'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onShowEditQr(order)}
                title="Hiện lại QR chỉnh ảnh"
                className="neo-btn bg-[#FBCFE8] py-2 px-2.5 text-xs flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>QR</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenOriginals(order.id)}
                title="Mở thư mục ảnh gốc full-size (dành cho chỉnh tay Capture One)"
                className="neo-btn bg-white py-2 px-3 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Mở thư mục ảnh gốc</span>
              </button>
            </>
          )}

          {order.status === 'printed' && (
            <>
              <div className="flex-1 inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#A7F3D0]/55 border-[1.5px] border-[#18181B] text-xs font-extrabold text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Đã nhận ảnh</span>
              </div>

              <button
                type="button"
                onClick={() => onOpenOriginals(order.id)}
                title="Mở thư mục ảnh gốc"
                className="neo-btn bg-white py-2 px-3.5 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Ảnh gốc</span>
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}
