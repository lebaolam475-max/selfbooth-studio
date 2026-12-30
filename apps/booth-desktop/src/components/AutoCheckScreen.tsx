import { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, RefreshCw, ArrowRight } from 'lucide-react';

export interface StartupCheckItem {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
}

interface AutoCheckScreenProps {
  roomName: string;
  checks: StartupCheckItem[];
  allOk: boolean;
  onEnterKiosk: () => void;
  onReconnectCamera: () => void;
}

export function AutoCheckScreen({
  roomName,
  checks,
  allOk,
  onEnterKiosk,
  onReconnectCamera,
}: AutoCheckScreenProps) {
  const [countdown, setCountdown] = useState(5);

  useEffect(() => {
    if (!allOk) return;
    if (countdown <= 0) {
      onEnterKiosk();
      return;
    }
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [allOk, countdown, onEnterKiosk]);

  return (
    <div className="h-screen w-screen bg-[#FFFDF9] flex items-center justify-center p-6">
      <div className="kiosk-card bg-white w-full max-w-xl p-7 space-y-6">
        <div className="text-center space-y-1">
          <div className="inline-block px-3 py-1 rounded-full bg-[#FFE066] border-2 border-[#18181B] text-xs font-black uppercase">
            AUTO-CHECK KHỞI ĐỘNG KIOSK · {roomName.toUpperCase()}
          </div>
          <h1 className="text-2xl font-black mt-2">Kiểm tra thiết bị trước khi vào phiên</h1>
        </div>

        <div className="space-y-3">
          {checks.map((c) => (
            <div
              key={c.key}
              className={`rounded-xl border-2 border-[#18181B] p-3.5 flex items-center justify-between gap-3 ${
                c.ok ? 'bg-[#E6FBF0]' : 'bg-[#FFF3BF]'
              }`}
            >
              <div>
                <div className="font-black text-sm">{c.label}</div>
                <div className="text-xs font-semibold text-zinc-700">{c.detail}</div>
              </div>
              {c.ok ? (
                <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0" />
              ) : (
                <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />
              )}
            </div>
          ))}
        </div>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={onReconnectCamera}
            className="kiosk-key bg-[#A5D8FF] px-4 py-3 text-sm flex items-center gap-2"
          >
            <RefreshCw className="w-4 h-4" /> Quét lại máy ảnh Canon
          </button>
          <button
            type="button"
            onClick={onEnterKiosk}
            className="kiosk-key flex-1 bg-[#FF6B81] text-white py-3 px-5 text-sm flex items-center justify-center gap-2"
          >
            <span>
              {allOk ? `Vào màn hình Kiosk ngay (${countdown}s)` : 'Vào Kiosk (Chế độ dự phòng)'}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
