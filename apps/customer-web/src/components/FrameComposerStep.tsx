import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CopyCheck,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  Sliders,
  Sparkles,
  Sun,
  ZoomIn,
} from 'lucide-react';
import type {
  ColorPreset,
  CustomerOrderDetail,
  Frame,
  NonDestructiveSliders,
  Photo,
} from '@selfbooth/shared';
import { customerApi, formatVnd } from '../lib/api';

interface FrameComposerStepProps {
  detail: CustomerOrderDetail;
  frames: Frame[];
  presets: ColorPreset[];
  onSubmitted: (updated: CustomerOrderDetail, meta?: { width: number; height: number; dpi: number } | null) => void;
}

interface SlotTransform {
  photoId: string;
  zoom: number;
  offsetX: number; // -100 to 100
  offsetY: number;
  rotation: number;
  presetId?: string;
  sliders?: NonDestructiveSliders;
}

const DEFAULT_SLIDERS: NonDestructiveSliders = {
  brightness: 0,
  contrast: 0,
  temperature: 0,
  skin_smooth: 0,
};

function buildLivePreviewCss(
  presetCss: string,
  sliders: NonDestructiveSliders
): { filter: string; tempTint: string } {
  const bPct = Math.round(100 + (sliders.brightness / 20) * 18);
  const cPct = Math.round(100 + (sliders.contrast / 15) * 20 - sliders.skin_smooth * 1.4);
  const base = presetCss && presetCss !== 'none' ? presetCss : '';
  const filter = `${base} brightness(${bPct}%) contrast(${cPct}%)`.trim();

  // Warm amber (+temp) vs Cool sky (-temp) live color temperature tint
  let tempTint = 'transparent';
  if (sliders.temperature > 0) {
    tempTint = `rgba(255, 166, 77, ${(sliders.temperature / 15) * 0.16})`;
  } else if (sliders.temperature < 0) {
    tempTint = `rgba(96, 165, 250, ${(Math.abs(sliders.temperature) / 15) * 0.16})`;
  }
  return { filter, tempTint };
}

