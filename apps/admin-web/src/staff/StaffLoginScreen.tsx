import { useEffect, useState } from 'react';
import { Clock, Delete, KeyRound, Lock, Play, Sparkles, Unlock } from 'lucide-react';
import type { AuthUser, OpenShiftHint, StaffShiftSummary } from '@selfbooth/shared';
import { formatClockTime } from '../lib/format';
import { staffApi } from './staffApi';

interface StaffLoginScreenProps {
  brandShort: string;
  openShiftHint: OpenShiftHint | null;
  onShiftReady: (user: AuthUser, shift: StaffShiftSummary) => void;
}

const KEYPAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const SHIFT_LABELS = ['Ca sáng', 'Ca chiều', 'Ca tối'];

function getDefaultShiftLabel(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Ca sáng';
  if (h < 18) return 'Ca chiều';
  return 'Ca tối';
}

export function StaffLoginScreen({
  brandShort,
  openShiftHint,
  onShiftReady,
}: StaffLoginScreenProps) {
  const [pin, setPin] = useState('');
  const [shiftLabel, setShiftLabel] = useState<string>(() => getDefaultShiftLabel());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isResumeLockedShift = Boolean(openShiftHint);

  useEffect(() => {
    setError(null);
  }, [isResumeLockedShift]);

  function appendDigit(d: string) {
    setError(null);
    setPin((prev) => (prev.length < 8 ? prev + d : prev));
  }

  function handleBackspace() {
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pin.length < 4) {
      setError('Vui lòng nhập mã PIN nhân viên (4–8 chữ số).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await staffApi.openShift({
        pin,
        shift_label: isResumeLockedShift ? openShiftHint?.shift_label : shiftLabel,
      });
      onShiftReady(res.user, res.shift);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mã PIN nhân viên không chính xác.');
      setPin('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#FFFDF9] flex items-center justify-center p-4">
      <div className="neo-card bg-white w-full max-w-lg overflow-hidden">
        <div
          className={`${
            isResumeLockedShift ? 'bg-[#A5D8FF]' : 'bg-[#FFE066]'
          } border-b-2 border-[#18181B] px-6 py-5 text-center space-y-1.5`}
        >
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center">
            {isResumeLockedShift ? (
              <Lock className="w-6 h-6 text-[#18181B]" strokeWidth={2.5} />
            ) : (
              <KeyRound className="w-6 h-6 text-[#18181B]" strokeWidth={2.5} />
            )}
          </div>
          <div className="text-xs font-black uppercase tracking-widest text-zinc-700">
            {brandShort} · QUẦY NHÂN VIÊN (/staff)
          </div>
          <h1 className="text-2xl font-black uppercase tracking-tight">
            {isResumeLockedShift ? 'MÀN HÌNH ĐANG TẠM KHÓA' : 'MỞ CA LÀM VIỆC'}
          </h1>
          <p className="text-xs font-bold text-zinc-800">
            {isResumeLockedShift
              ? 'Nhập lại mã PIN cá nhân để tiếp tục ca làm việc đang chạy'
              : 'Nhập mã PIN cá nhân để bắt đầu ca làm việc'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4">
          {/* Active locked shift banner */}
          {openShiftHint && (
            <div className="neo-card-sm bg-[#E6FBF0] p-3.5 flex items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="text-[11px] font-black uppercase text-emerald-800">
                  Ca đang mở trên máy quầy
                </div>
                <div className="text-sm font-black text-[#18181B] truncate">
                  {openShiftHint.shift_label}: {openShiftHint.staff_name}
                </div>
              </div>
              <div className="px-2.5 py-1 rounded-lg bg-white border border-[#18181B] text-xs font-black inline-flex items-center gap-1 shrink-0">
                <Clock className="w-3.5 h-3.5" />
                <span>Từ {formatClockTime(openShiftHint.started_at)}</span>
              </div>
            </div>
          )}

          {/* PIN Display */}
          <div>
            <label className="block text-xs font-black uppercase mb-1.5 text-zinc-700">
              Mã PIN cá nhân của nhân viên (4–8 số)
            </label>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              autoFocus
              maxLength={8}
              value={pin}
              onChange={(e) => {
                setError(null);
                setPin(e.target.value.replace(/\D/g, '').slice(0, 8));
              }}
              placeholder="••••••"
              className="neo-input w-full py-3.5 px-4 text-center text-3xl font-black tracking-[0.35em]"
            />
          </div>

          {/* Touch Keypad */}
          <div className="grid grid-cols-3 gap-2.5">
            {KEYPAD.map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => appendDigit(digit)}
                className="neo-btn bg-[#FFF8E7] hover:bg-[#FFE066] py-3 text-2xl font-black"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setPin('');
                setError(null);
              }}
              className="neo-btn bg-[#FFE4EC] py-3 text-sm font-black"
            >
              Xóa hết
            </button>
            <button
              type="button"
              onClick={() => appendDigit('0')}
              className="neo-btn bg-[#FFF8E7] hover:bg-[#FFE066] py-3 text-2xl font-black"
            >
              0
            </button>
            <button
              type="button"
              aria-label="Xóa 1 số"
              onClick={handleBackspace}
              className="neo-btn bg-white py-3 flex items-center justify-center"
            >
              <Delete className="w-6 h-6" />
            </button>
          </div>

          {/* Shift Label (only when opening a new shift) */}
          {!isResumeLockedShift && (
            <div className="pt-2 border-t-2 border-dashed border-zinc-300">
              <label className="block text-xs font-black uppercase mb-1.5 text-zinc-700">
                Ca làm việc (tự gợi ý theo giờ)
              </label>
              <div className="grid grid-cols-3 gap-2">
                {SHIFT_LABELS.map((lbl) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => setShiftLabel(lbl)}
                    className={`neo-btn py-2 text-xs font-black ${
                      shiftLabel === lbl ? 'bg-[#D8B4FE]' : 'bg-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-black text-center">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || pin.length < 4}
            className="neo-btn w-full bg-[#A7F3D0] py-4 text-base font-black flex items-center justify-center gap-2"
          >
            {busy ? (
              <Sparkles className="w-5 h-5 animate-spin" />
            ) : isResumeLockedShift ? (
              <Unlock className="w-5 h-5" />
            ) : (
              <Play className="w-5 h-5" />
            )}
            <span>
              {busy
                ? 'ĐANG XỬ LÝ...'
                : isResumeLockedShift
                  ? 'MỞ KHÓA TIẾP TỤC CA'
                  : 'BẮT ĐẦU CA'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
