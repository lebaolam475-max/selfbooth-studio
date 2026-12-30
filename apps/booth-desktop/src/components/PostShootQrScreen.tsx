import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, QrCode, Smartphone, Wifi } from 'lucide-react';
import type { Order, Room } from '@selfbooth/shared';

interface PostShootQrScreenProps {
  room: Room;
  order: Order;
  qrUrl: string;
  editToken: string;
  editTtlMinutes: number;
  photoCount: number;
  autoCloseSeconds?: number;
  onDoneReleaseRoom: () => void;
}

export function PostShootQrScreen({
  room,
  order,
  qrUrl,
  editToken,
  editTtlMinutes,
  photoCount,
  autoCloseSeconds = 90,
  onDoneReleaseRoom,
}: PostShootQrScreenProps) {
  const [secondsLeft, setSecondsLeft] = useState(autoCloseSeconds);

  useEffect(() => {
    setSecondsLeft(autoCloseSeconds);
  }, [autoCloseSeconds, order.id]);

  useEffect(() => {
    if (secondsLeft <= 0) {
      onDoneReleaseRoom();
      return;
    }
    const timer = setTimeout(() => {
      setSecondsLeft((s) => s - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft, onDoneReleaseRoom]);

  const qrImgSrc = `https://api.qrserver.com/v1/create-qr-code/?size=320x320&margin=12&data=${encodeURIComponent(
    qrUrl
  )}`;
  const shortCode = editToken.slice(-8).toUpperCase();

  return (
    <div className="h-screen w-screen bg-[#18181B]/90 flex items-center justify-center p-6">
      <div className="kiosk-card bg-[#FFFDF9] w-full max-w-3xl overflow-hidden shadow-[10px_10px_0_#FFE066]">
        {/* Header */}
        <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-7 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#FF5A79] text-white border-2 border-[#18181B] flex items-center justify-center">
              <QrCode className="w-6 h-6" />
            </div>
            <div>
              <div className="text-xs font-black uppercase tracking-wider text-zinc-700">
                {room.name} · ĐÃ CHỐT {photoCount} ẢNH · {order.order_code}
              </div>
              <h1 className="text-2xl font-black tracking-tight text-[#18181B]">
                QUÉT MÃ QR ĐỂ CHỈNH ẢNH &amp; GỬI IN
              </h1>
            </div>
          </div>

          <div className="px-4 py-2 rounded-2xl bg-white border-2 border-[#18181B] text-right shrink-0">
            <div className="text-[11px] font-black uppercase text-zinc-500">Khách hàng</div>
            <div className="text-sm font-black text-[#18181B]">{order.customer_name}</div>
          </div>
        </div>

        {/* Body: Large QR Left + Clear Big Instructions Right */}
        <div className="p-7 grid grid-cols-1 md:grid-cols-[310px_1fr] gap-7 items-center">
          {/* Large QR Box */}
          <div className="flex flex-col items-center gap-3">
            <div className="w-[290px] h-[290px] rounded-3xl bg-white border-4 border-[#18181B] shadow-[6px_6px_0_#18181B] p-3 flex items-center justify-center">
              <img
                src={qrImgSrc}
                alt="Mã QR chỉnh ảnh Selfbooth"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="w-full rounded-xl bg-zinc-100 border-2 border-[#18181B] px-3 py-2 text-center">
              <div className="text-[11px] font-black uppercase text-zinc-500">
                Mã phiên dự phòng
              </div>
              <div className="text-base font-black tracking-widest text-[#18181B]">{shortCode}</div>
              <div className="text-[11px] font-bold text-zinc-600 truncate mt-0.5" title={qrUrl}>
                {qrUrl}
              </div>
            </div>
          </div>

          {/* Big Instructions & Action */}
          <div className="space-y-5">
            <div className="rounded-2xl bg-[#FFF8E7] border-2 border-[#18181B] p-5 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#A5D8FF] border-2 border-[#18181B] flex items-center justify-center shrink-0 mt-0.5">
                  <Wifi className="w-5 h-5" />
                </div>
                <div className="text-lg font-black leading-snug text-[#18181B]">
                  1. Kết nối Wi-Fi Studio → 2. Quét mã QR bằng Camera điện thoại để tự chọn ảnh, chỉnh màu &amp; gửi in.
                </div>
              </div>

              <div className="flex items-center gap-2 text-sm font-bold text-emerald-800 bg-[#E6FBF0] border border-[#18181B] rounded-xl px-3.5 py-2.5">
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>
                  Link chỉnh ảnh trên điện thoại vẫn hoạt động đủ <strong>{editTtlMinutes} phút</strong> ngay cả khi bạn rời phòng!
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onDoneReleaseRoom}
              className="w-full rounded-2xl bg-[#A7F3D0] hover:bg-[#6EE7B7] active:scale-[0.99] transition-all border-2 border-[#18181B] shadow-[4px_4px_0_#18181B] py-4 px-6 cursor-pointer"
            >
              <div className="text-xl font-black text-[#18181B] flex items-center justify-center gap-2.5">
                <CheckCircle2 className="w-6 h-6" />
                <span>Đã quét xong • Trả phòng</span>
              </div>
              <div className="text-xs font-bold text-zinc-700 mt-1">
                Quay về màn hình nhập PIN để đón khách tiếp theo
              </div>
            </button>

            <div className="flex items-center justify-center gap-2 text-sm font-black text-rose-700">
              <Clock className="w-4 h-4" />
              <span>Tự quay lại màn hình nhập PIN sau {secondsLeft}s</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
