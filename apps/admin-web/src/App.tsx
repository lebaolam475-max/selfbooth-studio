import { useCallback, useEffect, useState } from 'react';
import { BellRing, Printer, X } from 'lucide-react';
import type {
  AuthUser,
  ColorPreset,
  Frame,
  LutSampleImageInfo,
  Order,
  OrderStatus,
  PhotoPackage,
  PrintJob,
  PrintJobStatus,
  PrintRequestNotification,
  Room,
  ServerNetworkInfo,
  StaffUser,
  Studio,
  Voucher,
} from '@selfbooth/shared';
import { AdminAuthError, api, type PendingQrOrder, type TodayStats, type TrashCounts } from './lib/api';
import { disconnectAdminSocket, getAdminSocket } from './lib/socket';
import { OwnerAuthScreen } from './components/OwnerAuthScreen';
import { TopBar, type AdminTab } from './components/TopBar';
import { KanbanBoard } from './components/KanbanBoard';
import { RevenueView } from './components/RevenueView';
import { PosOrderModal } from './components/PosOrderModal';
import { PendingQrModal } from './components/PendingQrModal';
import { ThermalReceiptModal } from './components/ThermalReceiptModal';
import { EditQrBackupModal } from './components/EditQrBackupModal';
import { CounterQrModal } from './components/CounterQrModal';
import { PrintQueueDrawer } from './components/PrintQueueDrawer';
import { DeleteOrderModal } from './components/DeleteOrderModal';
import { ArchivePrintedModal } from './components/ArchivePrintedModal';
import { TrashArchiveModal } from './components/TrashArchiveModal';
import { RoomsManager } from './components/RoomsManager';
import { PackagesManager } from './components/PackagesManager';
import { VouchersManager } from './components/VouchersManager';
import { FramesManager } from './components/FramesManager';
import { SettingsView } from './components/SettingsView';

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authCheckNonce, setAuthCheckNonce] = useState(0);
  const [ownerUser, setOwnerUser] = useState<AuthUser | null>(null);
  const [ownerSetupRequired, setOwnerSetupRequired] = useState(false);
  const [authBrand, setAuthBrand] = useState({ studioName: 'SELFBOOTH STUDIO', brandShort: 'SELFBOOTH' });

  const [activeTab, setActiveTab] = useState<AdminTab>('kanban');
  const [studio, setStudio] = useState<Studio | null>(null);
  const [network, setNetwork] = useState<ServerNetworkInfo | null>(null);
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [packages, setPackages] = useState<PhotoPackage[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [presets, setPresets] = useState<ColorPreset[]>([]);
  const [lutSampleImage, setLutSampleImage] = useState<LutSampleImageInfo | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [pendingQrOrders, setPendingQrOrders] = useState<PendingQrOrder[]>([]);
  const [trashCounts, setTrashCounts] = useState<TrashCounts>({ total: 0, archived: 0, deleted: 0 });
  const [stats, setStats] = useState<TodayStats>({
    total_orders: 0,
    total_revenue: 0,
    cash_revenue: 0,
    vietqr_revenue: 0,
    pending_qr_count: 0,
  });
  const [printJobs, setPrintJobs] = useState<PrintJob[]>([]);

  const [search, setSearch] = useState('');
  const [posOpen, setPosOpen] = useState(false);
  const [pendingQrOpen, setPendingQrOpen] = useState(false);
  const [printDrawerOpen, setPrintDrawerOpen] = useState(false);
  const [counterQrOpen, setCounterQrOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [deleteTargetOrder, setDeleteTargetOrder] = useState<Order | null>(null);
  const [archivePrintedOrders, setArchivePrintedOrders] = useState<Order[] | null>(null);
  const [deleteActionBusy, setDeleteActionBusy] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [editQrOrder, setEditQrOrder] = useState<Order | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [printAlert, setPrintAlert] = useState<PrintRequestNotification | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [revenueRefreshSignal, setRevenueRefreshSignal] = useState(0);
  const [trashRefreshSignal, setTrashRefreshSignal] = useState(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!printAlert) return;
    const t = setTimeout(() => setPrintAlert(null), 12000);
    return () => clearTimeout(t);
  }, [printAlert]);

  // 1-second live timer for countdown bars & QR expiry countdowns
  useEffect(() => {
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  // Check OWNER auth session before loading ANY dashboard data
  useEffect(() => {
    let alive = true;
    setAuthChecked(false);
    setAuthError(null);
    (async () => {
      try {
        const [statusRes, meRes] = await Promise.all([
          api.getAuthStatus(),
          api.getOwnerMe().catch(() => null),
        ]);
        if (!alive) return;
        setOwnerSetupRequired(Boolean(statusRes.owner_setup_required));
        setAuthBrand({
          studioName: statusRes.studio_name || 'SELFBOOTH STUDIO',
          brandShort: statusRes.brand_short || 'SELFBOOTH',
        });
        if (meRes) {
          setOwnerSetupRequired(Boolean(meRes.owner_setup_required));
          if (meRes.authenticated && meRes.role === 'OWNER' && meRes.user) {
            setOwnerUser(meRes.user);
          } else {
            setOwnerUser(null);
          }
        }
      } catch (err) {
        if (!alive) return;
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Không kết nối được API xác thực (/api/auth/status).'
        );
      } finally {
        if (alive) setAuthChecked(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [authCheckNonce]);

  const loadAll = useCallback(
    async (searchQuery = search) => {
      if (!ownerUser) return;
      try {
        const [studioRes, roomsRes, pkgRes, vchRes, frmRes, preRes, ordRes, pjRes] =
          await Promise.all([
            api.getStudio(),
            api.getRooms(),
            api.getPackages(true),
            api.getVouchers(),
            api.getFrames(),
            api.getPresets(),
            api.getOrders(searchQuery),
            api.getPrintJobs(),
          ]);
        setStudio(studioRes.studio);
        setNetwork(studioRes.network ?? null);
        setStaff(studioRes.staff);
        setRooms(roomsRes.rooms);
        setPackages(pkgRes.packages);
        setVouchers(vchRes.vouchers);
        setFrames(frmRes.frames);
        setPresets(preRes.presets);
        if (preRes.sample_image) setLutSampleImage(preRes.sample_image);
        setOrders(ordRes.orders);
        setPendingQrOrders(ordRes.pending_qr_orders ?? []);
        setTrashCounts(ordRes.trash_counts ?? { total: 0, archived: 0, deleted: 0 });
        setStats(ordRes.stats);
        setPrintJobs(pjRes.jobs);
      } catch (err) {
        if (err instanceof AdminAuthError) {
          disconnectAdminSocket();
          setOwnerUser(null);
          return;
        }
        showToast(err instanceof Error ? err.message : 'Không thể kết nối máy chủ Backend');
      }
    },
    [ownerUser, search, showToast]
  );

  useEffect(() => {
    if (!ownerUser) return;
    loadAll(search);
  }, [ownerUser, search, loadAll]);

  // Realtime Socket.IO subscription (ONLY when authenticated as OWNER)
  useEffect(() => {
    if (!ownerUser) return;
    const socket = getAdminSocket();
    const refresh = () => {
      loadAll(search);
      setRevenueRefreshSignal((n) => n + 1);
      setTrashRefreshSignal((n) => n + 1);
    };
    const onRevenueUpdated = (nextStats?: TodayStats) => {
      if (nextStats && typeof nextStats.total_revenue === 'number') {
        setStats(nextStats);
      }
      setRevenueRefreshSignal((n) => n + 1);
    };
    const onPrintRequest = (payload: PrintRequestNotification) => {
      if (payload?.message) {
        setPrintAlert(payload);
        try {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.12);
            gain.gain.setValueAtTime(0.08, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.36);
          }
        } catch {
          // Audio playback blocked before user gesture
        }
      }
      refresh();
    };
    const onPrintError = (payload?: { order_code?: string; error?: string }) => {
      const prefix = payload?.order_code ? `[${payload.order_code}] ` : '';
      showToast(`⚠️ ${prefix}${payload?.error || 'PRINT_ERROR: Lỗi máy in — kiểm tra cáp hoặc giấy!'}`);
      refresh();
    };

    socket.on('order:created', refresh);
    socket.on('order:updated', refresh);
    socket.on('revenue:updated', onRevenueUpdated);
    socket.on('shift:updated', refresh);
    socket.on('rooms:updated', refresh);
    socket.on('print_job:updated', refresh);
    socket.on('print_request:received', onPrintRequest);
    socket.on('print:error', onPrintError);
    socket.on('studio:updated', refresh);
    return () => {
      socket.off('order:created', refresh);
      socket.off('order:updated', refresh);
      socket.off('revenue:updated', onRevenueUpdated);
      socket.off('shift:updated', refresh);
      socket.off('rooms:updated', refresh);
      socket.off('print_job:updated', refresh);
      socket.off('print_request:received', onPrintRequest);
      socket.off('print:error', onPrintError);
      socket.off('studio:updated', refresh);
    };
  }, [ownerUser, loadAll, search, showToast]);

  async function handleUpdateOrderStatus(
    orderId: string,
    nextStatus: OrderStatus,
    roomId?: string | null
  ) {
    try {
      await api.updateOrderStatus(orderId, nextStatus, roomId);
      const labelMap: Record<OrderStatus, string> = {
        awaiting_payment: 'Chờ thanh toán QR',
        waiting: 'Đang chờ',
        shooting: 'Đang chụp',
        editing: 'Chờ chỉnh ảnh',
        waiting_print: 'Chờ in',
        printed: 'Đã in hoàn tất',
        cancelled: 'Đã hủy',
        expired: 'Đã hết hạn',
        deleted: 'Đã xóa mềm',
      };
      showToast(`Đã chuyển đơn sang trạng thái "${labelMap[nextStatus]}"`);
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể chuyển trạng thái');
    }
  }

  async function handleTransferRoom(orderId: string, targetRoomId: string) {
    try {
      const res = await api.transferOrderRoom(orderId, targetRoomId);
      showToast(`Đã chuyển đơn ${res.order.order_code} sang ${res.order.room_name}`);
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể chuyển phòng');
    }
  }

  async function handleBumpPriority(orderId: string, delta: number) {
    try {
      await api.bumpOrderPriority(orderId, delta);
      showToast('Đã ưu tiên đơn hàng lên đầu hàng chờ');
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi đổi thứ tự hàng chờ');
    }
  }

  async function handleApproveQrPayment(
    orderId: string,
    paymentReference?: string
  ): Promise<Order | null> {
    try {
      const res = await api.approveOrderPayment(orderId, {
        approved_by: ownerUser?.name || 'Chủ Studio',
        payment_reference: paymentReference?.trim() || null,
      });
      setPendingQrOpen(false);
      setReceiptOrder(res.order);
      showToast(
        `✅ Đã duyệt nhận tiền đơn ${res.order.order_code} · Cấp mã PIN: ${res.order.pin_code}`
      );
      loadAll();
      setRevenueRefreshSignal((n) => n + 1);
      return res.order;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi duyệt thanh toán QR');
      return null;
    }
  }

  async function handleCancelQrOrder(orderId: string): Promise<void> {
    try {
      const res = await api.cancelQrOrder(orderId);
      showToast(`✕ Đã hủy đơn QR ${res.order.order_code} (không sinh PIN, không tính doanh thu)`);
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi hủy đơn QR');
    }
  }

  async function handleCopyDriveLink(order: Order) {
    if (!order.drive_folder_url) {
      showToast('Đơn này chưa có link Google Drive.');
      return;
    }
    try {
      await navigator.clipboard.writeText(order.drive_folder_url);
      showToast(`📋 Đã sao chép link Google Drive đơn ${order.order_code} (gửi Zalo khách ngay)!`);
    } catch {
      window.prompt('Sao chép link Google Drive:', order.drive_folder_url);
    }
  }

  async function handleOpenOriginals(orderId: string) {
    try {
      const res = await api.openOriginalsFolder(orderId);
      showToast(`📂 Đã mở thư mục ảnh gốc đơn ${res.order_code} (${res.folder_path})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể mở thư mục ảnh gốc');
    }
  }

  async function handleRecoverSession(orderId: string) {
    try {
      const res = await api.recoverOrderSession(orderId);
      showToast(
        `🔄 Đã cấp mã khôi phục ${res.recovery_token} & gửi tín hiệu mở lại Kiosk (PIN gốc vẫn giữ trạng thái USED)!`
      );
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể khôi phục phiên');
    }
  }

  async function handleCancelPin(orderId: string) {
    if (
      !window.confirm(
        'Xác nhận hủy mã PIN (hoàn tiền) cho đơn này? Mã PIN sẽ mất hiệu lực ngay lập tức.'
      )
    ) {
      return;
    }
    try {
      const res = await api.cancelOrderPin(orderId);
      showToast(`✕ Đã hủy mã PIN ${res.order.pin_code} (CANCELLED)`);
      loadAll();
      setRevenueRefreshSignal((n) => n + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể hủy mã PIN');
    }
  }

  async function handleUpdatePrintJob(jobId: string, status: PrintJobStatus) {
    try {
      await api.updatePrintJobStatus(jobId, status);
      showToast(
        status === 'printed'
          ? 'Đã in xong & cập nhật đơn hàng!'
          : 'Đã đẩy lệnh sang máy in 300 DPI'
      );
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi cập nhật hàng đợi in');
    }
  }

  async function handleDirectPrintJob(jobId: string) {
    try {
      const res = await api.executePrintJob(jobId);
      if (res.mode === 'browser_fallback') {
        await api.updatePrintJobStatus(jobId, 'printing');
        showToast(res.message || 'Chưa chọn máy in vật lý — đã chuyển trạng thái Đang in.');
      } else {
        showToast(`🖨️ ${res.message || 'Đã gửi lệnh in 300 DPI trực tiếp tới máy in!'}`);
      }
      loadAll();
    } catch (err) {
      showToast(`⚠️ ${err instanceof Error ? err.message : 'PRINT_ERROR: Lỗi gửi lệnh tới máy in'}`);
      loadAll();
    }
  }

  async function handlePrintOrderPhoto(order: Order) {
    try {
      const res = await api.printOrderPhoto(order.id);
      if (res.mode === 'browser_fallback') {
        await api.updateOrderStatus(order.id, 'printed');
        showToast(
          `Đã chuyển đơn ${order.order_code} sang Đã in (${res.message || 'chế độ thủ công'}).`
        );
      } else {
        showToast(`🖨️ ${res.message || `Đã in ảnh đơn ${order.order_code}!`}`);
      }
      loadAll();
    } catch (err) {
      showToast(`⚠️ ${err instanceof Error ? err.message : 'PRINT_ERROR: Lỗi máy in ảnh'}`);
      loadAll();
    }
  }

  async function handleOwnerLogout() {
    try {
      await api.logoutOwner();
    } catch {
      // ignore
    }
    disconnectAdminSocket();
    setOwnerUser(null);
    setStudio(null);
    setOrders([]);
    setPendingQrOrders([]);
    setPrintJobs([]);
  }

  async function handleArchiveOrder(orderId: string) {
    setDeleteActionBusy(true);
    try {
      const res = await api.archiveOrder(orderId);
      setDeleteTargetOrder(null);
      showToast(
        `Đã ẩn đơn ${res.order.order_code} khỏi bảng điều phối (giữ nguyên doanh thu & ảnh gốc)`
      );
      loadAll();
      setTrashRefreshSignal((n) => n + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể ẩn đơn khỏi bảng');
    } finally {
      setDeleteActionBusy(false);
    }
  }

  async function handleSoftDeleteOrder(orderId: string, deleteTempFiles: boolean) {
    setDeleteActionBusy(true);
    try {
      const res = await api.softDeleteOrder(orderId, deleteTempFiles);
      setDeleteTargetOrder(null);
      const freedText =
        res.freed_room_ids.length > 0 ? ' · Đã ngắt phiên Kiosk & trả phòng về Trống' : '';
      showToast(
        `Đã hủy & xóa đơn ${res.order.order_code} (đã trừ khỏi doanh thu ngày${freedText})`
      );
      loadAll();
      setRevenueRefreshSignal((n) => n + 1);
      setTrashRefreshSignal((n) => n + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể hủy & xóa đơn hàng');
    } finally {
      setDeleteActionBusy(false);
    }
  }

  async function handleConfirmArchiveAllPrinted() {
    setDeleteActionBusy(true);
    try {
      const res = await api.archiveAllPrinted();
      setArchivePrintedOrders(null);
      showToast(
        `Đã dọn gọn ${res.archived_count} đơn cột "Đã in" khỏi bảng (giữ nguyên doanh thu & ảnh)`
      );
      loadAll();
      setTrashRefreshSignal((n) => n + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể dọn cột Đã in');
    } finally {
      setDeleteActionBusy(false);
    }
  }

  const currentOwnerProfile: StaffUser | null =
    staff.find((u) => u.role === 'owner') ??
    (ownerUser
      ? {
          id: ownerUser.id,
          studio_id: 'studio_main',
          email: ownerUser.email || '',
          name: ownerUser.name,
          role: 'owner',
          avatar_url: null,
          is_active: 1,
          created_at: '',
        }
      : null);

  if (!authChecked) {
    return (
      <div className="min-h-dvh bg-[#FFFDF9] flex items-center justify-center p-6">
        <div className="neo-card bg-[#FFE066] px-6 py-4 text-sm font-black">
          Đang kiểm tra phiên đăng nhập Chủ studio...
        </div>
      </div>
    );
  }

  if (authError) {
    return (
      <div className="min-h-dvh bg-[#FFFDF9] flex items-center justify-center p-4">
        <div className="neo-card bg-white w-full max-w-md overflow-hidden">
          <div className="bg-[#FFE4EC] border-b-2 border-[#18181B] px-6 py-4 text-center space-y-1">
            <h1 className="text-lg font-black uppercase">Máy chủ chưa cập nhật</h1>
            <p className="text-xs font-bold text-zinc-700">
              Không kết nối được API xác thực mới (/api/auth/status): {authError}
            </p>
          </div>
          <div className="p-6 space-y-4 text-sm font-semibold text-zinc-800">
            <p>
              Có thể tiến trình máy chủ cũ đang chạy trên cổng 4000. Vui lòng đóng máy chủ cũ và khởi động lại:
            </p>
            <ol className="list-decimal pl-5 space-y-1.5 font-bold">
              <li>
                Chạy{' '}
                <code className="px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-300">
                  Tat_Selfbooth.bat
                </code>{' '}
                để tắt server cũ.
              </li>
              <li>
                Chạy{' '}
                <code className="px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-300">
                  An_Selfbooth.vbs
                </code>{' '}
                để khởi động lại server mới.
              </li>
              <li>Nhấn nút bên dưới để tải lại trang.</li>
            </ol>
            <button
              type="button"
              onClick={() => setAuthCheckNonce((n) => n + 1)}
              className="neo-btn w-full bg-[#FFE066] py-3 text-sm font-black"
            >
              THỬ KẾT NỐI LẠI
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!ownerUser) {
    return (
      <OwnerAuthScreen
        studioName={authBrand.studioName}
        brandShort={authBrand.brandShort}
        setupRequired={ownerSetupRequired}
        onAuthenticated={(u) => {
          setOwnerSetupRequired(false);
          setOwnerUser(u);
        }}
      />
    );
  }

  const pendingPrintCount = printJobs.filter((j) => j.status !== 'printed').length;
  const pendingQrCount = pendingQrOrders.length;
  const onlineRoomsCount = rooms.filter((r) => r.device_online).length;

  return (
    <div className="min-h-screen flex flex-col bg-[#FFFDF9]">
      <TopBar
        studio={studio}
        rooms={rooms}
        ownerUser={ownerUser}
        onLogout={handleOwnerLogout}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        nowMs={nowMs}
        pendingPrintCount={pendingPrintCount}
        onOpenPrintQueue={() => setPrintDrawerOpen(true)}
        onOpenCounterQr={() => setCounterQrOpen(true)}
      />

      <main className="flex-1 w-full max-w-none px-4 lg:px-6 py-5">
        {activeTab === 'kanban' && (
          <KanbanBoard
            orders={orders}
            rooms={rooms}
            stats={stats}
            search={search}
            onSearchChange={setSearch}
            nowMs={nowMs}
            pendingPrintCount={pendingPrintCount}
            pendingQrCount={pendingQrCount}
            trashCount={trashCounts.total}
            onOpenPos={() => setPosOpen(true)}
            onOpenPendingQr={() => setPendingQrOpen(true)}
            onOpenPrintQueue={() => setPrintDrawerOpen(true)}
            onOpenTrash={() => setTrashOpen(true)}
            onUpdateStatus={handleUpdateOrderStatus}
            onTransferRoom={handleTransferRoom}
            onBumpPriority={handleBumpPriority}
            onOpenOriginals={handleOpenOriginals}
            onRecoverSession={handleRecoverSession}
            onCancelPin={handleCancelPin}
            onShowReceipt={(order) => setReceiptOrder(order)}
            onShowEditQr={(order) => setEditQrOrder(order)}
            onCopyDriveLink={handleCopyDriveLink}
            onPrintOrderPhoto={handlePrintOrderPhoto}
            onRequestDeleteOrder={(order) => setDeleteTargetOrder(order)}
            onRequestArchiveAllPrinted={(printed) => setArchivePrintedOrders(printed)}
          />
        )}

        {activeTab === 'revenue' && (
          <RevenueView
            refreshSignal={revenueRefreshSignal}
            staff={staff}
            trashCount={trashCounts.total}
            onOpenTrash={() => setTrashOpen(true)}
            onShowReceipt={(order) => setReceiptOrder(order)}
            onNotify={showToast}
          />
        )}

        {activeTab === 'rooms' && (
          <RoomsManager
            rooms={rooms}
            studio={studio}
            pendingPrintCount={pendingPrintCount}
            onOpenPrintQueue={() => setPrintDrawerOpen(true)}
            onOpenSettings={() => setActiveTab('settings')}
            onRefresh={() => loadAll()}
            onNotify={showToast}
          />
        )}

        {activeTab === 'packages' && (
          <PackagesManager packages={packages} onRefresh={() => loadAll()} onNotify={showToast} />
        )}

        {activeTab === 'vouchers' && (
          <VouchersManager vouchers={vouchers} onRefresh={() => loadAll()} onNotify={showToast} />
        )}

        {activeTab === 'frames' && (
          <FramesManager
            frames={frames}
            presets={presets}
            lutSampleImage={lutSampleImage}
            onLutSampleImageChange={setLutSampleImage}
            onRefresh={() => loadAll()}
            onNotify={showToast}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            studio={studio}
            network={network}
            staff={staff}
            onRefresh={() => {
              loadAll();
              setRevenueRefreshSignal((n) => n + 1);
            }}
            onNotify={showToast}
          />
        )}
      </main>

      {/* Footer Status Bar */}
      <footer className="border-t-2 border-[#18181B] bg-white py-2.5 px-4 lg:px-6">
        <div className="w-full max-w-none flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-zinc-600">
          <div>
            Hệ thống in:{' '}
            <strong className="text-emerald-700">
              Đang hoạt động ({studio?.printer_name ?? 'Canon/Epson'})
            </strong>{' '}
            · {onlineRoomsCount}/{rooms.length} phòng trực tuyến
          </div>
          <div className="text-[11px] font-bold text-zinc-500">
            Selfbooth Studio · Realtime Socket.IO + SQLite WAL + VietQR Payment Flow
          </div>
        </div>
      </footer>

      {/* Modals & Drawers */}
      <PosOrderModal
        open={posOpen}
        studio={studio}
        rooms={rooms}
        packages={packages}
        nowMs={nowMs}
        onClose={() => setPosOpen(false)}
        onOpenSettings={() => setActiveTab('settings')}
        onOrderPaid={(order) => {
          setPosOpen(false);
          setReceiptOrder(order);
          showToast(`✅ Đã thu tiền đơn ${order.order_code} · Mã PIN: ${order.pin_code}`);
          loadAll();
          setRevenueRefreshSignal((n) => n + 1);
        }}
        onQrCreated={(order) => {
          showToast(
            `📱 Đã tạo mã QR đơn ${order.order_code} (Nội dung CK: ${order.transfer_code}) — Chờ nhận tiền`
          );
          loadAll();
        }}
        onQrCancelled={(order) => {
          setPosOpen(false);
          showToast(`✕ Đã hủy đơn QR ${order.order_code}`);
          loadAll();
        }}
      />

      <PendingQrModal
        open={pendingQrOpen}
        orders={pendingQrOrders}
        nowMs={nowMs}
        onClose={() => setPendingQrOpen(false)}
        onApprove={handleApproveQrPayment}
        onCancel={handleCancelQrOrder}
      />

      <ThermalReceiptModal
        order={receiptOrder}
        studio={studio}
        publicBaseUrl={network?.public_base_url}
        onNotify={showToast}
        onClose={() => setReceiptOrder(null)}
      />

      <EditQrBackupModal
        order={editQrOrder}
        publicBaseUrl={network?.public_base_url}
        onClose={() => setEditQrOrder(null)}
        onNotify={showToast}
      />

      <CounterQrModal
        open={counterQrOpen}
        studio={studio}
        network={network}
        onClose={() => setCounterQrOpen(false)}
        onNotify={showToast}
      />

      <PrintQueueDrawer
        open={printDrawerOpen}
        jobs={printJobs}
        printerName={studio?.printer_name ?? 'Canon SELPHY / Epson'}
        onClose={() => setPrintDrawerOpen(false)}
        onUpdateJobStatus={handleUpdatePrintJob}
        onDirectPrintJob={handleDirectPrintJob}
        onOpenOriginals={handleOpenOriginals}
      />

      <DeleteOrderModal
        order={deleteTargetOrder}
        busy={deleteActionBusy}
        onClose={() => setDeleteTargetOrder(null)}
        onArchive={handleArchiveOrder}
        onSoftDelete={handleSoftDeleteOrder}
      />

      <ArchivePrintedModal
        open={Boolean(archivePrintedOrders)}
        printedOrders={archivePrintedOrders ?? []}
        busy={deleteActionBusy}
        onClose={() => setArchivePrintedOrders(null)}
        onConfirm={handleConfirmArchiveAllPrinted}
      />

      <TrashArchiveModal
        open={trashOpen}
        currentUser={currentOwnerProfile}
        refreshSignal={trashRefreshSignal}
        onClose={() => setTrashOpen(false)}
        onRestored={(order, note) => {
          showToast(
            note
              ? `Đã khôi phục đơn ${order.order_code}. ${note}`
              : `Đã khôi phục đơn ${order.order_code} quay lại bảng điều phối`
          );
          loadAll();
          setRevenueRefreshSignal((n) => n + 1);
          setTrashRefreshSignal((n) => n + 1);
        }}
        onPermanentDeleted={(orderCode) => {
          showToast(`Đã xóa vĩnh viễn đơn ${orderCode} khỏi CSDL`);
          loadAll();
          setRevenueRefreshSignal((n) => n + 1);
          setTrashRefreshSignal((n) => n + 1);
        }}
        onNotify={showToast}
      />

      {/* Prominent Realtime Print Request Alert Banner */}
      {printAlert && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-20 right-5 z-[65] w-[360px] max-w-[calc(100vw-2rem)] neo-card bg-[#FFE066] p-4 space-y-2.5 shadow-[5px_5px_0_#18181B]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[#FF5A79] text-white border-2 border-[#18181B] flex items-center justify-center shrink-0">
                <BellRing className="w-4 h-4 animate-bounce" />
              </div>
              <div className="leading-tight">
                <div className="text-[11px] font-black uppercase tracking-wide text-rose-700">
                  {printAlert.is_update ? 'CẬP NHẬT YÊU CẦU IN' : 'YÊU CẦU IN MỚI TỪ ĐIỆN THOẠI'}
                </div>
                <div className="text-sm font-black text-[#18181B] mt-0.5">
                  {printAlert.message}
                </div>
              </div>
            </div>
            <button
              type="button"
              aria-label="Đóng thông báo"
              onClick={() => setPrintAlert(null)}
              className="w-7 h-7 rounded-lg bg-white border-[1.5px] border-[#18181B] flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="text-xs font-semibold text-zinc-800 bg-white/80 rounded-lg px-2.5 py-1.5 border border-[#18181B]">
            Khách: <strong>{printAlert.customer_name}</strong> · Khung:{' '}
            <strong>{printAlert.frame_name}</strong> (300 DPI)
          </div>

          <button
            type="button"
            onClick={() => {
              setPrintAlert(null);
              setPrintDrawerOpen(true);
            }}
            className="neo-btn w-full bg-[#A5D8FF] py-2 text-xs flex items-center justify-center gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>Mở Hàng đợi in trung tâm ngay</span>
          </button>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-[60] neo-card-sm bg-[#18181B] text-[#FFE066] px-4 py-2.5 text-xs font-bold max-w-sm">
          {toast}
        </div>
      )}
    </div>
  );
}
