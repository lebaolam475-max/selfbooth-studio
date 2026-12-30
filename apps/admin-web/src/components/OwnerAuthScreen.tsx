import { useState } from 'react';
import { Camera, KeyRound, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import type { AuthUser } from '@selfbooth/shared';
import { api } from '../lib/api';

interface OwnerAuthScreenProps {
  studioName: string;
  brandShort: string;
  setupRequired: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

export function OwnerAuthScreen({
  studioName,
  brandShort,
  setupRequired,
  onAuthenticated,
}: OwnerAuthScreenProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [initialStaffPin, setInitialStaffPin] = useState('123456');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (setupRequired) {
      if (password.length < 6) {
        setError('Mật khẩu Chủ studio phải có ít nhất 6 ký tự.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Xác nhận mật khẩu không khớp.');
        return;
      }
      if (initialStaffPin.trim() && !/^\d{4,8}$/.test(initialStaffPin.trim())) {
        setError('Mã PIN nhân viên quầy phải gồm 4–8 chữ số.');
        return;
      }

      setBusy(true);
      try {
        const res = await api.setupOwnerPassword({
          password,
          staff_pin: initialStaffPin.trim() || undefined,
        });
        onAuthenticated(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Không thể thiết lập mật khẩu Chủ studio.');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!password) {
      setError('Vui lòng nhập Mật khẩu Chủ studio.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.loginOwner(password);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mật khẩu Chủ studio không chính xác.');
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#FFFDF9] flex items-center justify-center p-4">
      <div className="neo-card bg-white w-full max-w-md overflow-hidden">
        <div
          className={`${
            setupRequired ? 'bg-[#A7F3D0]' : 'bg-[#FFE066]'
          } border-b-2 border-[#18181B] px-6 py-5 text-center space-y-2`}
        >
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center">
            {setupRequired ? (
              <ShieldCheck className="w-6 h-6 text-emerald-700" strokeWidth={2.5} />
            ) : (
              <Camera className="w-6 h-6 text-[#18181B]" strokeWidth={2.5} />
            )}
          </div>
          <div className="text-[11px] font-black uppercase tracking-widest text-zinc-700">
            {brandShort} · {studioName}
          </div>
          <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight">
            {setupRequired ? 'THIẾT LẬP MẬT KHẨU CHỦ STUDIO' : 'ĐĂNG NHẬP CHỦ STUDIO (/ADMIN)'}
          </h1>
          <p className="text-xs font-bold text-zinc-800">
            {setupRequired
              ? 'Lần đầu mở máy chủ quản trị — tạo mật khẩu riêng của Chủ studio (được mã hóa scrypt an toàn).'
              : 'Khu vực quản trị doanh thu, cấu hình hệ thống, nhân viên & thiết bị 2 phòng chụp.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-black uppercase mb-1.5">
              {setupRequired ? 'Mật khẩu Chủ studio mới (tối thiểu 6 ký tự)' : 'Mật khẩu Chủ studio'}
            </label>
            <input
              type="password"
              autoFocus
              required
              minLength={setupRequired ? 6 : 1}
              value={password}
              onChange={(e) => {
                setError(null);
                setPassword(e.target.value);
              }}
              placeholder="Nhập mật khẩu Chủ studio..."
              className="neo-input w-full px-3.5 py-3 text-sm font-bold"
            />
          </div>

          {setupRequired && (
            <>
              <div>
                <label className="block text-xs font-black uppercase mb-1.5">
                  Nhập lại mật khẩu Chủ studio
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => {
                    setError(null);
                    setConfirmPassword(e.target.value);
                  }}
                  placeholder="Nhập lại mật khẩu..."
                  className="neo-input w-full px-3.5 py-3 text-sm font-bold"
                />
              </div>

              <div className="neo-card-sm bg-[#FFF8E7] p-3.5 space-y-1.5">
                <label className="block text-xs font-black uppercase flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Mã PIN chung quầy &amp; Kiosk (4–8 số)</span>
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={initialStaffPin}
                  onChange={(e) =>
                    setInitialStaffPin(e.target.value.replace(/\D/g, '').slice(0, 8))
                  }
                  placeholder="123456"
                  className="neo-input w-full px-3 py-2 text-sm font-black tracking-widest bg-white"
                />
                <p className="text-[11px] font-semibold text-zinc-600">
                  Sau khi vào <code>/admin</code>, bạn có thể tạo mã PIN riêng cho từng nhân viên trong mục Cài đặt.
                </p>
              </div>
            </>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-black">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="neo-btn w-full bg-[#A7F3D0] py-3.5 text-sm sm:text-base font-black flex items-center justify-center gap-2"
          >
            {busy ? <Sparkles className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
            <span>
              {busy
                ? 'ĐANG XÁC THỰC...'
                : setupRequired
                  ? 'HOÀN TẤT THIẾT LẬP & VÀO /ADMIN'
                  : 'ĐĂNG NHẬP QUẢN TRỊ'}
            </span>
          </button>

          <div className="pt-2 border-t border-zinc-200 text-center">
            <a
              href="/staff"
              className="text-xs font-bold text-zinc-600 hover:text-[#18181B] underline"
            >
              Bạn là nhân viên quầy? Chuyển sang Màn hình Nhân viên (/staff)
            </a>
          </div>
        </form>
      </div>
    </div>
  );
}
