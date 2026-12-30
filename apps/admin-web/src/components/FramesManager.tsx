import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Grid,
  ImagePlus,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Scan,
  SlidersHorizontal,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ColorPreset,
  Frame,
  FrameSlot,
  LutSampleImageInfo,
  PaperFormat,
} from '@selfbooth/shared';
import { api } from '../lib/api';
import { LutManagerSection } from './LutManagerSection';

interface FramesManagerProps {
  frames: Frame[];
  presets: ColorPreset[];
  lutSampleImage: LutSampleImageInfo | null;
  onLutSampleImageChange: (sample: LutSampleImageInfo) => void;
  onRefresh: () => void | Promise<void>;
  onNotify: (msg: string) => void;
}

type DragState = {
  slotId: string;
  mode: 'move' | 'resize';
  startClientX: number;
  startClientY: number;
  origX: number;
  origY: number;
  origW: number;
  origH: number;
};

type UploadFormatOption = 'auto' | PaperFormat;
type FrameFormatFilter = 'all' | PaperFormat;
type FrameStatusFilter = 'all' | 'active' | 'hidden';

const FORMAT_OPTIONS: Array<{ value: UploadFormatOption; label: string }> = [
  { value: 'auto', label: 'Tự nhận diện' },
  { value: '4x6', label: '4×6' },
  { value: '2x6', label: '2×6' },
  { value: 'a4_sheet', label: 'A4' },
];

const FORMAT_FILTER_PILLS: Array<{
  key: FrameFormatFilter;
  title: string;
  pastelBg: string;
  dotColor: string;
}> = [
  { key: 'all', title: 'Tất cả', pastelBg: '#D8B4FE', dotColor: '#9333EA' },
  { key: '4x6', title: '4×6', pastelBg: '#FFE066', dotColor: '#CA8A04' },
  { key: '2x6', title: '2×6', pastelBg: '#93C5FD', dotColor: '#2563EB' },
  { key: 'a4_sheet', title: 'A4', pastelBg: '#A7F3D0', dotColor: '#059669' },
];

function formatPaperLabel(fmt: PaperFormat): string {
  if (fmt === 'a4_sheet') return 'A4';
  if (fmt === '4x6') return '4×6';
  if (fmt === '2x6') return '2×6';
  return fmt;
}

