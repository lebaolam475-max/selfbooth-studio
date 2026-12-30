import { useState } from 'react';
import { ArrowRight, CheckCircle2, Clock, Phone, ShieldCheck, Sparkles } from 'lucide-react';
import type { MobileSessionResponse } from '@selfbooth/shared';
import { formatVnPhoneClient, normalizeVnPhoneClient } from '../../lib/api';

interface MobilePhoneGateProps {
  session: MobileSessionResponse;
  onBindPhone: (phone: string) => Promise<void>;
}

export function MobilePhoneGate({ session, onBindPhone }: MobilePhoneGateProps) {
  const { order, studio } = session;
  const [phoneInput, setPhoneInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalized = normalizeVnPhoneClient(phoneInput);
  const isPaid = order.payment_status === 'PAID';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!normalized) {
      setError('Vui lòng nhập số điện thoại Việt Nam hợp lệ (10 số, VD: 0987 654 321 hoặc +84...).');
      return;
    }
    setSubmitting(true);
    try {
      await onBindPhone(normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xác nhận số điện thoại.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh flex items-center justify-center bg-[#F6F1E7] p-4">
      <div className="w-full max-w-[440px] space-y-4">
        {/* Compact Neo-brutalism Pastel Pop Welcome Card */}
        <div className="neo-card bg-[#FFFDF9] overflow-hidden">
          <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-5 py-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-black uppercase tracking-wide text-[#18181B]">
                {studio.brand_short} STUDIO
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white border-2 border-[#18181B] text-[10px] font-black">
                <Sparkles className="w-3 h-3 text-amber-500" />
                Lưu ảnh 5 ngày
              </span>
            </div>

            <div
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border-2 border-[#18181B] text-xs font-black ${
                isPaid ? 'bg-[#A7F3D0] text-[#18181B]' : 'bg-[#FFE4EC] text-[#18181B]'
              }`}
            >
              {isPaid ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-rose-700 shrink-0" />
              )}
              <span>
                {isPaid ? 'ĐÃ THANH TOÁN' : 'CHỜ THANH TOÁN'} • Mã đơn {order.order_code}
              </span>
            </div>

            <h1 className="text-xl font-black text-[#18181B] leading-tight pt-1">
              Chào mừng bạn đến trang chụp &amp; Album riêng!
            </h1>
            <p className="text-xs font-semibold text-zinc-800">
              Gói <strong>{order.package_name_snapshot}</strong> · {order.people_count} người
            </p>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="customer-phone-gate-input"
                className="text-xs font-black uppercase text-[#18181B] flex items-center gap-1.5"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Nhập số điện thoại của bạn</span>
              </label>
              <input
                id="customer-phone-gate-input"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                autoFocus
                required
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="VD: 0987 654 321 hoặc +84 987 654 321"
                className="neo-input w-full px-4 py-3 text-base font-black tracking-wide text-[#18181B]"
              />
              {normalized && (
                <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Số hợp lệ: {formatVnPhoneClient(normalized)}</span>
                </div>
              )}
            </div>

            {error && (
              <div className="neo-card-sm bg-[#FFE4EC] px-3 py-2 text-xs font-bold text-rose-800">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !normalized}
              className="neo-btn w-full bg-[#FF9AA2] py-3.5 px-4 text-sm text-[#18181B] flex items-center justify-center gap-2"
            >
              <span>{submitting ? 'Đang mở trang của bạn...' : 'VÀO TRANG CỦA TÔI'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="rounded-xl bg-[#FFF8E7] border border-[#18181B]/25 px-3 py-2.5 flex items-start gap-2 text-[11px] font-semibold text-zinc-700">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>
                Số điện thoại giúp lưu phiên đăng nhập <strong>5 ngày</strong> trên máy này để bạn xem hàng chờ, mở lại Album ảnh gốc và ghép khung gửi in bất cứ lúc nào.
              </span>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
