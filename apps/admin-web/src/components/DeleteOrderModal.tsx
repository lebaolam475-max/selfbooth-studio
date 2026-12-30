import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CloudUpload,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type { Order } from '@selfbooth/shared';
import { formatPin, formatVnd } from '../lib/format';

interface DeleteOrderModalProps {
  order: Order | null;
  busy: boolean;
  onClose: () => void;
  onArchive: (orderId: string) => Promise<void>;
  onSoftDelete: (orderId: string, deleteTempFiles: boolean) => Promise<void>;
}

const STATUS_LABELS: Record<string, string> = {
  waiting: 'Đang chờ',
  shooting: 'Đang chụp',
  editing: 'Chờ chỉnh ảnh',
  waiting_print: 'Chờ in',
  printed: 'Đã in',
  awaiting_payment: 'Chờ thanh toán QR',
};

export function getOrderDriveSyncInfo(order: Order): {
  totalShots: number;
  syncedShots: number;
  unsyncedShots: number;
  isIncomplete: boolean;
} {
  const totalShots = Math.max(Number(order.shots_taken ?? 0), Number(order.photos_total ?? 0));
  const syncedShots = Math.min(totalShots, Number(order.drive_synced_count ?? 0));
  const unsyncedShots = Math.max(
    Number(order.photos_unsynced ?? 0),
    Math.max(0, totalShots - syncedShots)
  );
  return {
    totalShots,
    syncedShots,
    unsyncedShots,
    isIncomplete: totalShots > 0 && unsyncedShots > 0,
  };
}

