import { useState } from 'react';
import { Printer, Sparkles, X } from 'lucide-react';
import type { Order } from '@selfbooth/shared';
import { formatPin, formatVnd } from '../lib/format';
import { staffApi } from './staffApi';

interface StaffReceiptModalProps {
  order: Order | null;
  studio: {
    name: string;
    brand_short: string;
    address: string;
    phone: string;
  } | null;
  publicBaseUrl?: string;
  onNotify?: (msg: string) => void;
  onClose: () => void;
}

export function StaffReceiptModal({
  order,
  studio,
  publicBaseUrl,
  onNotify,
  onClose,
}: StaffReceiptModalProps) {
  const [printing, setPrinting] = useState(false);
  if (!order) return null;

  const base = (publicBaseUrl || window.location.origin).replace(/\/+$/, '');
  const sessionUrl = `${base}/m/s/${encodeURIComponent(order.session_token)}`;
  const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(
    sessionUrl
  )}`;

  async function handlePrintReceipt() {
    if (!order) return;
    setPrinting(true);
    try {
      const res = await staffApi.printReceipt(order.id);
      if (res.mode === 'spooler') {
        onNotify?.(res.message || 'Đã in phiếu PIN trực tiếp ra máy in hóa đơn!');
      } else {
        window.print();
      }
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? `${err.message} — mở hộp thoại in trình duyệt.`
          : 'Lỗi máy in — mở hộp thoại in trình duyệt.'
      );
      window.print();
    } finally {
      setPrinting(false);
    }
  }

  const dateStr = new Date(order.created_at).toLocaleDateString('vi-VN');

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div className="w-full max-w-sm space-y-3 my-auto" onClick={(e) => e.stopPropagation()}>
        <div
          id="thermal-receipt-print-area"
          className="receipt-paper rounded-2xl p-6 text-center space-y-4"
        >
          <div className="space-y-1 border-b-2 border-dashed border-zinc-300 pb-3">
            <div className="font-black text-base tracking-tight uppercase">
              ⚡ {studio?.name ?? 'SELFBOOTH STUDIO'} ⚡
            </div>
            <div className="text-xs font-medium text-zinc-600">
              {studio?.address || ''} {studio?.phone ? `· Hotline: ${studio.phone}` : ''}
            </div>
          </div>

          <div>
            <div className="font-black text-sm uppercase tracking-wide">
              HÓA ĐƠN &amp; MÃ PIN VÀO PHÒNG
            </div>
            <div className="text-xs text-zinc-700 mt-2 space-y-1 text-left bg-[#FFFDF9] p-3 rounded-xl border border-zinc-200">
              <div className="flex justify-between">
                <span>Mã đơn:</span>
                <strong>
                  {order.order_code} · {dateStr}
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Khách hàng:</span>
                <strong>{order.customer_name}</strong>
              </div>
              <div className="flex justify-between">
                <span>Gói chụp:</span>
                <strong>
                  {order.package_name_snapshot} ({order.duration_minutes} phút)
                </strong>
              </div>
              <div className="flex justify-between border-t border-dashed border-zinc-300 pt-1 mt-1">
                <span>Đã thanh toán:</span>
                <strong className="text-sm">
                  {formatVnd(order.final_amount ?? order.total_amount)} (
                  {order.payment_method === 'VIETQR' ? 'VietQR' : 'Tiền mặt'})
                </strong>
              </div>
            </div>
          </div>

          <div className="rounded-xl border-2 border-dashed border-[#18181B] bg-[#FFF8E7] py-4 px-3">
            <div className="text-xs font-black uppercase tracking-wider text-zinc-700">
              MÃ PIN VÀO PHÒNG CHỤP:
            </div>
            <div className="mt-1.5 text-4xl font-black tracking-[0.14em] text-[#18181B] flex items-center justify-center gap-2">
              <Sparkles className="w-6 h-6 text-amber-500" />
              <span>{formatPin(order.pin_code)}</span>
              <Sparkles className="w-6 h-6 text-amber-500" />
            </div>
            <div className="mt-2 px-2.5 py-1 rounded-lg bg-[#FFE066] border border-[#18181B] text-[11px] font-black text-[#18181B]">
              Dùng chung Phòng 1 &amp; Phòng 2 — Hiệu lực 1 lần duy nhất
            </div>
          </div>

          {/* Order Customer QR (/m/s/:sessionToken) — shown on screen & printed on 80mm thermal receipt */}
          <div className="rounded-xl border-2 border-[#18181B] bg-white p-3 space-y-2">
            <div className="mx-auto w-36 h-36 rounded-lg border border-zinc-300 bg-white p-1 flex items-center justify-center">
              <img
                src={qrImgUrl}
                alt={`QR đơn ${order.order_code}`}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="text-[11px] font-black text-[#18181B] leading-snug">
              Quét QR nhập SĐT để xem lượt chờ &amp; nhận ảnh (lưu 5 ngày)
            </div>
            <div className="text-[10px] font-semibold text-zinc-500 break-all">
              {sessionUrl}
            </div>
          </div>

          <div className="text-xs text-zinc-700 space-y-1.5">
            <div className="font-black text-[#18181B]">
              👉 MỜI BẠN VÀO PHÒNG TRỐNG (PHÒNG 1 HOẶC PHÒNG 2)
            </div>
            <p className="leading-relaxed">
              Nhập mã PIN <strong>{order.pin_code ?? '---'}</strong> trên màn hình Kiosk để bắt đầu chụp!
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={printing}
            onClick={handlePrintReceipt}
            className="neo-btn flex-1 bg-[#FFE066] py-3.5 text-sm font-black flex items-center justify-center gap-2"
          >
            <Printer className="w-5 h-5" />
            <span>{printing ? 'Đang gửi lệnh in...' : 'In hóa đơn nhiệt (80mm)'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="neo-btn bg-white px-5 py-3.5 text-sm font-black flex items-center justify-center gap-1"
          >
            <X className="w-4 h-4" />
            <span>Đóng</span>
          </button>
        </div>
      </div>
    </div>
  );
}
