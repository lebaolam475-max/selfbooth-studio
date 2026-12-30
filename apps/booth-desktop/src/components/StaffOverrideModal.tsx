import { useEffect, useState } from 'react';
import { Download, Lock, RefreshCw, RotateCcw, Server, SkipForward, StopCircle, X } from 'lucide-react';
import type { Order, Photo } from '@selfbooth/shared';
import { resolveServerUrl } from '../lib/config';

interface CameraLogItem {
  id: string;
  level: string;
  message: string;
  created_at: string;
}

interface RecoverableSession {
  id: string;
  order_code: string;
  customer_name: string;
  package_name_snapshot: string;
  room_name: string | null;
  ends_at: string | null;
  shots_taken: number;
  max_shots: number;
}

interface StaffOverrideModalProps {
  open: boolean;
  roomId: string;
  roomName: string;
  serverUrl: string;
  hasActiveSession: boolean;
  onClose: () => void;
  onOpenNetworkSetup: () => void;
  onSwitchRoom: (targetRoomId: string) => void;
  onSkipToEdit: () => void;
  onEndSessionEarly: () => void;
  onReconnectLocalCamera: () => Promise<void>;
  onSessionRecovered: (order: Order, photos: Photo[]) => void;
}

export function StaffOverrideModal({
  open,
  roomId,
  roomName,
  serverUrl,
  hasActiveSession,
  onClose,
  onOpenNetworkSetup,
  onSwitchRoom,
  onSkipToEdit,
  onEndSessionEarly,
  onReconnectLocalCamera,
  onSessionRecovered,
}: StaffOverrideModalProps) {
  const [unlocked, setUnlocked] = useState(false);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [logs, setLogs] = useState<CameraLogItem[]>([]);
  const [recoverable, setRecoverable] = useState<RecoverableSession[]>([]);
  const [recoveryTokenInput, setRecoveryTokenInput] = useState('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => {
    if (!open) {
      setUnlocked(false);
      setPin('');
      setPinError(null);
      setRecoveryError(null);
    }
  }, [open]);

  async function loadStaffData(activePin = pin) {
    const headers: Record<string, string> = activePin ? { 'X-Kiosk-Staff-Pin': activePin } : {};
    const [logRes, recRes] = await Promise.all([
      fetch(resolveServerUrl(serverUrl, `/api/booth/${roomId}/camera-logs`), { headers }).then((r) =>
        r.json()
      ),
      fetch(resolveServerUrl(serverUrl, '/api/kiosk/recoverable-sessions'), { headers }).then((r) =>
        r.json()
      ),
    ]);
    setLogs(logRes.logs ?? []);
    setRecoverable(recRes.sessions ?? []);
  }

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setPinError(null);
    const res = await fetch(resolveServerUrl(serverUrl, '/api/booth/verify-staff-pin'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    if (!res.ok) {
      setPinError('Mã PIN nhân viên không đúng (mặc định: 123456)');
      return;
    }
    setUnlocked(true);
    loadStaffData(pin);
  }

  async function handleReconnect() {
    setReconnecting(true);
    try {
      await onReconnectLocalCamera();
      await loadStaffData();
    } finally {
      setReconnecting(false);
    }
  }

  async function handleResumeByOrder(orderId: string) {
    setRecoveryError(null);
    const res = await fetch(resolveServerUrl(serverUrl, '/api/kiosk/resume-session'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room_id: roomId, order_id: orderId, staff_pin: pin }),
    });
    const data = await res.json();
    if (!res.ok) {
      setRecoveryError(data.error || 'Không thể khôi phục phiên.');
      return;
    }
    onSessionRecovered(data.order, data.photos ?? []);
    onClose();
  }

  async function handleResumeByToken(e: React.FormEvent) {
    e.preventDefault();
    if (!recoveryTokenInput.trim()) return;
    setRecoveryError(null);
    const res = await fetch(resolveServerUrl(serverUrl, '/api/kiosk/resume-session'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room_id: roomId, recovery_token: recoveryTokenInput.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setRecoveryError(data.error || 'Mã khôi phục không hợp lệ.');
      return;
    }
    setRecoveryTokenInput('');
    onSessionRecovered(data.order, data.photos ?? []);
    onClose();
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="kiosk-card bg-[#FFFDF9] w-full max-w-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#18181B] text-[#FFE066] px-5 py-3.5 flex items-center justify-between">
          <div className="font-black text-sm flex items-center gap-2">
            <Lock className="w-4 h-4" /> CHẾ ĐỘ NHÂN VIÊN (STAFF OVERRIDE) · {roomName}
          </div>
          <button type="button" onClick={onClose} className="text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {!unlocked ? (
          <form onSubmit={handleUnlock} className="p-6 space-y-4 text-center">
            <div className="text-sm font-bold text-zinc-700">
              Nhập mã PIN nhân viên (4–8 số, mặc định <code>123456</code>)
            </div>
            <input
              type="password"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="••••••"
              className="w-56 mx-auto block text-center text-2xl font-black tracking-widest border-2 border-[#18181B] rounded-xl py-2.5 bg-white"
            />
            {pinError && <div className="text-xs font-bold text-rose-600">{pinError}</div>}
            <button type="submit" className="kiosk-key bg-[#FFE066] px-6 py-2.5 text-sm">
              Mở khóa điều khiển nhân viên
            </button>
          </form>
        ) : (
          <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
            {/* Session Overrides */}
            <div className="grid grid-cols-2 gap-2.5">
              {hasActiveSession && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onSkipToEdit();
                      onClose();
                    }}
                    className="kiosk-key bg-[#A5D8FF] py-2.5 px-3 text-xs flex items-center justify-center gap-1.5"
                  >
                    <SkipForward className="w-4 h-4" /> Bỏ qua → Chọn &amp; In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onEndSessionEarly();
                      onClose();
                    }}
                    className="kiosk-key bg-[#FF9AA2] py-2.5 px-3 text-xs flex items-center justify-center gap-1.5"
                  >
                    <StopCircle className="w-4 h-4" /> Kết thúc phiên sớm
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => onSwitchRoom(roomId === 'room_1' ? 'room_2' : 'room_1')}
                className="kiosk-key bg-[#FFF3BF] py-2.5 px-3 text-xs"
              >
                Chuyển sang {roomId === 'room_1' ? 'Phòng 2' : 'Phòng 1'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (document.fullscreenElement) document.exitFullscreen();
                  else document.documentElement.requestFullscreen?.();
                }}
                className="kiosk-key bg-white py-2.5 px-3 text-xs"
              >
                Bật / Thoát Toàn màn hình
              </button>
              <button
                type="button"
                onClick={onOpenNetworkSetup}
                className="col-span-2 kiosk-key bg-[#E0F2FE] py-2.5 px-3 text-xs flex items-center justify-center gap-1.5"
              >
                <Server className="w-4 h-4" />
                <span>Cài đặt SERVER_URL &amp; Phòng ({serverUrl})</span>
              </button>
            </div>

            {/* Section 9.4: Session Recovery (NEVER reuses original burned PIN!) */}
            <div className="border-2 border-[#18181B] rounded-xl bg-[#FFF8E7] p-3.5 space-y-2.5">
              <div className="text-xs font-black uppercase flex items-center gap-1.5">
                <RotateCcw className="w-3.5 h-3.5" /> Khôi phục phiên đang chụp bị gián đoạn
              </div>
              <p className="text-[11px] font-semibold text-zinc-600">
                Mã PIN gốc đã tự hủy vĩnh viễn (USED). Chọn phiên còn thời gian bên dưới hoặc nhập mã khôi phục từ Admin:
              </p>

              {recoverable.length > 0 ? (
                <div className="space-y-1.5">
                  {recoverable.map((s) => (
                    <div
                      key={s.id}
                      className="rounded-lg bg-white border border-[#18181B] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-black">
                          {s.order_code} · {s.customer_name}
                        </div>
                        <div className="text-[11px] text-zinc-600">
                          {s.room_name ?? 'Đang chụp'} · {s.shots_taken}/{s.max_shots} ảnh
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleResumeByOrder(s.id)}
                        className="px-2.5 py-1 rounded-lg bg-[#A7F3D0] border border-[#18181B] text-[11px] font-black cursor-pointer"
                      >
                        Tiếp tục tại {roomName}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] font-semibold text-zinc-400">
                  Hiện không có phiên nào đang dang dở.
                </div>
              )}

              <form onSubmit={handleResumeByToken} className="flex gap-2 pt-1">
                <input
                  value={recoveryTokenInput}
                  onChange={(e) => setRecoveryTokenInput(e.target.value.toUpperCase())}
                  placeholder="Nhập mã REC-XXXX-XXXX từ Admin"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border-2 border-[#18181B] bg-white text-xs font-black uppercase"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-[#D8B4FE] border-2 border-[#18181B] text-xs font-black cursor-pointer"
                >
                  Khôi phục
                </button>
              </form>
              {recoveryError && <div className="text-xs font-bold text-rose-600">{recoveryError}</div>}
            </div>

            {/* Camera Watchdog & Log */}
            <div className="border-2 border-[#18181B] rounded-xl bg-white p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black uppercase">Nhật ký máy ảnh (Canon R50 Log)</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={reconnecting}
                    onClick={handleReconnect}
                    className="px-2.5 py-1 rounded-lg bg-[#A7F3D0] border border-[#18181B] text-[11px] font-black flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${reconnecting ? 'animate-spin' : ''}`} />
                    Reconnect
                  </button>
                  <a
                    href={resolveServerUrl(
                      serverUrl,
                      `/api/booth/${roomId}/camera-logs/export?kiosk_pin=${encodeURIComponent(pin)}`
                    )}
                    download
                    className="px-2.5 py-1 rounded-lg bg-[#FFF8E7] border border-[#18181B] text-[11px] font-black flex items-center gap-1 no-underline text-[#18181B]"
                  >
                    <Download className="w-3 h-3" /> Xuất Log
                  </a>
                </div>
              </div>

              <div className="bg-[#14161F] text-emerald-300 font-mono text-[11px] rounded-lg p-3 h-36 overflow-y-auto space-y-1">
                {logs.length === 0 ? (
                  <div className="text-zinc-400">
                    Waiting for camera... Nhấn &quot;Reconnect&quot; để kiểm tra Canon EOS R50.
                  </div>
                ) : (
                  logs.map((l) => (
                    <div
                      key={l.id}
                      className={
                        l.level === 'error'
                          ? 'text-rose-400'
                          : l.level === 'warn'
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }
                    >
                      [{l.created_at.slice(11, 19)}] [{l.level.toUpperCase()}] {l.message}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
