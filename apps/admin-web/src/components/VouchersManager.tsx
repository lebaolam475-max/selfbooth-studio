import { useMemo, useState } from 'react';
import { History, Percent, Plus, Tag, ToggleLeft, ToggleRight, X } from 'lucide-react';
import type { DiscountType, Voucher, VoucherUsage } from '@selfbooth/shared';
import { api } from '../lib/api';
import { formatVnd } from '../lib/format';

interface VouchersManagerProps {
  vouchers: Voucher[];
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

type VoucherStatusFilter = 'all' | 'active' | 'inactive';
type TypeFilter = 'all' | DiscountType;

const STATUS_PILLS: Array<{
  key: VoucherStatusFilter;
  title: string;
  pastelBg: string;
  dotColor: string;
}> = [
  { key: 'all', title: 'Tất cả', pastelBg: '#D8B4FE', dotColor: '#9333EA' },
  { key: 'active', title: 'Đang bật', pastelBg: '#A7F3D0', dotColor: '#059669' },
  { key: 'inactive', title: 'Đang ẩn / Hết hạn', pastelBg: '#FBCFE8', dotColor: '#DB2777' },
];

function isVoucherExpired(v: Voucher): boolean {
  if (!v.expires_at) return false;
  const ts = Date.parse(v.expires_at);
  return Number.isFinite(ts) && ts < Date.now();
}

function isVoucherActiveUsable(v: Voucher): boolean {
  if (!v.is_active) return false;
  if (isVoucherExpired(v)) return false;
  if (v.usage_limit !== null && v.usage_limit !== undefined && v.used_count >= v.usage_limit) {
    return false;
  }
  return true;
}

export function VouchersManager({ vouchers, onRefresh, onNotify }: VouchersManagerProps) {
  const [statusFilter, setStatusFilter] = useState<VoucherStatusFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [discountType, setDiscountType] = useState<DiscountType>('percent');
  const [discountValue, setDiscountValue] = useState(15);
  const [minOrderAmount, setMinOrderAmount] = useState(100000);
  const [maxDiscountAmount, setMaxDiscountAmount] = useState<string>('50000');
  const [usageLimit, setUsageLimit] = useState<string>('50');
  const [expiresAt, setExpiresAt] = useState('2027-12-31');
  const [usagesModal, setUsagesModal] = useState<{
    voucher: Voucher;
    usages: VoucherUsage[];
  } | null>(null);

  const counts = useMemo(() => {
    const active = vouchers.filter(isVoucherActiveUsable).length;
    const inactive = vouchers.length - active;
    return { all: vouchers.length, active, inactive };
  }, [vouchers]);

  const filteredVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      const usable = isVoucherActiveUsable(v);
      if (statusFilter === 'active' && !usable) return false;
      if (statusFilter === 'inactive' && usable) return false;
      if (typeFilter !== 'all' && v.discount_type !== typeFilter) return false;
      return true;
    });
  }, [vouchers, statusFilter, typeFilter]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.createVoucher({
        code: code.trim().toUpperCase(),
        description,
        discount_type: discountType,
        discount_value: discountValue,
        min_order_amount: minOrderAmount,
        max_discount_amount:
          discountType === 'percent' && maxDiscountAmount ? Number(maxDiscountAmount) : null,
        usage_limit: usageLimit ? Number(usageLimit) : null,
        expires_at: expiresAt ? `${expiresAt}T23:59:59` : null,
        is_active: 1,
      });
      onNotify(`Đã tạo mã giảm giá ${code.trim().toUpperCase()}`);
      setCode('');
      setDescription('');
      setShowCreate(false);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi tạo mã giảm giá');
    }
  }

  async function handleToggle(v: Voucher) {
    await api.updateVoucher(v.id, { is_active: v.is_active ? 0 : 1 });
    onNotify(v.is_active ? `Đã tạm khóa mã ${v.code}` : `Đã kích hoạt lại mã ${v.code}`);
    onRefresh();
  }

  async function openUsages(v: Voucher) {
    const res = await api.getVoucherUsages(v.id);
    setUsagesModal({ voucher: v, usages: res.usages });
  }

  const activePillMeta = STATUS_PILLS.find((p) => p.key === statusFilter) ?? STATUS_PILLS[0];

  return (
    <div className="space-y-4">
      {/* Row 1: Header & Primary Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        <div>
          <h1 className="text-xl lg:text-2xl font-black tracking-tight uppercase">
            KHUYẾN MẠI &amp; MÃ GIẢM GIÁ (VOUCHER)
          </h1>
          <p className="text-sm text-zinc-600 font-medium mt-0.5">
            Tổng <strong className="text-[#18181B]">{counts.all} mã</strong> · Đang bật:{' '}
            <strong className="text-emerald-700">{counts.active}</strong> · Đang ẩn / Hết hạn:{' '}
            <strong className="text-zinc-700">{counts.inactive}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="neo-btn bg-[#D8B4FE] px-4 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" strokeWidth={3} />
            <span>Tạo mã khuyến mại</span>
          </button>
        </div>
      </div>

      {/* Row 2: 3 Full-Width Status Filter Pills */}
      <div
        role="tablist"
        aria-label="Lọc trạng thái khuyến mại"
        className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
      >
        {STATUS_PILLS.map((pill) => {
          const isSelected = statusFilter === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setStatusFilter(pill.key)}
              style={isSelected ? { backgroundColor: pill.pastelBg } : undefined}
              className={`relative px-4 py-3 rounded-xl border-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${
                isSelected
                  ? 'border-[#18181B] shadow-[3px_3px_0_#18181B] -translate-y-0.5'
                  : 'bg-white border-[#18181B] shadow-[2px_2px_0_#18181B] hover:bg-zinc-50 hover:-translate-y-0.5'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="inline-flex rounded-full h-3 w-3 border border-[#18181B] shrink-0"
                  style={{ backgroundColor: pill.dotColor }}
                />
                <span className="font-black text-sm lg:text-[15px] text-[#18181B] truncate">
                  {pill.title}
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-lg text-xs font-black border-[1.5px] border-[#18181B] shrink-0 whitespace-nowrap ${
                  isSelected ? 'bg-white text-[#18181B]' : 'bg-[#FFFDF9] text-[#18181B]'
                }`}
              >
                {counts[pill.key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Row 3: Sub-filter Bar */}
      <div className="neo-card-sm bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#18181B]">
          <span
            className="w-3 h-3 rounded-full border border-[#18181B] shrink-0"
            style={{ backgroundColor: activePillMeta.pastelBg }}
          />
          <span>
            Đang hiển thị: <strong>{activePillMeta.title}</strong> ({filteredVouchers.length} mã)
          </span>
        </div>

        <div className="inline-flex items-center rounded-xl border-2 border-[#18181B] bg-[#FFFDF9] p-0.5">
          {(
            [
              { key: 'all', label: 'Tất cả loại' },
              { key: 'percent', label: 'Giảm theo %' },
              { key: 'fixed', label: 'Giảm tiền mặt' },
            ] as Array<{ key: TypeFilter; label: string }>
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setTypeFilter(opt.key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                typeFilter === opt.key
                  ? 'bg-[#18181B] text-[#FFE066]'
                  : 'text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 3-Column White Card Grid (Matching Tab 1 Order Cards) */}
      {filteredVouchers.length === 0 ? (
        <div className="border-2 border-dashed border-zinc-300 rounded-2xl bg-white/75 py-14 px-6 text-center">
          <p className="text-sm font-bold text-zinc-500">Không có mã khuyến mại nào ở mục này.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
          {filteredVouchers.map((v) => {
            const active = Boolean(v.is_active);
            const expired = isVoucherExpired(v);
            const usable = isVoucherActiveUsable(v);
            const stripColor = !usable
              ? '#E4E4E7'
              : v.discount_type === 'percent'
                ? '#D8B4FE'
                : '#FFE066';

            return (
              <article
                key={v.id}
                className={`neo-card-sm bg-white overflow-hidden flex flex-col justify-between transition-transform hover:-translate-y-0.5 ${
                  usable ? '' : 'opacity-75'
                }`}
              >
                {/* Thin Pastel Top Strip */}
                <div
                  className="h-2 w-full border-b-[1.5px] border-[#18181B]"
                  style={{ backgroundColor: stripColor }}
                />

                <div className="p-4 flex-1 flex flex-col justify-between gap-3.5">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-[#FFE066] border-2 border-[#18181B] flex items-center justify-center shrink-0">
                          {v.discount_type === 'percent' ? (
                            <Percent className="w-4 h-4" strokeWidth={2.5} />
                          ) : (
                            <Tag className="w-4 h-4" strokeWidth={2.5} />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-black text-lg tracking-wide text-[#18181B] whitespace-nowrap">
                              {v.code}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md border border-[#18181B] text-[10px] font-black whitespace-nowrap ${
                                usable
                                  ? 'bg-[#A7F3D0]'
                                  : expired
                                    ? 'bg-[#FBCFE8]'
                                    : 'bg-zinc-200'
                              }`}
                            >
                              {usable ? 'Đang bật' : expired ? 'Hết hạn' : 'Đang ẩn'}
                            </span>
                          </div>
                          <div className="text-xs font-bold text-emerald-700 mt-0.5">
                            {v.discount_type === 'percent'
                              ? `Giảm ${v.discount_value}%${v.max_discount_amount ? ` (tối đa ${formatVnd(v.max_discount_amount)})` : ''}`
                              : `Giảm thẳng ${formatVnd(v.discount_value)}`}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggle(v)}
                        className="cursor-pointer text-[#18181B] shrink-0"
                        title={active ? 'Tạm khóa' : 'Kích hoạt'}
                      >
                        {active ? (
                          <ToggleRight className="w-8 h-8 text-emerald-600" />
                        ) : (
                          <ToggleLeft className="w-8 h-8 text-zinc-400" />
                        )}
                      </button>
                    </div>

                    {v.description && (
                      <p className="text-xs text-zinc-600 font-medium">{v.description}</p>
                    )}

                    <div className="bg-[#FFFDF9] rounded-xl border border-[#18181B] p-3 text-xs space-y-1.5 font-semibold">
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-600 whitespace-nowrap">Đơn tối thiểu:</span>
                        <strong className="whitespace-nowrap">{formatVnd(v.min_order_amount)}</strong>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-600 whitespace-nowrap">Đã dùng / Giới hạn:</span>
                        <strong className="whitespace-nowrap">
                          {v.used_count} / {v.usage_limit ?? '∞'} lượt
                        </strong>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-600 whitespace-nowrap">Hạn sử dụng:</span>
                        <strong className="whitespace-nowrap">
                          {v.expires_at
                            ? new Date(v.expires_at).toLocaleDateString('vi-VN')
                            : 'Không giới hạn'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-zinc-200">
                    <button
                      type="button"
                      onClick={() => openUsages(v)}
                      className="neo-btn w-full bg-[#FFF8E7] py-2 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>Xem lịch sử sử dụng ({v.used_count})</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create Voucher Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => setShowCreate(false)}
        >
          <div
            className="neo-card bg-[#FFFDF9] w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#D8B4FE] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between">
              <h2 className="font-black text-base uppercase">Tạo mã Voucher mới</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="p-5 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black uppercase mb-1">Mã Voucher *</label>
                  <input
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="VD: NOEL2026"
                    className="neo-input w-full px-3 py-2 text-sm font-black uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase mb-1">Loại giảm</label>
                  <select
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as DiscountType)}
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  >
                    <option value="percent">Giảm theo %</option>
                    <option value="fixed">Giảm tiền mặt (VND)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black uppercase mb-1">
                    {discountType === 'percent' ? 'Phần trăm giảm (%)' : 'Số tiền giảm (VND)'}
                  </label>
                  <input
                    required
                    type="number"
                    min={1}
                    max={discountType === 'percent' ? 100 : undefined}
                    value={discountValue}
                    onChange={(e) => setDiscountValue(Number(e.target.value))}
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase mb-1">
                    Đơn tối thiểu (VND)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    value={minOrderAmount}
                    onChange={(e) => setMinOrderAmount(Number(e.target.value))}
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                {discountType === 'percent' && (
                  <div>
                    <label className="block text-[11px] font-black mb-1">Giảm tối đa (đ)</label>
                    <input
                      type="number"
                      min={0}
                      value={maxDiscountAmount}
                      onChange={(e) => setMaxDiscountAmount(e.target.value)}
                      className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-black mb-1">Giới hạn lượt</label>
                  <input
                    type="number"
                    min={1}
                    value={usageLimit}
                    onChange={(e) => setUsageLimit(e.target.value)}
                    placeholder="Không giới hạn"
                    className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-black mb-1">Ngày hết hạn</label>
                  <input
                    type="date"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-black uppercase mb-1">Mô tả</label>
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="VD: Khuyến mại cuối tuần cho khách đặt sớm"
                  className="neo-input w-full px-3 py-2 text-sm"
                />
              </div>

              <button type="submit" className="neo-btn w-full bg-[#A7F3D0] py-2.5 text-sm">
                Lưu mã giảm giá
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Usage History Modal */}
      {usagesModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => setUsagesModal(null)}
        >
          <div
            className="neo-card bg-[#FFFDF9] w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between">
              <h2 className="font-black text-base">Lịch sử dùng mã: {usagesModal.voucher.code}</h2>
              <button
                type="button"
                onClick={() => setUsagesModal(null)}
                className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 max-h-80 overflow-y-auto space-y-2">
              {usagesModal.usages.length === 0 ? (
                <div className="text-center py-8 text-xs font-bold text-zinc-400">
                  Chưa có đơn hàng nào sử dụng mã này.
                </div>
              ) : (
                usagesModal.usages.map((u) => (
                  <div
                    key={u.id}
                    className="neo-card-sm bg-white px-3.5 py-2.5 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-black">
                        {u.customer_name} · {u.order_code || u.order_id}
                      </div>
                      <div className="text-zinc-500">
                        {u.customer_phone} · {new Date(u.used_at).toLocaleString('vi-VN')}
                      </div>
                    </div>
                    <strong className="text-emerald-700 font-black whitespace-nowrap">
                      -{formatVnd(u.discount_amount)}
                    </strong>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
