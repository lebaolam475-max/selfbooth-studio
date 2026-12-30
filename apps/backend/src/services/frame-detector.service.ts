import { PNG } from 'pngjs';
import type { FrameSlot, PaperFormat } from '@selfbooth/shared';

export interface DetectedFrameInfo {
  width_px: number;
  height_px: number;
  slots: FrameSlot[];
  suggested_format: PaperFormat;
  a4_copies_per_sheet: number;
}

export const ALPHA_TRANSPARENT_THRESHOLD = 30;
export const MIN_SLOT_AREA_RATIO = 0.02;

export function computeA4Copies(format: PaperFormat): number {
  if (format === '2x6') return 4; // 4 dải 2x6 trên 1 tờ A4
  if (format === '4x6') return 2; // 2 ảnh 4x6 trên 1 tờ A4
  return 1; // nguyên tờ A4
}

/**
 * Auto-detect paper format from PNG aspect ratio (short/long side):
 * - ~1:3 -> 2x6 strip
 * - ~1:1.41 -> A4 sheet
 * - ~2:3 / 3:2 -> 4x6
 */
export function suggestPaperFormat(width: number, height: number): PaperFormat {
  const ratio = Math.min(width, height) / Math.max(width, height);
  // 1:3 strip -> ratio ~0.333
  if (ratio <= 0.45) return '2x6';
  // 1:1.414 (A4: 210x297 / 2480x3508) -> ratio ~0.707
  if (ratio >= 0.685 && ratio <= 0.735) return 'a4_sheet';
  // 2:3 / 3:2 (4x6: 4x6 inch) -> ratio ~0.667
  return '4x6';
}

/**
 * Scans the PNG Alpha channel to automatically detect transparent photo cutout slots
 * (e.g. frames exported from Canva with transparent windows).
 * Uses iterative BFS connected-component labeling on an optionally downsampled grid
 * so even 300 DPI frames (1800x1200 / 2480x3508) finish in < 30ms.
 */
export function detectTransparentSlots(pngBuffer: Buffer): DetectedFrameInfo {
  const png = PNG.sync.read(pngBuffer);
  const { width, height, data } = png;

  // Downsample grid to at most 800px on the longest side for fast BFS with tight bounding boxes
  const maxDim = Math.max(width, height);
  const scale = maxDim > 800 ? 800 / maxDim : 1;
  const gw = Math.max(1, Math.round(width * scale));
  const gh = Math.max(1, Math.round(height * scale));

  const mask = new Uint8Array(gw * gh);
  const alphaThreshold = ALPHA_TRANSPARENT_THRESHOLD;

  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(height - 1, Math.floor((gy + 0.5) / scale));
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(width - 1, Math.floor((gx + 0.5) / scale));
      const idx = (sy * width + sx) * 4;
      const alpha = data[idx + 3];
      if (alpha < alphaThreshold) {
        mask[gy * gw + gx] = 1;
      }
    }
  }

  const visited = new Uint8Array(gw * gh);
  const queue = new Int32Array(gw * gh);
  const totalGridArea = gw * gh;
  const minRegionArea = totalGridArea * MIN_SLOT_AREA_RATIO; // Ignore transparent specks < 2% of whole frame

  interface RawBox {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    area: number;
    touchesOuterFrameFullSpan: boolean;
  }

  const rawBoxes: RawBox[] = [];

  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const startIdx = y * gw + x;
      if (mask[startIdx] !== 1 || visited[startIdx] === 1) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let touchesLeft = false;
      let touchesRight = false;
      let touchesTop = false;
      let touchesBottom = false;

      while (head < tail) {
        const cur = queue[head++];
        const cy = Math.floor(cur / gw);
        const cx = cur - cy * gw;
        area++;

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx === 0) touchesLeft = true;
        if (cx === gw - 1) touchesRight = true;
        if (cy === 0) touchesTop = true;
        if (cy === gh - 1) touchesBottom = true;

        // 4-connected neighbors
        if (cx > 0) {
          const n = cur - 1;
          if (mask[n] === 1 && visited[n] === 0) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cx + 1 < gw) {
          const n = cur + 1;
          if (mask[n] === 1 && visited[n] === 0) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy > 0) {
          const n = cur - gw;
          if (mask[n] === 1 && visited[n] === 0) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy + 1 < gh) {
          const n = cur + gw;
          if (mask[n] === 1 && visited[n] === 0) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      const boxW = maxX - minX + 1;
      const boxH = maxY - minY + 1;
      const touchesOuterFrameFullSpan =
        touchesLeft && touchesRight && touchesTop && touchesBottom && boxW > gw * 0.92 && boxH > gh * 0.92;

      // Filter out tiny transparent decorative dots or outer transparent canvas background
      const fillRatio = area / (boxW * boxH);
      if (area >= minRegionArea && !touchesOuterFrameFullSpan && fillRatio >= 0.45) {
        rawBoxes.push({ minX, minY, maxX, maxY, area, touchesOuterFrameFullSpan });
      }
    }
  }

  // Convert back to original image pixel coordinates
  const rawSlots = rawBoxes.map((b) => {
    const px = Math.max(0, Math.min(width - 1, Math.round(b.minX / scale)));
    const py = Math.max(0, Math.min(height - 1, Math.round(b.minY / scale)));
    const px2 = Math.max(px + 1, Math.min(width, Math.round((b.maxX + 1) / scale)));
    const py2 = Math.max(py + 1, Math.min(height, Math.round((b.maxY + 1) / scale)));
    return { x: px, y: py, width: px2 - px, height: py2 - py };
  });

  // Sort reading order: top-to-bottom rows, then left-to-right within each row
  rawSlots.sort((a, b) => a.y - b.y);
  const rows: Array<typeof rawSlots> = [];
  for (const slot of rawSlots) {
    const currentRow = rows[rows.length - 1];
    if (currentRow && currentRow.length > 0) {
      const anchor = currentRow[0];
      const rowTolerance = Math.max(8, Math.min(anchor.height, slot.height) * 0.45);
      if (Math.abs(slot.y - anchor.y) <= rowTolerance) {
        currentRow.push(slot);
        continue;
      }
    }
    rows.push([slot]);
  }
  const sortedSlots = rows.flatMap((row) => row.sort((a, b) => a.x - b.x));

  const slots: FrameSlot[] = sortedSlots.map((s, i) => ({
    id: `slot-${i + 1}`,
    x: s.x,
    y: s.y,
    width: s.width,
    height: s.height,
    rotation: 0,
  }));

  const suggested_format = suggestPaperFormat(width, height);
  return {
    width_px: width,
    height_px: height,
    slots,
    suggested_format,
    a4_copies_per_sheet: computeA4Copies(suggested_format),
  };
}

