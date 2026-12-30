import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  Film,
  Frame as FrameIcon,
  Hand,
  ImagePlus,
  Loader2,
  Lock,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Upload,
  ZoomIn,
} from 'lucide-react';
import type {
  CustomerUploadedPhoto,
  Frame,
  MobileFilmMode,
  MobileSessionResponse,
  MobileSlotTransform,
} from '@selfbooth/shared';
import { formatVnd, mobileSessionApi } from '../../lib/api';

interface MobileUploadFramePrintTabProps {
  sessionToken: string;
  session: MobileSessionResponse;
  selectedFrame: Frame | null;
  slotTransforms: Record<string, MobileSlotTransform>;
  printCopies: number;
  filmMode: MobileFilmMode;
  frameLutId: string | null;
  frameLutIntensity: number;
  uploading: boolean;
  uploadError: string | null;
  submitting: boolean;
  submitError: string | null;
  lastRenderMeta: { width: number; height: number; dpi: number } | null;
  onUploadEditedFiles: (files: File[]) => Promise<void>;
  onDeleteUploadedPhoto: (uploadId: string) => Promise<void>;
  onSelectFrame: (frameId: string) => void;
  onUpdateSlot: (slotId: string, patch: Partial<MobileSlotTransform>) => void;
  onChangeCopies: (copies: number) => void;
  onChangeFilmMode: (mode: MobileFilmMode, activeSlotId: string | null) => void;
  onChangeFrameLut: (lutId: string | null) => void;
  onChangeFrameLutIntensity: (intensity: number) => void;
  onSubmitPrint: () => Promise<void>;
}

const MAX_CLIENT_FILE_BYTES = 20 * 1024 * 1024;

