import { useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  Copy,
  QrCode,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { Order } from '@selfbooth/shared';
import type { PendingQrOrder } from '../lib/api';
import { formatCountdown, formatVnd } from '../lib/format';

interface PendingQrModalProps {
  open: boolean;
  orders: PendingQrOrder[];
  nowMs: number;
  onClose: () => void;
  onApprove: (orderId: string, paymentReference?: string) => Promise<Order | null>;
  onCancel: (orderId: string) => Promise<void>;
}

export function PendingQrModal({
  open,
  orders,
  nowMs,
  onClose,
  onApprove,
  onCancel,
}: PendingQrModalProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [refNotes, setRefNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!open) return null;

  async function handleCopy(key: string, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleApproveClick(orderId: string) {
    setBusyId(orderId);
    try {
      await onApprove(orderId, refNotes[orderId]);
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancelClick(orderId: string) {
    if (!window.confirm('Xác nhận hủy đơn QR chưa thanh toán này? Đơn sẽ không sinh mã PIN và không tính doanh thu.')) {
      return;
    }
    setBusyId(orderId);
    try {
      await onCancel(orderId);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="neo-card bg-[#FFFDF9] w-full max-w-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#A5D8FF] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5" />
            <div>
              <h2 className="text-base sm:text-lg font-black uppercase tracking-tight">
                ĐƠN CHỜ THANH TOÁN VIETQR ({orders.length})
              </h2>
              <p className="text-xs font-semibold text-zinc-800">
                Chưa sinh mã PIN · Chưa cộng doanh thu · Kiểm tra app ngân hàng đúng số tiền &amp; nội dung CK trước khi duyệt
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer hover:bg-[#FF9AA2]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-3 max-h-[78vh] overflow-y-auto">
          {orders.length === 0 ? (
            <div className="border-2 border-dashed border-zinc-300 rounded-xl p-10 text-center space-y-1">
              <div className="font-black text-base text-zinc-600">
                Không có đơn QR nào đang chờ duyệt
              </div>
              <div className="text-xs font-semibold text-zinc-400">
                Các đơn thanh toán VietQR mới tạo sẽ hiện ở đây cho đến khi xác nhận nhận tiền hoặc hết hạn.
              </div>
            </div>
          ) : (
            orders.map((ord) => {
              const countdown = formatCountdown(ord.qr_expires_at, nowMs);
              const isExpanded = expandedId === ord.id || orders.length === 1;
              const isBusy = busyId === ord.id;
              const transferCode = ord.transfer_code || ord.vietqr?.transfer_content || '';

              return (
                <div key={ord.id} className="neo-card-sm bg-white p-4 space-y-3">
                  {/* Top Summary */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-base">{ord.order_code}</span>
                        <span className="px-2 py-0.5 rounded-md bg-[#FFE066] border border-[#18181B] text-[11px] font-black">
                          CHỜ NHẬN TIỀN · CHƯA CÓ PIN
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FFE4EC] border border-[#18181B] text-[11px] font-black">
                          <Clock className="w-3 h-3" /> Còn {countdown.label}
                        </span>
                      </div>
                      <div className="text-xs font-bold text-zinc-700 mt-1">
                        Khách: <strong>{ord.customer_name}</strong> ({ord.customer_phone}) ·{' '}
                        {ord.package_name_snapshot} ({ord.people_count} người)
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-xl font-black text-[#18181B]">
                        {formatVnd(ord.final_amount ?? ord.total_amount)}
                      </div>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : ord.id)}
                        className="text-[11px] font-black underline text-sky-800 cursor-pointer"
                      >
                        {isExpanded ? 'Ẩn mã QR' : 'Hiện mã QR'}
                      </button>
                    </div>
                  </div>

                  {/* Transfer Code Bar */}
                  <div className="neo-card-sm bg-[#FFF8E7] px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-black uppercase text-zinc-500">
                        Nội dung chuyển khoản đối soát (transfer_code)
                      </div>
                      <div className="font-black text-base tracking-wider text-[#18181B]">
                        {transferCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(ord.id, transferCode)}
                      className="neo-btn bg-white px-2.5 py-1 text-xs flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copiedKey === ord.id ? 'Đã chép' : 'Copy'}</span>
                    </button>
                  </div>

                  {/* Expandable VietQR Preview */}
                  {isExpanded && ord.vietqr && (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center bg-[#FFFDF9] p-3 rounded-xl border-2 border-[#18181B]">
                      <div className="sm:col-span-5 flex justify-center">
                        {ord.vietqr.qr_image_url ? (
                          <img
                            src={ord.vietqr.qr_image_url}
                            alt={`VietQR ${transferCode}`}
                            className="w-44 h-44 object-contain rounded-lg border border-zinc-300 bg-white p-1"
                          />
                        ) : (
                          <div className="w-44 h-44 rounded-lg border-2 border-dashed border-rose-400 bg-rose-50 flex flex-col items-center justify-center p-3 text-center text-xs font-bold text-rose-700">
                            <ShieldAlert className="w-6 h-6 mb-1" />
                            Chưa cấu hình STK ngân hàng
                          </div>
                        )}
                      </div>
                      <div className="sm:col-span-7 text-xs space-y-1.5 font-semibold">
                        <div>
                          <span className="text-zinc-500">Ngân hàng:</span>{' '}
                          <strong className="font-black">{ord.vietqr.bank_code}</strong>
                        </div>
                        <div>
                          <span className="text-zinc-500">Số tài khoản:</span>{' '}
                          <strong className="font-black">{ord.vietqr.bank_account_no}</strong>
                        </div>
                        <div>
                          <span className="text-zinc-500">Chủ tài khoản:</span>{' '}
                          <strong className="font-black">{ord.vietqr.bank_account_name}</strong>
                        </div>
                        <div>
                          <span className="text-zinc-500">Số tiền chính xác:</span>{' '}
                          <strong className="font-black text-rose-700">
                            {formatVnd(ord.final_amount ?? ord.total_amount)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-zinc-500">Nội dung CK:</span>{' '}
                          <strong className="font-black">{transferCode}</strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Optional Reconciliation Note + Approve/Cancel Buttons */}
                  <div className="space-y-2 pt-1">
                    <input
                      type="text"
                      value={refNotes[ord.id] ?? ''}
                      onChange={(e) => setRefNotes({ ...refNotes, [ord.id]: e.target.value })}
                      placeholder="Mã giao dịch / ghi chú đối soát ngân hàng (tùy chọn)..."
                      className="neo-input w-full px-3 py-1.5 text-xs font-semibold"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleApproveClick(ord.id)}
                        className="neo-btn flex-1 bg-[#A7F3D0] py-2.5 px-3 text-xs sm:text-sm flex items-center justify-center gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {isBusy ? 'Đang duyệt & sinh PIN...' : 'Xác nhận đã nhận tiền & Cấp mã PIN'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleCancelClick(ord.id)}
                        className="neo-btn bg-[#FF9AA2] py-2.5 px-3 text-xs sm:text-sm flex items-center gap-1"
                      >
                        <Ban className="w-4 h-4" />
                        <span>Hủy đơn QR</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
