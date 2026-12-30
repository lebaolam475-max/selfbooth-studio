import { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Cloud,
  CloudOff,
  KeyRound,
  Printer,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { CameraStatus, Room, Studio } from '@selfbooth/shared';
import { api } from '../lib/api';

interface RoomsManagerProps {
  rooms: Room[];
  studio?: Studio | null;
  pendingPrintCount?: number;
  onOpenPrintQueue?: () => void;
  onOpenSettings?: () => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

type FocusSection = 'all' | 'room_0' | 'room_1' | 'printer' | 'drive';

export function RoomsManager({
  rooms,
  studio = null,
  pendingPrintCount = 0,
  onOpenPrintQueue,
  onOpenSettings,
  onRefresh,
  onNotify,
}: RoomsManagerProps) {
  const [pairingInputs, setPairingInputs] = useState<
    Record<string, { code: string; deviceName: string }>
  >({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [focusSection, setFocusSection] = useState<FocusSection>('all');

  async function handleGenerateCode(room: Room) {
    setBusyId(room.id);
    try {
      const res = await api.generatePairingCode(room.id);
      setPairingInputs((prev) => ({
        ...prev,
        [room.id]: { code: res.pairing_code, deviceName: `BOOTH-PC-${room.code.toUpperCase()}` },
      }));
      onNotify(`Đã tạo mã ghép nối mới cho ${room.name}: ${res.pairing_code}`);
      onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleApprove(room: Room) {
    const input = pairingInputs[room.id];
    const code = input?.code || room.device_pairing_code || '';
    const deviceName = input?.deviceName || `BOOTH-PC-${room.code.toUpperCase()}`;
    setBusyId(room.id);
    try {
      await api.approveRoomDevice(room.id, code, deviceName);
      onNotify(`Đã duyệt thiết bị ${deviceName} cho ${room.name}`);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi duyệt thiết bị');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevoke(room: Room) {
    setBusyId(room.id);
    try {
      await api.revokeRoomDevice(room.id);
      onNotify(`Đã gỡ quyền thiết bị từ xa cho ${room.name}`);
      onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleCameraChange(room: Room, camera_status: CameraStatus) {
    await api.updateRoom(room.id, { camera_status });
    onNotify(`Cập nhật trạng thái máy ảnh ${room.name}`);
    onRefresh();
  }

  async function handleToggleMaintenance(room: Room) {
    const nextStatus = room.live_status === 'maintenance' ? 'idle' : 'maintenance';
    await api.updateRoom(room.id, { live_status: nextStatus });
    onNotify(
      nextStatus === 'maintenance'
        ? `${room.name} đã chuyển sang Bảo trì`
        : `${room.name} đã sẵn sàng`
    );
    onRefresh();
  }

  async function handleForceUnlock(room: Room) {
    const activeCode = room.active_order?.order_code;
    const confirmed = window.confirm(
      activeCode
        ? `Giải phóng ${room.name} và kết thúc phiên chụp ${activeCode} (chuyển đơn sang Chờ chỉnh ảnh)?`
        : `Giải phóng thủ công (Force Unlock) ${room.name} để dọn mọi phiên kẹt và đưa phòng về trạng thái Trống?`
    );
    if (!confirmed) return;

    setBusyId(room.id);
    try {
      const res = await api.forceUnlockRoom(room.id);
      const releasedCodes = res.released_orders.map((o) => o.order_code).join(', ');
      onNotify(
        releasedCodes
          ? `Đã giải phóng ${room.name} (đã đóng phiên: ${releasedCodes})`
          : `Đã giải phóng ${room.name} về trạng thái Trống`
      );
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `Lỗi giải phóng ${room.name}`);
    } finally {
      setBusyId(null);
    }
  }

  const room1 = rooms[0] ?? null;
  const room2 = rooms[1] ?? null;
  const onlineCount = rooms.filter((r) => r.device_online).length;
  const isDriveConnected = Boolean(studio?.drive_connected);

  const summaryPills: Array<{
    key: FocusSection;
    title: string;
    badge: string;
    pastelBg: string;
    dotColor: string;
  }> = [
    {
      key: 'room_0',
      title: room1?.name || 'Phòng 1',
      badge: room1?.device_online ? 'ONLINE' : 'OFFLINE',
      pastelBg: '#FFE066',
      dotColor: room1?.device_online ? '#059669' : '#CA8A04',
    },
    {
      key: 'room_1',
      title: room2?.name || 'Phòng 2',
      badge: room2?.device_online ? 'ONLINE' : 'OFFLINE',
      pastelBg: '#D8B4FE',
      dotColor: room2?.device_online ? '#059669' : '#9333EA',
    },
    {
      key: 'printer',
      title: 'Máy in & Hàng đợi',
      badge: `${pendingPrintCount} chờ in`,
      pastelBg: '#93C5FD',
      dotColor: '#2563EB',
    },
    {
      key: 'drive',
      title: 'Google Drive / Đồng bộ',
      badge: isDriveConnected ? 'Đã kết nối' : 'Chưa kết nối',
      pastelBg: '#A7F3D0',
      dotColor: isDriveConnected ? '#059669' : '#71717A',
    },
  ];

  const activePillMeta = summaryPills.find((p) => p.key === focusSection);

  const visibleRooms = rooms.filter((_, idx) => {
    if (focusSection === 'all') return true;
    if (focusSection === 'room_0') return idx === 0;
    if (focusSection === 'room_1') return idx === 1;
    return false;
  });

  const showPrinterCard = focusSection === 'all' || focusSection === 'printer';
  const showDriveCard = focusSection === 'all' || focusSection === 'drive';

  return (
    <div className="space-y-4">
      {/* Row 1: Header & Primary Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        <div>
          <h1 className="text-xl lg:text-2xl font-black tracking-tight uppercase">
            PHÒNG CHỤP &amp; THIẾT BỊ CANON R50
          </h1>
          <p className="text-sm text-zinc-600 font-medium mt-0.5">
            Trực tuyến:{' '}
            <strong className="text-[#18181B]">
              {onlineCount}/{rooms.length} phòng
            </strong>{' '}
            · Máy in: <strong className="text-[#18181B]">{studio?.printer_name || 'Canon/Epson'}</strong>{' '}
            · Google Drive:{' '}
            <strong className={isDriveConnected ? 'text-emerald-700' : 'text-zinc-600'}>
              {isDriveConnected ? studio?.drive_email || 'Đã kết nối' : 'Chưa kết nối'}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenPrintQueue && (
            <button
              type="button"
              onClick={onOpenPrintQueue}
              className="neo-btn bg-[#A5D8FF] px-3.5 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>Hàng đợi in trung tâm ({pendingPrintCount})</span>
            </button>
          )}

          <button
            type="button"
            onClick={onRefresh}
            className="neo-btn bg-white px-3.5 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {/* Row 2: 4 Full-Width Horizontal Summary Pills */}
      <div
        role="tablist"
        aria-label="Tóm tắt phòng và thiết bị"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
      >
        {summaryPills.map((pill) => {
          const isSelected = focusSection === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setFocusSection(isSelected ? 'all' : pill.key)}
              style={isSelected ? { backgroundColor: pill.pastelBg } : undefined}
              className={`relative px-4 py-3 rounded-xl border-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${
                isSelected
                  ? 'border-[#18181B] shadow-[3px_3px_0_#18181B] -translate-y-0.5'
                  : 'bg-white border-[#18181B] shadow-[2px_2px_0_#18181B] hover:bg-zinc-50 hover:-translate-y-0.5'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="inline-flex rounded-full h-3 w-3 border border-[#18181B] shrink-0"
                  style={{ backgroundColor: pill.dotColor }}
                />
                <span className="font-black text-sm lg:text-[15px] text-[#18181B] truncate">
                  {pill.title}
                </span>
              </div>

              <span
                className={`px-2 py-0.5 rounded-lg text-xs font-black border-[1.5px] border-[#18181B] shrink-0 whitespace-nowrap ${
                  isSelected ? 'bg-white text-[#18181B]' : 'bg-[#FFFDF9] text-[#18181B]'
                }`}
              >
                {pill.badge}
              </span>
            </button>
          );
        })}
      </div>

      {/* Row 3: Sub-filter Bar */}
      <div className="neo-card-sm bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#18181B]">
          <span
            className="w-3 h-3 rounded-full border border-[#18181B] shrink-0"
            style={{ backgroundColor: activePillMeta?.pastelBg ?? '#D8B4FE' }}
          />
          <span>
            Đang hiển thị:{' '}
            <strong>{activePillMeta ? activePillMeta.title : 'Tất cả phòng & thiết bị'}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-zinc-500">
            Duyệt máy Kiosk bằng mã ghép <code>XXXX-XXXX</code> · Theo dõi Canon EOS R50
          </span>
          {focusSection !== 'all' && (
            <button
              type="button"
              onClick={() => setFocusSection('all')}
              className="neo-btn bg-[#FFE066] px-3 py-1 text-xs whitespace-nowrap"
            >
              Hiện tất cả
            </button>
          )}
        </div>
      </div>

      {/* Room Cards Grid */}
      {visibleRooms.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
          {visibleRooms.map((room, idx) => {
            const isApproved = Boolean(room.device_approved);
            const isOnline = Boolean(room.device_online);
            const input = pairingInputs[room.id] ?? {
              code: room.device_pairing_code ?? '',
              deviceName: room.device_name ?? `BOOTH-PC-${room.code.toUpperCase()}`,
            };
            const topColor = room.accent_color || (idx === 0 ? '#FFE066' : '#D8B4FE');

            return (
              <section
                key={room.id}
                className="neo-card-sm bg-white overflow-hidden flex flex-col justify-between"
              >
                {/* Thin Pastel Top Strip */}
                <div
                  className="h-2 w-full border-b-[1.5px] border-[#18181B]"
                  style={{ backgroundColor: topColor }}
                />

                <div className="p-5 space-y-4 flex-1">
                  {/* Room Header */}
                  <div className="flex items-start justify-between gap-3 pb-3 border-b border-zinc-200">
                    <div className="min-w-0">
                      <h2 className="text-lg font-black text-[#18181B]">{room.name}</h2>
                      <p className="text-xs font-semibold text-zinc-600 mt-0.5">
                        Mã phòng: <code className="font-black text-[#18181B]">{room.code}</code> ·
                        Đang chờ: <strong>{room.waiting_count ?? 0} lượt</strong> (~
                        {room.estimated_wait_minutes ?? 0} phút)
                      </p>
                    </div>

                    <span
                      className={`neo-pill px-3 py-1 text-xs font-black flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                        isOnline ? 'bg-[#A7F3D0]' : 'bg-zinc-200'
                      }`}
                    >
                      {isOnline ? (
                        <Wifi className="w-3.5 h-3.5" />
                      ) : (
                        <WifiOff className="w-3.5 h-3.5" />
                      )}
                      {isOnline ? 'ONLINE' : 'OFFLINE'}
                    </span>
                  </div>

                  {/* Camera & Live Status */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="neo-card-sm bg-[#FFFDF9] p-3">
                      <div className="text-[11px] font-black uppercase text-zinc-500 flex items-center gap-1">
                        <Camera className="w-3.5 h-3.5" />
                        <span>Máy ảnh ({room.camera_model})</span>
                      </div>
                      <select
                        value={room.camera_status}
                        onChange={(e) => handleCameraChange(room, e.target.value as CameraStatus)}
                        className="neo-input w-full mt-2 px-2.5 py-1.5 text-xs font-bold"
                      >
                        <option value="connected">● Canon EOS R50 Connected</option>
                        <option value="fallback_webcam">◐ Webcam / Capture Fallback</option>
                        <option value="disconnected">○ Chưa cắm cáp USB-C</option>
                        <option value="error">✕ Lỗi cổng USB / Bị chiếm dụng</option>
                      </select>
                    </div>

                    <div className="neo-card-sm bg-[#FFFDF9] p-3 flex flex-col justify-between gap-2">
                      <div className="text-[11px] font-black uppercase text-zinc-500">
                        Trạng thái phòng
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-black uppercase whitespace-nowrap">
                          {room.live_status === 'shooting'
                            ? `Đang chụp${room.active_order?.order_code ? ` (${room.active_order.order_code})` : ''}`
                            : room.live_status === 'maintenance'
                              ? 'Đang bảo trì'
                              : 'Trống - Sẵn sàng'}
                        </span>
                        <button
                          type="button"
                          disabled={room.live_status === 'shooting'}
                          onClick={() => handleToggleMaintenance(room)}
                          className="neo-btn bg-white px-2.5 py-1 text-xs whitespace-nowrap"
                        >
                          {room.live_status === 'maintenance' ? 'Mở lại' : 'Bảo trì'}
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={busyId === room.id}
                        onClick={() => handleForceUnlock(room)}
                        title="Mở khóa thủ công nếu phòng bị kẹt phiên chụp"
                        className="neo-btn w-full bg-[#FFE066] hover:bg-[#FFD43B] px-2.5 py-1.5 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        <span>Giải phóng phòng (Force Unlock)</span>
                      </button>
                    </div>
                  </div>

                  {/* Device Pairing Section */}
                  <div className="neo-card-sm bg-[#FFF8E7] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-black text-sm flex items-center gap-1.5">
                        {isApproved ? (
                          <ShieldCheck className="w-4 h-4 text-emerald-700" />
                        ) : (
                          <ShieldAlert className="w-4 h-4 text-amber-600" />
                        )}
                        <span>Thiết bị Booth Kiosk</span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md border border-[#18181B] text-[11px] font-black whitespace-nowrap ${
                          isApproved ? 'bg-[#A7F3D0]' : 'bg-[#FFE066]'
                        }`}
                      >
                        {isApproved ? 'Đã duyệt' : 'Chờ ghép nối'}
                      </span>
                    </div>

                    {isApproved ? (
                      <div className="space-y-2.5">
                        <div className="text-xs font-semibold text-zinc-700 flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>
                            Thiết bị: <strong>{room.device_name || 'Kiosk PC'}</strong> · Mã ghép:{' '}
                            <code className="font-black">{room.device_pairing_code}</code>
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyId === room.id}
                            onClick={() => handleGenerateCode(room)}
                            className="neo-btn bg-white px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Đổi mã ghép mới</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === room.id}
                            onClick={() => handleRevoke(room)}
                            className="neo-btn bg-[#FF9AA2] px-3 py-1.5 text-xs whitespace-nowrap"
                          >
                            Gỡ quyền từ xa
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2 bg-white border-2 border-dashed border-[#18181B] rounded-xl px-3.5 py-2.5">
                          <div>
                            <div className="text-[11px] font-bold text-zinc-500 uppercase">
                              Mã ghép nối (XXXX-XXXX)
                            </div>
                            <div className="text-xl font-black tracking-widest flex items-center gap-1.5 whitespace-nowrap">
                              <KeyRound className="w-4 h-4" />
                              <span>{room.device_pairing_code || '---- ----'}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busyId === room.id}
                            onClick={() => handleGenerateCode(room)}
                            className="neo-btn bg-[#FFE066] px-3 py-1.5 text-xs whitespace-nowrap"
                          >
                            Tạo mã mới
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={input.code}
                            onChange={(e) =>
                              setPairingInputs((prev) => ({
                                ...prev,
                                [room.id]: { ...input, code: e.target.value.toUpperCase() },
                              }))
                            }
                            placeholder="Nhập mã XXXX-XXXX"
                            className="neo-input px-3 py-1.5 text-xs font-bold uppercase"
                          />
                          <input
                            type="text"
                            value={input.deviceName}
                            onChange={(e) =>
                              setPairingInputs((prev) => ({
                                ...prev,
                                [room.id]: { ...input, deviceName: e.target.value },
                              }))
                            }
                            placeholder="Tên máy Kiosk"
                            className="neo-input px-3 py-1.5 text-xs font-bold"
                          />
                        </div>

                        <button
                          type="button"
                          disabled={busyId === room.id}
                          onClick={() => handleApprove(room)}
                          className="neo-btn w-full bg-[#A7F3D0] py-2 text-xs"
                        >
                          Duyệt &amp; Kích hoạt thiết bị cho {room.name}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Printer & Google Drive Status Cards */}
      {(showPrinterCard || showDriveCard) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
          {showPrinterCard && (
            <section className="neo-card-sm bg-white overflow-hidden flex flex-col justify-between">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#93C5FD]" />
              <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-xl bg-[#93C5FD] border-2 border-[#18181B] flex items-center justify-center shrink-0">
                      <Printer className="w-5 h-5 text-[#18181B]" />
                    </div>
                    <div>
                      <h2 className="text-base font-black uppercase">Máy in &amp; Hàng đợi trung tâm</h2>
                      <p className="text-xs font-semibold text-zinc-600">
                        Thiết bị mặc định: <strong>{studio?.printer_name || 'Canon SELPHY / Epson'}</strong>
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#93C5FD] border border-[#18181B] text-xs font-black whitespace-nowrap">
                    {pendingPrintCount} lệnh chờ
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-zinc-200">
                  <span className="text-xs font-semibold text-zinc-600">
                    Xuất file in chuẩn 300 DPI · Tự động ghép tờ A4 theo cấu hình khung
                  </span>
                  {onOpenPrintQueue && (
                    <button
                      type="button"
                      onClick={onOpenPrintQueue}
                      className="neo-btn bg-[#FFE066] px-3.5 py-1.5 text-xs whitespace-nowrap"
                    >
                      Mở Hàng đợi in
                    </button>
                  )}
                </div>
              </div>
            </section>
          )}

          {showDriveCard && (
            <section className="neo-card-sm bg-white overflow-hidden flex flex-col justify-between">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#A7F3D0]" />
              <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-10 h-10 rounded-xl border-2 border-[#18181B] flex items-center justify-center shrink-0 ${
                        isDriveConnected ? 'bg-[#A7F3D0]' : 'bg-zinc-100'
                      }`}
                    >
                      {isDriveConnected ? (
                        <Cloud className="w-5 h-5 text-emerald-800" />
                      ) : (
                        <CloudOff className="w-5 h-5 text-zinc-600" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-base font-black uppercase">Google Drive / Đồng bộ ảnh gốc</h2>
                      <p className="text-xs font-semibold text-zinc-600 truncate">
                        {isDriveConnected
                          ? studio?.drive_email || studio?.drive_local_folder || 'Đang đồng bộ tự động'
                          : 'Chưa liên kết tài khoản Google Drive (ảnh đang lưu cục bộ trên máy quầy)'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-lg border border-[#18181B] text-xs font-black whitespace-nowrap ${
                      isDriveConnected ? 'bg-[#A7F3D0]' : 'bg-zinc-200'
                    }`}
                  >
                    {isDriveConnected ? 'Đã kết nối' : 'Chưa kết nối'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-zinc-200">
                  <span className="text-xs font-semibold text-zinc-600">
                    Hỗ trợ Google Drive for Desktop hoặc Google OAuth 2.0 API
                  </span>
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="neo-btn bg-white px-3.5 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      <span>Cấu hình Drive</span>
                    </button>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
