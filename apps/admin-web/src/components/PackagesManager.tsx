import { useMemo, useState } from 'react';
import { Camera, Clock, Edit3, Eye, EyeOff, Plus, Users, X } from 'lucide-react';
import type { PackageMode, PhotoPackage } from '@selfbooth/shared';
import { api } from '../lib/api';
import { formatVnd } from '../lib/format';

interface PackagesManagerProps {
  packages: PhotoPackage[];
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

type StatusFilter = 'all' | 'active' | 'hidden';
type ModeFilter = 'all' | PackageMode;

const PASTEL_COLORS = ['#FFE066', '#FBCFE8', '#93C5FD', '#A7F3D0', '#D8B4FE'];

const STATUS_PILLS: Array<{
  key: StatusFilter;
  title: string;
  pastelBg: string;
  dotColor: string;
}> = [
  { key: 'all', title: 'Tất cả', pastelBg: '#D8B4FE', dotColor: '#9333EA' },
  { key: 'active', title: 'Đang bật', pastelBg: '#A7F3D0', dotColor: '#059669' },
  { key: 'hidden', title: 'Đang ẩn', pastelBg: '#FFE066', dotColor: '#CA8A04' },
];

const EMPTY_FORM = {
  name: '',
  description: '',
  mode: 'time' as PackageMode,
  duration_minutes: 15,
  max_shots: 40,
  selectable_photos: 4,
  included_prints: 2,
  default_people: 2,
  extra_person_fee: 30000,
  extra_print_fee: 25000,
  base_price: 120000,
  badge_color: '#FFE066',
  status: 'active' as const,
  sort_order: 10,
};

export function PackagesManager({ packages, onRefresh, onNotify }: PackagesManagerProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [editing, setEditing] = useState<PhotoPackage | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const counts = useMemo(() => {
    const active = packages.filter((p) => p.status === 'active').length;
    const hidden = packages.length - active;
    return { all: packages.length, active, hidden };
  }, [packages]);

  const filteredPackages = useMemo(() => {
    return packages.filter((pkg) => {
      if (statusFilter === 'active' && pkg.status !== 'active') return false;
      if (statusFilter === 'hidden' && pkg.status !== 'hidden') return false;
      if (modeFilter !== 'all' && pkg.mode !== modeFilter) return false;
      return true;
    });
  }, [packages, statusFilter, modeFilter]);

  function openCreate() {
    setEditing(null);
    setForm({ ...EMPTY_FORM, sort_order: packages.length + 1 });
    setShowForm(true);
  }

  function openEdit(pkg: PhotoPackage) {
    setEditing(pkg);
    setForm({
      name: pkg.name,
      description: pkg.description,
      mode: pkg.mode,
      duration_minutes: pkg.duration_minutes,
      max_shots: pkg.max_shots,
      selectable_photos: pkg.selectable_photos,
      included_prints: pkg.included_prints,
      default_people: pkg.default_people,
      extra_person_fee: pkg.extra_person_fee,
      extra_print_fee: pkg.extra_print_fee,
      base_price: pkg.base_price,
      badge_color: pkg.badge_color,
      status: pkg.status as 'active',
      sort_order: pkg.sort_order,
    });
    setShowForm(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await api.updatePackage(editing.id, form);
        onNotify(`Đã cập nhật gói "${form.name}"`);
      } else {
        await api.createPackage(form);
        onNotify(`Đã tạo gói chụp mới "${form.name}"`);
      }
      setShowForm(false);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu gói chụp');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(pkg: PhotoPackage) {
    const next = pkg.status === 'active' ? 'hidden' : 'active';
    await api.togglePackageStatus(pkg.id, next);
    onNotify(
      next === 'active'
        ? `Đã mở bán "${pkg.name}"`
        : `Đã ẩn gói "${pkg.name}" (không xóa dữ liệu cũ)`
    );
    onRefresh();
  }

  const activePillMeta = STATUS_PILLS.find((p) => p.key === statusFilter) ?? STATUS_PILLS[0];

  return (
    <div className="space-y-4">
      {/* Row 1: Header & Primary Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        <div>
          <h1 className="text-xl lg:text-2xl font-black tracking-tight uppercase">
            QUẢN LÝ GÓI CHỤP
          </h1>
          <p className="text-sm text-zinc-600 font-medium mt-0.5">
            Tổng <strong className="text-[#18181B]">{counts.all} gói</strong> · Đang bật:{' '}
            <strong className="text-emerald-700">{counts.active}</strong> · Đang ẩn:{' '}
            <strong className="text-zinc-700">{counts.hidden}</strong> · Hỗ trợ tính theo thời gian
            hoặc số ảnh chụp
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openCreate}
            className="neo-btn bg-[#FF9AA2] px-4 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" strokeWidth={3} />
            <span>Thêm gói chụp</span>
          </button>
        </div>
      </div>

      {/* Row 2: 3 Full-Width Status Filter Pills */}
      <div
        role="tablist"
        aria-label="Lọc trạng thái gói chụp"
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
            Đang hiển thị: <strong>{activePillMeta.title}</strong> ({filteredPackages.length} gói)
          </span>
        </div>

        <div className="inline-flex items-center rounded-xl border-2 border-[#18181B] bg-[#FFFDF9] p-0.5">
          {(
            [
              { key: 'all', label: 'Tất cả chế độ' },
              { key: 'time', label: 'Theo thời gian' },
              { key: 'count', label: 'Theo số ảnh' },
            ] as Array<{ key: ModeFilter; label: string }>
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setModeFilter(opt.key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                modeFilter === opt.key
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
      {filteredPackages.length === 0 ? (
        <div className="border-2 border-dashed border-zinc-300 rounded-2xl bg-white/75 py-14 px-6 text-center">
          <p className="text-sm font-bold text-zinc-500">Không có gói chụp nào ở mục này.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
          {filteredPackages.map((pkg) => {
            const isHidden = pkg.status === 'hidden';
            const stripColor = isHidden ? '#E4E4E7' : pkg.badge_color || '#FFE066';
            return (
              <article
                key={pkg.id}
                className={`neo-card-sm bg-white overflow-hidden flex flex-col justify-between transition-transform hover:-translate-y-0.5 ${
                  isHidden ? 'opacity-75' : ''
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
                      <div className="min-w-0">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FFFDF9] border border-[#18181B] text-[11px] font-black mb-1.5 whitespace-nowrap">
                          {pkg.mode === 'time' ? (
                            <>
                              <Clock className="w-3 h-3" /> Theo thời gian
                            </>
                          ) : (
                            <>
                              <Camera className="w-3 h-3" /> Theo số ảnh
                            </>
                          )}
                        </span>
                        <h2 className="text-lg font-black text-[#18181B] leading-snug">
                          {pkg.name}
                        </h2>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg border border-[#18181B] text-[11px] font-black whitespace-nowrap shrink-0 ${
                          isHidden ? 'bg-zinc-200 text-zinc-700' : 'bg-[#A7F3D0] text-[#18181B]'
                        }`}
                      >
                        {isHidden ? 'Đang ẩn' : 'Đang bật'}
                      </span>
                    </div>

                    <div className="text-2xl font-black tracking-tight text-[#18181B] whitespace-nowrap">
                      {formatVnd(pkg.base_price)}
                    </div>

                    {pkg.description && (
                      <p className="text-xs text-zinc-600 font-medium leading-relaxed">
                        {pkg.description}
                      </p>
                    )}

                    <div className="bg-[#FFFDF9] rounded-xl border border-[#18181B] p-3 text-xs space-y-1.5 font-semibold">
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-600 whitespace-nowrap">Định mức chụp:</span>
                        <strong className="text-right whitespace-nowrap">
                          {pkg.mode === 'time'
                            ? `${pkg.duration_minutes} phút (tối đa ${pkg.max_shots} tấm)`
                            : `${pkg.max_shots} tấm (~${pkg.duration_minutes} phút)`}
                        </strong>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-600 whitespace-nowrap">Ảnh chọn / Tờ in:</span>
                        <strong className="whitespace-nowrap">
                          {pkg.selectable_photos} ảnh · {pkg.included_prints} tờ in
                        </strong>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="flex items-center gap-1 text-zinc-600 whitespace-nowrap">
                          <Users className="w-3 h-3" /> Mặc định:
                        </span>
                        <strong className="whitespace-nowrap">{pkg.default_people} người</strong>
                      </div>
                      <div className="flex justify-between gap-2 text-zinc-600">
                        <span className="whitespace-nowrap">Phụ thu người / in thêm:</span>
                        <span className="font-bold text-[#18181B] whitespace-nowrap">
                          +{formatVnd(pkg.extra_person_fee)} / +{formatVnd(pkg.extra_print_fee)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-zinc-200 flex gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(pkg)}
                      className="neo-btn flex-1 bg-white py-2 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Chỉnh sửa</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(pkg)}
                      className={`neo-btn px-3.5 py-2 text-xs flex items-center gap-1.5 whitespace-nowrap ${
                        isHidden ? 'bg-[#A7F3D0]' : 'bg-[#FFE066]'
                      }`}
                    >
                      {isHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      <span>{isHidden ? 'Mở bán' : 'Ẩn gói'}</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setShowForm(false)}
        >
          <div
            className="neo-card bg-[#FFFDF9] w-full max-w-xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between">
              <h2 className="font-black text-base uppercase">
                {editing ? `Sửa gói: ${editing.name}` : 'Tạo gói chụp mới'}
              </h2>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black uppercase mb-1">Tên gói chụp *</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="VD: Gói VIP Sinh Nhật"
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase mb-1">Giá gốc (VND) *</label>
                  <input
                    required
                    type="number"
                    min={0}
                    step={5000}
                    value={form.base_price}
                    onChange={(e) => setForm({ ...form, base_price: Number(e.target.value) })}
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-black uppercase mb-1">Chế độ tính gói</label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, mode: 'time' })}
                    className={`neo-btn py-2 text-xs ${form.mode === 'time' ? 'bg-[#A5D8FF]' : 'bg-white'}`}
                  >
                    ⏱️ Chụp theo thời gian (Phút)
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, mode: 'count' })}
                    className={`neo-btn py-2 text-xs ${form.mode === 'count' ? 'bg-[#A7F3D0]' : 'bg-white'}`}
                  >
                    📸 Chụp theo số lượng ảnh
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] font-black mb-1">Số phút</label>
                  <input
                    type="number"
                    min={1}
                    value={form.duration_minutes}
                    onChange={(e) => setForm({ ...form, duration_minutes: Number(e.target.value) })}
                    className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-black mb-1">Tối đa (tấm)</label>
                  <input
                    type="number"
                    min={1}
                    value={form.max_shots}
                    onChange={(e) => setForm({ ...form, max_shots: Number(e.target.value) })}
                    className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-black mb-1">Ảnh chọn</label>
                  <input
                    type="number"
                    min={1}
                    value={form.selectable_photos}
                    onChange={(e) => setForm({ ...form, selectable_photos: Number(e.target.value) })}
                    className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-black mb-1">Số tờ in</label>
                  <input
                    type="number"
                    min={0}
                    value={form.included_prints}
                    onChange={(e) => setForm({ ...form, included_prints: Number(e.target.value) })}
                    className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-black mb-1">Người mặc định</label>
                  <input
                    type="number"
                    min={1}
                    value={form.default_people}
                    onChange={(e) => setForm({ ...form, default_people: Number(e.target.value) })}
                    className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-black mb-1">Phụ thu người (đ)</label>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    value={form.extra_person_fee}
                    onChange={(e) => setForm({ ...form, extra_person_fee: Number(e.target.value) })}
                    className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-black mb-1">Phí in thêm (đ)</label>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    value={form.extra_print_fee}
                    onChange={(e) => setForm({ ...form, extra_print_fee: Number(e.target.value) })}
                    className="neo-input w-full px-2.5 py-1.5 text-sm font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-black uppercase mb-1">Mô tả ngắn</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="neo-input w-full px-3 py-2 text-sm"
                />
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-black uppercase">Dải màu thẻ:</span>
                {PASTEL_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setForm({ ...form, badge_color: color })}
                    style={{ backgroundColor: color }}
                    className={`w-7 h-7 rounded-full border-2 border-[#18181B] cursor-pointer ${
                      form.badge_color === color ? 'ring-2 ring-offset-2 ring-[#18181B]' : ''
                    }`}
                  />
                ))}
              </div>

              <button
                type="submit"
                disabled={saving}
                className="neo-btn w-full bg-[#A7F3D0] py-2.5 text-sm"
              >
                {saving ? 'Đang lưu...' : editing ? 'Lưu thay đổi' : 'Tạo gói chụp'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
