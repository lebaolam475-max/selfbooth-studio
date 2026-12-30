import { useState } from 'react';
import { Copy, Download, ExternalLink, Globe, Loader2, QrCode, Wifi, X } from 'lucide-react';
import type { ServerNetworkInfo, Studio } from '@selfbooth/shared';

interface CounterQrModalProps {
  open: boolean;
  studio: Studio | null;
  network: ServerNetworkInfo | null;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export function CounterQrModal({
  open,
  studio,
  network,
  onClose,
  onNotify,
}: CounterQrModalProps) {
  const [downloading, setDownloading] = useState(false);

  if (!open) return null;

  const base = (network?.public_base_url || window.location.origin).replace(/\/+$/, '');
  const portalUrl = `${base}/my`;
  const qrPreviewUrl = `https://api.qrserver.com/v1/create-qr-code/?size=320x320&margin=12&data=${encodeURIComponent(
    portalUrl
  )}`;
  const qrHighResUrl = `https://api.qrserver.com/v1/create-qr-code/?size=640x640&margin=16&format=png&data=${encodeURIComponent(
    portalUrl
  )}`;

  const sourceLabel =
    network?.public_base_url_source === 'env'
      ? 'Tên miền PUBLIC_BASE_URL'
      : network?.public_base_url_source === 'lan_auto'
        ? `IP LAN nội bộ (${network.lan_ip || 'LAN'})`
        : 'Địa chỉ hiện tại';

  const brandName = (studio?.name || studio?.brand_short || 'SELFBOOTH STUDIO').toUpperCase();

  function handleCopy() {
    navigator.clipboard?.writeText(portalUrl);
    onNotify?.(`Đã sao chép link khách hàng: ${portalUrl}`);
  }

  async function handleDownloadPng() {
    setDownloading(true);
    try {
      const res = await fetch(qrHighResUrl, { mode: 'cors' });
      if (!res.ok) throw new Error('Không tải được ảnh QR.');
      const qrBlob = await res.blob();
      const qrObjUrl = URL.createObjectURL(qrBlob);

      try {
        const qrImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('Không đọc được ảnh QR.'));
          img.src = qrObjUrl;
        });

        // Render print-ready Neo-brutalism counter standee PNG (800 x 1060)
        const canvas = document.createElement('canvas');
        canvas.width = 800;
        canvas.height = 1060;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Trình duyệt không hỗ trợ xuất ảnh.');

        // Background cream
        ctx.fillStyle = '#FFFDF9';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Outer border
        ctx.lineWidth = 10;
        ctx.strokeStyle = '#18181B';
        ctx.strokeRect(20, 20, canvas.width - 40, canvas.height - 40);

        // Top yellow banner
        ctx.fillStyle = '#FFE066';
        ctx.fillRect(25, 25, canvas.width - 50, 155);
        ctx.beginPath();
        ctx.moveTo(25, 180);
        ctx.lineTo(canvas.width - 25, 180);
        ctx.lineWidth = 6;
        ctx.stroke();

        // Studio Title
        ctx.fillStyle = '#18181B';
        ctx.textAlign = 'center';
        ctx.font = '900 34px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText(brandName.slice(0, 32), canvas.width / 2, 92);

        ctx.font = '700 22px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText('ĐẶT GÓI • XEM LƯỢT CHỜ • NHẬN ẢNH LƯU 5 NGÀY', canvas.width / 2, 142);

        // QR Frame Box with hard shadow
        const qrBoxSize = 540;
        const qrBoxX = (canvas.width - qrBoxSize) / 2;
        const qrBoxY = 230;
        ctx.fillStyle = '#18181B';
        ctx.fillRect(qrBoxX + 12, qrBoxY + 12, qrBoxSize, qrBoxSize);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize);
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#18181B';
        ctx.strokeRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize);

        ctx.drawImage(qrImg, qrBoxX + 24, qrBoxY + 24, qrBoxSize - 48, qrBoxSize - 48);

        // Bottom caption pill
        ctx.fillStyle = '#A7F3D0';
        ctx.fillRect(70, 825, canvas.width - 140, 96);
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#18181B';
        ctx.strokeRect(70, 825, canvas.width - 140, 96);

        ctx.fillStyle = '#18181B';
        ctx.font = '900 26px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText('QUÉT QR BẰNG CAMERA ĐIỆN THOẠI', canvas.width / 2, 868);
        ctx.font = '700 20px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText('Nhập SĐT để đặt gói, theo dõi lượt chờ & tải ảnh gốc', canvas.width / 2, 902);

        // URL footer
        ctx.fillStyle = '#52525B';
        ctx.font = '700 20px monospace';
        ctx.fillText(portalUrl, canvas.width / 2, 982);

        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `Selfbooth_QR_Quay_MY.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        onNotify?.('Đã tải ảnh PNG mã QR quầy (/my) sẵn sàng để in!');
      } finally {
        URL.revokeObjectURL(qrObjUrl);
      }
    } catch {
      // Clean fallback: open high-res QR PNG directly
      window.open(qrHighResUrl, '_blank', 'noopener,noreferrer');
      onNotify?.('Đã mở ảnh QR PNG trong tab mới để bạn lưu về máy.');
    } finally {
      setDownloading(false);
    }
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
        <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-[#18181B]" />
            <div>
              <div className="text-[11px] font-black uppercase tracking-wide text-zinc-700">
                MÃ QR QUẦY KHÁCH HÀNG (/MY)
              </div>
              <div className="text-base font-black text-[#18181B]">
                In đặt tại quầy lễ tân / dán tường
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
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E0F2FE] border-2 border-[#18181B] text-[11px] font-black text-[#18181B]">
            {network?.public_base_url_source === 'env' ? (
              <Globe className="w-3.5 h-3.5 text-sky-700" />
            ) : (
              <Wifi className="w-3.5 h-3.5 text-emerald-700" />
            )}
            <span>Nguồn link: {sourceLabel}</span>
          </div>

          <div className="mx-auto w-[248px] h-[248px] rounded-2xl bg-white border-4 border-[#18181B] shadow-[5px_5px_0_#18181B] p-3 flex items-center justify-center">
            <img
              src={qrPreviewUrl}
              alt="Mã QR quầy khách hàng /my"
              className="w-full h-full object-contain"
            />
          </div>

          <div className="rounded-xl bg-[#FFF8E7] border-2 border-[#18181B] px-3.5 py-2.5 space-y-1 text-left">
            <div className="text-[11px] font-black text-[#18181B]">
              Khách quét mã này để:
            </div>
            <ul className="text-[11px] font-semibold text-zinc-700 list-disc pl-4 space-y-0.5">
              <li>Đăng nhập SĐT xem lại đơn &amp; Album ảnh lưu 5 ngày</li>
              <li>Tự chọn gói chụp, thanh toán VietQR hoặc tiền mặt tại quầy</li>
            </ul>
            <div className="text-[11px] font-mono font-bold text-zinc-600 break-all pt-1.5 border-t border-dashed border-zinc-300">
              {portalUrl}
            </div>
          </div>

          <button
            type="button"
            disabled={downloading}
            onClick={handleDownloadPng}
            className="neo-btn w-full bg-[#A7F3D0] py-3 text-sm font-black flex items-center justify-center gap-2"
          >
            {downloading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>{downloading ? 'Đang tạo ảnh PNG...' : 'Tải ảnh PNG (In đặt tại quầy)'}</span>
          </button>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="neo-btn flex-1 bg-white py-2 text-xs flex items-center justify-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Sao chép link</span>
            </button>
            <a
              href={portalUrl}
              target="_blank"
              rel="noreferrer"
              className="neo-btn bg-[#FFE066] px-4 py-2 text-xs flex items-center justify-center gap-1.5 no-underline text-[#18181B]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Mở thử /my</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
