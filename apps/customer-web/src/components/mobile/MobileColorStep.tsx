import { useState } from 'react';
import {
  ArrowRight,
  Check,
  CopyCheck,
  Eye,
  FlipHorizontal2,
  RotateCcw,
  Sliders,
  Sun,
} from 'lucide-react';
import type { ColorPreset, MobilePhotoEdit, Photo } from '@selfbooth/shared';
import { buildMobilePreviewStyle, DEFAULT_MOBILE_PHOTO_EDIT } from '../../lib/photoFilter';

interface MobileColorStepProps {
  photos: Photo[];
  presets: ColorPreset[];
  selectedPhotoIds: string[];
  focusedPhotoId: string | null;
  editsPerPhoto: Record<string, MobilePhotoEdit>;
  disabled?: boolean;
  onFocusPhoto: (photoId: string) => void;
  onToggleSelectPhoto: (photoId: string) => void;
  onUpdatePhotoEdit: (photoId: string, patch: Partial<MobilePhotoEdit>) => void;
  onApplyToAllPhotos: (sourceEdit: MobilePhotoEdit) => void;
  onNextStep: () => void;
}

export function MobileColorStep({
  photos,
  presets,
  selectedPhotoIds,
  focusedPhotoId,
  editsPerPhoto,
  disabled = false,
  onFocusPhoto,
  onToggleSelectPhoto,
  onUpdatePhotoEdit,
  onApplyToAllPhotos,
  onNextStep,
}: MobileColorStepProps) {
  const [holdingOriginal, setHoldingOriginal] = useState(false);
  const [appliedToast, setAppliedToast] = useState(false);

  const focusedPhoto = photos.find((p) => p.id === focusedPhotoId) ?? photos[0] ?? null;
  const activeEdit: MobilePhotoEdit = focusedPhoto
    ? { ...DEFAULT_MOBILE_PHOTO_EDIT, ...(editsPerPhoto[focusedPhoto.id] ?? {}) }
    : DEFAULT_MOBILE_PHOTO_EDIT;

  const previewStyle = buildMobilePreviewStyle(presets, activeEdit);
  const isFocusedSelected = focusedPhoto ? selectedPhotoIds.includes(focusedPhoto.id) : false;

  function handleApplyAll() {
    onApplyToAllPhotos(activeEdit);
    setAppliedToast(true);
    setTimeout(() => setAppliedToast(false), 2200);
  }

  function handleResetCurrent() {
    if (!focusedPhoto) return;
    onUpdatePhotoEdit(focusedPhoto.id, { ...DEFAULT_MOBILE_PHOTO_EDIT });
  }

  return (
    <div className="p-4 space-y-4 pb-28">
      {/* Screen brightness / True Tone tip */}
      <div className="rounded-xl bg-[#FFF3BF] border-2 border-[#18181B] px-3 py-2 flex items-center gap-2 text-[11px] font-bold">
        <Sun className="w-4 h-4 shrink-0 text-amber-600" />
        <span>Tắt True Tone / tăng độ sáng màn hình để xem chuẩn màu in thực tế</span>
      </div>

      {/* Photo Strip: Pick favorites & tap to focus for editing */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-black uppercase">
            Chọn ảnh yêu thích ({selectedPhotoIds.length}/{photos.length})
          </h2>
          <span className="text-[11px] font-bold text-zinc-600">
            Chạm ảnh để chỉnh · Chạm ✓ để chọn
          </span>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1.5 snap-x">
          {photos.map((photo, idx) => {
            const isSelected = selectedPhotoIds.includes(photo.id);
            const isFocused = focusedPhoto?.id === photo.id;
            const thumbStyle = buildMobilePreviewStyle(presets, editsPerPhoto[photo.id]);
            return (
              <div
                key={photo.id}
                className={`relative shrink-0 w-[72px] rounded-xl overflow-hidden border-2 snap-start bg-zinc-100 ${
                  isFocused
                    ? 'border-[#FF5A79] ring-2 ring-[#FF9AA2] shadow-[2px_2px_0_#18181B]'
                    : 'border-[#18181B]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onFocusPhoto(photo.id)}
                  className="block w-full aspect-[4/5] relative cursor-pointer"
                >
                  <img
                    src={photo.thumb_url || photo.file_url}
                    alt={`Ảnh #${photos.length - idx}`}
                    style={{
                      filter: thumbStyle.filter,
                      transform: thumbStyle.mirror ? 'scaleX(-1)' : undefined,
                    }}
                    className="w-full h-full object-cover"
                  />
                  {thumbStyle.tempTint !== 'transparent' && (
                    <div
                      style={{ backgroundColor: thumbStyle.tempTint, mixBlendMode: 'soft-light' }}
                      className="absolute inset-0 pointer-events-none"
                    />
                  )}
                  <span className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-black/70 text-white text-[9px] font-black">
                    #{photos.length - idx}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={disabled}
                  aria-label={isSelected ? 'Bỏ chọn ảnh' : 'Chọn ảnh'}
                  onClick={() => onToggleSelectPhoto(photo.id)}
                  className={`absolute top-1 right-1 w-6 h-6 rounded-full border-[1.5px] border-[#18181B] flex items-center justify-center cursor-pointer ${
                    isSelected ? 'bg-[#10B981] text-white' : 'bg-white/90 text-zinc-400'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" strokeWidth={3} />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Large Live Preview Stage */}
      {focusedPhoto && (
        <section className="neo-card bg-white p-3 space-y-2.5">
          <div className="relative aspect-[4/5] max-h-[340px] mx-auto rounded-xl overflow-hidden bg-zinc-900 border-2 border-[#18181B]">
            <img
              src={focusedPhoto.thumb_url || focusedPhoto.file_url}
              alt="Xem trước chỉnh màu"
              draggable={false}
              style={{
                filter: holdingOriginal ? 'none' : previewStyle.filter,
                transform: holdingOriginal
                  ? undefined
                  : previewStyle.mirror
                    ? 'scaleX(-1)'
                    : undefined,
              }}
              className="w-full h-full object-contain select-none"
            />
            {!holdingOriginal && previewStyle.tempTint !== 'transparent' && (
              <div
                style={{ backgroundColor: previewStyle.tempTint, mixBlendMode: 'soft-light' }}
                className="absolute inset-0 pointer-events-none"
              />
            )}

            {/* Toggle select current focused photo */}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onToggleSelectPhoto(focusedPhoto.id)}
              className={`absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full border-2 border-[#18181B] text-[11px] font-black flex items-center gap-1 cursor-pointer ${
                isFocusedSelected ? 'bg-[#A7F3D0] text-[#18181B]' : 'bg-white/95 text-zinc-700'
              }`}
            >
              <Check className="w-3.5 h-3.5" strokeWidth={3} />
              <span>{isFocusedSelected ? 'Đã chọn ảnh này' : 'Chưa chọn'}</span>
            </button>

            {/* Hold to compare original */}
            <button
              type="button"
              onPointerDown={() => setHoldingOriginal(true)}
              onPointerUp={() => setHoldingOriginal(false)}
              onPointerLeave={() => setHoldingOriginal(false)}
              onPointerCancel={() => setHoldingOriginal(false)}
              className="absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-full bg-black/70 text-white border border-white/40 text-[11px] font-bold flex items-center gap-1 select-none cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{holdingOriginal ? 'Đang xem gốc' : 'Giữ xem gốc'}</span>
            </button>
          </div>

          {/* Preset Strip (.cube LUTs calibrated for Studio Printer) */}
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black uppercase flex items-center gap-1">
                <Sliders className="w-3.5 h-3.5" /> Bộ lọc màu chuẩn máy in
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={handleResetCurrent}
                className="text-[11px] font-bold text-zinc-600 inline-flex items-center gap-1 cursor-pointer hover:text-[#18181B]"
              >
                <RotateCcw className="w-3 h-3" /> Đặt lại
              </button>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {presets.map((preset) => {
                const active = activeEdit.preset_id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => onUpdatePhotoEdit(focusedPhoto.id, { preset_id: preset.id })}
                    className={`shrink-0 w-[76px] rounded-xl border-2 border-[#18181B] overflow-hidden text-center cursor-pointer transition-transform active:scale-95 ${
                      active ? 'bg-[#FFE066] shadow-[2px_2px_0_#18181B]' : 'bg-white'
                    }`}
                  >
                    <div className="h-12 bg-zinc-200 overflow-hidden">
                      <img
                        src={focusedPhoto.thumb_url || focusedPhoto.file_url}
                        alt={preset.name}
                        style={{
                          filter:
                            preset.preview_css_filter && preset.preview_css_filter !== 'none'
                              ? preset.preview_css_filter
                              : undefined,
                        }}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="px-1 py-1 text-[10px] font-black leading-tight truncate">
                      {preset.name}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Print-Safe Bounded Sliders + Mirror Switch */}
          <div className="bg-[#FFFDF9] border-2 border-[#18181B] rounded-xl p-3 space-y-3">
            <SafeSliderRow
              label="Độ sáng"
              min={-20}
              max={20}
              value={activeEdit.brightness}
              display={activeEdit.brightness > 0 ? `+${activeEdit.brightness}` : `${activeEdit.brightness}`}
              disabled={disabled}
              onChange={(v) => onUpdatePhotoEdit(focusedPhoto.id, { brightness: v })}
            />
            <SafeSliderRow
              label="Tương phản"
              min={-15}
              max={15}
              value={activeEdit.contrast}
              display={activeEdit.contrast > 0 ? `+${activeEdit.contrast}` : `${activeEdit.contrast}`}
              disabled={disabled}
              onChange={(v) => onUpdatePhotoEdit(focusedPhoto.id, { contrast: v })}
            />
            <SafeSliderRow
              label="Nhiệt độ màu (Lạnh ↔ Ấm)"
              min={-15}
              max={15}
              value={activeEdit.temperature}
              display={activeEdit.temperature > 0 ? `+${activeEdit.temperature}` : `${activeEdit.temperature}`}
              disabled={disabled}
              onChange={(v) => onUpdatePhotoEdit(focusedPhoto.id, { temperature: v })}
            />
            <SafeSliderRow
              label="Làm mịn da"
              min={0}
              max={5}
              value={activeEdit.skin_smooth}
              display={`Mức ${activeEdit.skin_smooth}/5`}
              disabled={disabled}
              onChange={(v) => onUpdatePhotoEdit(focusedPhoto.id, { skin_smooth: v })}
            />

            {/* Mirror Horizontal Switch + Apply to All */}
            <div className="pt-2 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={activeEdit.mirror}
                disabled={disabled}
                onClick={() => onUpdatePhotoEdit(focusedPhoto.id, { mirror: !activeEdit.mirror })}
                className={`px-3 py-2 rounded-xl border-2 border-[#18181B] text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                  activeEdit.mirror ? 'bg-[#A5D8FF]' : 'bg-white'
                }`}
              >
                <FlipHorizontal2 className="w-4 h-4" />
                <span>Lật ngang ảnh: {activeEdit.mirror ? 'BẬT' : 'TẮT'}</span>
              </button>

              <button
                type="button"
                disabled={disabled}
                onClick={handleApplyAll}
                className="neo-btn bg-[#D8B4FE] px-3 py-2 text-xs flex items-center gap-1.5"
              >
                <CopyCheck className="w-4 h-4" />
                <span>Áp dụng cho tất cả ảnh</span>
              </button>
            </div>

            {appliedToast && (
              <div className="text-xs font-black text-emerald-700 bg-emerald-50 border border-emerald-400 rounded-lg px-2.5 py-1.5">
                ✓ Đã áp dụng bộ lọc &amp; thông số cho tất cả {photos.length} ảnh!
              </div>
            )}
          </div>
        </section>
      )}

      {/* Sticky Next Step CTA */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#FFFDF9] border-t-2 border-[#18181B] px-4 py-3 z-30">
        <button
          type="button"
          disabled={selectedPhotoIds.length === 0}
          onClick={onNextStep}
          className="neo-btn w-full bg-[#FFE066] py-3.5 text-sm flex items-center justify-center gap-2"
        >
          <span>Tiếp tục: Ghép khung &amp; Số bản in ({selectedPhotoIds.length} ảnh)</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

function SafeSliderRow({
  label,
  min,
  max,
  value,
  display,
  disabled,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  display: string;
  disabled?: boolean;
  onChange: (val: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs font-bold">
        <span>{label}</span>
        <span className="px-2 py-0.5 rounded-md bg-white border border-[#18181B] font-black text-[11px] min-w-[54px] text-center">
          {display}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-2 accent-[#18181B] cursor-pointer"
      />
    </div>
  );
}
