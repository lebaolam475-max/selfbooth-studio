import { useEffect } from 'react';
import { Archive, CloudUpload, X } from 'lucide-react';
import type { Order } from '@selfbooth/shared';
import { getOrderDriveSyncInfo } from './DeleteOrderModal';

interface ArchivePrintedModalProps {
  open: boolean;
  printedOrders: Order[];
  busy: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export function ArchivePrintedModal({
  open,
  printedOrders,
  busy,
  onClose,
  onConfirm,
}: ArchivePrintedModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const incompleteDriveOrders = printedOrders
    .map((o) => ({ order: o, drive: getOrderDriveSyncInfo(o) }))
    .filter((item) => item.drive.isIncomplete);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="archive-printed-modal-title"
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="neo-card bg-[#FFFDF9] w-full max-w-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#A7F3D0] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Archive className="w-5 h-5 text-emerald-900" />
            <h2
              id="archive-printed-modal-title"
              className="text-base font-black uppercase tracking-tight"
            >
              DỌN TẤT CẢ CỘT &quot;ĐÃ IN&quot; ({printedOrders.length} ĐƠN)
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer hover:bg-[#FFE066]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm font-semibold text-zinc-800 leading-relaxed">
            Thao tác này chỉ thực hiện <strong>Xóa khỏi bảng (Giữ doanh thu)</strong> cho toàn bộ{' '}
            <strong>{printedOrders.length} đơn</strong> đang nằm trong cột{' '}
            <strong>Đã in</strong>.
          </p>

          <ul className="neo-card-sm bg-white p-3.5 space-y-1.5 text-xs font-semibold text-zinc-700 list-disc pl-7">
            <li>Toàn bộ số liệu trong tab Doanh thu và tổng doanh thu hôm nay được giữ nguyên.</li>
            <li>Không xóa bất kỳ ảnh gốc nào trên máy chủ hay thư mục Google Drive.</li>
            <li>Có thể xem lại hoặc khôi phục lên bảng trong mục <strong>Đã dọn / Thùng rác</strong>.</li>
          </ul>

          {incompleteDriveOrders.length > 0 && (
            <div className="rounded-xl border-2 border-amber-600 bg-[#FEF3C7] p-3.5 space-y-1.5 text-xs text-amber-950">
              <div className="font-black flex items-center gap-1.5">
                <CloudUpload className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Cảnh báo: Còn {incompleteDriveOrders.length} đơn chưa tải xong lên Google Drive!
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {incompleteDriveOrders.map(({ order, drive }) => (
                  <span
                    key={order.id}
                    className="px-2 py-0.5 rounded-md bg-white border border-amber-600 font-bold"
                  >
                    {order.order_code} ({drive.syncedShots}/{drive.totalShots} ảnh)
                  </span>
                ))}
              </div>
              <p className="font-semibold">
                Ảnh vẫn được giữ nguyên trên máy chủ và tiếp tục đồng bộ nền lên Google Drive sau khi
                dọn gọn bảng.
              </p>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="neo-btn bg-white px-4 py-2 text-xs"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={busy || printedOrders.length === 0}
              onClick={onConfirm}
              className="neo-btn bg-[#A7F3D0] px-5 py-2 text-sm flex items-center gap-1.5"
            >
              <Archive className="w-4 h-4" />
              <span>
                {busy
                  ? 'Đang dọn...'
                  : `Xác nhận dọn ${printedOrders.length} đơn (Giữ doanh thu)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
