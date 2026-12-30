import { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Delete, ShieldAlert, Zap } from 'lucide-react';
import type { Room } from '@selfbooth/shared';

export interface OrderPinPreview {
  id: string;
  order_code: string;
  pin_code: string;
  customer_name: string;
  package_name_snapshot: string;
  package_mode_snapshot: 'time' | 'count';
  duration_minutes: number;
  max_shots: number;
  included_prints: number;
  people_count: number;
}

interface PinScreenProps {
  room: Room;
  preview: OrderPinPreview | null;
  error: string | null;
  busy: boolean;
  onVerifyPin: (pin: string) => void;
  onCancelPreview: () => void;
  onConfirmStartSession: (pin: string) => void;
  onOpenStaff: () => void;
}

export function PinScreen({
  room,
  preview,
  error,
  busy,
  onVerifyPin,
  onCancelPreview,
  onConfirmStartSession,
  onOpenStaff,
}: PinScreenProps) {
  const [pin, setPin] = useState('');

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (preview) {
        if (e.key === 'Enter' && !busy) {
          onConfirmStartSession(preview.pin_code);
        }
        return;
      }
      if (e.key >= '0' && e.key <= '9') {
        setPin((prev) => (prev.length < 6 ? prev + e.key : prev));
      } else if (e.key === 'Backspace') {
        setPin((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter' && pin.length === 6 && !busy) {
        onVerifyPin(pin);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pin, preview, busy, onVerifyPin, onConfirmStartSession]);

  function handleDigit(d: string) {
    if (pin.length < 6) setPin((p) => p + d);
  }

  const digits = Array.from({ length: 6 }, (_, i) => pin[i] ?? '');
  const cameraLabel =
    room.camera_status === 'connected'
      ? 'CANON EOS R50 Connected'
      : room.camera_status === 'fallback_webcam'
        ? 'WEBCAM / CAPTURE Ready'
        : 'CAMERA DISCONNECTED';

  return (
    <div className="h-screen w-screen bg-[#FFFDF9] flex flex-col items-center justify-center p-6 relative">
      <button
        type="button"
        onClick={onOpenStaff}
        className="absolute top-4 right-4 px-3.5 py-1.5 rounded-full bg-white border-2 border-[#18181B] text-xs font-black cursor-pointer hover:bg-[#FFE066]"
      >
        Nhân viên (ESC)
      </button>

      <div className="kiosk-card bg-white w-full max-w-md overflow-hidden">
        {/* Status Header Bar */}
        <div className="bg-[#FFF8E7] border-b-2 border-[#18181B] px-4 py-2.5 flex items-center justify-center gap-2 text-xs font-black uppercase tracking-wide">
          <span>{room.name} · THIẾT BỊ SẴN SÀNG · {cameraLabel}</span>
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              room.camera_status === 'disconnected' ? 'bg-rose-500' : 'bg-emerald-500'
            }`}
          />
        </div>

        {!preview ? (
          /* STEP 1: Enter 6-digit Shared PIN (Preview Verify — does NOT burn yet!) */
          <div className="p-7 text-center space-y-5">
            <div>
              <h1 className="text-2xl font-black tracking-tight">
                Chào mừng bạn đến với {room.name}
              </h1>
              <p className="text-sm font-semibold text-zinc-600 mt-1">
                Nhập mã đặt chỗ (PIN 6 số) trên hóa đơn — dùng được tại cả Phòng 1 &amp; Phòng 2
              </p>
            </div>

            <div className="grid grid-cols-6 gap-2.5">
              {digits.map((ch, idx) => (
                <div
                  key={idx}
                  className={`h-14 rounded-xl border-2 border-[#18181B] flex items-center justify-center text-3xl font-black ${
                    ch ? 'bg-[#FFF3BF] shadow-[2px_2px_0_#18181B]' : 'bg-white'
                  }`}
                >
                  {ch}
                </div>
              ))}
            </div>

            {error && (
              <div className="p-2.5 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
                {error}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3 max-w-[260px] mx-auto">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => handleDigit(n)}
                  className="kiosk-key bg-white hover:bg-[#FFF8E7] h-14 text-2xl"
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPin('')}
                className="kiosk-key bg-[#FFE4EC] h-14 text-xl"
              >
                C
              </button>
              <button
                type="button"
                onClick={() => handleDigit('0')}
                className="kiosk-key bg-white hover:bg-[#FFF8E7] h-14 text-2xl"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => setPin((p) => p.slice(0, -1))}
                className="kiosk-key bg-[#E0F2FE] h-14 flex items-center justify-center"
              >
                <Delete className="w-6 h-6" />
              </button>
            </div>

            <button
              type="button"
              disabled={pin.length !== 6 || busy}
              onClick={() => onVerifyPin(pin)}
              className="kiosk-key w-full bg-[#FFE066] text-[#18181B] py-4 px-4 text-base font-black disabled:opacity-50"
            >
              {busy ? 'ĐANG KIỂM TRA MÃ PIN...' : 'KIỂM TRA THÔNG TIN GÓI →'}
            </button>
          </div>
        ) : (
          /* STEP 2: Package Confirmation Preview — PIN is STILL UNUSED until clicking BẮT ĐẦU CHỤP */
          <div className="p-7 space-y-5">
            <div className="text-center space-y-1">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#A7F3D0] border-2 border-[#18181B] text-xs font-black">
                <CheckCircle2 className="w-4 h-4 text-emerald-800" />
                <span>MÃ PIN HỢP LỆ ({preview.pin_code})</span>
              </div>
              <h2 className="text-2xl font-black mt-2">Xác nhận bắt đầu tại {room.name}</h2>
            </div>

            <div className="rounded-2xl border-2 border-[#18181B] bg-[#FFF8E7] p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-zinc-600 font-semibold">Khách hàng:</span>
                <strong className="font-black">{preview.customer_name}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600 font-semibold">Mã đơn:</span>
                <strong className="font-black">{preview.order_code}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600 font-semibold">Gói chụp:</span>
                <strong className="font-black">{preview.package_name_snapshot}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600 font-semibold">Định mức:</span>
                <strong className="font-black">
                  {preview.package_mode_snapshot === 'time'
                    ? `${preview.duration_minutes} phút`
                    : `${preview.max_shots} tấm`}{' '}
                  · {preview.included_prints} tờ in · {preview.people_count} người
                </strong>
              </div>
            </div>

            <div className="rounded-xl bg-[#FFE4EC] border-2 border-[#18181B] p-3 flex items-start gap-2 text-xs font-bold text-[#18181B]">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
              <span>
                Mã PIN chưa bị hủy — bạn có thể bấm <strong>Quay lại</strong> để đổi sang phòng khác.
                Khi bấm <strong>BẮT ĐẦU CHỤP</strong>, mã sẽ tự hủy vĩnh viễn và mở phiên tại{' '}
                <strong>{room.name}</strong>!
              </span>
            </div>

            {error && (
              <div className="p-2.5 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
                {error}
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => onConfirmStartSession(preview.pin_code)}
                className="kiosk-key w-full bg-[#FF6B6B] text-white py-4 px-4 text-lg flex flex-col items-center justify-center disabled:opacity-50"
              >
                <span className="flex items-center gap-2 font-black tracking-wide">
                  <Zap className="w-5 h-5 fill-amber-300 text-amber-300" />
                  <span>{busy ? 'ĐANG KHỞI TẠO PHIÊN...' : 'BẮT ĐẦU CHỤP'}</span>
                </span>
                <span className="text-[11px] font-semibold opacity-95 mt-0.5">
                  Kích hoạt ngay đồng hồ {preview.duration_minutes} phút &amp; Canon EOS R50
                </span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPin('');
                  onCancelPreview();
                }}
                className="kiosk-key w-full bg-white py-3 text-sm flex items-center justify-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Quay lại / Đổi phòng (Không hủy mã)</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