export function FrameComposerStep({
  detail,
  frames,
  presets,
  onSubmitted,
}: FrameComposerStepProps) {
  const { order, photos, print_jobs } = detail;
  const sortedPhotos = useMemo(
    () => [...photos].sort((a, b) => Number(b.is_favorite) - Number(a.is_favorite)),
    [photos]
  );

  const [selectedFrameId, setSelectedFrameId] = useState<string>(frames[0]?.id ?? '');
  const selectedFrame = frames.find((f) => f.id === selectedFrameId) ?? frames[0] ?? null;

  const [slotMap, setSlotMap] = useState<Record<string, SlotTransform>>({});
  const [activeSlotId, setActiveSlotId] = useState<string | null>(null);

  // Non-Destructive global color grading state (clamped to print-safe ranges)
  const [applyToAll, setApplyToAll] = useState(true);
  const [globalPresetId, setGlobalPresetId] = useState<string>(presets[0]?.id ?? 'lut_original');
  const [globalSliders, setGlobalSliders] = useState<NonDestructiveSliders>(DEFAULT_SLIDERS);
  const [copies, setCopies] = useState<number>(Math.max(1, order.included_prints || 2));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appliedBanner, setAppliedBanner] = useState(false);

  const dragRef = useRef<{
    slotId: string;
    startX: number;
    startY: number;
    origOX: number;
    origOY: number;
  } | null>(null);

  useEffect(() => {
    if (!selectedFrame) return;
    setSlotMap((prev) => {
      const next: Record<string, SlotTransform> = {};
      selectedFrame.slots.forEach((slot, idx) => {
        if (prev[slot.id]) {
          next[slot.id] = prev[slot.id];
        } else if (sortedPhotos.length > 0) {
          const p = sortedPhotos[idx % sortedPhotos.length];
          next[slot.id] = { photoId: p.id, zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 };
        }
      });
      return next;
    });
    setActiveSlotId(selectedFrame.slots[0]?.id ?? null);
  }, [selectedFrame?.id, sortedPhotos.length]);

  const activeSlotTransform = activeSlotId ? slotMap[activeSlotId] : null;

  // Effective preset & sliders currently being edited (global or active slot)
  const currentPresetId = applyToAll
    ? globalPresetId
    : activeSlotTransform?.presetId ?? globalPresetId;
  const currentSliders = applyToAll
    ? globalSliders
    : activeSlotTransform?.sliders ?? globalSliders;

  function updateActiveSlot(patch: Partial<SlotTransform>) {
    if (!activeSlotId) return;
    setSlotMap((prev) => {
      const cur = prev[activeSlotId] ?? {
        photoId: sortedPhotos[0]?.id ?? '',
        zoom: 1,
        offsetX: 0,
        offsetY: 0,
        rotation: 0,
      };
      return { ...prev, [activeSlotId]: { ...cur, ...patch } };
    });
  }

  function handlePresetChange(presetId: string) {
    if (applyToAll) {
      setGlobalPresetId(presetId);
    } else {
      updateActiveSlot({ presetId });
    }
  }

  function handleSliderChange(key: keyof NonDestructiveSliders, value: number) {
    const next = { ...currentSliders, [key]: value };
    if (applyToAll) {
      setGlobalSliders(next);
    } else {
      updateActiveSlot({ sliders: next });
    }
  }

  function handleApplyCurrentToAll() {
    setGlobalPresetId(currentPresetId);
    setGlobalSliders(currentSliders);
    setApplyToAll(true);
    setSlotMap((prev) => {
      const cleared: Record<string, SlotTransform> = {};
      for (const [k, v] of Object.entries(prev)) {
        cleared[k] = { ...v, presetId: undefined, sliders: undefined };
      }
      return cleared;
    });
    setAppliedBanner(true);
    setTimeout(() => setAppliedBanner(false), 2000);
  }

  function handleResetSliders() {
    if (applyToAll) {
      setGlobalPresetId(presets[0]?.id ?? 'lut_original');
      setGlobalSliders(DEFAULT_SLIDERS);
    } else {
      updateActiveSlot({ presetId: presets[0]?.id ?? 'lut_original', sliders: DEFAULT_SLIDERS });
    }
  }

  const includedPrints = order.included_prints || 2;
  const extraPrintUnit = order.extra_print_fee ?? 25000;
  const extraPrints = Math.max(0, copies - includedPrints);
  const extraPrintFee = extraPrints * extraPrintUnit;

  // Non-Destructive Export: sends ONLY lightweight JSON config (<2KB) to Backend!
  // Server applies .cube 3D LUT + sliders directly on Canon R50 full-size originals & renders 300 DPI.
  async function handleSubmitNonDestructivePrint() {
    if (!selectedFrame) return;
    setError(null);
    setSubmitting(true);
    try {
      const slotsPayload = selectedFrame.slots
        .map((slot) => {
          const tr = slotMap[slot.id];
          if (!tr?.photoId) return null;
          return {
            slot_id: slot.id,
            photo_id: tr.photoId,
            zoom: tr.zoom,
            offset_x: Math.round(tr.offsetX),
            offset_y: Math.round(tr.offsetY),
            rotation: tr.rotation,
            preset_id: applyToAll ? undefined : tr.presetId,
            sliders: applyToAll ? undefined : tr.sliders,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const res = await customerApi.submitPrint(order.id, {
        session_token: order.session_token,
        frame_id: selectedFrame.id,
        copies,
        edit_config: {
          preset_id: globalPresetId,
          apply_to_all: applyToAll,
          sliders: globalSliders,
          slots: slotsPayload,
        },
      });
      onSubmitted(res.detail, res.render_meta);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gửi lệnh in 300 DPI');
    } finally {
      setSubmitting(false);
    }
  }

  const latestJob = print_jobs[0];

  return (
    <div className="p-4 space-y-4 pb-28">
      {/* Print Accuracy Color Reminder (Section 8.2) */}
      <div className="rounded-xl bg-[#FFF3BF] border-2 border-[#18181B] px-3 py-2 flex items-center gap-2 text-[11px] font-bold text-[#18181B]">
        <Sun className="w-4 h-4 shrink-0 text-amber-600" />
        <span>Tắt True Tone / tăng độ sáng màn hình để xem chuẩn màu in</span>
      </div>

      {/* Live Print Job Status Banner if already submitted */}
      {latestJob && (
        <div
          className={`neo-card p-3.5 flex items-center justify-between gap-2 ${
            latestJob.status === 'printed' ? 'bg-[#A7F3D0]' : 'bg-[#A5D8FF]'
          }`}
        >
          <div>
            <div className="text-xs font-black uppercase flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" />
              {latestJob.status === 'printed'
                ? 'ẢNH ĐÃ IN XONG — MỜI NHẬN TẠI QUẦY!'
                : 'ĐÃ RENDER 300 DPI & GỬI VỀ QUẦY IN'}
            </div>
            <div className="text-[11px] font-semibold text-zinc-800 mt-0.5">
              {latestJob.frame_name} · {latestJob.copies} bản · {latestJob.room_name}
            </div>
          </div>
          {latestJob.rendered_image_url && (
            <img
              src={latestJob.rendered_image_url}
              alt="Bản in 300 DPI"
              className="w-11 h-16 object-contain rounded border-2 border-[#18181B] bg-white"
            />
          )}
        </div>
      )}

      {/* 1. Pick Frame */}
      <section className="space-y-2">
        <div className="text-xs font-black uppercase">1. Chọn khung in ({frames.length})</div>
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {frames.map((f) => {
            const active = selectedFrame?.id === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedFrameId(f.id)}
                className={`neo-card-sm p-2 shrink-0 w-28 text-left cursor-pointer ${
                  active ? 'bg-[#FFE066]' : 'bg-white'
                }`}
              >
                <div className="h-20 bg-zinc-100 rounded border border-[#18181B] flex items-center justify-center overflow-hidden">
                  <img src={f.image_url} alt={f.name} className="max-h-full object-contain" />
                </div>
                <div className="font-black text-[11px] truncate mt-1.5">{f.name}</div>
                <div className="text-[10px] font-bold text-zinc-600 uppercase">
                  {f.paper_format} · {f.slots.length} ô
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Interactive Dual-Res Preview Canvas (uses fast 1280px thumb_url!) */}
      {selectedFrame && (
        <section className="neo-card bg-white p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black uppercase flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" /> 2. Chỉnh ảnh &amp; Khung (Preview 1280px)
            </span>
            <div className="flex gap-1">
              {selectedFrame.slots.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveSlotId(s.id)}
                  className={`w-6 h-6 rounded-md border border-[#18181B] text-[11px] font-black cursor-pointer ${
                    activeSlotId === s.id ? 'bg-[#FF9AA2]' : 'bg-white'
                  }`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>
          </div>

          {/* Layered Frame Preview */}
          <div className="flex justify-center">
            <div
              className="relative border-2 border-[#18181B] rounded-lg overflow-hidden bg-white shadow-[3px_3px_0_#18181B] touch-none select-none"
              style={{
                width: '100%',
                maxWidth: selectedFrame.paper_format === '2x6' ? '185px' : '290px',
                aspectRatio: `${selectedFrame.width_px} / ${selectedFrame.height_px}`,
              }}
            >
              {selectedFrame.slots.map((slot) => {
                const tr = slotMap[slot.id];
                const photo = photos.find((p) => p.id === tr?.photoId);
                const slotPresetId = applyToAll ? globalPresetId : tr?.presetId ?? globalPresetId;
                const slotSliders = applyToAll ? globalSliders : tr?.sliders ?? globalSliders;
                const presetObj = presets.find((p) => p.id === slotPresetId);
                const { filter, tempTint } = buildLivePreviewCss(
                  presetObj?.preview_css_filter ?? 'none',
                  slotSliders
                );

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
                    {photo && tr && (
                      <>
                        <img
                          src={photo.thumb_url || photo.file_url}
                          alt=""
                          draggable={false}
                          style={{
                            filter,
                            transform: `translate(${tr.offsetX * 0.5}%, ${tr.offsetY * 0.5}%) scale(${tr.zoom}) rotate(${tr.rotation}deg)`,
                          }}
                          className="w-full h-full object-cover pointer-events-none"
                        />
                        {tempTint !== 'transparent' && (
                          <div
                            style={{ backgroundColor: tempTint, mixBlendMode: 'soft-light' }}
                            className="absolute inset-0 pointer-events-none"
                          />
                        )}
                      </>
                    )}
                  </div>
                );
              })}

              {/* Transparent Canva PNG Frame on top */}
              <img
                src={selectedFrame.image_url}
                alt={selectedFrame.name}
                draggable={false}
                className="relative z-10 w-full h-full object-contain pointer-events-none block"
              />

              {/* Hit zones for tapping & dragging inside each slot */}
              {selectedFrame.slots.map((slot, idx) => {
                const isSelected = activeSlotId === slot.id;
                const tr = slotMap[slot.id];
                return (
                  <div
                    key={`hit-${slot.id}`}
                    onPointerDown={(e) => {
                      setActiveSlotId(slot.id);
                      e.currentTarget.setPointerCapture(e.pointerId);
                      dragRef.current = {
                        slotId: slot.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origOX: tr?.offsetX ?? 0,
                        origOY: tr?.offsetY ?? 0,
                      };
                    }}
                    onPointerMove={(e) => {
                      if (!dragRef.current || dragRef.current.slotId !== slot.id) return;
                      const dx = e.clientX - dragRef.current.startX;
                      const dy = e.clientY - dragRef.current.startY;
                      updateActiveSlot({
                        offsetX: Math.max(-80, Math.min(80, dragRef.current.origOX + dx * 0.9)),
                        offsetY: Math.max(-80, Math.min(80, dragRef.current.origOY + dy * 0.9)),
                      });
                    }}
                    onPointerUp={() => {
                      dragRef.current = null;
                    }}
                    style={{
                      left: `${(slot.x / selectedFrame.width_px) * 100}%`,
                      top: `${(slot.y / selectedFrame.height_px) * 100}%`,
                      width: `${(slot.width / selectedFrame.width_px) * 100}%`,
                      height: `${(slot.height / selectedFrame.height_px) * 100}%`,
                    }}
                    className={`absolute z-20 cursor-grab active:cursor-grabbing ${
                      isSelected ? 'ring-2 ring-inset ring-[#FF2E63]' : ''
                    }`}
                  >
                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-[#18181B]/75 text-white text-[9px] font-black">
                      #{idx + 1}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Slot Crop / Zoom / Photo Picker */}
          {activeSlotTransform && (
            <div className="bg-[#FFF8E7] border-2 border-[#18181B] rounded-xl p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2.5">
                <span className="text-xs font-black flex items-center gap-1 shrink-0">
                  <ZoomIn className="w-3.5 h-3.5" /> Zoom ({Math.round(activeSlotTransform.zoom * 100)}%)
                </span>
                <input
                  type="range"
                  min={1}
                  max={2.4}
                  step={0.05}
                  value={activeSlotTransform.zoom}
                  onChange={(e) => updateActiveSlot({ zoom: Number(e.target.value) })}
                  className="flex-1 accent-[#18181B]"
                />
                <button
                  type="button"
                  onClick={() => updateActiveSlot({ rotation: (activeSlotTransform.rotation + 90) % 360 })}
                  className="neo-btn bg-white px-2.5 py-1 text-[11px] flex items-center gap-1"
                >
                  <RotateCw className="w-3 h-3" /> Xoay
                </button>
              </div>

              <div className="flex gap-2 overflow-x-auto pb-0.5">
                {sortedPhotos.map((p: Photo) => {
                  const chosen = activeSlotTransform.photoId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => updateActiveSlot({ photoId: p.id, offsetX: 0, offsetY: 0, zoom: 1 })}
                      className={`relative w-12 h-14 rounded-lg overflow-hidden shrink-0 border-2 cursor-pointer ${
                        chosen ? 'border-[#FF2E63] ring-2 ring-[#FF9AA2]' : 'border-[#18181B]'
                      }`}
                    >
                      <img src={p.thumb_url || p.file_url} alt="" className="w-full h-full object-cover" />
                      {Boolean(p.is_favorite) && (
                        <span className="absolute bottom-0.5 right-0.5 text-[10px]">❤️</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. Printer-Calibrated .cube LUT Presets */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-black uppercase flex items-center gap-1">
                <Sliders className="w-3.5 h-3.5" /> Bộ màu chuẩn máy in (.cube LUT)
              </div>
              <button
                type="button"
                onClick={handleResetSliders}
                className="text-[11px] font-bold text-zinc-600 inline-flex items-center gap-1 cursor-pointer hover:text-[#18181B]"
              >
                <RotateCcw className="w-3 h-3" /> Đặt lại
              </button>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {presets.map((preset) => {
                const active = currentPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handlePresetChange(preset.id)}
                    style={{ backgroundColor: active ? '#FFE066' : preset.badge_color || '#FFFFFF' }}
                    className={`neo-btn px-3 py-2 text-[11px] shrink-0 whitespace-nowrap ${
                      active ? 'ring-2 ring-[#18181B]' : ''
                    }`}
                  >
                    {preset.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Print-Safe Bounded Sliders (Section 8.2) */}
          <div className="bg-[#FFFDF9] border-2 border-[#18181B] rounded-xl p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-zinc-200">
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setApplyToAll(true)}
                  className={`px-2.5 py-1 rounded-lg border border-[#18181B] text-[10px] font-black cursor-pointer ${
                    applyToAll ? 'bg-[#A7F3D0]' : 'bg-white'
                  }`}
                >
                  Cả bộ ảnh
                </button>
                <button
                  type="button"
                  onClick={() => setApplyToAll(false)}
                  className={`px-2.5 py-1 rounded-lg border border-[#18181B] text-[10px] font-black cursor-pointer ${
                    !applyToAll ? 'bg-[#FFE4EC]' : 'bg-white'
                  }`}
                >
                  Riêng ô đang chọn
                </button>
              </div>

              <button
                type="button"
                onClick={handleApplyCurrentToAll}
                className="px-2.5 py-1 rounded-lg bg-[#D8B4FE] border border-[#18181B] text-[10px] font-black flex items-center gap-1 cursor-pointer"
              >
                <CopyCheck className="w-3 h-3" /> Áp dụng cho cả bộ ảnh
              </button>
            </div>

            {appliedBanner && (
              <div className="text-[11px] font-black text-emerald-700">
                ✓ Đã đồng bộ màu &amp; thông số cho toàn bộ ảnh trong khung!
              </div>
            )}

            {/* Brightness: -20 to +20 */}
            <SliderRow
              label="Độ sáng"
              min={-20}
              max={20}
              step={1}
              value={currentSliders.brightness}
              display={currentSliders.brightness > 0 ? `+${currentSliders.brightness}` : `${currentSliders.brightness}`}
              onChange={(v) => handleSliderChange('brightness', v)}
            />

            {/* Contrast: -15 to +15 */}
            <SliderRow
              label="Tương phản"
              min={-15}
              max={15}
              step={1}
              value={currentSliders.contrast}
              display={currentSliders.contrast > 0 ? `+${currentSliders.contrast}` : `${currentSliders.contrast}`}
              onChange={(v) => handleSliderChange('contrast', v)}
            />

            {/* Temperature: -15 to +15 */}
            <SliderRow
              label="Nhiệt độ màu (Lạnh ↔ Ấm)"
              min={-15}
              max={15}
              step={1}
              value={currentSliders.temperature}
              display={currentSliders.temperature > 0 ? `+${currentSliders.temperature}` : `${currentSliders.temperature}`}
              onChange={(v) => handleSliderChange('temperature', v)}
            />

            {/* Skin Smooth: 0 to 5 */}
            <SliderRow
              label="Làm mịn da tự nhiên"
              min={0}
              max={5}
              step={1}
              value={currentSliders.skin_smooth}
              display={`Mức ${currentSliders.skin_smooth}/5`}
              onChange={(v) => handleSliderChange('skin_smooth', v)}
            />
          </div>
        </section>
      )}

      {/* 5. Print Copies & Extra Fee */}
      <section className="neo-card bg-white p-4 flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-black uppercase">Số lượng bản in</div>
          <div className="text-[11px] font-semibold text-zinc-600">
            {extraPrints > 0
              ? `Vượt gói ${extraPrints} tờ (+${formatVnd(extraPrintFee)})`
              : `Gói đã bao gồm ${includedPrints} tờ in`}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCopies((c) => Math.max(1, c - 1))}
            className="neo-btn bg-[#FFF8E7] w-8 h-8 flex items-center justify-center"
          >
            <Minus className="w-4 h-4" />
          </button>
          <span className="font-black text-base w-6 text-center">{copies}</span>
          <button
            type="button"
            onClick={() => setCopies((c) => Math.min(20, c + 1))}
            className="neo-btn bg-[#FFF8E7] w-8 h-8 flex items-center justify-center"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </section>

      {error && (
        <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
          {error}
        </div>
      )}

      {/* Sticky Non-Destructive Export CTA */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#FFFDF9] border-t-2 border-[#18181B] px-4 py-3 z-30">
        <button
          type="button"
          disabled={submitting || !selectedFrame}
          onClick={handleSubmitNonDestructivePrint}
          className="neo-btn w-full bg-[#A7F3D0] py-3.5 text-sm flex items-center justify-center gap-2"
        >
          <Printer className="w-5 h-5" />
          <span>
            {submitting
              ? 'Máy chủ đang render ảnh gốc 300 DPI...'
              : `Gửi in ${copies} bản (Render gốc 300 DPI)${extraPrintFee > 0 ? ` · +${formatVnd(extraPrintFee)}` : ''}`}
          </span>
        </button>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  min,
  max,
  step,
  value,
  display,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  display: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] font-bold">
        <span>{label}</span>
        <span className="px-2 py-0.5 rounded bg-white border border-[#18181B] font-black">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#18181B]"
      />
    </div>
  );
}
