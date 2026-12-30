import { useState } from 'react';
import { Banknote, CheckCircle2, Copy, QrCode } from 'lucide-react';
import type { CustomerOrderDetail } from '@selfbooth/shared';
import { customerApi, formatVnd } from '../lib/api';

interface PaymentStepProps {
  detail: CustomerOrderDetail;
  onPaid: (updated: CustomerOrderDetail) => void;
}

export function PaymentStep({ detail, onPaid }: PaymentStepProps) {
  const { order, vietqr } = detail;
  const [confirming, setConfirming] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState(false);

  async function handleCopy(label: string, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore clipboard errors on insecure origins
    }
  }

  async function handleConfirmPaid() {
    setConfirming(true);
    try {
      const updated = await customerApi.confirmPayment(order.id);
      onPaid(updated);
    } finally {
      setConfirming(false);
    }
  }

  return (
    <div className="p-4 space-y-4">
      <div className="neo-card bg-[#FFE066] p-4 text-center">
        <div className="text-xs font-black uppercase">Đơn hàng {order.order_code}</div>
        <div className="text-2xl font-black mt-1">{formatVnd(order.total_amount)}</div>
        <div className="text-xs font-bold text-zinc-800 mt-0.5">
          {order.package_name_snapshot} · {order.room_name ?? 'Phòng chụp'}
        </div>
      </div>

      {order.payment_method === 'VIETQR' ? (
        <section className="neo-card bg-white p-4 space-y-4 text-center">
          <div className="flex items-center justify-center gap-1.5 font-black text-sm">
            <QrCode className="w-4 h-4" />
            <span>QUÉT MÃ VIETQR ĐỂ NHẬN MÃ PIN NGAY</span>
          </div>

          <div className="mx-auto w-60 h-60 rounded-2xl border-2 border-[#18181B] bg-[#FFFDF9] flex items-center justify-center overflow-hidden p-2">
            {!qrFailed ? (
              <img
                src={vietqr.qr_image_url}
                alt="VietQR thanh toán"
                onError={() => setQrFailed(true)}
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="p-4 text-center space-y-2">
                <QrCode className="w-16 h-16 mx-auto text-[#18181B]" />
                <div className="text-xs font-bold">
                  Chuyển khoản theo thông tin bên dưới (Offline QR Fallback)
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2 text-left text-xs">
            <div className="neo-card-sm bg-[#FFF8E7] px-3 py-2 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold text-zinc-500">NGÂN HÀNG · SỐ TÀI KHOẢN</div>
                <div className="font-black text-sm">
                  {vietqr.bank_code} · {vietqr.bank_account_no}
                </div>
                <div className="text-[11px] font-semibold">{vietqr.bank_account_name}</div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy('stk', vietqr.bank_account_no)}
                className="neo-btn bg-white px-2.5 py-1.5 text-[11px] flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                {copiedField === 'stk' ? 'Đã chép' : 'Copy'}
              </button>
            </div>

            <div className="neo-card-sm bg-[#E0F2FE] px-3 py-2 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold text-zinc-500">NỘI DUNG CHUYỂN KHOẢN</div>
                <div className="font-black text-sm">{vietqr.transfer_content}</div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy('memo', vietqr.transfer_content)}
                className="neo-btn bg-white px-2.5 py-1.5 text-[11px] flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                {copiedField === 'memo' ? 'Đã chép' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-[#FFF8E7] border-2 border-[#18181B] px-3 py-2.5 text-xs font-bold text-zinc-700 text-left">
            Sau khi chuyển khoản đúng <strong>Số tiền</strong> và <strong>Nội dung CK</strong>, nhân viên quầy sẽ xác nhận và hệ thống tự động cấp <strong>Mã PIN 6 số</strong> ngay trên màn hình này.
          </div>

          <button
            type="button"
            disabled={confirming}
            onClick={handleConfirmPaid}
            className="neo-btn w-full bg-[#A7F3D0] py-3 text-sm flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>{confirming ? 'Đang xác nhận...' : 'Đã chuyển khoản — Xác nhận & Nhận mã PIN'}</span>
          </button>
        </section>
      ) : (
        <section className="neo-card bg-white p-5 space-y-4 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#A7F3D0] border-2 border-[#18181B] flex items-center justify-center">
            <Banknote className="w-7 h-7" />
          </div>
          <div>
            <h2 className="font-black text-lg">Thanh toán tiền mặt tại quầy</h2>
            <p className="text-xs font-semibold text-zinc-600 mt-1 leading-relaxed">
              Vui lòng đọc mã đơn <strong>{order.order_code}</strong> cho nhân viên tại quầy lễ tân.
              Ngay khi quầy xác nhận, màn hình sẽ tự động hiện <strong>Số thứ tự &amp; Mã PIN 6 số</strong>!
            </p>
          </div>
          <button
            type="button"
            disabled={confirming}
            onClick={handleConfirmPaid}
            className="neo-btn w-full bg-[#FFE066] py-3 text-xs"
          >
            {confirming ? 'Đang xác nhận...' : 'Đã thanh toán tại quầy (Xác nhận ngay)'}
          </button>
        </section>
      )}
    </div>
  );
}
