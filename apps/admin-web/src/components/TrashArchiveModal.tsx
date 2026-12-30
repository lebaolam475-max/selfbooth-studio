import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Lock,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Order, StaffUser } from '@selfbooth/shared';
import { api, type TrashCounts } from '../lib/api';
import { formatClockTime, formatPin, formatVnd, maskPhone } from '../lib/format';

interface TrashArchiveModalProps {
  open: boolean;
  currentUser: StaffUser | null;
  refreshSignal: number;
  onClose: () => void;
  onRestored: (order: Order, note?: string | null) => void;
  onPermanentDeleted: (orderCode: string) => void;
  onNotify: (msg: string) => void;
}

const COLUMN_LABEL: Record<string, string> = {
  waiting: 'Đang chờ',
  shooting: 'Đang chụp',
  editing: 'Chờ chỉnh ảnh',
  waiting_print: 'Chờ in',
  printed: 'Đã in',
  awaiting_payment: 'Chờ thanh toán QR',
  cancelled: 'Đã hủy',
  expired: 'Hết hạn',
  deleted: 'Đã xóa mềm',
};

export function TrashArchiveModal({
  open,
  currentUser,
  refreshSignal,
  onClose,
  onRestored,
  onPermanentDeleted,
  onNotify,
}: TrashArchiveModalProps) {
  const [filter, setFilter] = useState<'all' | 'archived' | 'deleted'>('all');
  const [search, setSearch] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [counts, setCounts] = useState<TrashCounts>({ total: 0, archived: 0, deleted: 0 });
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Second confirmation state for Permanent Delete (Owner only)
  const [permTarget, setPermTarget] = useState<Order | null>(null);
  const [permPin, setPermPin] = useState('');
  const [permDeleteTempFiles, setPermDeleteTempFiles] = useState(false);
  const [permError, setPermError] = useState<string | null>(null);

  const isOwner = currentUser?.role === 'owner';

  const loadTrash = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    try {
      const res = await api.getTrashOrders(filter, search);
      setOrders(res.orders);
      setCounts(res.counts);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải danh sách Đã dọn / Thùng rác');
    } finally {
      setLoading(false);
    }
  }, [open, filter, search, onNotify]);

  useEffect(() => {
    if (open) {
      loadTrash();
    }
  }, [open, loadTrash, refreshSignal]);

  useEffect(() => {
    if (!open) {
      setPermTarget(null);
      setPermPin('');
      setPermDeleteTempFiles(false);
      setPermError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (permTarget) {
          setPermTarget(null);
          setPermError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, permTarget, onClose]);

  if (!open) return null;

  async function handleRestore(order: Order) {
    setBusyId(order.id);
    try {
      const res = await api.restoreOrder(order.id);
      onRestored(res.order, res.restore_note);
      await loadTrash();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể khôi phục đơn hàng');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmPermanentDelete(e: React.FormEvent) {
    e.preventDefault();
    if (!permTarget) return;
    setBusyId(permTarget.id);
    setPermError(null);
    try {
      await api.permanentDeleteOrder(permTarget.id, {
        actor_role: currentUser?.role ?? 'staff',
        confirm: true,
        staff_pin: permPin.trim(),
        delete_temp_files: permDeleteTempFiles,
      });
      const code = permTarget.order_code;
      setPermTarget(null);
      setPermPin('');
      setPermDeleteTempFiles(false);
      onPermanentDeleted(code);
      await loadTrash();
    } catch (err) {
      setPermError(err instanceof Error ? err.message : 'Không thể xóa vĩnh viễn đơn hàng');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="trash-archive-modal-title"
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="neo-card bg-[#FFFDF9] w-full max-w-4xl overflow-hidden my-auto flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white border-2 border-[#18181B] flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4 text-[#18181B]" />
            </div>
            <div className="min-w-0">
              <h2
                id="trash-archive-modal-title"
                className="text-base sm:text-lg font-black uppercase tracking-tight truncate"
              >
                ĐÃ DỌN / THÙNG RÁC ({counts.total})
              </h2>
              <p className="text-xs font-semibold text-zinc-800 truncate">
                Xem lại, khôi phục đơn bấm nhầm về bảng điều phối hoặc dọn sạch đơn test khỏi CSDL
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer hover:bg-[#FF9AA2] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter Bar */}
        <div className="px-5 py-3 bg-white border-b-2 border-[#18181B] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'all', label: `Tất cả (${counts.total})` },
                { key: 'archived', label: `Đã dọn · Giữ doanh thu (${counts.archived})` },
                { key: 'deleted', label: `Đã hủy · Trừ doanh thu (${counts.deleted})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`neo-btn px-3 py-1.5 text-xs ${
                  filter === tab.key
                    ? tab.key === 'deleted'
                      ? 'bg-[#FFE4E6]'
                      : tab.key === 'archived'
                        ? 'bg-[#A7F3D0]'
                        : 'bg-[#FFE066]'
                    : 'bg-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative sm:w-64">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã đơn, khách, SĐT..."
              className="neo-input w-full pl-8 pr-3 py-1.5 text-xs font-semibold"
            />
          </div>
        </div>

        {/* Second-step Permanent Delete Confirmation Banner */}
        {permTarget && (
          <form
            onSubmit={handleConfirmPermanentDelete}
            className="mx-5 mt-4 neo-card-sm bg-[#FFE4E6] p-4 space-y-3 shrink-0"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="text-sm font-black text-rose-950 uppercase">
                    Xác nhận xóa vĩnh viễn đơn {permTarget.order_code} khỏi CSDL
                  </div>
                  <p className="text-xs font-semibold text-rose-900">
                    Bản ghi đơn hàng <strong>{permTarget.customer_name}</strong> (
                    {formatVnd(permTarget.final_amount ?? permTarget.total_amount)}) sẽ bị xóa hoàn
                    toàn khỏi SQLite và <strong>KHÔNG thể khôi phục</strong>. Thư mục Google Drive
                    tuyệt đối không bị xóa.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPermTarget(null);
                  setPermError(null);
                }}
                className="w-7 h-7 rounded-lg bg-white border border-[#18181B] flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-[11px] font-black uppercase text-rose-950 mb-1">
                  Nhập mã PIN Quản trị (Chủ Studio) để xác nhận
                </label>
                <input
                  type="password"
                  required
                  value={permPin}
                  onChange={(e) => setPermPin(e.target.value)}
                  placeholder="Mã PIN cài đặt (mặc định: 123456)"
                  className="neo-input w-full px-3 py-1.5 text-xs font-black tracking-widest"
                />
              </div>

              <label className="flex items-start gap-2 text-xs font-semibold text-rose-950 cursor-pointer select-none pt-3 sm:pt-4">
                <input
                  type="checkbox"
                  checked={permDeleteTempFiles}
                  onChange={(e) => setPermDeleteTempFiles(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-rose-600 cursor-pointer shrink-0"
                />
                <span>Xóa luôn ảnh tạm trên máy chủ (tắt mặc định)</span>
              </label>
            </div>

            {permError && (
              <div className="p-2 rounded-lg bg-white border border-rose-600 text-rose-700 text-xs font-bold">
                {permError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPermTarget(null);
                  setPermError(null);
                }}
                className="neo-btn bg-white px-3.5 py-1.5 text-xs"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busyId === permTarget.id || !permPin.trim()}
                className="neo-btn bg-rose-600 text-white px-4 py-1.5 text-xs flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {busyId === permTarget.id ? 'Đang xóa...' : 'Xác nhận xóa vĩnh viễn khỏi CSDL'}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* List Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-3">
          {loading ? (
            <div className="py-12 text-center text-sm font-bold text-zinc-500">
              Đang tải danh sách...
            </div>
          ) : orders.length === 0 ? (
            <div className="border-2 border-dashed border-zinc-300 rounded-xl p-10 text-center space-y-1.5">
              <div className="text-sm font-black text-zinc-500">
                Chưa có đơn hàng nào trong mục Đã dọn / Thùng rác
              </div>
              <p className="text-xs font-semibold text-zinc-400">
                Các đơn bạn ẩn khỏi bảng Kanban hoặc hủy/xóa mềm sẽ hiển thị tại đây để khôi phục
                nhanh.
              </p>
            </div>
          ) : (
            orders.map((ord) => {
              const isSoftDeleted = Boolean(ord.deleted_at);
              const originalColumn = isSoftDeleted
                ? COLUMN_LABEL[ord.previous_status ?? 'waiting'] ?? ord.previous_status ?? 'Đang chờ'
                : COLUMN_LABEL[ord.status] ?? ord.status;
              const actionTime = isSoftDeleted ? ord.deleted_at : ord.archived_at;
              const amount = ord.final_amount ?? ord.total_amount;

              return (
                <article
                  key={ord.id}
                  className={`neo-card-sm p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                    isSoftDeleted ? 'bg-[#FFF1F2]' : 'bg-white'
                  }`}
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-black text-sm text-[#18181B]">{ord.order_code}</span>
                      {ord.pin_code && (
                        <span className="px-2 py-0.5 rounded-md bg-[#FFF8E7] border border-[#18181B] text-[11px] font-black">
                          PIN: {formatPin(ord.pin_code)}
                        </span>
                      )}
                      {isSoftDeleted ? (
                        <span className="px-2 py-0.5 rounded-md bg-[#FECDD3] border border-[#18181B] text-[11px] font-black text-rose-900">
                          Đã hủy &amp; Xóa mềm · Trừ doanh thu ({ord.payment_status})
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-[#A7F3D0] border border-[#18181B] text-[11px] font-black text-emerald-950 inline-flex items-center gap-1">
                          <Archive className="w-3 h-3" /> Đã dọn khỏi bảng · Giữ doanh thu
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-white border border-zinc-400 text-[11px] font-bold text-zinc-700">
                        Cột cũ: {originalColumn}
                      </span>
                    </div>

                    <div className="text-xs font-semibold text-zinc-700 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span>
                        Khách: <strong className="text-[#18181B]">{ord.customer_name}</strong> (
                        {maskPhone(ord.customer_phone)})
                      </span>
                      <span>Gói: {ord.package_name_snapshot}</span>
                      <span>
                        Số tiền:{' '}
                        <strong className={isSoftDeleted ? 'line-through text-rose-700' : 'text-emerald-800'}>
                          {formatVnd(amount)}
                        </strong>{' '}
                        ({ord.payment_method === 'VIETQR' ? 'VietQR' : 'Tiền mặt'})
                      </span>
                      {actionTime && (
                        <span className="text-zinc-500">
                          {isSoftDeleted ? 'Xóa lúc' : 'Dọn lúc'}: {formatClockTime(actionTime)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === ord.id}
                      onClick={() => handleRestore(ord)}
                      className="neo-btn bg-[#A7F3D0] px-3 py-2 text-xs flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Khôi phục lên bảng</span>
                    </button>

                    {isOwner ? (
                      <button
                        type="button"
                        disabled={busyId === ord.id}
                        onClick={() => {
                          setPermTarget(ord);
                          setPermPin('');
                          setPermDeleteTempFiles(false);
                          setPermError(null);
                        }}
                        className="neo-btn bg-[#FFE4E6] hover:bg-[#FECDD3] text-rose-900 px-3 py-2 text-xs flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Xóa vĩnh viễn khỏi CSDL</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled
                        title="Chỉ vai trò Chủ Studio (Admin) mới được xóa vĩnh viễn khỏi CSDL"
                        className="neo-btn bg-zinc-100 text-zinc-500 px-3 py-2 text-xs flex items-center gap-1.5"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Xóa vĩnh viễn (Chỉ Chủ Studio)</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Footer Info */}
        <div className="px-5 py-2.5 bg-white border-t-2 border-[#18181B] flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-zinc-600 shrink-0">
          <span>
            Vai trò hiện tại:{' '}
            <strong className="text-[#18181B]">
              {currentUser
                ? `${currentUser.name} (${currentUser.role === 'owner' ? 'Chủ Studio / Admin' : 'Nhân viên'})`
                : 'Chưa xác định'}
            </strong>
            {!isOwner && ' · Chuyển sang tài khoản Chủ Studio ở thanh trên cùng để mở quyền xóa vĩnh viễn.'}
          </span>
          <button type="button" onClick={onClose} className="neo-btn bg-[#FFF8E7] px-3 py-1 text-xs">
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
