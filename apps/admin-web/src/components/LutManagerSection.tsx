import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  FileCode2,
  Image as ImageIcon,
  Loader2,
  Palette,
  Pencil,
  SlidersHorizontal,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ColorPreset, LutSampleImageInfo } from '@selfbooth/shared';
import { api } from '../lib/api';

interface LutManagerSectionProps {
  presets: ColorPreset[];
  sampleImage: LutSampleImageInfo | null;
  onSampleImageChange: (sample: LutSampleImageInfo) => void;
  onRefresh: () => void | Promise<void>;
  onNotify: (msg: string) => void;
}

export function LutManagerSection({
  presets,
  sampleImage,
  onSampleImageChange,
  onRefresh,
  onNotify,
}: LutManagerSectionProps) {
  const [uploadingLut, setUploadingLut] = useState(false);
  const [uploadingSample, setUploadingSample] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Quick inline rename state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const skipRenameBlurRef = useRef(false);

  // Before/After preview panel state
  const [previewPresetId, setPreviewPresetId] = useState<string | null>(null);
  const [splitPercent, setSplitPercent] = useState(50);
  const [intensity, setIntensity] = useState(100);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  // Delete confirmation modal state
  const [confirmDeletePreset, setConfirmDeletePreset] = useState<ColorPreset | null>(null);
  const [deleting, setDeleting] = useState(false);

  const lutInputRef = useRef<HTMLInputElement | null>(null);
  const sampleInputRef = useRef<HTMLInputElement | null>(null);
  const compareBoxRef = useRef<HTMLDivElement | null>(null);

  const previewPreset = presets.find((p) => p.id === previewPresetId) ?? null;

  // If the currently previewed preset was removed, close the preview panel cleanly
  useEffect(() => {
    if (previewPresetId && !presets.some((p) => p.id === previewPresetId)) {
      setPreviewPresetId(null);
    }
  }, [presets, previewPresetId]);

  // Reset split & intensity whenever switching to a different LUT preview
  useEffect(() => {
    if (previewPresetId) {
      setSplitPercent(50);
      setIntensity(100);
    }
  }, [previewPresetId]);

  // Pointer drag for the Before/After split divider
  useEffect(() => {
    if (!isDraggingSplit) return;

    function updateFromClientX(clientX: number) {
      const box = compareBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      setSplitPercent(Math.max(4, Math.min(96, pct)));
    }

    function onPointerMove(e: PointerEvent) {
      updateFromClientX(e.clientX);
    }
    function onPointerUp() {
      setIsDraggingSplit(false);
    }

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [isDraggingSplit]);

  async function handleUploadCube(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLut(true);
    try {
      const res = await api.uploadPresetCube(file);
      if (res.sample_image) onSampleImageChange(res.sample_image);
      onNotify(`Đã nạp bộ màu .cube "${res.preset.name}" (${res.lut_size}-point 3D LUT)!`);
      await onRefresh();
      setPreviewPresetId(res.preset.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'File .cube không hợp lệ');
    } finally {
      setUploadingLut(false);
      e.target.value = '';
    }
  }

  async function handleUploadSampleImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingSample(true);
    try {
      const res = await api.uploadLutSampleImage(file);
      onSampleImageChange(res.sample_image);
      onNotify('Đã cập nhật ảnh mẫu thử! Đang áp lại màu thực tế cho tất cả bộ LUT.');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải lên ảnh mẫu thử');
    } finally {
      setUploadingSample(false);
      e.target.value = '';
    }
  }

  async function handleTogglePreset(p: ColorPreset) {
    setBusyId(p.id);
    try {
      await api.updatePreset(p.id, { is_active: p.is_active ? 0 : 1 });
      onNotify(
        p.is_active
          ? `Đã ẩn bộ màu "${p.name}" khỏi điện thoại khách`
          : `Đã bật bộ màu "${p.name}" cho khách chọn`
      );
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật bộ màu');
    } finally {
      setBusyId(null);
    }
  }

  function startRename(preset: ColorPreset) {
    skipRenameBlurRef.current = false;
    setRenamingId(preset.id);
    setRenameDraft(preset.name);
  }

  async function commitRename(preset: ColorPreset) {
    if (renamingId !== preset.id) return;
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed || trimmed === preset.name) return;

    setBusyId(preset.id);
    try {
      await api.updatePreset(preset.id, { name: trimmed });
      onNotify(`Đã đổi tên bộ màu thành "${trimmed}"`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi đổi tên bộ màu');
    } finally {
      setBusyId(null);
    }
  }

  async function executeDeletePreset() {
    if (!confirmDeletePreset || deleting) return;
    const target = confirmDeletePreset;
    setDeleting(true);
    setBusyId(target.id);
    try {
      const res = await api.deleteLut(target.id);
      if (previewPresetId === target.id) {
        setPreviewPresetId(null);
      }
      setConfirmDeletePreset(null);
      onNotify(res.message || `Đã xóa bộ màu "${target.name}".`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa bộ màu');
    } finally {
      setDeleting(false);
      setBusyId(null);
    }
  }

  function handleComparePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const box = compareBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    if (rect.width > 0) {
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitPercent(Math.max(4, Math.min(96, pct)));
    }
    setIsDraggingSplit(true);
  }

  const originalSampleUrl = sampleImage?.url || '/uploads/luts/_sample_default.jpg';

  return (
    <section className="neo-card-sm bg-white overflow-hidden">
      <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FBCFE8]" />
      {/* Section Header */}
      <div className="px-4 py-3 border-b-2 border-[#18181B] bg-[#FFFDF9] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#FFE4EC] border-2 border-[#18181B] flex items-center justify-center shrink-0">
            <Palette className="w-4 h-4 text-[#18181B]" />
          </div>
          <div>
            <h2 className="text-sm lg:text-base font-black uppercase tracking-tight">
              BỘ MÀU .CUBE 3D LUT ({presets.length})
            </h2>
            <p className="text-[11px] font-semibold text-zinc-500">
              Xem trước màu áp đúng thuật toán 3D LUT .cube giống 100% ảnh in 300 DPI · Bấm vào tên để sửa nhanh
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={sampleInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            onChange={handleUploadSampleImage}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploadingSample}
            onClick={() => sampleInputRef.current?.click()}
            className="neo-btn bg-white px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
          >
            {uploadingSample ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ImageIcon className="w-3.5 h-3.5" />
            )}
            <span>{uploadingSample ? 'Đang cập nhật ảnh...' : 'Đổi ảnh mẫu thử'}</span>
          </button>

          <input
            ref={lutInputRef}
            type="file"
            accept=".cube"
            onChange={handleUploadCube}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploadingLut}
            onClick={() => lutInputRef.current?.click()}
            className="neo-btn bg-[#FFE066] px-3.5 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
          >
            {uploadingLut ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>{uploadingLut ? 'Đang nạp .cube...' : 'Nạp file .cube'}</span>
          </button>
        </div>
      </div>

      {/* Main Content: Responsive Grid + Side Preview Panel when a LUT is selected */}
      <div className="p-4">
        <div
          className={`grid grid-cols-1 gap-4 items-start ${
            previewPreset ? 'lg:grid-cols-12' : ''
          }`}
        >
          {/* LUT Cards Grid (NO horizontal scroll!) */}
          <div
            className={
              previewPreset
                ? 'lg:col-span-7 xl:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3.5'
                : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5'
            }
          >
            {presets.map((preset) => {
              const active = Boolean(preset.is_active);
              const isBusy = busyId === preset.id;
              const isRenaming = renamingId === preset.id;
              const isPreviewing = previewPreset?.id === preset.id;
              const isBuiltin = Boolean(preset.is_builtin);
              const isProtected =
                Boolean(preset.is_protected) ||
                preset.id === 'lut_original' ||
                preset.slug === 'original';
              const canDelete = !isProtected;
              const headerTint = active ? preset.badge_color || '#FFF8E7' : '#E4E4E7';

              return (
                <article
                  key={preset.id}
                  className={`rounded-xl border-2 border-[#18181B] bg-white overflow-hidden flex flex-col justify-between transition-all ${
                    isPreviewing
                      ? 'ring-2 ring-[#2563EB] shadow-[4px_4px_0_#18181B] -translate-y-0.5'
                      : 'shadow-[2px_2px_0_#18181B] hover:-translate-y-0.5'
                  } ${active ? '' : 'opacity-75'}`}
                >
                  {/* Card Header: Full Name (inline rename) + Built-in/Custom Badge */}
                  <div
                    style={{ backgroundColor: headerTint }}
                    className="px-3 py-2 border-b-2 border-[#18181B] flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <input
                          autoFocus
                          value={renameDraft}
                          maxLength={80}
                          disabled={isBusy}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => {
                            if (skipRenameBlurRef.current) {
                              skipRenameBlurRef.current = false;
                              return;
                            }
                            void commitRename(preset);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              skipRenameBlurRef.current = true;
                              setRenamingId(null);
                            }
                          }}
                          className="neo-input w-full px-2 py-0.5 text-xs font-black bg-white"
                        />
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => startRename(preset)}
                          title="Bấm để sửa tên bộ màu"
                          className="group w-full text-left font-black text-sm leading-snug text-[#18181B] hover:text-blue-800 flex items-start gap-1 cursor-pointer break-words"
                        >
                          <span className="break-words">{preset.name}</span>
                          <Pencil className="w-3 h-3 opacity-35 group-hover:opacity-100 shrink-0 mt-1" />
                        </button>
                      )}
                    </div>

                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full border border-[#18181B] text-[10px] font-black whitespace-nowrap ${
                        isBuiltin ? 'bg-white/90 text-zinc-700' : 'bg-[#FFE066] text-[#18181B]'
                      }`}
                    >
                      {isBuiltin ? 'Mặc định' : 'Tự nạp'}
                    </span>
                  </div>

                  {/* Card Body: Real .cube 3D LUT Thumbnail */}
                  <div className="p-3 flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewPresetId(preset.id)}
                      title={`Xem trước chi tiết ${preset.name}`}
                      className="group relative w-full max-w-[144px] aspect-[4/5] rounded-lg border-2 border-[#18181B] bg-zinc-200 overflow-hidden shadow-[2px_2px_0_#18181B] cursor-pointer"
                    >
                      <img
                        src={preset.preview_thumb_url || originalSampleUrl}
                        alt={`Xem trước ${preset.name}`}
                        loading="lazy"
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                      />
                      {preset.lut_size && (
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[9px] font-black">
                          {preset.lut_size}pt
                        </span>
                      )}
                    </button>
                  </div>

                  {/* Card Footer: Toggle + Preview + Trash */}
                  <div className="px-3 pb-3 pt-1 flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={active}
                      disabled={isBusy}
                      onClick={() => handleTogglePreset(preset)}
                      title={active ? 'Đang bật — bấm để ẩn khỏi điện thoại khách' : 'Đang ẩn — bấm để bật'}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border-2 border-[#18181B] text-[11px] font-black cursor-pointer transition-colors disabled:opacity-50 ${
                        active
                          ? 'bg-[#A7F3D0] text-[#18181B] hover:bg-[#6EE7B7]'
                          : 'bg-zinc-200 text-zinc-600 hover:bg-zinc-300'
                      }`}
                    >
                      <span>{active ? 'Bật' : 'Ẩn'}</span>
                      {active ? (
                        <ToggleRight className="w-4 h-4 text-emerald-700 shrink-0" />
                      ) : (
                        <ToggleLeft className="w-4 h-4 text-zinc-500 shrink-0" />
                      )}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewPresetId(isPreviewing ? null : preset.id)
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border-2 border-[#18181B] text-[11px] font-black cursor-pointer transition-colors ${
                          isPreviewing
                            ? 'bg-[#A5D8FF] text-[#18181B]'
                            : 'bg-white hover:bg-[#FFF8E7] text-[#18181B]'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Xem</span>
                      </button>

                      {canDelete && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeletePreset(preset)}
                          title={`Xóa bộ màu "${preset.name}"`}
                          aria-label={`Xóa bộ màu ${preset.name}`}
                          className="w-8 h-8 rounded-lg bg-[#FFE4EC] hover:bg-[#FF9AA2] border-2 border-[#18181B] shadow-[1px_1px_0_#18181B] flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-700" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Right Side Panel: Before/After Interactive Preview (XEM TRƯỚC: <Tên bộ màu>) */}
          {previewPreset && (
            <aside className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-4 rounded-xl border-2 border-[#18181B] bg-white shadow-[4px_4px_0_#18181B] overflow-hidden">
              {/* Preview Header */}
              <div className="px-3.5 py-2.5 bg-[#DBEAFE] border-b-2 border-[#18181B] flex items-center justify-between gap-2">
                <h3 className="font-black text-sm text-[#18181B] leading-snug break-words">
                  XEM TRƯỚC: {previewPreset.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setPreviewPresetId(null)}
                  aria-label="Đóng khung xem trước"
                  className="w-7 h-7 rounded-lg bg-white hover:bg-zinc-100 border-2 border-[#18181B] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 space-y-3.5">
                {/* Interactive Before/After Split Comparison Stage */}
                <div className="space-y-1.5">
                  <div
                    ref={compareBoxRef}
                    onPointerDown={handleComparePointerDown}
                    className="relative w-full aspect-[4/5] rounded-xl border-2 border-[#18181B] bg-zinc-900 overflow-hidden select-none touch-none cursor-ew-resize"
                  >
                    {/* Base layer: Original portrait */}
                    <img
                      src={originalSampleUrl}
                      alt="Ảnh gốc"
                      draggable={false}
                      className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                    />

                    {/* Right clipped layer: Real 3D LUT preview with live intensity blending */}
                    <div
                      style={{
                        clipPath: `inset(0 0 0 ${splitPercent}%)`,
                      }}
                      className="absolute inset-0 pointer-events-none"
                    >
                      <img
                        src={previewPreset.preview_full_url || originalSampleUrl}
                        alt={`Sau màu ${previewPreset.name}`}
                        draggable={false}
                        style={{ opacity: intensity / 100 }}
                        className="w-full h-full object-cover"
                      />
                    </div>

                    {/* Split vertical bar & circular drag handle */}
                    <div
                      style={{ left: `${splitPercent}%` }}
                      className="absolute top-0 bottom-0 -translate-x-1/2 pointer-events-none flex items-center justify-center"
                    >
                      <div className="w-0.5 h-full bg-white shadow-[0_0_4px_rgba(0,0,0,0.8)]" />
                      <div className="absolute w-8 h-8 rounded-full bg-white border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center">
                        <ChevronLeft className="w-3 h-3 -mr-0.5 text-[#18181B]" />
                        <ChevronRight className="w-3 h-3 -ml-0.5 text-[#18181B]" />
                      </div>
                    </div>

                    {/* Corner labels */}
                    <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-white/95 border-[1.5px] border-[#18181B] text-[11px] font-black pointer-events-none">
                      Gốc
                    </span>
                    <span className="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-white/95 border-[1.5px] border-[#18181B] text-[11px] font-black pointer-events-none">
                      Sau màu
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-bold text-zinc-600 px-0.5">
                    <span>Thanh kéo so sánh trước / sau</span>
                    <span className="font-black text-[#18181B]">&lt; • &gt;</span>
                  </div>
                </div>

                {/* Original .cube file & LUT point metadata */}
                <div className="rounded-lg border-2 border-[#18181B] bg-[#FFFDF9] px-3 py-2 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-zinc-600 flex items-center gap-1.5 min-w-0">
                      <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate" title={previewPreset.cube_filename || ''}>
                        {previewPreset.cube_filename || 'preset.cube'}
                      </span>
                    </span>
                    <span className="shrink-0 px-2 py-0.5 rounded bg-[#FFE066] border border-[#18181B] text-[10px] font-black">
                      {previewPreset.lut_size ? `${previewPreset.lut_size}-point` : '3D LUT'}
                    </span>
                  </div>
                  <div className="text-[11px] font-semibold text-zinc-500">
                    {previewPreset.is_builtin
                      ? 'Bộ màu mặc định tích hợp sẵn của hệ thống'
                      : 'File .cube tự nạp · Áp cùng công thức với ảnh in 300 DPI'}
                  </div>
                </div>

                {/* LUT Intensity Test Slider */}
                <div className="rounded-lg border-2 border-[#18181B] bg-[#FFF8E7] px-3 py-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-black">
                    <span className="flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Độ đậm nhạt thử nghiệm</span>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white border border-[#18181B] text-[11px]">
                      {intensity}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={intensity}
                    onChange={(e) => setIntensity(Number(e.target.value))}
                    className="w-full h-2 accent-[#18181B] cursor-pointer"
                  />
                  <p className="text-[10px] font-semibold text-zinc-600">
                    Kéo để kiểm tra vùng da có bị ám màu quá gắt không (ảnh in thực tế áp ở 100%).
                  </p>
                </div>

                {/* Footer Controls: Toggle + Delete + Close */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyId === previewPreset.id}
                    onClick={() => handleTogglePreset(previewPreset)}
                    className={`neo-btn px-3 py-1.5 text-xs flex items-center gap-1.5 ${
                      previewPreset.is_active ? 'bg-[#E6FBF0]' : 'bg-zinc-200'
                    }`}
                  >
                    {previewPreset.is_active ? (
                      <ToggleRight className="w-4 h-4 text-emerald-700" />
                    ) : (
                      <ToggleLeft className="w-4 h-4 text-zinc-500" />
                    )}
                    <span>{previewPreset.is_active ? 'Đang bật' : 'Đang ẩn'}</span>
                  </button>

                  <div className="flex items-center gap-2 ml-auto">
                    {!(
                      previewPreset.is_protected ||
                      previewPreset.id === 'lut_original' ||
                      previewPreset.slug === 'original'
                    ) && (
                      <button
                        type="button"
                        disabled={busyId === previewPreset.id}
                        onClick={() => setConfirmDeletePreset(previewPreset)}
                        className="neo-btn bg-[#FFE4EC] hover:bg-[#FF9AA2] text-rose-800 px-3 py-1.5 text-xs flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Xóa bộ màu</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setPreviewPresetId(null)}
                      className="neo-btn bg-[#A7F3D0] px-3.5 py-1.5 text-xs"
                    >
                      Đóng
                    </button>
                  </div>
                </div>
              </div>
            </aside>
          )}
        </div>
      </div>

      {/* Confirmation Dialog for Deleting a LUT */}
      {confirmDeletePreset && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => {
            if (!deleting) setConfirmDeletePreset(null);
          }}
        >
          <div
            className="neo-card bg-white max-w-md w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#FFE4EC] border-b-2 border-[#18181B] flex items-center justify-between">
              <div className="font-black text-sm uppercase flex items-center gap-2 text-rose-900">
                <Trash2 className="w-4 h-4" />
                <span>Xác nhận xóa bộ màu</span>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeletePreset(null)}
                className="p-1 rounded hover:bg-white/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              <p className="text-sm font-bold text-[#18181B] leading-relaxed">
                Xóa bộ màu &lsquo;{confirmDeletePreset.name}&rsquo; khỏi Studio? Khách sẽ không còn
                thấy bộ màu này trên điện thoại.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDeletePreset(null)}
                  className="neo-btn bg-white px-4 py-2 text-xs"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={executeDeletePreset}
                  className="neo-btn bg-[#FF9AA2] px-4 py-2 text-xs flex items-center gap-1.5"
                >
                  {deleting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>{deleting ? 'Đang xóa...' : 'Xóa bộ màu'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
