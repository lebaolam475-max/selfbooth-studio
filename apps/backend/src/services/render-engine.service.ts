import fs from 'node:fs';
import path from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import type { DatabaseSync } from 'node:sqlite';
import type {
  FrameSlot,
  NonDestructiveEditConfig,
  NonDestructiveSliders,
  PaperFormat,
} from '@selfbooth/shared';
import {
  FRAMES_UPLOAD_DIR,
  LUTS_UPLOAD_DIR,
  PHOTOS_UPLOAD_DIR,
  RENDERS_UPLOAD_DIR,
} from '../db/connection.js';
import { applyCubeLutToRgba, loadCubeLutFromFile, type CubeLut3D } from './lut.service.js';

const lutCache = new Map<string, CubeLut3D>();

export function invalidateLutCache(cubeFileUrl?: string | null): void {
  if (!cubeFileUrl) {
    lutCache.clear();
    return;
  }
  const filename = path.basename(cubeFileUrl);
  const diskPath = path.join(LUTS_UPLOAD_DIR, filename);
  lutCache.delete(diskPath);
}

export function getCachedLut(cubeFileUrl: string | null | undefined): CubeLut3D | null {
  if (!cubeFileUrl) return null;
  const filename = path.basename(cubeFileUrl);
  const diskPath = path.join(LUTS_UPLOAD_DIR, filename);
  if (!fs.existsSync(diskPath)) return null;

  const cached = lutCache.get(diskPath);
  if (cached) return cached;

  try {
    const parsed = loadCubeLutFromFile(diskPath);
    lutCache.set(diskPath, parsed);
    return parsed;
  } catch (err) {
    console.warn(`[LUT] Fallback to original — failed to load ${diskPath}:`, err);
    return null;
  }
}

export function clampSliders(raw?: Partial<NonDestructiveSliders>): NonDestructiveSliders {
  const clamp = (v: unknown, min: number, max: number) => {
    const n = Number(v ?? 0);
    if (Number.isNaN(n)) return 0;
    return Math.max(min, Math.min(max, n));
  };
  return {
    brightness: clamp(raw?.brightness, -20, 20),
    contrast: clamp(raw?.contrast, -15, 15),
    temperature: clamp(raw?.temperature, -15, 15),
    skin_smooth: clamp(raw?.skin_smooth, 0, 5),
    mirror: Boolean(raw?.mirror),
  };
}

/**
 * Dual-Resolution Pipeline:
 * 1) Keeps untouched full-size original in uploads/photos/<orderId>/originals/<photoId>.<ext>
 * 2) Generates lightweight preview (max width 1280px, JPEG 82%) in uploads/photos/<orderId>/previews/<photoId>.jpg
 */
