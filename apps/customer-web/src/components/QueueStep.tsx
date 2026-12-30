import { ArrowRight, BellRing, Clock, Sparkles, Users } from 'lucide-react';
import type { CustomerOrderDetail } from '@selfbooth/shared';
import { formatPin } from '../lib/api';

interface QueueStepProps {
  detail: CustomerOrderDetail;
  onEnterBoothRemote: () => void;
}

export function QueueStep({ detail, onEnterBoothRemote }: QueueStepProps) {
  const { order, queue } = detail;
  const isTurn = queue.is_your_turn || order.status === 'shooting';

  return (
    <div className="p-4 space-y-4">
      {/* Turn Callout Banner */}
      {isTurn ? (
        <div className="neo-card bg-[#A7F3D0] p-5 text-center space-y-2 animate-pulse">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border-2 border-[#18181B] text-xs font-black">
            <BellRing className="w-4 h-4 text-emerald-700" />
            <span>ĐÃ TỚI LƯỢT CỦA BẠN!</span>
          </div>
          <h1 className="text-2xl font-black uppercase tracking-tight">
            Mời bạn vào {order.room_name ?? 'Phòng chụp'}!
          </h1>
          <p className="text-xs font-bold text-zinc-800">
            Nhập mã PIN 6 số bên dưới trên màn hình Kiosk hoặc mở điều khiển chụp từ xa ngay.
          </p>
        </div>
      ) : (
        <div className="neo-card bg-[#D8B4FE] p-4 text-center space-y-1">
          <div className="text-xs font-black uppercase">Hàng đợi thông minh · Realtime</div>
          <div className="text-lg font-black">Bạn đang ở hàng chờ {order.room_name ?? 'Studio'}</div>
          <div className="text-xs font-semibold text-zinc-800">
            Màn hình tự cập nhật — không cần tải lại trang!
          </div>
        </div>
      )}

      {/* Queue Number + 6-digit PIN Card */}
      <section className="neo-card bg-white p-5 text-center space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="neo-card-sm bg-[#FFF8E7] p-3">
            <div className="text-[11px] font-black uppercase text-zinc-500">Số thứ tự</div>
            <div className="text-3xl font-black mt-0.5">
              #{String(queue.queue_number).padStart(2, '0')}
            </div>
          </div>
          <div className="neo-card-sm bg-[#E0F2FE] p-3">
            <div className="text-[11px] font-black uppercase text-zinc-500">Phòng của bạn</div>
            <div className="text-xl font-black mt-1.5">{order.room_name ?? 'Tự chọn'}</div>
          </div>
        </div>

        {/* Big PIN Box */}
        <div className="rounded-2xl border-2 border-dashed border-[#18181B] bg-[#FFFDF9] py-4 px-3">
          <div className="text-[11px] font-black uppercase text-zinc-600">
            MÃ PIN 6 SỐ VÀO PHÒNG CHỤP
          </div>
          <div className="text-4xl font-black tracking-[0.14em] mt-1 flex items-center justify-center gap-2">
            <Sparkles className="w-6 h-6 text-amber-500" />
            <span>{formatPin(order.pin_code)}</span>
            <Sparkles className="w-6 h-6 text-amber-500" />
          </div>
          <div className="text-[11px] font-semibold text-zinc-500 mt-1">
            Mã đơn: {order.order_code} · Đã thanh toán ✓
          </div>
        </div>

        {/* Wait Metrics */}
        <div className="grid grid-cols-2 gap-3 text-left">
          <div className="neo-card-sm bg-[#FFE4EC] p-3">
            <div className="text-[11px] font-bold text-zinc-700 flex items-center gap-1">
              <Users className="w-3.5 h-3.5" /> Phía trước bạn
            </div>
            <div className="text-xl font-black mt-0.5">
              {isTurn ? '0 người' : `${queue.people_ahead} người`}
            </div>
          </div>
          <div className="neo-card-sm bg-[#FFF3BF] p-3">
            <div className="text-[11px] font-bold text-zinc-700 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" /> Dự kiến chờ
            </div>
            <div className="text-xl font-black mt-0.5">
              {isTurn ? 'Vào ngay!' : `~${queue.estimated_wait_minutes} phút`}
            </div>
          </div>
        </div>
      </section>

      <button
        type="button"
        onClick={onEnterBoothRemote}
        className="neo-btn w-full bg-[#FF9AA2] py-3.5 px-4 text-sm flex items-center justify-center gap-2"
      >
        <span>Mở Điều khiển Chụp từ xa &amp; Album</span>
        <ArrowRight className="w-4 h-4" />
      </button>
    </div>
  );
}
