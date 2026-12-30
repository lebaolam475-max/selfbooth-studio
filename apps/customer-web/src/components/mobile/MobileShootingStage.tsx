import { useEffect, useState } from 'react';
import { ArrowRight, Camera, Clock, Heart, Image as ImageIcon, Lock, Sparkles } from 'lucide-react';
import type { MobileSessionResponse } from '@selfbooth/shared';

interface MobileShootingStageProps {
  session: MobileSessionResponse;
  selectedPhotoIds: string[];
  onToggleSelectPhoto: (photoId: string) => void;
  onTriggerShutter: (simulateCapture: boolean) => Promise<void>;
  onFinishShooting: () => Promise<void>;
  finishing: boolean;
}

export function MobileShootingStage({
  session,
  selectedPhotoIds,
  onToggleSelectPhoto,
  onTriggerShutter,
  onFinishShooting,
  finishing,
}: MobileShootingStageProps) {
  const { order, photos } = session;
  const [shutterBusy, setShutterBusy] = useState(false);
  const [flash, setFlash] = useState(false);
  const [shutterError, setShutterError] = useState<string | null>(null);
  const [simulateMode, setSimulateMode] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const iv = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(iv);
  }, []);

  const remSec = order.ends_at
    ? Math.max(0, Math.floor((Date.parse(order.ends_at) - nowMs) / 1000))
    : 0;
  const remLabel = `${String(Math.floor(remSec / 60)).padStart(2, '0')}:${String(remSec % 60).padStart(2, '0')}`;

  async function handlePressShutter() {
    if (shutterBusy) return;
    setShutterBusy(true);
    setShutterError(null);

    try {
      setFlash(true);
      setTimeout(() => setFlash(false), 200);
      await onTriggerShutter(simulateMode);
    } catch (err) {
      setShutterError(err instanceof Error ? err.message : 'Không thể kích hoạt máy ảnh từ xa');
    } finally {
      setShutterBusy(false);
    }
  }

  return (
    <div className="p-4 space-y-4 pb-28">
      {flash && <div className="fixed inset-0 bg-white/80 z-50 pointer-events-none" />}

      {/* Room Status + Shutter Card */}
      <section className="neo-card bg-[#FFF3BF] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-[#18181B] text-[11px] font-black">
            <Lock className="w-3 h-3 text-emerald-700" />
            <span>{order.room_name ?? 'Phòng chụp'}</span>
          </span>
          <div className="flex items-center gap-2 text-xs font-black">
            {order.ends_at && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-[#18181B] text-rose-600">
                <Clock className="w-3 h-3" /> {remLabel}
              </span>
            )}
            <span className="px-2 py-0.5 rounded-full bg-white border border-[#18181B]">
              {photos.length}/{order.max_shots} tấm
            </span>
          </div>
        </div>

        {/* Giant Remote Shutter CTA */}
        <button
          type="button"
          onClick={handlePressShutter}
          disabled={shutterBusy || finishing}
          className="neo-btn w-full bg-[#FF5A79] text-white py-5 px-4 text-lg flex flex-col items-center justify-center gap-0.5 shadow-[4px_4px_0_#18181B]"
        >
          <span className="flex items-center gap-2">
            <Camera className="w-7 h-7" strokeWidth={2.5} />
            <span>BẤM CHỤP TỪ XA</span>
          </span>
          <span className="text-[11px] font-semibold text-white/90">
            Kích hoạt Canon EOS R50 tại {order.room_name ?? 'phòng chụp'}
          </span>
        </button>

        {/* Discreet test mode toggle for standalone phone testing without Kiosk */}
        <label className="flex items-center justify-between gap-2 bg-white/75 rounded-xl border border-[#18181B]/40 px-3 py-1.5 text-[11px] font-bold text-zinc-700 cursor-pointer">
          <span>Chế độ chụp thử (không cần mở màn hình Kiosk)</span>
          <input
            type="checkbox"
            checked={simulateMode}
            onChange={(e) => setSimulateMode(e.target.checked)}
            className="w-4 h-4 accent-[#18181B]"
          />
        </label>

        {shutterError && (
          <div className="p-2.5 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
            {shutterError}
          </div>
        )}
      </section>

      {/* Realtime 1280px Preview Grid */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-black text-sm uppercase flex items-center gap-1.5">
            <ImageIcon className="w-4 h-4" />
            <span>Ảnh chụp realtime ({photos.length})</span>
          </h2>
          <span className="text-[11px] font-bold text-zinc-600">
            Preview tối đa 1280px · Chạm tim để chọn trước
          </span>
        </div>

        {photos.length === 0 ? (
          <div className="neo-card bg-white p-8 text-center space-y-2">
            <Camera className="w-10 h-10 mx-auto text-zinc-300" />
            <div className="text-sm font-black text-zinc-600">Chưa có ảnh nào</div>
            <p className="text-xs text-zinc-500 font-medium">
              Bấm nút <strong>BẤM CHỤP TỪ XA</strong> ở trên hoặc chụp trên Kiosk — ảnh preview sẽ hiện ngay tại đây!
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {photos.map((photo, idx) => {
              const selected = selectedPhotoIds.includes(photo.id);
              return (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => onToggleSelectPhoto(photo.id)}
                  className={`neo-card-sm bg-white overflow-hidden text-left cursor-pointer transition-transform active:scale-[0.98] ${
                    selected ? 'ring-2 ring-[#FF5A79]' : ''
                  }`}
                >
                  <div className="relative aspect-[4/5] bg-zinc-100">
                    <img
                      src={photo.thumb_url || photo.file_url}
                      alt={`Ảnh #${photos.length - idx}`}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[#18181B]/80 text-white text-[10px] font-black">
                      #{String(photos.length - idx).padStart(2, '0')}
                    </span>
                    <span
                      className={`absolute top-2 right-2 w-7 h-7 rounded-full border-2 border-[#18181B] flex items-center justify-center ${
                        selected ? 'bg-[#FF5A79] text-white' : 'bg-white/90 text-[#18181B]'
                      }`}
                    >
                      <Heart className={`w-3.5 h-3.5 ${selected ? 'fill-current' : ''}`} />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Sticky Bottom CTA: Finish Shooting & Switch to 3-Step Mobile Editor */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#FFFDF9] border-t-2 border-[#18181B] px-4 py-3 z-30 space-y-1.5">
        <button
          type="button"
          disabled={finishing || photos.length === 0}
          onClick={onFinishShooting}
          className="neo-btn w-full bg-[#FFE066] py-3.5 px-4 text-sm flex items-center justify-center gap-2"
        >
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>
            {finishing
              ? 'Đang trả phòng & mở trình chỉnh ảnh...'
              : 'Xong chụp — Chuyển sang chỉnh ảnh & chọn khung'}
          </span>
          <ArrowRight className="w-4 h-4 shrink-0" />
        </button>
        <p className="text-[10px] text-center font-semibold text-zinc-500">
          Kiosk trả phòng ngay cho khách sau · Điện thoại vẫn chỉnh ảnh thoải mái (90 phút)
        </p>
      </div>
    </div>
  );
}