export async function saveDualResolutionPhotoFiles(
  orderId: string,
  photoId: string,
  originalBuffer: Buffer,
  ext: 'jpg' | 'png'
): Promise<{ fileUrl: string; thumbUrl: string; originalDiskPath: string; previewDiskPath: string }> {
  const originalsDir = path.join(PHOTOS_UPLOAD_DIR, orderId, 'originals');
  const previewsDir = path.join(PHOTOS_UPLOAD_DIR, orderId, 'previews');
  fs.mkdirSync(originalsDir, { recursive: true });
  fs.mkdirSync(previewsDir, { recursive: true });

  const originalName = `${photoId}.${ext}`;
  const previewName = `${photoId}_preview.jpg`;
  const originalDiskPath = path.join(originalsDir, originalName);
  const previewDiskPath = path.join(previewsDir, previewName);

  // 1. Write untouched full-size Canon R50 original
  fs.writeFileSync(originalDiskPath, originalBuffer);

  // 2. Generate fast 1280px max-width preview for lag-free mobile web editing
  await sharp(originalBuffer)
    .rotate() // respect EXIF orientation
    .resize({ width: 1280, withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(previewDiskPath);

  return {
    fileUrl: `/uploads/photos/${orderId}/originals/${originalName}`,
    thumbUrl: `/uploads/photos/${orderId}/previews/${previewName}`,
    originalDiskPath,
    previewDiskPath,
  };
}

/**
 * Resolves a stored photo URL (/uploads/photos/...) to its full-size original disk path.
 * Supports both new /originals/ paths and legacy flat /photos/<orderId>/<file> paths.
 */
export function resolveOriginalPhotoPath(fileUrl: string): string | null {
  const rel = fileUrl.replace(/^\/uploads\/photos\//, '');
  const full = path.join(PHOTOS_UPLOAD_DIR, rel);
  if (fs.existsSync(full)) return full;
  return null;
}

/**
 * Computes standard 300 DPI target print dimensions preserving frame aspect orientation.
 */
export function get300DpiCanvasSize(
  paperFormat: PaperFormat,
  frameWidth: number,
  frameHeight: number
): { width: number; height: number } {
  const isLandscape = frameWidth > frameHeight;
  let shortSide = 1200; // 4 inches * 300 DPI
  let longSide = 1800;  // 6 inches * 300 DPI

  if (paperFormat === '2x6') {
    shortSide = 600;    // 2 inches * 300 DPI
    longSide = 1800;    // 6 inches * 300 DPI
  } else if (paperFormat === 'a4_sheet') {
    shortSide = 2480;   // 210mm @ 300 DPI
    longSide = 3508;    // 297mm @ 300 DPI
  }

  return isLandscape
    ? { width: longSide, height: shortSide }
    : { width: shortSide, height: longSide };
}

/**
 * Applies print-safe Brightness (-20..20), Contrast (-15..15), Temperature (-15..15)
 * to raw RGBA buffer in-place.
 */
function applySafeSlidersToRgba(rgba: Uint8Array | Buffer, sliders: NonDestructiveSliders): void {
  const brightOffset = (sliders.brightness / 20) * 32; // Safe ±32/255 (~±12.5%)
  const contrastFactor = 1 + (sliders.contrast / 15) * 0.22; // Safe 0.78x..1.22x
  const tempShift = (sliders.temperature / 15) * 18; // Warm (+R, -B) / Cool (-R, +B)

  if (brightOffset === 0 && contrastFactor === 1 && tempShift === 0) return;

  for (let i = 0; i < rgba.length; i += 4) {
    let r = (rgba[i] - 128) * contrastFactor + 128 + brightOffset + tempShift;
    let g = (rgba[i + 1] - 128) * contrastFactor + 128 + brightOffset + tempShift * 0.15;
    let b = (rgba[i + 2] - 128) * contrastFactor + 128 + brightOffset - tempShift;

    rgba[i] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
    rgba[i + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
    rgba[i + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
  }
}

/**
 * Selective edge-preserving skin smoothing (0..5) blended onto skin-tone pixels while keeping eyes/hair sharp.
 */
async function applySkinSmoothToRgba(
  rgba: Buffer,
  width: number,
  height: number,
  level: number
): Promise<Buffer> {
  if (level <= 0) return rgba;
  const sigma = 1.2 + level * 0.75; // 1.95 to 4.95px gentle studio blur
  const strength = Math.min(0.65, level * 0.12); // max 60% blend for natural print skin

  const blurred = await sharp(rgba, { raw: { width, height, channels: 4 } })
    .blur(sigma)
    .raw()
    .toBuffer();

  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];

    // Standard skin-hue classifier (works across fair/medium/tan tones in studio lighting)
    const isSkin =
      r > 85 &&
      g > 40 &&
      b > 20 &&
      r > g &&
      r > b &&
      r - Math.min(g, b) > 12 &&
      Math.abs(r - g) > 8;

    if (!isSkin) continue;

    // Edge-preserving guard: skip high-contrast edges (eyelashes, lips outline, hair strands)
    const diff =
      (Math.abs(r - blurred[i]) + Math.abs(g - blurred[i + 1]) + Math.abs(b - blurred[i + 2])) / 3;
    if (diff > 28) continue;

    const edgeWeight = Math.max(0, 1 - diff / 28) * strength;
    rgba[i] = Math.round(r * (1 - edgeWeight) + blurred[i] * edgeWeight);
    rgba[i + 1] = Math.round(g * (1 - edgeWeight) + blurred[i + 1] * edgeWeight);
    rgba[i + 2] = Math.round(b * (1 - edgeWeight) + blurred[i + 2] * edgeWeight);
  }
  return rgba;
}

/**
 * Full Non-Destructive Server-Side 300 DPI Frame Renderer:
 * Reads full-size originals from disk, applies .cube LUT + safe sliders + crop/zoom/rotate
 * for each slot, composites beneath the transparent Canva PNG frame, and outputs a 300 DPI PNG!
 */
export async function renderNonDestructivePrint(
  db: DatabaseSync,
  options: {
    jobId: string;
    frameId: string;
    editConfig: NonDestructiveEditConfig;
    outputFilename?: string;
  }
): Promise<{ renderedImageUrl: string; diskPath: string; width: number; height: number; dpi: number }> {
  const frameRow = db.prepare('SELECT * FROM frames WHERE id = ?').get(options.frameId) as
    | {
        id: string;
        paper_format: PaperFormat;
        image_url: string;
        width_px: number;
        height_px: number;
        slots_json: string;
      }
    | undefined;

  if (!frameRow) {
    throw new Error('Không tìm thấy khung in.');
  }

  const frameFilename = path.basename(frameRow.image_url);
  const frameDiskPath = path.join(FRAMES_UPLOAD_DIR, frameFilename);
  if (!fs.existsSync(frameDiskPath)) {
    throw new Error('File khung PNG gốc không tồn tại trên máy chủ.');
  }

  const slots: FrameSlot[] = JSON.parse(frameRow.slots_json || '[]');
  const target = get300DpiCanvasSize(frameRow.paper_format, frameRow.width_px, frameRow.height_px);
  const scaleX = target.width / frameRow.width_px;
  const scaleY = target.height / frameRow.height_px;

  const globalSliders = clampSliders(options.editConfig.sliders);

  // Lookup preset LUT paths from DB (ignore soft-deleted LUTs -> safe fallback to original)
  const presetStmt = db.prepare(
    'SELECT cube_file_url FROM color_presets WHERE (id = ? OR slug = ?) AND deleted_at IS NULL'
  );
  const getLutForPresetId = (presetId?: string | null) => {
    if (!presetId || presetId === 'lut_original' || presetId === 'original') return null;
    const row = presetStmt.get(presetId, presetId) as { cube_file_url: string } | undefined;
    return getCachedLut(row?.cube_file_url);
  };

  const clampIntensity = (val: unknown, fallback = 100): number => {
    const n = Number(val ?? fallback);
    if (Number.isNaN(n)) return fallback;
    return Math.max(0, Math.min(100, n));
  };

  const globalLut = getLutForPresetId(options.editConfig.preset_id);
  const globalLutIntensity = clampIntensity(options.editConfig.lut_intensity, 100);
  const photoStmt = db.prepare('SELECT file_url FROM photos WHERE id = ?');
  const customerUploadStmt = db.prepare('SELECT disk_path FROM customer_uploads WHERE id = ?');

  const compositeLayers: OverlayOptions[] = [];

  for (const slot of slots) {
    const slotEdit = options.editConfig.slots.find((s) => s.slot_id === slot.id);
    if (!slotEdit?.photo_id) continue;

    let origPath: string | null = null;
    const photoRow = photoStmt.get(slotEdit.photo_id) as { file_url: string } | undefined;
    if (photoRow) {
      origPath = resolveOriginalPhotoPath(photoRow.file_url);
    } else {
      const uploadRow = customerUploadStmt.get(slotEdit.photo_id) as
        | { disk_path: string }
        | undefined;
      if (uploadRow?.disk_path && fs.existsSync(uploadRow.disk_path)) {
        origPath = uploadRow.disk_path;
      }
    }
    if (!origPath) continue;

    const sx = Math.round(slot.x * scaleX);
    const sy = Math.round(slot.y * scaleY);
    const sw = Math.max(10, Math.round(slot.width * scaleX));
    const sh = Math.max(10, Math.round(slot.height * scaleY));

    const zoom = Math.max(1, Math.min(3, Number(slotEdit.zoom || 1)));
    const rotation = ((Math.round(Number(slotEdit.rotation || 0)) % 360) + 360) % 360;
    const offsetX = Math.max(-100, Math.min(100, Number(slotEdit.offset_x || 0)));
    const offsetY = Math.max(-100, Math.min(100, Number(slotEdit.offset_y || 0)));

    const effectiveLut = options.editConfig.apply_to_all
      ? globalLut
      : slotEdit.preset_id
        ? getLutForPresetId(slotEdit.preset_id)
        : globalLut;
    const effectiveLutIntensity = options.editConfig.apply_to_all
      ? globalLutIntensity
      : slotEdit.lut_intensity !== undefined
        ? clampIntensity(slotEdit.lut_intensity, 100)
        : globalLutIntensity;
    const effectiveSliders = options.editConfig.apply_to_all
      ? globalSliders
      : slotEdit.sliders
        ? clampSliders(slotEdit.sliders)
        : globalSliders;
    const shouldMirror = Boolean(slotEdit.mirror ?? effectiveSliders.mirror);

    // 1. Load full-size Canon R50 original (EXIF orientation -> optional horizontal mirror -> slot rotation)
    let pipeline = sharp(origPath).rotate();
    if (shouldMirror) {
      pipeline = pipeline.flop();
    }
    if (rotation !== 0) {
      pipeline = pipeline.rotate(rotation);
    }
    const rotatedBuf = await pipeline.toBuffer();
    const meta = await sharp(rotatedBuf).metadata();
    const srcW = meta.width || sw;
    const srcH = meta.height || sh;

    const srcRatio = srcW / srcH;
    const slotRatio = sw / sh;
    let coverW = sw;
    let coverH = sh;
    if (srcRatio > slotRatio) {
      coverH = Math.round(sh * zoom);
      coverW = Math.round(coverH * srcRatio);
    } else {
      coverW = Math.round(sw * zoom);
      coverH = Math.round(coverW / srcRatio);
    }

    // Center + offset pan extraction clamped cleanly inside resized image
    const maxPanX = Math.max(0, coverW - sw);
    const maxPanY = Math.max(0, coverH - sh);
    const panShiftX = (offsetX / 100) * sw * 0.5;
    const panShiftY = (offsetY / 100) * sh * 0.5;
    const extractLeft = Math.max(0, Math.min(maxPanX, Math.round(maxPanX / 2 - panShiftX)));
    const extractTop = Math.max(0, Math.min(maxPanY, Math.round(maxPanY / 2 - panShiftY)));

    const { data: rawRgba, info } = await sharp(rotatedBuf)
      .resize(coverW, coverH, { kernel: sharp.kernel.lanczos3 })
      .extract({ left: extractLeft, top: extractTop, width: sw, height: sh })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // 2. Apply exact .cube 3D LUT (with intensity) + print-safe sliders + selective skin smooth on full-res pixels!
    if (effectiveLut && effectiveLutIntensity > 0) {
      applyCubeLutToRgba(rawRgba, effectiveLut, effectiveLutIntensity / 100);
    }
    applySafeSlidersToRgba(rawRgba, effectiveSliders);
    const finalRgba = await applySkinSmoothToRgba(
      rawRgba,
      info.width,
      info.height,
      effectiveSliders.skin_smooth
    );

    const gradedSlotPng = await sharp(finalRgba, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .png()
      .toBuffer();

    compositeLayers.push({
      input: gradedSlotPng,
      left: sx,
      top: sy,
    });
  }

  // 3. Scale Canva PNG frame to exact 300 DPI size and stamp on top
  const scaledFrameOverlay = await sharp(frameDiskPath)
    .resize(target.width, target.height, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();

  compositeLayers.push({
    input: scaledFrameOverlay,
    left: 0,
    top: 0,
  });

  // 4. Composite final 300 DPI master print file
  fs.mkdirSync(RENDERS_UPLOAD_DIR, { recursive: true });
  const filename = options.outputFilename
    ? path.basename(options.outputFilename)
    : `${options.jobId}_300dpi.png`;
  const diskPath = path.join(RENDERS_UPLOAD_DIR, filename);

  await sharp({
    create: {
      width: target.width,
      height: target.height,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite(compositeLayers)
    .withMetadata({ density: 300 })
    .png({ compressionLevel: 6 })
    .toFile(diskPath);

  return {
    renderedImageUrl: `/uploads/renders/${filename}`,
    diskPath,
    width: target.width,
    height: target.height,
    dpi: 300,
  };
}
