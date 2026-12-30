import { useState } from 'react';
import { Ban, CheckCircle2, Clock, Copy, QrCode, X } from 'lucide-react';
import type { Order, VietQrInfo } from '@selfbooth/shared';
import { formatCountdown, formatVnd } from '../lib/format';

interface StaffQrModalProps {
  order: Order | null;
  vietqr: VietQrInfo | null;
  nowMs: number;
  busy: boolean;
  onApprove: (orderId: string, paymentReference?: string) => Promise<void>;
  onCancel: (orderId: string) => Promise<void>;
  onClose: () => void;
}

export function StaffQrModal({
  order,
  vietqr,
  nowMs,
  busy,
  onApprove,
  onCancel,
  onClose,
}: StaffQrModalProps) {
  const [paymentRef, setPaymentRef] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [imgErr, setImgErr] = useState(false);

  if (!order || !vietqr) return null;

  const countdown = formatCountdown(order.qr_expires_at, nowMs);
  const expired = countdown.remainingSec === 0;
  const transferCode = order.transfer_code || vietqr.transfer_content;

  async function handleCopy(key: string, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="neo-card bg-[#FFFDF9] w-full max-w-lg overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#A5D8FF] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-black uppercase">
              MÃ VIETQR · {order.order_code}
            </h2>
            <p className="text-xs font-bold text-zinc-800">
              Khóa chưa cấp PIN — Chỉ duyệt sau khi thấy tiền về tài khoản
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          <div className="neo-card-sm bg-[#FFF3BF] px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-black">
            <span className="text-rose-700">CHỜ THANH TOÁN · CHƯA CẤP PIN</span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#18181B]">
              <Clock className="w-3.5 h-3.5" />
              {expired ? 'Đã hết hạn' : `Còn ${countdown.label}`}
            </span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <div className="w-60 h-60 rounded-2xl border-2 border-[#18181B] bg-white p-2 flex items-center justify-center shadow-[3px_3px_0_#18181B]">
              {!imgErr && vietqr.qr_image_url ? (
                <img
                  src={vietqr.qr_image_url}
                  alt={`VietQR ${transferCode}`}
                  onError={() => setImgErr(true)}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center p-3 space-y-1.5">
                  <QrCode className="w-12 h-12 mx-auto text-zinc-600" />
                  <div className="text-xs font-bold text-zinc-600">
                    Chuyển khoản đúng STK &amp; nội dung bên dưới
                  </div>
                </div>
              )}
            </div>
            <div className="text-xs font-bold text-zinc-600">
              Mời khách quét mã QR thanh toán
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="neo-card-sm bg-[#FFE066] p-3">
              <div className="text-[11px] font-black uppercase text-zinc-700">Số tiền chính xác</div>
              <div className="text-2xl font-black text-[#18181B]">
                {formatVnd(order.final_amount ?? order.total_amount)}
              </div>
            </div>
            <div className="neo-card-sm bg-[#E0F2FE] p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-black uppercase text-zinc-600">Nội dung CK</div>
                <div className="text-xl font-black tracking-wider truncate">{transferCode}</div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy('memo', transferCode)}
                className="neo-btn bg-white px-2.5 py-1.5 text-xs flex items-center gap-1 shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedKey === 'memo' ? 'Đã chép' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="neo-card-sm bg-white p-3 text-xs space-y-1 font-semibold">
            <div className="flex justify-between">
              <span className="text-zinc-500">Ngân hàng:</span>
              <strong className="font-black">{vietqr.bank_code}</strong>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-zinc-500">Số tài khoản:</span>
              <div className="flex items-center gap-1.5">
                <strong className="font-black text-sm">{vietqr.bank_account_no}</strong>
                <button
                  type="button"
                  onClick={() => handleCopy('stk', vietqr.bank_account_no)}
                  className="px-1.5 py-0.5 rounded bg-zinc-100 border border-[#18181B] text-[10px] font-black cursor-pointer"
                >
                  {copiedKey === 'stk' ? 'Đã chép' : 'Copy'}
                </button>
              </div>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Chủ tài khoản:</span>
              <strong className="font-black uppercase">{vietqr.bank_account_name}</strong>
            </div>
          </div>

          <div>
            <label className="block text-xs font-black uppercase mb-1">
              Ghi chú đối soát (tùy chọn)
            </label>
            <input
              type="text"
              value={paymentRef}
              onChange={(e) => setPaymentRef(e.target.value)}
              placeholder="VD: Đã nhận MB / Mã GD..."
              className="neo-input w-full px-3.5 py-2 text-sm font-semibold"
            />
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={busy || expired}
              onClick={() => onApprove(order.id, paymentRef.trim() || undefined)}
              className="neo-btn w-full bg-[#A7F3D0] py-4 text-base font-black flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-5 h-5" />
              <span>{busy ? 'ĐANG DUYỆT & CẤP PIN...' : 'DUYỆT ĐÃ NHẬN TIỀN & CẤP PIN'}</span>
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="neo-btn bg-white py-3 text-xs sm:text-sm font-black"
              >
                Để chờ duyệt sau
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onCancel(order.id)}
                className="neo-btn bg-[#FF9AA2] py-3 text-xs sm:text-sm font-black flex items-center justify-center gap-1.5"
              >
                <Ban className="w-4 h-4" />
                <span>Hủy QR</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