export function DeleteOrderModal({
  order,
  busy,
  onClose,
  onArchive,
  onSoftDelete,
}: DeleteOrderModalProps) {
  const [deleteTempFiles, setDeleteTempFiles] = useState(false);

  useEffect(() => {
    setDeleteTempFiles(false);
  }, [order?.id]);

  useEffect(() => {
    if (!order) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [order, busy, onClose]);

  if (!order) return null;

  const driveInfo = getOrderDriveSyncInfo(order);
  const isShooting = order.status === 'shooting';
  const amount = order.final_amount ?? order.total_amount;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-order-modal-title"
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="neo-card bg-[#FFFDF9] w-full max-w-xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#FFE4E6] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white border-2 border-[#18181B] flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4 text-rose-600" />
            </div>
            <div className="min-w-0">
              <h2
                id="delete-order-modal-title"
                className="text-base sm:text-lg font-black uppercase tracking-tight truncate"
              >
                XÓA / DỌN GỌN ĐƠN {order.order_code}
              </h2>
              <p className="text-xs font-semibold text-zinc-700 truncate">
                Chọn đúng chế độ để không sai lệch doanh thu &amp; an toàn file ảnh
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer hover:bg-[#FFE066] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Order Summary Strip */}
          <div className="neo-card-sm bg-white p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div>
              <div className="text-[10px] font-black uppercase text-zinc-500">Khách hàng</div>
              <div className="font-black text-[#18181B] truncate">{order.customer_name}</div>
            </div>
            <div>
              <div className="text-[10px] font-black uppercase text-zinc-500">Mã PIN / Cột</div>
              <div className="font-black text-[#18181B]">
                {order.pin_code ? formatPin(order.pin_code) : 'Chưa cấp'} ·{' '}
                {STATUS_LABELS[order.status] ?? order.status}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-black uppercase text-zinc-500">Thực thu</div>
              <div className="font-black text-emerald-800">{formatVnd(amount)}</div>
            </div>
            <div>
              <div className="text-[10px] font-black uppercase text-zinc-500">Google Drive</div>
              <div className="font-bold text-zinc-700">
                {driveInfo.totalShots > 0
                  ? `${driveInfo.syncedShots}/${driveInfo.totalShots} ảnh`
                  : 'Chưa có ảnh'}
              </div>
            </div>
          </div>

          {/* Yellow Warning Banner when Drive sync is still incomplete */}
          {driveInfo.isIncomplete && (
            <div className="rounded-xl border-2 border-amber-600 bg-[#FEF3C7] p-3.5 flex items-start gap-2.5 text-xs text-amber-950">
              <CloudUpload className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5 leading-relaxed">
                <div className="font-black">
                  Cảnh báo: Đơn này đang tải dở lên Google Drive ({driveInfo.syncedShots}/
                  {driveInfo.totalShots} ảnh)
                </div>
                <p className="font-semibold">
                  Mặc định hệ thống <strong>KHÔNG xóa file ảnh gốc trên ổ cứng</strong> và{' '}
                  <strong>tuyệt đối không tự xóa thư mục Google Drive</strong> để tránh mất ảnh của
                  khách.
                </p>
              </div>
            </div>
          )}

          {/* Extra notice if order is currently shooting */}
          {isShooting && (
            <div className="rounded-xl border-2 border-[#18181B] bg-[#FFF3BF] p-3 flex items-start gap-2.5 text-xs text-[#18181B]">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="font-semibold leading-relaxed">
                Đơn đang chụp tại <strong>{order.room_name || 'Phòng chụp'}</strong>. Nếu chọn{' '}
                <strong>Hủy &amp; Xóa hẳn đơn</strong>, hệ thống sẽ tự động ngắt phiên Kiosk, trả{' '}
                <strong>{order.room_name || 'phòng'}</strong> về trạng thái <strong>Trống</strong>{' '}
                và đưa màn hình Kiosk về màn hình chờ.
              </div>
            </div>
          )}

          {/* Two Big Mode Buttons */}
          <div className="space-y-3">
            {/* MODE 1: Hide from Board (Keep Revenue) */}
            <button
              type="button"
              disabled={busy}
              onClick={() => onArchive(order.id)}
              className="neo-btn w-full text-left bg-[#E6FBF0] hover:bg-[#D1FAE5] p-4 flex items-start gap-3.5"
            >
              <div className="w-11 h-11 rounded-xl bg-white border-2 border-[#18181B] flex items-center justify-center shrink-0">
                <Archive className="w-5 h-5 text-emerald-700" />
              </div>
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm sm:text-base font-black text-[#18181B]">
                    1. Xóa khỏi bảng (Giữ doanh thu)
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-[#18181B] text-[10px] font-black text-emerald-800">
                    KHUYÊN DÙNG KHI DỌN MÀN HÌNH
                  </span>
                </div>
                <p className="text-xs font-semibold text-zinc-700 leading-relaxed">
                  Dùng khi khách đã chụp / đã trả tiền, chỉ muốn dọn gọn bảng Kanban.{' '}
                  <strong>Giữ nguyên</strong> đơn trong tab Doanh thu, không xóa ảnh gốc hay Google
                  Drive. Có thể khôi phục bất kỳ lúc nào.
                </p>
              </div>
            </button>

            {/* MODE 2: Void & Soft Delete (Deduct Revenue) */}
            <div className="neo-card-sm bg-[#FFE4E6] p-4 space-y-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => onSoftDelete(order.id, deleteTempFiles)}
                className="neo-btn w-full text-left bg-[#FF9AA2] hover:bg-[#FDA4AF] p-3.5 flex items-start gap-3.5"
              >
                <div className="w-11 h-11 rounded-xl bg-white border-2 border-[#18181B] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5 text-rose-700" />
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm sm:text-base font-black text-[#18181B]">
                      2. Hủy &amp; Xóa hẳn đơn (Trừ doanh thu)
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-white border border-[#18181B] text-[10px] font-black text-rose-700">
                      -{formatVnd(amount)}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-zinc-900 leading-relaxed">
                    Dùng khi bấm nhầm, tạo trùng, đơn test hoặc khách hủy hoàn tiền. Lập tức{' '}
                    <strong>loại khỏi doanh thu ngày</strong>, vô hiệu hóa mã PIN chưa dùng (
                    <code>VOIDED</code>)
                    {isShooting ? ', ngắt phiên Kiosk & trả phòng về Trống' : ''}.
                  </p>
                </div>
              </button>

              {/* Safe optional checkbox (OFF by default) */}
              <label className="flex items-start gap-2.5 cursor-pointer select-none px-1 pt-0.5">
                <input
                  type="checkbox"
                  checked={deleteTempFiles}
                  disabled={busy}
                  onChange={(e) => setDeleteTempFiles(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-rose-600 cursor-pointer shrink-0"
                />
                <span className="text-xs font-semibold text-zinc-800 leading-snug">
                  <strong>Xóa luôn ảnh tạm trên máy chủ</strong>{' '}
                  <span className="text-zinc-600">
                    (tắt mặc định để giữ an toàn ảnh gốc trên ổ cứng; tuyệt đối không tự xóa thư mục
                    Google Drive)
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Cancel Button */}
          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="neo-btn bg-white px-5 py-2 text-xs"
            >
              Đóng / Không xóa
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
