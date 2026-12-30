import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Frame as FrameIcon,
  Hand,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  ZoomIn,
} from 'lucide-react';
import type {
  ColorPreset,
  Frame,
  MobilePhotoEdit,
  MobileSlotTransform,
  Order,
  Photo,
} from '@selfbooth/shared';
import { formatVnd } from '../../lib/api';
import { buildMobilePreviewStyle } from '../../lib/photoFilter';

interface MobileFrameStepProps {
  order: Order & { extra_print_fee?: number };
  photos: Photo[];
  selectedPhotoIds: string[];
  frames: Frame[];
  presets: ColorPreset[];
  editsPerPhoto: Record<string, MobilePhotoEdit>;
  selectedFrameId: string;
  slotTransforms: Record<string, MobileSlotTransform>;
  printCopies: number;
  disabled?: boolean;
  onSelectFrame: (frameId: string) => void;
  onUpdateSlot: (slotId: string, patch: Partial<MobileSlotTransform>) => void;
  onChangeCopies: (copies: number) => void;
  onPrevStep: () => void;
  onNextStep: () => void;
}

export function MobileFrameStep({
  order,
  photos,
  selectedPhotoIds,
  frames,
  presets,
  editsPerPhoto,
  selectedFrameId,
  slotTransforms,
  printCopies,
  disabled = false,
  onSelectFrame,
  onUpdateSlot,
  onChangeCopies,
  onPrevStep,
  onNextStep,
}: MobileFrameStepProps) {
  const [formatFilter, setFormatFilter] = useState<'all' | '4x6' | '2x6' | 'a4_sheet'>('all');
  const [showAllPhotos, setShowAllPhotos] = useState(false);

  const selectedFrame = frames.find((f) => f.id === selectedFrameId) ?? frames[0] ?? null;
  const [activeSlotId, setActiveSlotId] = useState<string | null>(
    selectedFrame?.slots[0]?.id ?? null
  );

  // Keep activeSlotId valid when frame changes
  const effectiveActiveSlotId =
    selectedFrame && selectedFrame.slots.some((s) => s.id === activeSlotId)
      ? activeSlotId
      : selectedFrame?.slots[0]?.id ?? null;

  const filteredFrames = useMemo(() => {
    if (formatFilter === 'all') return frames;
    return frames.filter((f) => f.paper_format === formatFilter);
  }, [formatFilter, frames]);

  const trayPhotos = useMemo(() => {
    if (showAllPhotos || selectedPhotoIds.length === 0) return photos;
    const picked = photos.filter((p) => selectedPhotoIds.includes(p.id));
    return picked.length > 0 ? picked : photos;
  }, [photos, selectedPhotoIds, showAllPhotos]);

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

  const includedPrints = order.included_prints || 2;
  const extraPrintUnit = order.extra_print_fee ?? 25000;
  const extraPrints = Math.max(0, printCopies - includedPrints);
  const extraPrintFee = extraPrints * extraPrintUnit;

  function handleSlotPointerDown(slotId: string, e: React.PointerEvent<HTMLDivElement>) {
    setActiveSlotId(slotId);
    if (disabled) return;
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
    if (disabled || !pointersRef.current.has(e.pointerId)) return;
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
    <div className="p-4 space-y-4 pb-28">
      {/* 1. Studio Frames Picker (4x6, 2x6, A4) */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-black uppercase flex items-center gap-1">
            <FrameIcon className="w-3.5 h-3.5" /> Chọn khung in Studio ({frames.length})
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
                disabled={disabled}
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

      {/* 2. Interactive Frame Canvas with Touch Pan & Pinch-Zoom */}
      {selectedFrame && (
        <section className="neo-card bg-white p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-black text-zinc-700 flex items-center gap-1">
              <Hand className="w-3.5 h-3.5 text-[#FF5A79]" />
              Chạm ô để đổi ảnh · Kéo &amp; chụm 2 ngón để zoom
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
                const photo = photos.find((p) => p.id === tr?.photo_id);
                const photoStyle = photo
                  ? buildMobilePreviewStyle(presets, editsPerPhoto[photo.id])
                  : null;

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
                    {photo && tr && photoStyle && (
                      <div
                        style={{
                          transform: `translate(${tr.offset_x * 0.5}%, ${tr.offset_y * 0.5}%) scale(${tr.zoom}) rotate(${tr.rotation}deg)`,
                        }}
                        className="w-full h-full relative pointer-events-none"
                      >
                        <img
                          src={photo.thumb_url || photo.file_url}
                          alt=""
                          draggable={false}
                          style={{
                            filter: photoStyle.filter,
                            transform: photoStyle.mirror ? 'scaleX(-1)' : undefined,
                          }}
                          className="w-full h-full object-cover"
                        />
                        {photoStyle.tempTint !== 'transparent' && (
                          <div
                            style={{
                              backgroundColor: photoStyle.tempTint,
                              mixBlendMode: 'soft-light',
                            }}
                            className="absolute inset-0"
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Transparent PNG Frame Overlay */}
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
          </div>

          {/* Active Slot Zoom / Rotate / Reset + Photo Assignment Tray */}
          {effectiveActiveSlotId && activeSlotTransform && (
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
                  disabled={disabled}
                  value={activeSlotTransform.zoom}
                  onChange={(e) =>
                    onUpdateSlot(effectiveActiveSlotId, { zoom: Number(e.target.value) })
                  }
                  className="flex-1 accent-[#18181B]"
                />
                <button
                  type="button"
                  disabled={disabled}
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
                  disabled={disabled}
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

              <div className="flex items-center justify-between text-[11px] font-bold">
                <span>
                  Gán ảnh vào Ô #
                  {selectedFrame.slots.findIndex((s) => s.id === effectiveActiveSlotId) + 1}:
                </span>
                {selectedPhotoIds.length < photos.length && (
                  <button
                    type="button"
                    onClick={() => setShowAllPhotos((v) => !v)}
                    className="underline text-[#18181B] cursor-pointer"
                  >
                    {showAllPhotos
                      ? `Chỉ xem ảnh đã chọn (${selectedPhotoIds.length})`
                      : `Xem tất cả (${photos.length})`}
                  </button>
                )}
              </div>

              <div className="flex gap-2 overflow-x-auto pb-0.5">
                {trayPhotos.map((p) => {
                  const chosen = activeSlotTransform.photo_id === p.id;
                  const style = buildMobilePreviewStyle(presets, editsPerPhoto[p.id]);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onUpdateSlot(effectiveActiveSlotId, {
                          photo_id: p.id,
                          zoom: 1,
                          offset_x: 0,
                          offset_y: 0,
                        })
                      }
                      className={`relative w-12 h-14 rounded-lg overflow-hidden shrink-0 border-2 cursor-pointer ${
                        chosen ? 'border-[#FF2E63] ring-2 ring-[#FF9AA2]' : 'border-[#18181B]'
                      }`}
                    >
                      <img
                        src={p.thumb_url || p.file_url}
                        alt=""
                        style={{
                          filter: style.filter,
                          transform: style.mirror ? 'scaleX(-1)' : undefined,
                        }}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 3. Print Copies Selector + Extra Fee Display */}
      <section className="neo-card bg-white p-4 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-black uppercase">Số lượng bản in</div>
            <div className="text-xs font-semibold text-zinc-600 mt-0.5">
              Gói mặc định gồm <strong>{includedPrints} tờ</strong>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={disabled || printCopies <= 1}
              onClick={() => onChangeCopies(Math.max(1, printCopies - 1))}
              className="neo-btn bg-[#FFF8E7] w-9 h-9 flex items-center justify-center"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="font-black text-lg w-7 text-center">{printCopies}</span>
            <button
              type="button"
              disabled={disabled || printCopies >= 20}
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
            <strong className="text-rose-700">+{formatVnd(extraPrintFee)}</strong> ({formatVnd(extraPrintUnit)}/tờ — thanh toán tại quầy khi nhận ảnh)
          </div>
        ) : (
          <div className="rounded-xl bg-[#E6FBF0] border border-emerald-600 px-3 py-1.5 text-[11px] font-bold text-emerald-800">
            ✓ Không phát sinh phụ thu (trong hạn mức {includedPrints} tờ của gói)
          </div>
        )}
      </section>

      {/* Bottom Sticky Navigation */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#FFFDF9] border-t-2 border-[#18181B] px-4 py-3 z-30 flex gap-2">
        <button
          type="button"
          onClick={onPrevStep}
          className="neo-btn bg-white px-3.5 py-3 text-xs flex items-center gap-1"
        >
          <ArrowLeft className="w-4 h-4" /> Chỉnh màu
        </button>
        <button
          type="button"
          disabled={!selectedFrame}
          onClick={onNextStep}
          className="neo-btn flex-1 bg-[#FFE066] py-3 text-sm flex items-center justify-center gap-1.5"
        >
          <span>Xác nhận &amp; Gửi in</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
