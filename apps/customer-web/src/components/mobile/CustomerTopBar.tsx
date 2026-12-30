import { useState } from 'react';
import {
  Camera,
  ChevronDown,
  Clock,
  LogOut,
  PlusCircle,
  User,
  X,
} from 'lucide-react';
import type { CustomerOrderSummary, CustomerProfile } from '@selfbooth/shared';
import { formatPin, formatVnd } from '../../lib/api';

interface CustomerTopBarProps {
  brandShort: string;
  customer: CustomerProfile;
  orders: CustomerOrderSummary[];
  currentOrderId?: string;
  onSelectOrder: (sessionToken: string) => void;
  onGoHome: (openBooking?: boolean) => void;
  onLogout: () => void;
}

function getOrderStatusLabel(order: CustomerOrderSummary): { text: string; bg: string } {
  if (order.payment_status === 'PENDING_PAYMENT') {
    return { text: 'Chờ thanh toán', bg: 'bg-[#FFE066]' };
  }
  switch (order.status) {
    case 'waiting':
      return { text: 'Chờ chụp', bg: 'bg-[#D8B4FE]' };
    case 'shooting':
      return { text: 'Đang chụp', bg: 'bg-[#A7F3D0]' };
    case 'editing':
      return { text: 'Album & Khung', bg: 'bg-[#FFE4EC]' };
    case 'waiting_print':
      return { text: 'Chờ in', bg: 'bg-[#E0F2FE]' };
    case 'printed':
      return { text: 'Đã in', bg: 'bg-[#A7F3D0]' };
    default:
      return { text: order.status, bg: 'bg-zinc-100' };
  }
}

export function CustomerTopBar({
  brandShort,
  customer,
  orders,
  currentOrderId,
  onSelectOrder,
  onGoHome,
  onLogout,
}: CustomerTopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <>
      <div className="sticky top-0 z-40 bg-[#FFFDF9]/95 backdrop-blur-md border-b-2 border-[#18181B] px-3.5 py-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onGoHome(false)}
          className="flex items-center gap-1.5 min-w-0 cursor-pointer"
        >
          <div className="w-7 h-7 rounded-lg bg-[#FFE066] border-2 border-[#18181B] flex items-center justify-center shrink-0">
            <Camera className="w-3.5 h-3.5 text-[#18181B]" strokeWidth={2.5} />
          </div>
          <span className="font-black text-xs tracking-tight text-[#18181B] truncate">
            {brandShort}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className="neo-btn bg-[#FFE066] px-2.5 py-1 text-[11px] text-[#18181B] flex items-center gap-1.5 shrink-0"
          aria-expanded={menuOpen}
        >
          <span aria-hidden="true">👤</span>
          <span className="font-black tracking-tight">{customer.formatted_phone}</span>
          {orders.length > 1 && (
            <span className="px-1.5 py-0.2 rounded-full bg-[#18181B] text-[#FFE066] text-[10px] font-black">
              {orders.length}
            </span>
          )}
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Quick horizontal order switcher when this phone has multiple active orders within 5 days */}
      {orders.length > 1 && (
        <div className="bg-[#FFF8E7] border-b-2 border-[#18181B] px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto">
          <span className="text-[10px] font-black uppercase text-zinc-600 shrink-0 mr-1">
            Đơn của bạn ({orders.length}):
          </span>
          {orders.map((ord) => {
            const active = ord.id === currentOrderId;
            return (
              <button
                key={ord.id}
                type="button"
                onClick={() => onSelectOrder(ord.session_token)}
                className={`px-2.5 py-1 rounded-lg border-2 border-[#18181B] text-[11px] font-black shrink-0 cursor-pointer transition-all ${
                  active
                    ? 'bg-[#18181B] text-[#FFE066]'
                    : 'bg-white text-[#18181B] hover:bg-[#FFE4EC]'
                }`}
              >
                {ord.order_code}
                {ord.photos_count > 0 ? ` · ${ord.photos_count} ảnh` : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Account & Order Switcher Drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-start justify-center p-3 pt-14">
          <div className="neo-card bg-[#FFFDF9] w-full max-w-[440px] max-h-[80dvh] flex flex-col overflow-hidden">
            <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-white border-2 border-[#18181B] flex items-center justify-center">
                  <User className="w-4 h-4 text-[#18181B]" />
                </div>
                <div>
                  <div className="text-xs font-black text-[#18181B]">
                    👤 {customer.formatted_phone}
                  </div>
                  <div className="text-[10px] font-bold text-zinc-700">
                    Phiên đăng nhập lưu 5 ngày trên thiết bị
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="neo-btn bg-white p-1.5"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 space-y-2.5 overflow-y-auto">
              <div className="text-[11px] font-black uppercase text-zinc-500">
                Đơn hàng còn hạn lưu trữ 5 ngày ({orders.length})
              </div>

              {orders.length === 0 ? (
                <div className="neo-card-sm bg-white p-3 text-xs font-semibold text-zinc-500 text-center">
                  Chưa có đơn hàng nào còn hạn với SĐT này.
                </div>
              ) : (
                <div className="space-y-2">
                  {orders.map((ord) => {
                    const st = getOrderStatusLabel(ord);
                    const active = ord.id === currentOrderId;
                    return (
                      <button
                        key={ord.id}
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onSelectOrder(ord.session_token);
                        }}
                        className={`w-full text-left neo-card-sm p-3 cursor-pointer transition-colors ${
                          active ? 'bg-[#FFF3BF]' : 'bg-white hover:bg-[#FFF8E7]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-black text-xs text-[#18181B]">
                            {ord.order_code} · {ord.package_name_snapshot}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full border border-[#18181B] text-[10px] font-black ${st.bg}`}
                          >
                            {st.text}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-zinc-600">
                          {ord.pin_code && <span>PIN: {formatPin(ord.pin_code)}</span>}
                          <span>{formatVnd(ord.final_amount)}</span>
                          <span>{ord.photos_count} ảnh</span>
                          <span className="inline-flex items-center gap-0.5 text-emerald-700 font-bold">
                            <Clock className="w-3 h-3" /> Còn {ord.days_remaining} ngày ({ord.expires_date_ddmm})
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="pt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onGoHome(true);
                  }}
                  className="neo-btn bg-[#A7F3D0] py-2.5 px-3 text-xs flex items-center justify-center gap-1.5"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>Đặt gói mới</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onLogout();
                  }}
                  className="neo-btn bg-white py-2.5 px-3 text-xs flex items-center justify-center gap-1.5 text-rose-700"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Đổi SĐT</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