/**
 * Helper to programmatically generate crisp Neo-brutalism Pastel PNG frames
 * with real alpha=0 transparent windows for seeding & testing.
 */
export function createSampleFramePng(options: {
  width: number;
  height: number;
  bgRgb: [number, number, number];
  accentRgb: [number, number, number];
  cutouts: Array<{ x: number; y: number; width: number; height: number }>;
}): Buffer {
  const { width, height, bgRgb, accentRgb, cutouts } = options;
  const png = new PNG({ width, height });

  const borderThick = Math.max(6, Math.round(Math.min(width, height) * 0.014));
  const footerHeight = Math.round(height * 0.11);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const isOuterBorder =
        x < borderThick ||
        x >= width - borderThick ||
        y < borderThick ||
        y >= height - borderThick;
      const isFooterBand = y >= height - footerHeight - borderThick && y < height - borderThick;

      if (isOuterBorder) {
        png.data[idx] = 26;
        png.data[idx + 1] = 26;
        png.data[idx + 2] = 26;
        png.data[idx + 3] = 255;
      } else if (isFooterBand) {
        png.data[idx] = accentRgb[0];
        png.data[idx + 1] = accentRgb[1];
        png.data[idx + 2] = accentRgb[2];
        png.data[idx + 3] = 255;
      } else {
        png.data[idx] = bgRgb[0];
        png.data[idx + 1] = bgRgb[1];
        png.data[idx + 2] = bgRgb[2];
        png.data[idx + 3] = 255;
      }
    }
  }

  // Punch dark outline + transparent cutout for each photo slot
  const slotBorder = Math.max(4, Math.round(borderThick * 0.7));
  for (const c of cutouts) {
    const bx1 = Math.max(0, c.x - slotBorder);
    const by1 = Math.max(0, c.y - slotBorder);
    const bx2 = Math.min(width, c.x + c.width + slotBorder);
    const by2 = Math.min(height, c.y + c.height + slotBorder);

    for (let y = by1; y < by2; y++) {
      for (let x = bx1; x < bx2; x++) {
        const idx = (y * width + x) * 4;
        const insideCutout =
          x >= c.x && x < c.x + c.width && y >= c.y && y < c.y + c.height;
        if (insideCutout) {
          png.data[idx] = 0;
          png.data[idx + 1] = 0;
          png.data[idx + 2] = 0;
          png.data[idx + 3] = 0; // Transparent alpha window!
        } else {
          png.data[idx] = 26;
          png.data[idx + 1] = 26;
          png.data[idx + 2] = 26;
          png.data[idx + 3] = 255;
        }
      }
    }
  }

  return PNG.sync.write(png);
}
