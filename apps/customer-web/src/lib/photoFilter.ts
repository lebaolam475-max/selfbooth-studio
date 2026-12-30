import type { ColorPreset, MobilePhotoEdit } from '@selfbooth/shared';

export const DEFAULT_MOBILE_PHOTO_EDIT: MobilePhotoEdit = {
  preset_id: 'lut_original',
  brightness: 0,
  contrast: 0,
  temperature: 0,
  skin_smooth: 0,
  mirror: false,
};

export function buildMobilePreviewStyle(
  presets: ColorPreset[],
  edit?: Partial<MobilePhotoEdit>
): {
  filter: string;
  tempTint: string;
  skinSoftness: number;
  mirror: boolean;
} {
  const safe: MobilePhotoEdit = {
    ...DEFAULT_MOBILE_PHOTO_EDIT,
    ...(edit ?? {}),
  };

  const preset = presets.find((p) => p.id === safe.preset_id || p.slug === safe.preset_id);
  const presetCss = preset?.preview_css_filter && preset.preview_css_filter !== 'none'
    ? preset.preview_css_filter
    : '';

  const bPct = Math.round(100 + (safe.brightness / 20) * 18);
  const cPct = Math.round(100 + (safe.contrast / 15) * 20 - safe.skin_smooth * 1.4);
  const blurPx = safe.skin_smooth > 0 ? +(safe.skin_smooth * 0.14).toFixed(2) : 0;

  const filterParts = [
    presetCss,
    `brightness(${bPct}%)`,
    `contrast(${cPct}%)`,
    blurPx > 0 ? `blur(${blurPx}px)` : '',
  ].filter(Boolean);

  let tempTint = 'transparent';
  if (safe.temperature > 0) {
    tempTint = `rgba(255, 166, 77, ${(safe.temperature / 15) * 0.18})`;
  } else if (safe.temperature < 0) {
    tempTint = `rgba(96, 165, 250, ${(Math.abs(safe.temperature) / 15) * 0.18})`;
  }

  return {
    filter: filterParts.join(' '),
    tempTint,
    skinSoftness: safe.skin_smooth,
    mirror: Boolean(safe.mirror),
  };
}
