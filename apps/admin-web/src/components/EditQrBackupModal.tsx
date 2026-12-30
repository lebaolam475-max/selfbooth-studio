import { Copy, ExternalLink, QrCode, Smartphone, X } from 'lucide-react';
import type { Order } from '@selfbooth/shared';

interface EditQrBackupModalProps {
  order: Order | null;
  publicBaseUrl?: string;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export function EditQrBackupModal({
  order,
  publicBaseUrl,
  onClose,
  onNotify,
}: EditQrBackupModalProps) {
  if (!order) return null;

  const base = (publicBaseUrl || window.location.origin).replace(/\/+$/, '');
  const token = order.edit_token || order.session_token;
  const editUrl = `${base}/m/s/${token}`;
  const shortCode = token.slice(-8).toUpperCase();
  const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=280x280&margin=10&data=${encodeURIComponent(
    editUrl
  )}`;

  const expiryRaw = order.edit_token_expires_at || order.mobile_session_expires_at;
  const minsLeft = expiryRaw
    ? Math.max(0, Math.ceil((Date.parse(expiryRaw) - Date.now()) / 60000))
    : null;

  function handleCopy() {
    navigator.clipboard?.writeText(editUrl);
    onNotify?.(`Đã sao chép link chỉnh ảnh của đơn ${order?.order_code}`);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="neo-card bg-[#FFFDF9] w-full max-w-md overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#F5D0FE] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-[#18181B]" />
            <div>
              <div className="text-xs font-black uppercase tracking-wide text-zinc-700">
                QR CHỈNH ẢNH DỰ PHÒNG TẠI QUẦY
              </div>
              <div className="text-base font-black text-[#18181B]">
                {order.order_code} · {order.customer_name}
              </div>
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 text-center space-y-4">
          <p className="text-xs font-bold text-zinc-700 leading-relaxed">
            Mời khách kết nối <strong>Wi-Fi Studio</strong> và quét mã QR bên dưới bằng Camera điện thoại để tự chọn ảnh, chỉnh màu &amp; gửi in.
          </p>

          <div className="mx-auto w-[250px] h-[250px] rounded-2xl bg-white border-4 border-[#18181B] shadow-[5px_5px_0_#18181B] p-2.5 flex items-center justify-center">
            <img
              src={qrImgUrl}
              alt={`QR chỉnh ảnh ${order.order_code}`}
              className="w-full h-full object-contain"
            />
          </div>

          <div className="rounded-xl bg-[#FFF8E7] border-2 border-[#18181B] px-3.5 py-2.5 space-y-1">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-zinc-600">Mã phiên dự phòng:</span>
              <span className="font-black tracking-widest">{shortCode}</span>
            </div>
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-zinc-600">Số ảnh đã chốt:</span>
              <span className="font-black">{order.shots_taken} ảnh</span>
            </div>
            {minsLeft !== null && (
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-zinc-600">Thời hạn còn lại:</span>
                <span className="font-black text-emerald-700 inline-flex items-center gap-1">
                  <Smartphone className="w-3.5 h-3.5" /> {minsLeft} phút
                </span>
              </div>
            )}
            <div className="text-[11px] font-bold text-zinc-500 break-all pt-1 border-t border-dashed border-zinc-300">
              {editUrl}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="neo-btn flex-1 bg-[#FFE066] py-2.5 text-xs flex items-center justify-center gap-1.5"
            >
              <Copy className="w-4 h-4" />
              <span>Sao chép link</span>
            </button>
            <a
              href={editUrl}
              target="_blank"
              rel="noreferrer"
              className="neo-btn bg-[#A5D8FF] px-4 py-2.5 text-xs flex items-center justify-center gap-1.5 no-underline text-[#18181B]"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Mở thử</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