export function MobileUploadFramePrintTab({
  sessionToken,
  session,
  selectedFrame,
  slotTransforms,
  printCopies,
  filmMode,
  frameLutId,
  frameLutIntensity,
  uploading,
  uploadError,
  submitting,
  submitError,
  lastRenderMeta,
  onUploadEditedFiles,
  onDeleteUploadedPhoto,
  onSelectFrame,
  onUpdateSlot,
  onChangeCopies,
  onChangeFilmMode,
  onChangeFrameLut,
  onChangeFrameLutIntensity,
  onSubmitPrint,
}: MobileUploadFramePrintTabProps) {
  const { order, photos, customer_uploads, frames, print_jobs } = session;
  const filmLuts = session.luts ?? [];
  const hasStudioFilmLuts = useMemo(
    () => filmLuts.some((item) => item.id !== null),
    [filmLuts]
  );
  const isPrinted = order.status === 'printed';
  const isWaitingPrint = order.status === 'waiting_print';
  const latestJob = print_jobs[0] ?? null;

  const [formatFilter, setFormatFilter] = useState<'all' | '4x6' | '2x6' | 'a4_sheet'>('all');
  const [photoSourceTab, setPhotoSourceTab] = useState<'uploaded' | 'session'>(
    customer_uploads.length > 0 ? 'uploaded' : 'session'
  );
  const [localUploadError, setLocalUploadError] = useState<string | null>(null);
  const [activeSlotId, setActiveSlotId] = useState<string | null>(
    selectedFrame?.slots[0]?.id ?? null
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveActiveSlotId =
    selectedFrame && selectedFrame.slots.some((s) => s.id === activeSlotId)
      ? activeSlotId
      : selectedFrame?.slots[0]?.id ?? null;

  const filteredFrames = useMemo(() => {
    if (formatFilter === 'all') return frames;
    return frames.filter((f) => f.paper_format === formatFilter);
  }, [formatFilter, frames]);

  // Unified lookup map so canvas can render both uploaded edited photos and studio session photos
  const photoLookup = useMemo(() => {
    const map = new Map<string, { id: string; thumb_url: string; file_url: string; isUploaded: boolean }>();
    for (const u of customer_uploads) {
      map.set(u.id, {
        id: u.id,
        thumb_url: u.thumb_url || u.file_url,
        file_url: u.file_url,
        isUploaded: true,
      });
    }
    for (const p of photos) {
      map.set(p.id, {
        id: p.id,
        thumb_url: p.thumb_url || p.file_url,
        file_url: p.file_url,
        isUploaded: false,
      });
    }
    return map;
  }, [customer_uploads, photos]);

  // Multi-touch gesture tracking (1-finger pan + 2-finger pinch zoom)
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    slotId: string;
    mode: 'pan' | 'pinch';
    startX: number;
    startY: number;
    origOX: number;
    origOY: number;
    startDist: number;
    origZoom: number;
  } | null>(null);

  const activeSlotTransform = effectiveActiveSlotId
    ? slotTransforms[effectiveActiveSlotId] ?? null
    : null;

  const currentLutId =
    filmMode === 'per_slot'
      ? (activeSlotTransform?.lut_id ?? null)
      : frameLutId;
  const currentLutIntensity =
    filmMode === 'per_slot'
      ? (activeSlotTransform?.lut_intensity ?? 100)
      : frameLutIntensity;

  // Debounce intensity updates slightly so dragging the slider stays butter-smooth on mobile
  const [debouncedFrameIntensity, setDebouncedFrameIntensity] = useState(frameLutIntensity);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedFrameIntensity(frameLutIntensity), 120);
    return () => clearTimeout(t);
  }, [frameLutIntensity]);

  const [debouncedSlotIntensity, setDebouncedSlotIntensity] = useState(currentLutIntensity);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSlotIntensity(currentLutIntensity), 120);
    return () => clearTimeout(t);
  }, [currentLutIntensity]);

  const activeSlotIndex = selectedFrame
    ? selectedFrame.slots.findIndex((s) => s.id === effectiveActiveSlotId)
    : -1;

  function handleSelectFilmLut(lutId: string | null) {
    if (isPrinted) return;
    if (filmMode === 'per_slot' && effectiveActiveSlotId) {
      const curIntensity = activeSlotTransform?.lut_intensity ?? 100;
      onUpdateSlot(effectiveActiveSlotId, {
        lut_id: lutId,
        lut_intensity: lutId && curIntensity <= 0 ? 100 : curIntensity,
      });
    } else {
      onChangeFrameLut(lutId);
    }
  }

  function handleChangeFilmIntensity(val: number) {
    if (isPrinted) return;
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    if (filmMode === 'per_slot' && effectiveActiveSlotId) {
      onUpdateSlot(effectiveActiveSlotId, { lut_intensity: clamped });
    } else {
      onChangeFrameLutIntensity(clamped);
    }
  }

  const includedPrints = order.included_prints || 2;
  const extraPrintUnit = order.extra_print_fee ?? 25000;
  const extraPrints = Math.max(0, printCopies - includedPrints);
  const extraPrintFee = extraPrints * extraPrintUnit;

  async function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    const files = Array.from(list);
    e.target.value = '';
    setLocalUploadError(null);

    const oversized = files.find((f) => f.size > MAX_CLIENT_FILE_BYTES);
    if (oversized) {
      setLocalUploadError(`Ảnh "${oversized.name}" vượt quá giới hạn tối đa 20MB.`);
      return;
    }

    await onUploadEditedFiles(files);
    setPhotoSourceTab('uploaded');
  }

  function handleSlotPointerDown(slotId: string, e: React.PointerEvent<HTMLDivElement>) {
    setActiveSlotId(slotId);
    if (isPrinted) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const tr = slotTransforms[slotId];
    const origOX = tr?.offset_x ?? 0;
    const origOY = tr?.offset_y ?? 0;
    const origZoom = tr?.zoom ?? 1;

    if (pointersRef.current.size === 1) {
      gestureRef.current = {
        slotId,
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origOX,
        origOY,
        startDist: 1,
        origZoom,
      };
    } else if (pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      gestureRef.current = {
        slotId,
        mode: 'pinch',
        startX: midX,
        startY: midY,
        origOX,
        origOY,
        startDist: dist,
        origZoom,
      };
    }
  }

  function handleSlotPointerMove(slotId: string, e: React.PointerEvent<HTMLDivElement>) {
    if (isPrinted || !pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gestureRef.current;
    if (!g || g.slotId !== slotId) return;

    if (g.mode === 'pinch' && pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const nextZoom = Math.max(1, Math.min(3, +(g.origZoom * (dist / g.startDist)).toFixed(2)));
      const dx = midX - g.startX;
      const dy = midY - g.startY;
      onUpdateSlot(slotId, {
        zoom: nextZoom,
        offset_x: Math.max(-90, Math.min(90, Math.round(g.origOX + dx * 0.85))),
        offset_y: Math.max(-90, Math.min(90, Math.round(g.origOY + dy * 0.85))),
      });
    } else if (g.mode === 'pan') {
      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;
      onUpdateSlot(slotId, {
        offset_x: Math.max(-90, Math.min(90, Math.round(g.origOX + dx * 0.9))),
        offset_y: Math.max(-90, Math.min(90, Math.round(g.origOY + dy * 0.9))),
      });
    }
  }

  function handleSlotPointerUp(slotId: string, e: React.PointerEvent<HTMLDivElement>) {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 0) {
      gestureRef.current = null;
    } else if (pointersRef.current.size === 1) {
      const [remaining] = Array.from(pointersRef.current.values());
      const tr = slotTransforms[slotId];
      gestureRef.current = {
        slotId,
        mode: 'pan',
        startX: remaining.x,
        startY: remaining.y,
        origOX: tr?.offset_x ?? 0,
        origOY: tr?.offset_y ?? 0,
        startDist: 1,
        origZoom: tr?.zoom ?? 1,
      };
    }
  }

  return (
    <div className="p-4 space-y-4 pb-32">
      {/* Printed Locked Banner */}
      {isPrinted && (
        <section className="neo-card bg-[#A7F3D0] p-4 space-y-2.5">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white border-2 border-[#18181B] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-700" />
            </div>
            <div>
              <div className="text-sm font-black uppercase text-[#18181B]">
                Đơn của bạn đã được in — nhận ảnh tại quầy
              </div>
              <p className="text-xs font-semibold text-zinc-800 mt-0.5">
                Ảnh khung 300 DPI đã in xong và khóa chỉnh sửa. Bạn vẫn có thể tải file ảnh ghép khung bên dưới hoặc tải ảnh gốc ở Tab 1.
              </p>
            </div>
          </div>
          {latestJob?.rendered_image_url && (
            <a
              href={latestJob.rendered_image_url}
              download={`Selfbooth_${order.order_code.replace('#', '')}_300dpi.png`}
              className="neo-btn bg-[#FFE066] py-2.5 px-3 text-xs flex items-center justify-center gap-1.5 no-underline text-[#18181B]"
            >
              <Download className="w-4 h-4" />
              <span>Tải ảnh đã ghép khung (300 DPI)</span>
            </a>
          )}
        </section>
      )}

      {/* Waiting Print Editable Banner */}
      {isWaitingPrint && (
        <section className="neo-card bg-[#A5D8FF] p-3.5 space-y-1.5">
          <div className="text-xs font-black uppercase flex items-center gap-1.5 text-[#18181B]">
            <Sparkles className="w-4 h-4" />
            <span>Đã gửi về quầy — Đang chờ in ({latestJob?.copies ?? printCopies} tờ)</span>
          </div>
          <p className="text-xs font-semibold text-zinc-800 leading-relaxed">
            Nếu muốn đổi ảnh hoặc đổi khung trước khi quầy bấm in, bạn cứ chỉnh trực tiếp bên dưới rồi bấm{' '}
            <strong>Sửa lại khung &amp; Gửi cập nhật</strong> (hệ thống sẽ ghi đè file chờ in cũ, không tạo đơn trùng).
          </p>
          {lastRenderMeta && (
            <div className="text-[11px] font-black text-emerald-900 bg-white/85 rounded-lg px-2.5 py-1 inline-block border border-[#18181B]">
              ✓ Đã ghép chuẩn {lastRenderMeta.width}×{lastRenderMeta.height}px ({lastRenderMeta.dpi} DPI)
            </div>
          )}
        </section>
      )}

      {/* 1. Upload Edited Photos From Phone */}
      {!isPrinted && (
        <section className="neo-card bg-[#FFF8E7] p-3.5 space-y-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.heic,.heif"
            multiple
            onChange={handleFileInputChange}
            className="hidden"
          />

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="w-full rounded-xl border-2 border-dashed border-[#18181B] bg-white hover:bg-[#FFE066]/40 px-4 py-3.5 flex items-center justify-center gap-2.5 cursor-pointer transition-colors"
          >
            {uploading ? (
              <Loader2 className="w-5 h-5 animate-spin text-[#18181B]" />
            ) : (
              <Upload className="w-5 h-5 text-[#18181B]" />
            )}
            <div className="text-left">
              <div className="text-xs sm:text-sm font-black text-[#18181B]">
                {uploading
                  ? 'Đang tải ảnh đã chỉnh lên (giữ chất lượng in 300 DPI)...'
                  : 'Tải ảnh đã chỉnh từ điện thoại lên'}
              </div>
              <div className="text-[11px] font-semibold text-zinc-600">
                Chọn nhiều ảnh cùng lúc · JPG / PNG / HEIC / WebP · Tối đa 20MB/ảnh
              </div>
            </div>
          </button>

          {(localUploadError || uploadError) && (
            <div className="p-2.5 rounded-xl bg-rose-100 border border-rose-600 text-rose-800 text-xs font-bold">
              {localUploadError || uploadError}
            </div>
          )}
        </section>
      )}

      {/* 2. Interactive Frame Canvas */}
      {selectedFrame && (
        <section className="neo-card bg-white p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-black text-zinc-700 flex items-center gap-1">
              <Hand className="w-3.5 h-3.5 text-[#FF5A79]" />
              Chạm ô để gán ảnh · Kéo &amp; chụm 2 ngón để zoom
            </span>
            <div className="flex gap-1">
              {selectedFrame.slots.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveSlotId(s.id)}
                  className={`w-6 h-6 rounded-md border border-[#18181B] text-[11px] font-black cursor-pointer ${
                    effectiveActiveSlotId === s.id ? 'bg-[#FF9AA2]' : 'bg-white'
                  }`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-center">
            {isPrinted && latestJob?.rendered_image_url ? (
              <div className="border-2 border-[#18181B] rounded-lg overflow-hidden bg-white shadow-[3px_3px_0_#18181B] max-w-[295px]">
                <img
                  src={latestJob.rendered_image_url}
                  alt="Bản in hoàn chỉnh"
                  className="w-full h-auto block"
                />
              </div>
            ) : (
              <div
                className="relative border-2 border-[#18181B] rounded-lg overflow-hidden bg-white shadow-[3px_3px_0_#18181B] touch-none select-none"
                style={{
                  width: '100%',
                  maxWidth: selectedFrame.paper_format === '2x6' ? '185px' : '295px',
                  aspectRatio: `${selectedFrame.width_px} / ${selectedFrame.height_px}`,
                }}
              >
                {selectedFrame.slots.map((slot) => {
                  const tr = slotTransforms[slot.id];
                  const img = tr?.photo_id ? photoLookup.get(tr.photo_id) : undefined;
                  const slotLutId =
                    filmMode === 'per_slot' ? (tr?.lut_id ?? null) : frameLutId;
                  const rawSlotIntensity =
                    filmMode === 'per_slot'
                      ? (slot.id === effectiveActiveSlotId
                          ? debouncedSlotIntensity
                          : (tr?.lut_intensity ?? 100))
                      : debouncedFrameIntensity;
                  const previewSrc =
                    img && slotLutId && rawSlotIntensity > 0
                      ? mobileSessionApi.getPhotoLutPreviewUrl(
                          sessionToken,
                          img.id,
                          slotLutId,
                          rawSlotIntensity
                        )
                      : img?.thumb_url;

                  return (
                    <div
                      key={slot.id}
                      style={{
                        left: `${(slot.x / selectedFrame.width_px) * 100}%`,
                        top: `${(slot.y / selectedFrame.height_px) * 100}%`,
                        width: `${(slot.width / selectedFrame.width_px) * 100}%`,
                        height: `${(slot.height / selectedFrame.height_px) * 100}%`,
                      }}
                      className="absolute overflow-hidden bg-zinc-200"
                    >
                      {img && tr && previewSrc && (
                        <div
                          style={{
                            transform: `translate(${tr.offset_x * 0.5}%, ${tr.offset_y * 0.5}%) scale(${tr.zoom}) rotate(${tr.rotation}deg)`,
                          }}
                          className="w-full h-full relative pointer-events-none"
                        >
                          <img
                            src={previewSrc}
                            alt=""
                            draggable={false}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Transparent Canva PNG Frame Overlay */}
                <img
                  src={selectedFrame.image_url}
                  alt={selectedFrame.name}
                  draggable={false}
                  className="relative z-10 w-full h-full object-contain pointer-events-none block"
                />

                {/* Interactive Touch Hit Zones */}
                {selectedFrame.slots.map((slot, idx) => {
                  const isSelected = effectiveActiveSlotId === slot.id;
                  return (
                    <div
                      key={`hit-${slot.id}`}
                      onPointerDown={(e) => handleSlotPointerDown(slot.id, e)}
                      onPointerMove={(e) => handleSlotPointerMove(slot.id, e)}
                      onPointerUp={(e) => handleSlotPointerUp(slot.id, e)}
                      onPointerCancel={(e) => handleSlotPointerUp(slot.id, e)}
                      style={{
                        left: `${(slot.x / selectedFrame.width_px) * 100}%`,
                        top: `${(slot.y / selectedFrame.height_px) * 100}%`,
                        width: `${(slot.width / selectedFrame.width_px) * 100}%`,
                        height: `${(slot.height / selectedFrame.height_px) * 100}%`,
                      }}
                      className={`absolute z-20 cursor-grab active:cursor-grabbing touch-none ${
                        isSelected ? 'ring-2 ring-inset ring-[#FF2E63] bg-[#FF2E63]/5' : ''
                      }`}
                    >
                      <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-[#18181B]/80 text-white text-[9px] font-black">
                        Ô #{idx + 1}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Active Slot Zoom / Rotate / Reset + 2-Source Photo Picker */}
          {!isPrinted && effectiveActiveSlotId && activeSlotTransform && (
            <div className="bg-[#FFF8E7] border-2 border-[#18181B] rounded-xl p-3 space-y-2.5">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-black flex items-center gap-1 shrink-0">
                  <ZoomIn className="w-3.5 h-3.5" /> {Math.round(activeSlotTransform.zoom * 100)}%
                </span>
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={activeSlotTransform.zoom}
                  onChange={(e) =>
                    onUpdateSlot(effectiveActiveSlotId, { zoom: Number(e.target.value) })
                  }
                  className="flex-1 accent-[#18181B]"
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSlot(effectiveActiveSlotId, {
                      rotation: (activeSlotTransform.rotation + 90) % 360,
                    })
                  }
                  className="neo-btn bg-white px-2 py-1 text-[11px] flex items-center gap-1"
                >
                  <RotateCw className="w-3 h-3" /> Xoay
                </button>
                <button
                  type="button"
                  title="Căn giữa lại"
                  onClick={() =>
                    onUpdateSlot(effectiveActiveSlotId, {
                      zoom: 1,
                      offset_x: 0,
                      offset_y: 0,
                      rotation: 0,
                    })
                  }
                  className="neo-btn bg-white px-2 py-1 text-[11px]"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>

              {/* Studio Film 3D LUT Selector (Optional — auto-hidden when studio has no enabled .cube LUTs) */}
              {hasStudioFilmLuts && (
                <div className="bg-white border-[1.5px] border-[#18181B] rounded-xl p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-[#18181B] flex items-center gap-1">
                      <Film className="w-3.5 h-3.5 text-[#FF5A79]" />
                      Màu Film của Studio (Tùy chọn)
                    </span>
                    {filmMode === 'per_slot' && activeSlotIndex >= 0 && (
                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-[#FFE4EC] border border-[#18181B] text-[#18181B]">
                        Ô #{activeSlotIndex + 1}
                      </span>
                    )}
                  </div>

                  {/* Horizontal 1-hand scrollable LUT cards */}
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {filmLuts.map((lut) => {
                      const isSelected = currentLutId === lut.id;
                      return (
                        <button
                          key={lut.id ?? 'original'}
                          type="button"
                          onClick={() => handleSelectFilmLut(lut.id)}
                          className={`shrink-0 w-[68px] rounded-lg border-[1.5px] p-1 text-center cursor-pointer transition-colors ${
                            isSelected
                              ? 'border-[#FF2E63] bg-[#FFE066] ring-1 ring-[#FF2E63]'
                              : 'border-[#18181B] bg-[#FFFDF9]'
                          }`}
                        >
                          <div className="w-full h-12 rounded overflow-hidden bg-zinc-100 border border-[#18181B]/30">
                            <img
                              src={lut.thumbnail_url}
                              alt={lut.name}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="text-[10px] font-black text-[#18181B] truncate mt-1">
                            {lut.name}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Intensity Slider + Scope Toggle (shown when a Film LUT is selected or in per-slot mode) */}
                  {(currentLutId !== null || filmMode === 'per_slot') && (
                    <div className="space-y-2 pt-1 border-t border-zinc-200">
                      {currentLutId !== null && (
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black text-zinc-700 shrink-0">
                            Độ đậm Film
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            value={currentLutIntensity}
                            onChange={(e) => handleChangeFilmIntensity(Number(e.target.value))}
                            className="flex-1 accent-[#FF2E63]"
                          />
                          <span className="text-[11px] font-black text-[#18181B] w-9 text-right shrink-0">
                            {currentLutIntensity}%
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => onChangeFilmMode('all', effectiveActiveSlotId)}
                          className={`px-2 py-1 rounded-lg border-[1.5px] border-[#18181B] text-[10px] font-black cursor-pointer ${
                            filmMode === 'all' ? 'bg-[#FFE066]' : 'bg-white text-zinc-700'
                          }`}
                        >
                          Áp cả khung
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeFilmMode('per_slot', effectiveActiveSlotId)}
                          className={`px-2 py-1 rounded-lg border-[1.5px] border-[#18181B] text-[10px] font-black cursor-pointer ${
                            filmMode === 'per_slot' ? 'bg-[#FFE4EC]' : 'bg-white text-zinc-700'
                          }`}
                        >
                          Chỉ ô đang chọn
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 2 Flexible Photo Sources Switcher */}
              <div className="space-y-2">
                <div className="text-[11px] font-black text-[#18181B]">
                  Gán ảnh vào Ô #
                  {selectedFrame.slots.findIndex((s) => s.id === effectiveActiveSlotId) + 1} (chọn 1 trong 2 nguồn):
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPhotoSourceTab('uploaded')}
                    className={`px-2 py-1.5 rounded-lg border-[1.5px] border-[#18181B] text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer ${
                      photoSourceTab === 'uploaded' ? 'bg-[#FFE066]' : 'bg-white'
                    }`}
                  >
                    <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Ảnh đã tải lên ({customer_uploads.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPhotoSourceTab('session')}
                    className={`px-2 py-1.5 rounded-lg border-[1.5px] border-[#18181B] text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer ${
                      photoSourceTab === 'session' ? 'bg-[#A5D8FF]' : 'bg-white'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Ảnh chụp sẵn ({photos.length})</span>
                  </button>
                </div>

                {photoSourceTab === 'uploaded' ? (
                  customer_uploads.length === 0 ? (
                    <div className="rounded-lg bg-white border border-dashed border-zinc-400 p-3 text-center space-y-2">
                      <p className="text-[11px] font-semibold text-zinc-600">
                        Chưa có ảnh đã chỉnh nào được tải lên.
                      </p>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="neo-btn bg-[#FFE066] px-3 py-1.5 text-[11px] inline-flex items-center gap-1"
                      >
                        <Upload className="w-3 h-3" /> Chọn ảnh từ điện thoại
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => fileInputRef.current?.click()}
                        className="w-14 h-16 rounded-lg border-2 border-dashed border-[#18181B] bg-white hover:bg-[#FFE066]/40 shrink-0 flex flex-col items-center justify-center gap-0.5 text-[10px] font-black cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Thêm</span>
                      </button>
                      {customer_uploads.map((u: CustomerUploadedPhoto) => {
                        const chosen = activeSlotTransform.photo_id === u.id;
                        return (
                          <div key={u.id} className="relative shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSlot(effectiveActiveSlotId, {
                                  photo_id: u.id,
                                  zoom: 1,
                                  offset_x: 0,
                                  offset_y: 0,
                                })
                              }
                              className={`w-14 h-16 rounded-lg overflow-hidden border-2 cursor-pointer block ${
                                chosen ? 'border-[#FF2E63] ring-2 ring-[#FF9AA2]' : 'border-[#18181B]'
                              }`}
                            >
                              <img
                                src={u.thumb_url || u.file_url}
                                alt={u.original_filename}
                                className="w-full h-full object-cover"
                              />
                            </button>
                            <button
                              type="button"
                              title="Xóa ảnh tải lên này"
                              onClick={() => onDeleteUploadedPhoto(u.id)}
                              className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-500 text-white border border-[#18181B] flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {photos.map((p) => {
                      const chosen = activeSlotTransform.photo_id === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            onUpdateSlot(effectiveActiveSlotId, {
                              photo_id: p.id,
                              zoom: 1,
                              offset_x: 0,
                              offset_y: 0,
                            })
                          }
                          className={`relative w-14 h-16 rounded-lg overflow-hidden shrink-0 border-2 cursor-pointer ${
                            chosen ? 'border-[#FF2E63] ring-2 ring-[#FF9AA2]' : 'border-[#18181B]'
                          }`}
                        >
                          <img
                            src={p.thumb_url || p.file_url}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 3. Studio Frame Gallery ("Kho khung của studio") */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-black uppercase flex items-center gap-1">
            <FrameIcon className="w-3.5 h-3.5" /> Kho khung của studio ({frames.length})
          </h2>
          <div className="flex gap-1">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: '4x6', label: '4x6' },
                { id: '2x6', label: '2x6' },
                { id: 'a4_sheet', label: 'A4' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFormatFilter(f.id)}
                className={`px-2 py-0.5 rounded-lg border border-[#18181B] text-[10px] font-black cursor-pointer ${
                  formatFilter === f.id ? 'bg-[#FFE066]' : 'bg-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {filteredFrames.map((frame) => {
            const active = selectedFrame?.id === frame.id;
            return (
              <button
                key={frame.id}
                type="button"
                disabled={isPrinted}
                onClick={() => {
                  onSelectFrame(frame.id);
                  setActiveSlotId(frame.slots[0]?.id ?? null);
                }}
                className={`neo-card-sm p-2 shrink-0 w-28 text-left cursor-pointer ${
                  active ? 'bg-[#FFE066]' : 'bg-white'
                }`}
              >
                <div className="h-20 bg-zinc-100 rounded border border-[#18181B] flex items-center justify-center overflow-hidden">
                  <img src={frame.image_url} alt={frame.name} className="max-h-full object-contain" />
                </div>
                <div className="font-black text-[11px] truncate mt-1.5">{frame.name}</div>
                <div className="text-[10px] font-bold text-zinc-600 uppercase">
                  {frame.paper_format} · {frame.slots.length} ô
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Print Copies Selector + Extra Fee Display */}
      <section className="neo-card bg-white p-4 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-black uppercase">Số tờ in</div>
            <div className="text-xs font-semibold text-zinc-600 mt-0.5">
              Gói mặc định gồm <strong>{includedPrints} tờ</strong>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isPrinted || printCopies <= 1}
              onClick={() => onChangeCopies(Math.max(1, printCopies - 1))}
              className="neo-btn bg-[#FFF8E7] w-9 h-9 flex items-center justify-center"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="font-black text-lg w-7 text-center">{printCopies}</span>
            <button
              type="button"
              disabled={isPrinted || printCopies >= 20}
              onClick={() => onChangeCopies(Math.min(20, printCopies + 1))}
              className="neo-btn bg-[#FFF8E7] w-9 h-9 flex items-center justify-center"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {extraPrints > 0 ? (
          <div className="rounded-xl bg-[#FFE4EC] border border-[#18181B] px-3 py-2 text-xs font-bold text-[#18181B]">
            Thêm <strong>{extraPrints} tờ</strong> ngoài gói: phụ thu{' '}
            <strong className="text-rose-700">+{formatVnd(extraPrintFee)}</strong> (
            {formatVnd(extraPrintUnit)}/tờ — thanh toán tại quầy khi nhận ảnh)
          </div>
        ) : (
          <div className="rounded-xl bg-[#E6FBF0] border border-emerald-600 px-3 py-1.5 text-[11px] font-bold text-emerald-800">
            ✓ Không phát sinh phụ thu (trong hạn mức {includedPrints} tờ của gói)
          </div>
        )}
      </section>

      {submitError && (
        <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
          {submitError}
        </div>
      )}

      {/* Sticky Bottom Action Bar */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#FFFDF9] border-t-2 border-[#18181B] px-4 py-3 z-30">
        {isPrinted ? (
          <div className="w-full rounded-xl bg-zinc-100 border-2 border-zinc-400 px-3 py-3 text-xs font-black text-zinc-600 flex items-center justify-center gap-1.5">
            <Lock className="w-4 h-4" />
            <span>Đã khóa gửi in — Nhận ảnh tại quầy</span>
          </div>
        ) : (
          <button
            type="button"
            disabled={submitting || uploading || !selectedFrame}
            onClick={onSubmitPrint}
            className={`neo-btn w-full py-3.5 px-4 text-sm flex items-center justify-center gap-2 ${
              isWaitingPrint ? 'bg-[#FFE066]' : 'bg-[#FF9AA2]'
            }`}
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isWaitingPrint ? (
              <RefreshCw className="w-4 h-4" />
            ) : (
              <Printer className="w-5 h-5" />
            )}
            <span>
              {submitting
                ? 'Đang ghép khung 300 DPI gửi quầy...'
                : isWaitingPrint
                  ? 'SỬA LẠI KHUNG & GỬI CẬP NHẬT'
                  : 'GỬI IN VỀ QUẦY'}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
