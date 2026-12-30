import { Bell, Camera, CheckCircle2, Cloud, ExternalLink, LogOut, QrCode, Zap } from 'lucide-react';
import type { AuthUser, Room, Studio } from '@selfbooth/shared';
import { formatCountdown } from '../lib/format';

export type AdminTab = 'kanban' | 'revenue' | 'rooms' | 'packages' | 'vouchers' | 'frames' | 'settings';

interface TopBarProps {
  studio: Studio | null;
  rooms: Room[];
  ownerUser: AuthUser | null;
  onLogout: () => void;
  activeTab: AdminTab;
  onTabChange: (tab: AdminTab) => void;
  nowMs: number;
  pendingPrintCount: number;
  onOpenPrintQueue: () => void;
  onOpenCounterQr: () => void;
}

const TABS: Array<{ id: AdminTab; label: string }> = [
  { id: 'kanban', label: 'Hôm nay' },
  { id: 'revenue', label: 'Doanh thu' },
  { id: 'rooms', label: 'Phòng & Thiết bị' },
  { id: 'packages', label: 'Gói chụp' },
  { id: 'vouchers', label: 'Khuyến mại' },
  { id: 'frames', label: 'Khung in' },
  { id: 'settings', label: 'Cài đặt' },
];

export function TopBar({
  studio,
  rooms,
  ownerUser,
  onLogout,
  activeTab,
  onTabChange,
  nowMs,
  pendingPrintCount,
  onOpenPrintQueue,
  onOpenCounterQr,
}: TopBarProps) {
  const displayName = ownerUser?.name || 'Chủ Studio';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <header className="sticky top-0 z-30 bg-[#FFFDF9] border-b-2 border-[#18181B]">
      {/* Main Header Row */}
      <div className="w-full max-w-none px-4 lg:px-6 h-16 flex items-center justify-between gap-3">
        {/* Brand */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#FFE066] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center shrink-0">
            <Camera className="w-5 h-5 text-[#18181B]" strokeWidth={2.5} />
          </div>
          <div className="flex items-center gap-1.5 truncate">
            <Zap className="w-4 h-4 text-amber-500 fill-amber-400 shrink-0" />
            <span className="font-black tracking-tight text-base lg:text-lg truncate">
              {studio?.brand_short ?? 'SNAPPEAK'} · QUẢN TRỊ STUDIO
            </span>
          </div>
        </div>

        {/* Live Status Pills */}
        <div className="flex items-center gap-2 lg:gap-2.5 overflow-x-auto py-1">
          {rooms.map((room) => {
            const isShooting = room.live_status === 'shooting' && room.active_order;
            const countdown = isShooting
              ? formatCountdown(room.active_order?.ends_at, nowMs).label
              : null;

            return (
              <button
                key={room.id}
                type="button"
                onClick={() => onTabChange('rooms')}
                className={`neo-pill px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-transform hover:-translate-y-0.5 ${
                  isShooting
                    ? 'bg-[#FFF3BF] text-[#18181B] shadow-[2px_2px_0_#18181B]'
                    : room.live_status === 'maintenance'
                      ? 'bg-[#FFE4EC] text-[#18181B] shadow-[2px_2px_0_#18181B]'
                      : 'bg-[#D1FAE5] text-[#18181B] shadow-[2px_2px_0_#18181B]'
                }`}
              >
                {isShooting ? (
                  <>
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
                    <span>
                      {room.name} - Đang chụp ({countdown})
                    </span>
                  </>
                ) : room.live_status === 'maintenance' ? (
                  <>
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-600" />
                    <span>{room.name} - Bảo trì</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" strokeWidth={2.5} />
                    <span>{room.name} - Trống</span>
                  </>
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onTabChange('settings')}
            title={
              studio?.drive_connected
                ? `Google Drive đã kết nối: ${studio.drive_email || studio.drive_local_folder || 'Đang đồng bộ'}`
                : 'Google Drive chưa kết nối — nhấn để cài đặt tài khoản của bạn'
            }
            className={`hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
              studio?.drive_connected
                ? 'bg-[#DCFCE7] text-emerald-800 border border-emerald-400 hover:bg-[#BBF7D0]'
                : 'bg-zinc-100 text-zinc-600 border border-zinc-300 hover:bg-[#FFF3BF]'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>
              Google Drive: {studio?.drive_connected ? (studio.drive_email || 'Đã kết nối') : 'Chưa kết nối'}
            </span>
          </button>

          <div className="hidden sm:flex items-center gap-2 neo-pill bg-white px-2.5 py-1 shadow-[2px_2px_0_#18181B]">
            <div className="w-6 h-6 rounded-full border border-[#18181B] flex items-center justify-center text-[11px] font-black bg-[#FFE066]">
              {initials || 'CS'}
            </div>
            <span className="text-xs font-bold pr-1 whitespace-nowrap">
              Chủ studio: {displayName}
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenCounterQr}
            title="Tải mã QR quầy (/my) in đặt tại quầy lễ tân"
            className="neo-pill bg-[#E0F2FE] hover:bg-[#BAE6FD] px-3 py-1.5 text-xs font-black flex items-center gap-1.5 shadow-[2px_2px_0_#18181B] cursor-pointer whitespace-nowrap shrink-0"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Tải mã QR quầy (/my)</span>
          </button>

          <button
            type="button"
            onClick={onOpenPrintQueue}
            title="Hàng đợi in trung tâm"
            className="relative w-9 h-9 rounded-full bg-white border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center cursor-pointer hover:bg-[#FFE066] shrink-0"
          >
            <Bell className="w-4 h-4" />
            {pendingPrintCount > 0 && (
              <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-[#FF6B81] text-white border border-[#18181B] text-[10px] font-black flex items-center justify-center">
                {pendingPrintCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onLogout}
            title="Đăng xuất Chủ studio"
            className="neo-pill bg-[#FFE4EC] hover:bg-[#FF9AA2] px-3 py-1.5 text-xs font-black flex items-center gap-1 shadow-[2px_2px_0_#18181B] cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Đăng xuất</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="border-t-2 border-[#18181B] bg-white">
        <div className="w-full max-w-none px-4 lg:px-6 flex items-center gap-1.5 overflow-x-auto py-1.5">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`px-4 py-1.5 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-all ${
                  active
                    ? 'bg-[#FFE066] text-[#18181B] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B]'
                    : 'text-zinc-700 hover:bg-zinc-100 border-2 border-transparent'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
          <a
            href="/staff"
            target="_blank"
            rel="noreferrer"
            className="ml-auto px-3 py-1.5 rounded-lg bg-[#A7F3D0] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] text-xs font-black whitespace-nowrap no-underline text-[#18181B] hover:bg-[#FFE066] inline-flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Mở màn hình Nhân viên (/staff)</span>
          </a>
        </div>
      </div>
    </header>
  );
}