export function FramesManager({
  frames,
  presets,
  lutSampleImage,
  onLutSampleImageChange,
  onRefresh,
  onNotify,
}: FramesManagerProps) {
  // Main simplified UI state
  const [formatFilter, setFormatFilter] = useState<FrameFormatFilter>('all');
  const [statusFilter, setStatusFilter] = useState<FrameStatusFilter>('all');
  const [selectedFormat, setSelectedFormat] = useState<UploadFormatOption>('auto');
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [uploadErrors, setUploadErrors] = useState<Array<{ fileName: string; message: string }>>([]);
  const [busyFrameId, setBusyFrameId] = useState<string | null>(null);

  // Inline quick rename state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const skipRenameBlurRef = useRef(false);

  // Advanced (collapsed by default) manual slot editor state
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advSelectedId, setAdvSelectedId] = useState<string>(frames[0]?.id ?? '');
  const [editName, setEditName] = useState('');
  const [editFormat, setEditFormat] = useState<PaperFormat>('4x6');
  const [editA4Copies, setEditA4Copies] = useState(2);
  const [slots, setSlots] = useState<FrameSlot[]>([]);
  const [activeSlotId, setActiveSlotId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [redetecting, setRedetecting] = useState(false);
  const [dragState, setDragState] = useState<DragState | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const advFrame = frames.find((f) => f.id === advSelectedId) ?? frames[0] ?? null;

  function loadAdvancedFrame(frame: Frame) {
    setAdvSelectedId(frame.id);
    setEditName(frame.name);
    setEditFormat(frame.paper_format);
    setEditA4Copies(frame.a4_copies_per_sheet);
    setSlots(frame.slots);
    setActiveSlotId(frame.slots[0]?.id ?? null);
  }

  function handleToggleAdvanced() {
    setAdvancedOpen((prev) => {
      const next = !prev;
      if (next) {
        const target = frames.find((f) => f.id === advSelectedId) ?? frames[0] ?? null;
        if (target) loadAdvancedFrame(target);
      }
      return next;
    });
  }

  // Pointer drag / resize handling on the advanced PNG canvas
  useEffect(() => {
    if (!dragState || !advFrame || !canvasRef.current) return;

    function onPointerMove(e: PointerEvent) {
      if (!dragState || !advFrame || !canvasRef.current) return;
      const rect = canvasRef.current.getBoundingClientRect();
      const scaleX = advFrame.width_px / rect.width;
      const scaleY = advFrame.height_px / rect.height;

      const dx = Math.round((e.clientX - dragState.startClientX) * scaleX);
      const dy = Math.round((e.clientY - dragState.startClientY) * scaleY);

      setSlots((prev) =>
        prev.map((s) => {
          if (s.id !== dragState.slotId) return s;
          if (dragState.mode === 'move') {
            const nx = Math.max(0, Math.min(advFrame.width_px - s.width, dragState.origX + dx));
            const ny = Math.max(0, Math.min(advFrame.height_px - s.height, dragState.origY + dy));
            return { ...s, x: nx, y: ny };
          } else {
            const nw = Math.max(40, Math.min(advFrame.width_px - s.x, dragState.origW + dx));
            const nh = Math.max(40, Math.min(advFrame.height_px - s.y, dragState.origH + dy));
            return { ...s, width: nw, height: nh };
          }
        })
      );
    }

    function onPointerUp() {
      setDragState(null);
    }

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [dragState, advFrame]);

  async function processFiles(files: File[]) {
    if (uploading || files.length === 0) return;

    setUploading(true);
    setUploadErrors([]);
    setUploadProgress({ done: 0, total: files.length });

    const formatToSend: PaperFormat | undefined =
      selectedFormat === 'auto' ? undefined : selectedFormat;
    const uploadedFrames: Frame[] = [];
    const errors: Array<{ fileName: string; message: string }> = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const res = await api.uploadFrame(file, undefined, undefined, formatToSend);
        uploadedFrames.push(res.frame);
      } catch (err) {
        errors.push({
          fileName: file.name,
          message:
            err instanceof Error
              ? err.message
              : `Không thể xử lý file '${file.name}' — vui lòng thử lại.`,
        });
      }
      setUploadProgress({ done: i + 1, total: files.length });
    }

    setUploadErrors(errors);
    if (uploadedFrames.length > 0) {
      await onRefresh();
    }

    if (files.length > 1) {
      onNotify(`Đã thêm ${uploadedFrames.length} khung mới (bỏ qua ${errors.length} file lỗi)`);
    } else if (uploadedFrames.length === 1) {
      const f = uploadedFrames[0];
      onNotify(
        `Đã thêm khung "${f.name}" (${f.slots.length} ô ảnh · khổ ${formatPaperLabel(f.paper_format)}) — bật ngay cho khách chọn!`
      );
    } else if (errors.length > 0) {
      onNotify(errors[0].message);
    }

    setUploading(false);
    setUploadProgress(null);
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length > 0) {
      void processFiles(files);
    }
  }

  function handleDragEnter(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    if (!uploading) setIsDragging(true);
  }

  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      void processFiles(files);
    }
  }

  function startRename(frame: Frame) {
    skipRenameBlurRef.current = false;
    setRenamingId(frame.id);
    setRenameDraft(frame.name);
  }

  async function commitRename(frame: Frame) {
    if (renamingId !== frame.id) return;
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed || trimmed === frame.name) return;

    setBusyFrameId(frame.id);
    try {
      await api.updateFrame(frame.id, { name: trimmed });
      onNotify(`Đã đổi tên khung thành "${trimmed}"`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi đổi tên khung');
    } finally {
      setBusyFrameId(null);
    }
  }

  async function handleToggleStatus(frame: Frame) {
    const next = frame.status === 'active' ? 'hidden' : 'active';
    setBusyFrameId(frame.id);
    try {
      await api.updateFrame(frame.id, { status: next });
      onNotify(
        next === 'active'
          ? `Đã bật khung "${frame.name}" — khách chọn được ngay trên điện thoại`
          : `Đã ẩn khung "${frame.name}" khỏi danh sách khách chọn`
      );
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái khung');
    } finally {
      setBusyFrameId(null);
    }
  }

  async function handleDeleteFrame(frame: Frame) {
    const confirmed = window.confirm(
      `Xóa khung "${frame.name}" khỏi kho? Nếu khung đã gắn với đơn cũ, hệ thống chỉ ẩn mềm để giữ lịch sử in.`
    );
    if (!confirmed) return;

    setBusyFrameId(frame.id);
    try {
      const res = await api.deleteFrame(frame.id);
      onNotify(
        res.message ||
          (res.mode === 'soft'
            ? 'Khung đã gắn với đơn cũ nên được chuyển sang trạng thái Ẩn (xóa mềm).'
            : 'Đã xóa khung khỏi kho.')
      );
      if (res.mode === 'hard' && advSelectedId === frame.id) {
        const remaining = frames.filter((f) => f.id !== frame.id);
        if (remaining[0]) loadAdvancedFrame(remaining[0]);
        else setAdvSelectedId('');
      }
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi xóa khung');
    } finally {
      setBusyFrameId(null);
    }
  }

  async function handleRedetect() {
    if (!advFrame) return;
    setRedetecting(true);
    try {
      const res = await api.redetectFrame(advFrame.id);
      setSlots(res.frame.slots);
      setActiveSlotId(res.frame.slots[0]?.id ?? null);
      onNotify(`Đã quét lại kênh Alpha: phát hiện ${res.detected_count} ô ảnh!`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi quét lại khung');
    } finally {
      setRedetecting(false);
    }
  }

  function handleAddSlot() {
    if (!advFrame) return;
    const w = Math.round(advFrame.width_px * 0.38);
    const h = Math.round(advFrame.height_px * 0.28);
    const newSlot: FrameSlot = {
      id: `slot-${Date.now().toString().slice(-4)}`,
      x: Math.round((advFrame.width_px - w) / 2),
      y: Math.round((advFrame.height_px - h) / 2),
      width: w,
      height: h,
      rotation: 0,
    };
    setSlots((prev) => [...prev, newSlot]);
    setActiveSlotId(newSlot.id);
  }

  function handleDeleteSlot(slotId: string) {
    setSlots((prev) => prev.filter((s) => s.id !== slotId));
    if (activeSlotId === slotId) setActiveSlotId(null);
  }

  async function handleSaveFrame() {
    if (!advFrame) return;
    const trimmedName = editName.trim();
    if (!trimmedName) {
      onNotify('Tên khung không được để trống.');
      return;
    }
    setSaving(true);
    try {
      await api.updateFrame(advFrame.id, {
        name: trimmedName,
        paper_format: editFormat,
        a4_copies_per_sheet: editA4Copies,
        slots,
      });
      setEditName(trimmedName);
      onNotify(`Đã lưu tọa độ ${slots.length} ô ảnh cho khung "${trimmedName}"`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu khung in');
    } finally {
      setSaving(false);
    }
  }

  const activeSlot = slots.find((s) => s.id === activeSlotId) ?? null;
  const progressLabel =
    uploadProgress && uploadProgress.total > 1
      ? `Đang quét kênh Alpha... (${uploadProgress.done}/${uploadProgress.total} file)`
      : 'Đang quét kênh Alpha...';

  const formatCounts = useMemo(() => {
    const counts: Record<FrameFormatFilter, number> = {
      all: frames.length,
      '4x6': 0,
      '2x6': 0,
      a4_sheet: 0,
    };
    for (const f of frames) {
      if (f.paper_format in counts) {
        counts[f.paper_format] += 1;
      }
    }
    return counts;
  }, [frames]);

  const activeFramesCount = useMemo(
    () => frames.filter((f) => f.status === 'active').length,
    [frames]
  );

  const filteredFrames = useMemo(() => {
    return frames.filter((f) => {
      if (formatFilter !== 'all' && f.paper_format !== formatFilter) return false;
      if (statusFilter === 'active' && f.status !== 'active') return false;
      if (statusFilter === 'hidden' && f.status !== 'hidden') return false;
      return true;
    });
  }, [frames, formatFilter, statusFilter]);

  const activeFormatMeta =
    FORMAT_FILTER_PILLS.find((p) => p.key === formatFilter) ?? FORMAT_FILTER_PILLS[0];

  return (
    <div className="space-y-4">
      {/* Row 1: Header & Primary Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        <div>
          <h1 className="text-xl lg:text-2xl font-black tracking-tight uppercase">
            KHUNG IN CANVA &amp; BỘ MÀU LUT
          </h1>
          <p className="text-sm text-zinc-600 font-medium mt-0.5">
            Kho khung: <strong className="text-[#18181B]">{frames.length} khung</strong> (
            <strong className="text-emerald-700">{activeFramesCount} đang bật</strong>) · Bộ màu
            3D LUT: <strong className="text-[#18181B]">{presets.length} bộ</strong> · Thả PNG nền
            trong suốt từ Canva để tự nhận diện ô ảnh
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleToggleAdvanced}
            aria-expanded={advancedOpen}
            className={`neo-btn px-3.5 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap ${
              advancedOpen ? 'bg-[#FFE066]' : 'bg-white'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>{advancedOpen ? 'Đóng chỉnh nâng cao' : 'Chỉnh tọa độ nâng cao'}</span>
            {advancedOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Row 2: 4 Full-Width Format Filter Pills */}
      <div
        role="tablist"
        aria-label="Lọc khổ giấy khung in"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
      >
        {FORMAT_FILTER_PILLS.map((pill) => {
          const isSelected = formatFilter === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setFormatFilter(pill.key)}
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
                  {pill.title === 'Tất cả' ? 'Tất cả khổ' : `Khổ ${pill.title}`}
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-lg text-xs font-black border-[1.5px] border-[#18181B] shrink-0 whitespace-nowrap ${
                  isSelected ? 'bg-white text-[#18181B]' : 'bg-[#FFFDF9] text-[#18181B]'
                }`}
              >
                {formatCounts[pill.key]}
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
            style={{ backgroundColor: activeFormatMeta.pastelBg }}
          />
          <span>
            Đang hiển thị:{' '}
            <strong>
              {activeFormatMeta.title === 'Tất cả'
                ? 'Tất cả khổ giấy'
                : `Khổ ${activeFormatMeta.title}`}
            </strong>{' '}
            ({filteredFrames.length} khung)
          </span>
        </div>

        <div className="inline-flex items-center rounded-xl border-2 border-[#18181B] bg-[#FFFDF9] p-0.5">
          {(
            [
              { key: 'all', label: 'Tất cả' },
              { key: 'active', label: 'Đang bật' },
              { key: 'hidden', label: 'Đang ẩn' },
            ] as Array<{ key: FrameStatusFilter; label: string }>
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setStatusFilter(opt.key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                statusFilter === opt.key
                  ? 'bg-[#18181B] text-[#FFE066]'
                  : 'text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Central Multi-file Drop Zone */}
      <section className="neo-card-sm bg-white overflow-hidden">
        <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FFE066]" />
        <div className="p-5 space-y-4">
        {/* Quick Paper Format Pills */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <span className="text-xs font-black uppercase text-zinc-500">Khổ giấy:</span>
          {FORMAT_OPTIONS.map((opt) => {
            const active = selectedFormat === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={uploading}
                onClick={() => setSelectedFormat(opt.value)}
                className={`neo-pill px-3.5 py-1 text-xs font-black cursor-pointer transition-all ${
                  active
                    ? 'bg-[#FFE066] shadow-[2px_2px_0_#18181B] -translate-y-0.5'
                    : 'bg-white hover:bg-[#FFF8E7]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".png,image/png"
          multiple
          onChange={handleFileInputChange}
          className="hidden"
        />

        {/* Big Drop Target */}
        <div
          role="button"
          tabIndex={0}
          aria-label="Kéo thả file PNG hoặc bấm để chọn file"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => {
            if (!uploading) fileInputRef.current?.click();
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`rounded-xl border-2 border-dashed px-6 py-10 text-center transition-all ${
            isDragging
              ? 'border-[#18181B] bg-[#FFE066]/65 shadow-[3px_3px_0_#18181B] scale-[1.005] cursor-copy'
              : 'border-[#18181B]/40 bg-[#FFFDF9] hover:bg-[#FFF8E7] hover:border-[#18181B] cursor-pointer'
          } ${uploading ? 'opacity-80 cursor-wait' : ''}`}
        >
          <div className="flex flex-col items-center gap-3">
            <div
              className={`w-14 h-14 rounded-2xl border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-center ${
                uploading ? 'bg-[#A5D8FF]' : isDragging ? 'bg-[#A7F3D0]' : 'bg-[#FFE066]'
              }`}
            >
              {uploading ? (
                <Loader2 className="w-7 h-7 animate-spin" />
              ) : (
                <ImagePlus className="w-7 h-7" strokeWidth={2.2} />
              )}
            </div>

            {uploading ? (
              <div className="space-y-1">
                <div className="text-base font-black">{progressLabel}</div>
                <p className="text-xs font-semibold text-zinc-600">
                  Hệ thống đang tự quét vùng trong suốt và lưu khung ở trạng thái Đang bật.
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="text-base lg:text-lg font-black">
                  Kéo thả 1 hoặc nhiều file PNG nền trong suốt từ Canva vào đây
                </div>
                <p className="text-xs font-semibold text-zinc-600 max-w-xl mx-auto">
                  Tự nhận diện ô ảnh trong suốt · Tự đặt tên theo tên file · Tự bật ngay cho khách
                  chọn trên điện thoại
                  {selectedFormat === 'auto'
                    ? ' · Tự nhận diện khổ theo tỷ lệ khung'
                    : ` · Cố định khổ ${formatPaperLabel(selectedFormat)}`}
                </p>
              </div>
            )}

            {!uploading && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="neo-btn bg-[#FFE066] px-4 py-2 text-sm flex items-center gap-2 mt-1"
              >
                <Upload className="w-4 h-4" />
                <span>Chọn file PNG từ máy</span>
              </button>
            )}
          </div>
        </div>

        {/* Per-file Upload Error List */}
        {uploadErrors.length > 0 && (
          <div className="rounded-xl border-2 border-rose-500 bg-rose-50 px-3.5 py-3 text-xs font-semibold text-rose-900 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-black flex items-center gap-1.5 text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {uploadErrors.length} file chưa thêm được
              </span>
              <button
                type="button"
                onClick={() => setUploadErrors([])}
                aria-label="Đóng thông báo lỗi"
                className="text-rose-700 hover:text-rose-900 cursor-pointer p-0.5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="space-y-1 pl-5 list-disc">
              {uploadErrors.map((err, idx) => (
                <li key={`${err.fileName}-${idx}`}>{err.message}</li>
              ))}
            </ul>
          </div>
        )}
        </div>
      </section>

      {/* Collapsible Advanced Manual Slot Editor (hidden by default) */}
      {advancedOpen && (
        <section className="neo-card bg-white overflow-hidden">
          <div className="bg-[#E4E4E7] border-b-2 border-[#18181B] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="font-black text-xs uppercase flex items-center gap-2">
              <Scan className="w-4 h-4" />
              <span>Chỉnh tọa độ nâng cao (khung ngoại lệ)</span>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="adv-frame-select" className="text-[11px] font-black uppercase text-zinc-600">
                Chọn khung:
              </label>
              <select
                id="adv-frame-select"
                value={advFrame?.id ?? ''}
                onChange={(e) => {
                  const target = frames.find((f) => f.id === e.target.value);
                  if (target) loadAdvancedFrame(target);
                }}
                className="neo-input px-2 py-1 text-xs font-bold max-w-[240px]"
              >
                {frames.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({formatPaperLabel(f.paper_format)} · {f.slots.length} ô)
                  </option>
                ))}
              </select>
            </div>
          </div>

          {advFrame ? (
            <div className="p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={redetecting}
                  onClick={handleRedetect}
                  className="neo-btn bg-white px-3 py-1 text-xs flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${redetecting ? 'animate-spin' : ''}`} />
                  <span>{redetecting ? 'Đang quét...' : 'Quét lại Alpha'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddSlot}
                  className="neo-btn bg-[#FFE066] px-3 py-1 text-xs flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Thêm ô</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveFrame}
                  className="neo-btn bg-[#A7F3D0] px-3.5 py-1 text-xs flex items-center gap-1"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Đang lưu...' : 'Lưu khung'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                {/* Visual Interactive Canvas */}
                <div className="md:col-span-7 flex flex-col items-center">
                  <div
                    ref={canvasRef}
                    className="relative alpha-checkerboard border-2 border-[#18181B] rounded-lg overflow-hidden select-none shadow-[3px_3px_0_#18181B]"
                    style={{
                      width: '100%',
                      maxWidth: advFrame.paper_format === '2x6' ? '200px' : '340px',
                      aspectRatio: `${advFrame.width_px} / ${advFrame.height_px}`,
                    }}
                  >
                    <img
                      src={advFrame.image_url}
                      alt={advFrame.name}
                      draggable={false}
                      className="w-full h-full object-contain pointer-events-none block"
                    />

                    {slots.map((slot, index) => {
                      const leftPct = (slot.x / advFrame.width_px) * 100;
                      const topPct = (slot.y / advFrame.height_px) * 100;
                      const widthPct = (slot.width / advFrame.width_px) * 100;
                      const heightPct = (slot.height / advFrame.height_px) * 100;
                      const isSelected = activeSlotId === slot.id;

                      return (
                        <div
                          key={slot.id}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setActiveSlotId(slot.id);
                            setDragState({
                              slotId: slot.id,
                              mode: 'move',
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                              origX: slot.x,
                              origY: slot.y,
                              origW: slot.width,
                              origH: slot.height,
                            });
                          }}
                          style={{
                            left: `${leftPct}%`,
                            top: `${topPct}%`,
                            width: `${widthPct}%`,
                            height: `${heightPct}%`,
                          }}
                          className={`absolute cursor-move border-2 transition-colors flex items-center justify-center ${
                            isSelected
                              ? 'border-[#FF2E63] bg-[#FF9AA2]/35 z-20'
                              : 'border-[#2563EB] bg-[#93C5FD]/25 hover:bg-[#93C5FD]/40 z-10'
                          }`}
                        >
                          <span className="px-2 py-0.5 rounded bg-[#18181B] text-white text-[11px] font-black pointer-events-none">
                            #{index + 1}
                          </span>

                          <div
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setActiveSlotId(slot.id);
                              setDragState({
                                slotId: slot.id,
                                mode: 'resize',
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                origX: slot.x,
                                origY: slot.y,
                                origW: slot.width,
                                origH: slot.height,
                              });
                            }}
                            title="Kéo để đổi kích thước ô ảnh"
                            className="w-4 h-4 bg-[#FFE066] border-2 border-[#18181B] absolute -right-1.5 -bottom-1.5 cursor-nwse-resize rounded-sm"
                          />
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-[11px] font-semibold text-zinc-500 mt-2 text-center">
                    Kéo ô để di chuyển · Kéo chấm vuông vàng góc dưới phải để đổi kích thước
                  </p>
                </div>

                {/* Right Metadata & Slot Inspector */}
                <div className="md:col-span-5 space-y-3.5">
                  <div className="neo-card-sm bg-[#FFFDF9] p-3 space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-black uppercase mb-1">Tên khung</label>
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="neo-input w-full px-2.5 py-1.5 text-xs font-bold"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-black uppercase mb-1">Khổ giấy</label>
                        <select
                          value={editFormat}
                          onChange={(e) => {
                            const fmt = e.target.value as PaperFormat;
                            setEditFormat(fmt);
                            setEditA4Copies(fmt === '2x6' ? 4 : fmt === '4x6' ? 2 : 1);
                          }}
                          className="neo-input w-full px-2 py-1.5 text-xs font-bold"
                        >
                          <option value="4x6">4x6 (1–4 ảnh)</option>
                          <option value="2x6">Dải 2x6</option>
                          <option value="a4_sheet">Tờ A4</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-black uppercase mb-1">
                          Dàn trên tờ A4
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={8}
                          value={editA4Copies}
                          onChange={(e) => setEditA4Copies(Number(e.target.value))}
                          className="neo-input w-full px-2.5 py-1.5 text-xs font-bold"
                        />
                      </div>
                    </div>
                    <div className="text-[11px] font-semibold text-zinc-600 flex items-center gap-1.5 bg-[#E6FBF0] px-2.5 py-1.5 rounded-lg border border-emerald-400">
                      <Grid className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>Tự động ghép {editA4Copies} khung lên 1 tờ A4 để cắt nhanh</span>
                    </div>
                  </div>

                  {activeSlot && (
                    <div className="neo-card-sm bg-[#FFF8E7] p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black uppercase">
                          Tọa độ ô đang chọn ({activeSlot.id})
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteSlot(activeSlot.id)}
                          className="text-rose-600 hover:text-rose-800 cursor-pointer flex items-center gap-1 text-xs font-bold"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Xóa
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        {(['x', 'y', 'width', 'height'] as const).map((field) => (
                          <div key={field}>
                            <label className="block text-[10px] font-black uppercase text-zinc-600">
                              {field} (px)
                            </label>
                            <input
                              type="number"
                              value={Math.round(activeSlot[field])}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value));
                                setSlots((prev) =>
                                  prev.map((s) =>
                                    s.id === activeSlot.id ? { ...s, [field]: val } : s
                                  )
                                );
                              }}
                              className="neo-input w-full px-2 py-1 text-xs font-bold"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
                    <div className="text-[11px] font-black uppercase text-zinc-500">
                      Danh sách ô ({slots.length})
                    </div>
                    {slots.map((s, idx) => (
                      <div
                        key={s.id}
                        onClick={() => setActiveSlotId(s.id)}
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center justify-between cursor-pointer ${
                          activeSlotId === s.id
                            ? 'bg-[#FFE4EC] border-[#18181B] font-black'
                            : 'bg-white border-zinc-300'
                        }`}
                      >
                        <span>
                          Ô #{idx + 1}: ({s.x}, {s.y}) — {s.width}×{s.height}px
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSlot(s.id);
                          }}
                          className="text-zinc-500 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-6 text-center text-sm font-bold text-zinc-400">
              Chưa có khung nào để chỉnh nâng cao.
            </div>
          )}
        </section>
      )}

      {/* Studio Frame Vault */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-black uppercase tracking-wide flex items-center gap-2">
            <Layers className="w-4 h-4" />
            <span>
              Kho khung của studio ({filteredFrames.length}
              {filteredFrames.length !== frames.length ? `/${frames.length}` : ''})
            </span>
          </h2>
          <span className="text-xs font-semibold text-zinc-500">
            Bấm vào tên khung để đổi tên nhanh
          </span>
        </div>

        {filteredFrames.length === 0 ? (
          <div className="border-2 border-dashed border-zinc-300 rounded-2xl bg-white/75 p-10 text-center text-sm font-bold text-zinc-500">
            {frames.length === 0
              ? 'Chưa có khung nào trong kho — hãy kéo thả file PNG nền trong suốt từ Canva vào ô phía trên.'
              : 'Không có khung nào khớp với bộ lọc khổ giấy / trạng thái hiện tại.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
            {filteredFrames.map((frame) => {
              const isActive = frame.status === 'active';
              const isBusy = busyFrameId === frame.id;
              const isRenaming = renamingId === frame.id;
              const stripColor = !isActive
                ? '#E4E4E7'
                : frame.paper_format === '4x6'
                  ? '#FFE066'
                  : frame.paper_format === '2x6'
                    ? '#93C5FD'
                    : '#A7F3D0';

              return (
                <article
                  key={frame.id}
                  className={`neo-card-sm bg-white overflow-hidden flex flex-col justify-between transition-transform hover:-translate-y-0.5 ${
                    isActive ? '' : 'opacity-75'
                  }`}
                >
                  <div
                    className="h-2 w-full border-b-[1.5px] border-[#18181B]"
                    style={{ backgroundColor: stripColor }}
                  />
                  <div className="p-3.5 flex gap-3 items-stretch flex-1">
                  {/* Thumbnail */}
                  <div className="w-16 h-20 rounded-lg border-2 border-[#18181B] alpha-checkerboard overflow-hidden shrink-0 flex items-center justify-center p-0.5">
                    <img
                      src={frame.image_url}
                      alt={frame.name}
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>

                  {/* Card Content */}
                  <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      {isRenaming ? (
                        <input
                          autoFocus
                          value={renameDraft}
                          maxLength={100}
                          disabled={isBusy}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => {
                            if (skipRenameBlurRef.current) {
                              skipRenameBlurRef.current = false;
                              return;
                            }
                            void commitRename(frame);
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
                          className="neo-input w-full px-2 py-0.5 text-sm font-black"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => startRename(frame)}
                          disabled={isBusy}
                          title="Bấm để đổi tên khung"
                          className="group w-full text-left font-black text-sm leading-snug hover:text-blue-700 flex items-start gap-1 cursor-pointer disabled:opacity-60"
                        >
                          <span className="truncate">{frame.name}</span>
                          <Pencil className="w-3 h-3 opacity-40 group-hover:opacity-100 shrink-0 mt-0.5" />
                        </button>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span className="px-2 py-0.5 rounded bg-[#A5D8FF] border border-[#18181B] text-[10px] font-black uppercase">
                          {formatPaperLabel(frame.paper_format)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#A7F3D0] border border-[#18181B] text-[10px] font-black">
                          {frame.slots.length} ô ảnh
                        </span>
                        <span className="text-[10px] font-semibold text-zinc-500">
                          {frame.width_px}×{frame.height_px}px
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-zinc-200">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isActive}
                        aria-label={`${isActive ? 'Đang bật' : 'Đang ẩn'} — bấm để đổi trạng thái`}
                        disabled={isBusy}
                        onClick={() => handleToggleStatus(frame)}
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-black cursor-pointer transition-colors disabled:opacity-50 ${
                          isActive
                            ? 'bg-[#E6FBF0] border-emerald-500 text-emerald-800 hover:bg-[#D1FAE5]'
                            : 'bg-zinc-200 border-zinc-400 text-zinc-600 hover:bg-zinc-300'
                        }`}
                      >
                        {isActive ? (
                          <ToggleRight className="w-5 h-5 text-emerald-600 shrink-0" />
                        ) : (
                          <ToggleLeft className="w-5 h-5 text-zinc-500 shrink-0" />
                        )}
                        <span>{isActive ? 'Đang bật' : 'Đang ẩn'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteFrame(frame)}
                        title="Xóa khung (nếu đã gắn với đơn cũ sẽ chỉ ẩn mềm)"
                        aria-label={`Xóa khung ${frame.name}`}
                        className="w-8 h-8 rounded-lg bg-[#FFE4EC] hover:bg-[#FF9AA2] border-2 border-[#18181B] shadow-[1px_1px_0_#18181B] flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4 text-rose-700" />
                      </button>
                    </div>
                  </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Upgraded .cube 3D LUT Grid + Real Preview + Before/After Comparison + Safe Delete */}
      <LutManagerSection
        presets={presets}
        sampleImage={lutSampleImage}
        onSampleImageChange={onLutSampleImageChange}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
}
