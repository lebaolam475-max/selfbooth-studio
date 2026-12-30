import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { LUTS_UPLOAD_DIR, LUT_PREVIEW_CACHE_DIR } from '../db/connection.js';

export interface CubeLut3D {
  title: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** Flattened RGB floats of length size * size * size * 3 (R fastest, then G, then B per .cube spec) */
  table: Float32Array;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Parses a standard Adobe / Iridas 3D .cube LUT file.
 */
export function parseCubeLut(cubeText: string): CubeLut3D {
  const lines = cubeText.split(/\r?\n/);
  let title = 'Custom LUT';
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('TITLE')) {
      title = line.replace(/^TITLE\s+/, '').replace(/^"|"$/g, '');
      continue;
    }
    if (line.startsWith('LUT_3D_SIZE')) {
      size = Number.parseInt(line.split(/\s+/)[1] ?? '0', 10);
      continue;
    }
    if (line.startsWith('DOMAIN_MIN')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3) domainMin = [parts[0], parts[1], parts[2]];
      continue;
    }
    if (line.startsWith('DOMAIN_MAX')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3) domainMax = [parts[0], parts[1], parts[2]];
      continue;
    }
    if (/^[+-]?\d/.test(line)) {
      const parts = line.split(/\s+/).map(Number);
      if (parts.length >= 3 && !Number.isNaN(parts[0])) {
        values.push(parts[0], parts[1], parts[2]);
      }
    }
  }

  if (size < 2 || size > 65) {
    throw new Error('File .cube không hợp lệ: thiếu LUT_3D_SIZE (2–65).');
  }
  const expected = size * size * size * 3;
  if (values.length < expected) {
    throw new Error(`File .cube thiếu dữ liệu bảng màu (cần ${size ** 3} dòng RGB).`);
  }

  return {
    title,
    size,
    domainMin,
    domainMax,
    table: new Float32Array(values.slice(0, expected)),
  };
}

export function loadCubeLutFromFile(filePath: string): CubeLut3D {
  const text = fs.readFileSync(filePath, 'utf-8');
  return parseCubeLut(text);
}

/**
 * Applies a 3D .cube LUT to a raw RGBA pixel buffer in-place using trilinear interpolation.
 * Optional intensity in [0, 1] blends linearly between the original pixel and the LUT result.
 */
export function applyCubeLutToRgba(
  rgba: Uint8Array | Buffer,
  lut: CubeLut3D,
  intensity = 1
): void {
  const blend = clamp01(intensity);
  if (blend <= 0) return;

  const { size, table, domainMin, domainMax } = lut;
  const maxIdx = size - 1;
  const spanR = domainMax[0] - domainMin[0] || 1;
  const spanG = domainMax[1] - domainMin[1] || 1;
  const spanB = domainMax[2] - domainMin[2] || 1;
  const sizeSq = size * size;
  const fullStrength = blend >= 0.999;

  for (let i = 0; i < rgba.length; i += 4) {
    const origR = rgba[i] / 255;
    const origG = rgba[i + 1] / 255;
    const origB = rgba[i + 2] / 255;

    const nr = clamp01((origR - domainMin[0]) / spanR) * maxIdx;
    const ng = clamp01((origG - domainMin[1]) / spanG) * maxIdx;
    const nb = clamp01((origB - domainMin[2]) / spanB) * maxIdx;

    const r0 = Math.floor(nr);
    const g0 = Math.floor(ng);
    const b0 = Math.floor(nb);
    const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
    const g1 = g0 < maxIdx ? g0 + 1 : maxIdx;
    const b1 = b0 < maxIdx ? b0 + 1 : maxIdx;

    const fr = nr - r0;
    const fg = ng - g0;
    const fb = nb - b0;

    const idx000 = (b0 * sizeSq + g0 * size + r0) * 3;
    const idx100 = (b0 * sizeSq + g0 * size + r1) * 3;
    const idx010 = (b0 * sizeSq + g1 * size + r0) * 3;
    const idx110 = (b0 * sizeSq + g1 * size + r1) * 3;
    const idx001 = (b1 * sizeSq + g0 * size + r0) * 3;
    const idx101 = (b1 * sizeSq + g0 * size + r1) * 3;
    const idx011 = (b1 * sizeSq + g1 * size + r0) * 3;
    const idx111 = (b1 * sizeSq + g1 * size + r1) * 3;

    const origChannels = [origR, origG, origB];
    for (let c = 0; c < 3; c++) {
      const c00 = table[idx000 + c] * (1 - fr) + table[idx100 + c] * fr;
      const c10 = table[idx010 + c] * (1 - fr) + table[idx110 + c] * fr;
      const c01 = table[idx001 + c] * (1 - fr) + table[idx101 + c] * fr;
      const c11 = table[idx011 + c] * (1 - fr) + table[idx111 + c] * fr;
      const c0 = c00 * (1 - fg) + c10 * fg;
      const c1 = c01 * (1 - fg) + c11 * fg;
      const lutOut = clamp01(c0 * (1 - fb) + c1 * fb);
      const out = fullStrength ? lutOut : origChannels[c] * (1 - blend) + lutOut * blend;
      rgba[i + c] = Math.round(clamp01(out) * 255);
    }
  }
}

export interface BuiltInPresetDef {
  id: string;
  name: string;
  slug: string;
  filename: string;
  preview_css_filter: string;
  badge_color: string;
  sort_order: number;
  transform: (r: number, g: number, b: number) => [number, number, number];
}

export const BUILT_IN_LUT_PRESETS: BuiltInPresetDef[] = [
  {
    id: 'lut_original',
    name: 'Ảnh gốc',
    slug: 'original',
    filename: 'original.cube',
    preview_css_filter: 'none',
    badge_color: '#FFFFFF',
    sort_order: 1,
    transform: (r, g, b) => [r, g, b],
  },
  {
    id: 'lut_korea_bright',
    name: 'Hàn Quốc sáng',
    slug: 'korea-bright',
    filename: 'korea-bright.cube',
    preview_css_filter: 'brightness(1.09) contrast(0.98) saturate(1.05)',
    badge_color: '#FFF8E7',
    sort_order: 2,
    transform: (r, g, b) => {
      // Lifted clean studio shadows, luminous fair skin, delicate cool-pink highlight roll-off
      const lift = (v: number) => clamp01(Math.pow(v, 0.9) * 0.97 + 0.035);
      return [clamp01(lift(r) * 1.02), clamp01(lift(g) * 1.005), clamp01(lift(b) * 1.015)];
    },
  },
  {
    id: 'lut_warm_film',
    name: 'Film ấm',
    slug: 'warm-film',
    filename: 'warm-film.cube',
    preview_css_filter: 'sepia(0.18) brightness(1.03) contrast(1.06) saturate(1.08)',
    badge_color: '#FFE066',
    sort_order: 3,
    transform: (r, g, b) => {
      // Warm golden midtones, creamy highlights, subtle matte shadows
      const nr = clamp01(r * 1.05 + 0.025);
      const ng = clamp01(g * 1.01 + 0.015);
      const nb = clamp01(b * 0.92 + 0.02);
      return [nr, ng, nb];
    },
  },
  {
    id: 'lut_pastel_pink',
    name: 'Hồng pastel',
    slug: 'pastel-pink',
    filename: 'pastel-pink.cube',
    preview_css_filter: 'brightness(1.06) saturate(1.1) hue-rotate(-6deg)',
    badge_color: '#FFE4EC',
    sort_order: 4,
    transform: (r, g, b) => {
      const nr = clamp01(Math.pow(r, 0.93) * 1.03 + 0.03);
      const ng = clamp01(Math.pow(g, 0.96) * 0.98 + 0.02);
      const nb = clamp01(Math.pow(b, 0.95) * 1.01 + 0.03);
      return [nr, ng, nb];
    },
  },
  {
    id: 'lut_clean_studio',
    name: 'Trong trẻo',
    slug: 'clean-studio',
    filename: 'clean-studio.cube',
    preview_css_filter: 'brightness(1.04) contrast(1.07) saturate(1.04)',
    badge_color: '#E0F2FE',
    sort_order: 5,
    transform: (r, g, b) => {
      // Gentle S-curve for crisp print micro-contrast without crushing shadows
      const scurve = (v: number) => clamp01(v + Math.sin((v - 0.5) * Math.PI) * 0.035 + 0.015);
      return [scurve(r), scurve(g), clamp01(scurve(b) * 1.02)];
    },
  },
  {
    id: 'lut_soft_vintage',
    name: 'Cổ điển nhẹ',
    slug: 'soft-vintage',
    filename: 'soft-vintage.cube',
    preview_css_filter: 'sepia(0.24) contrast(0.95) brightness(1.02)',
    badge_color: '#F3E8FF',
    sort_order: 6,
    transform: (r, g, b) => {
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const nr = clamp01((r * 0.85 + luma * 0.15) * 0.96 + 0.055);
      const ng = clamp01((g * 0.85 + luma * 0.15) * 0.94 + 0.045);
      const nb = clamp01((b * 0.82 + luma * 0.18) * 0.88 + 0.05);
      return [nr, ng, nb];
    },
  },
  {
    id: 'lut_classic_bw',
    name: 'Trắng đen',
    slug: 'classic-bw',
    filename: 'classic-bw.cube',
    preview_css_filter: 'grayscale(1) contrast(1.12) brightness(1.02)',
    badge_color: '#E4E4E7',
    sort_order: 7,
    transform: (r, g, b) => {
      const luma = 0.30 * r + 0.59 * g + 0.11 * b;
      const graded = clamp01((luma - 0.5) * 1.12 + 0.51);
      return [graded, graded, graded];
    },
  },
];

/**
 * Generates a standard 17x17x17 Adobe .cube LUT file on disk so Admin & Printer pipeline
 * use real .cube files (matching external Lightroom/Capture One .cube uploads).
 */
export function buildCubeFileText(def: BuiltInPresetDef, size = 17): string {
  const lines: string[] = [
    `TITLE "${def.name}"`,
    `# Print-calibrated 3D LUT for Selfbooth Studio`,
    `LUT_3D_SIZE ${size}`,
    `DOMAIN_MIN 0.0 0.0 0.0`,
    `DOMAIN_MAX 1.0 1.0 1.0`,
  ];

  const denom = size - 1;
  for (let bIdx = 0; bIdx < size; bIdx++) {
    const b = bIdx / denom;
    for (let gIdx = 0; gIdx < size; gIdx++) {
      const g = gIdx / denom;
      for (let rIdx = 0; rIdx < size; rIdx++) {
        const r = rIdx / denom;
        const [or, og, ob] = def.transform(r, g, b);
        lines.push(`${or.toFixed(6)} ${og.toFixed(6)} ${ob.toFixed(6)}`);
      }
    }
  }
  return lines.join('\n') + '\n';
}

export const BUILT_IN_LUT_IDS = new Set<string>(BUILT_IN_LUT_PRESETS.map((p) => p.id));

const CUSTOM_SAMPLE_FILENAME = '_sample_custom.jpg';
const DEFAULT_SAMPLE_FILENAME = '_sample_default.jpg';

const fileHashCache = new Map<string, { sig: string; hash: string; lutSize: number | null }>();

function hashFilePrefix(filePath: string): { hash: string; lutSize: number | null } {
  try {
    const stat = fs.statSync(filePath);
    const sig = `${stat.size}:${stat.mtimeMs}`;
    const cached = fileHashCache.get(filePath);
    if (cached && cached.sig === sig) {
      return { hash: cached.hash, lutSize: cached.lutSize };
    }
    const buf = fs.readFileSync(filePath);
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
    let lutSize: number | null = null;
    if (filePath.toLowerCase().endsWith('.cube')) {
      const head = buf.subarray(0, 4096).toString('utf-8');
      const m = head.match(/^\s*LUT_3D_SIZE\s+(\d+)/m);
      if (m) lutSize = Number.parseInt(m[1], 10) || null;
    }
    fileHashCache.set(filePath, { sig, hash, lutSize });
    return { hash, lutSize };
  } catch {
    return { hash: 'missing', lutSize: null };
  }
}

function buildDefaultStudioPortraitSvg(): string {
  // Balanced studio portrait illustration with realistic skin tones, warm highlights,
  // deep hair shadows, neutral studio backdrop, and subtle color accents for accurate LUT evaluation
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000">
  <defs>
    <radialGradient id="bgGlow" cx="50%" cy="38%" r="65%">
      <stop offset="0%" stop-color="#f2ece4"/>
      <stop offset="55%" stop-color="#ddd5ca"/>
      <stop offset="100%" stop-color="#b9b0a6"/>
    </radialGradient>
    <linearGradient id="skinFace" x1="25%" y1="15%" x2="80%" y2="85%">
      <stop offset="0%" stop-color="#f6d5be"/>
      <stop offset="50%" stop-color="#e8b89a"/>
      <stop offset="100%" stop-color="#cf9677"/>
    </linearGradient>
    <linearGradient id="skinNeck" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#deb092"/>
      <stop offset="100%" stop-color="#be8668"/>
    </linearGradient>
    <linearGradient id="hairGrad" x1="20%" y1="0%" x2="80%" y2="100%">
      <stop offset="0%" stop-color="#3a2f2b"/>
      <stop offset="45%" stop-color="#221c1a"/>
      <stop offset="100%" stop-color="#141110"/>
    </linearGradient>
    <linearGradient id="shirtGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#e7dfd2"/>
      <stop offset="55%" stop-color="#cfc4b4"/>
      <stop offset="100%" stop-color="#b4a796"/>
    </linearGradient>
    <radialGradient id="cheek" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#e58e83" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#e58e83" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="keyLight" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
  </defs>

  <!-- Studio backdrop -->
  <rect width="800" height="1000" fill="url(#bgGlow)"/>
  <ellipse cx="400" cy="430" rx="340" ry="380" fill="url(#keyLight)"/>

  <!-- Back hair volume -->
  <path d="M210 470 C195 270 250 155 400 155 C550 155 605 270 590 470 C582 560 555 630 520 655 L280 655 C245 630 218 560 210 470 Z" fill="url(#hairGrad)"/>

  <!-- Shoulders & studio t-shirt -->
  <path d="M120 1000 C135 815 215 735 330 712 L470 712 C585 735 665 815 680 1000 Z" fill="url(#shirtGrad)"/>
  <path d="M325 712 Q400 790 475 712" fill="none" stroke="#a69a89" stroke-width="10" stroke-linecap="round"/>

  <!-- Neck & collarbone shadow -->
  <path d="M342 590 L458 590 L468 725 Q400 778 332 725 Z" fill="url(#skinNeck)"/>
  <ellipse cx="400" cy="618" rx="64" ry="26" fill="#9c6950" opacity="0.28"/>

  <!-- Ears -->
  <ellipse cx="256" cy="445" rx="22" ry="42" fill="#dfa98b"/>
  <ellipse cx="544" cy="445" rx="22" ry="42" fill="#d39a7c"/>

  <!-- Face oval -->
  <path d="M262 395 C262 275 322 215 400 215 C478 215 538 275 538 395 C538 518 474 612 400 618 C326 612 262 518 262 395 Z" fill="url(#skinFace)"/>

  <!-- Natural cheek warmth -->
  <ellipse cx="322" cy="468" rx="46" ry="30" fill="url(#cheek)"/>
  <ellipse cx="478" cy="468" rx="46" ry="30" fill="url(#cheek)"/>

  <!-- Eyebrows -->
  <path d="M298 378 Q336 364 374 375" fill="none" stroke="#2c221e" stroke-width="8" stroke-linecap="round"/>
  <path d="M426 375 Q464 364 502 378" fill="none" stroke="#2c221e" stroke-width="8" stroke-linecap="round"/>

  <!-- Eyes -->
  <ellipse cx="338" cy="415" rx="26" ry="14" fill="#ffffff"/>
  <circle cx="340" cy="415" r="11" fill="#2b211d"/>
  <circle cx="344" cy="411" r="3.5" fill="#ffffff"/>
  <path d="M310 413 Q338 396 366 413" fill="none" stroke="#1e1714" stroke-width="4.5" stroke-linecap="round"/>

  <ellipse cx="462" cy="415" rx="26" ry="14" fill="#ffffff"/>
  <circle cx="460" cy="415" r="11" fill="#2b211d"/>
  <circle cx="464" cy="411" r="3.5" fill="#ffffff"/>
  <path d="M434 413 Q462 396 490 413" fill="none" stroke="#1e1714" stroke-width="4.5" stroke-linecap="round"/>

  <!-- Nose -->
  <path d="M400 418 L394 476 Q400 486 410 478" fill="none" stroke="#b98368" stroke-width="4" stroke-linecap="round"/>
  <ellipse cx="395" cy="476" rx="14" ry="7" fill="#c78f73" opacity="0.25"/>

  <!-- Lips -->
  <path d="M356 528 Q378 515 400 522 Q422 515 444 528 Q400 544 356 528 Z" fill="#cb7670"/>
  <path d="M358 529 Q400 562 442 529 Q400 544 358 529 Z" fill="#d98780"/>

  <!-- Front bangs & framing hair -->
  <path d="M235 425 C235 255 305 170 400 170 C495 170 565 255 565 425 C552 330 515 268 468 242 C445 288 415 305 386 308 C398 272 390 245 365 236 C305 262 252 330 235 425 Z" fill="url(#hairGrad)"/>

  <!-- Subtle studio color reference dots at bottom corners -->
  <g transform="translate(260, 932)" opacity="0.88">
    <rect x="0" y="0" width="38" height="24" rx="5" fill="#d9534f"/>
    <rect x="48" y="0" width="38" height="24" rx="5" fill="#f0ad4e"/>
    <rect x="96" y="0" width="38" height="24" rx="5" fill="#5cb85c"/>
    <rect x="144" y="0" width="38" height="24" rx="5" fill="#4a90d9"/>
    <rect x="192" y="0" width="38" height="24" rx="5" fill="#f4d0b5"/>
    <rect x="240" y="0" width="38" height="24" rx="5" fill="#333333"/>
  </g>
</svg>`;
}

export async function ensureSamplePortrait(): Promise<{
  diskPath: string;
  url: string;
  hash: string;
  is_custom: boolean;
}> {
  fs.mkdirSync(LUTS_UPLOAD_DIR, { recursive: true });
  const customPath = path.join(LUTS_UPLOAD_DIR, CUSTOM_SAMPLE_FILENAME);
  if (fs.existsSync(customPath)) {
    const { hash } = hashFilePrefix(customPath);
    return {
      diskPath: customPath,
      url: `/uploads/luts/${CUSTOM_SAMPLE_FILENAME}?v=${hash}`,
      hash,
      is_custom: true,
    };
  }

  const defaultPath = path.join(LUTS_UPLOAD_DIR, DEFAULT_SAMPLE_FILENAME);
  if (!fs.existsSync(defaultPath)) {
    const svgBuf = Buffer.from(buildDefaultStudioPortraitSvg(), 'utf-8');
    await sharp(svgBuf)
      .jpeg({ quality: 92, mozjpeg: true })
      .toFile(defaultPath);
  }
  const { hash } = hashFilePrefix(defaultPath);
  return {
    diskPath: defaultPath,
    url: `/uploads/luts/${DEFAULT_SAMPLE_FILENAME}?v=${hash}`,
    hash,
    is_custom: false,
  };
}

export async function saveCustomSamplePortrait(imageBuffer: Buffer): Promise<{
  diskPath: string;
  url: string;
  hash: string;
  is_custom: boolean;
}> {
  fs.mkdirSync(LUTS_UPLOAD_DIR, { recursive: true });
  const customPath = path.join(LUTS_UPLOAD_DIR, CUSTOM_SAMPLE_FILENAME);

  // Validate & normalize uploaded portrait (EXIF rotate, max 1000x1250 JPEG)
  const normalized = await sharp(imageBuffer)
    .rotate()
    .resize({ width: 1000, height: 1250, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
  fs.writeFileSync(customPath, normalized);

  fileHashCache.delete(customPath);
  clearLutPreviewCache();

  const { hash } = hashFilePrefix(customPath);
  return {
    diskPath: customPath,
    url: `/uploads/luts/${CUSTOM_SAMPLE_FILENAME}?v=${hash}`,
    hash,
    is_custom: true,
  };
}

export function clearLutPreviewCache(presetId?: string): void {
  if (!fs.existsSync(LUT_PREVIEW_CACHE_DIR)) return;
  try {
    const files = fs.readdirSync(LUT_PREVIEW_CACHE_DIR);
    const safeId = presetId ? presetId.replace(/[^a-zA-Z0-9_-]/g, '_') : null;
    for (const file of files) {
      if (!file.endsWith('.jpg')) continue;
      if (safeId && !file.includes(`_${safeId}_`)) continue;
      try {
        fs.unlinkSync(path.join(LUT_PREVIEW_CACHE_DIR, file));
      } catch {
        // ignore locked files
      }
    }
  } catch {
    // ignore
  }
}

export function getCubeFileMeta(cubeFileUrl: string | null | undefined): {
  diskPath: string | null;
  hash: string;
  lutSize: number | null;
} {
  if (!cubeFileUrl) return { diskPath: null, hash: 'none', lutSize: null };
  const filename = path.basename(cubeFileUrl);
  const diskPath = path.join(LUTS_UPLOAD_DIR, filename);
  if (!fs.existsSync(diskPath)) {
    return { diskPath: null, hash: 'missing', lutSize: null };
  }
  const { hash, lutSize } = hashFilePrefix(diskPath);
  return { diskPath, hash, lutSize };
}

export async function renderLutPreviewBuffer(options: {
  presetId: string;
  cubeFileUrl: string | null | undefined;
  mode: 'thumb' | 'full';
  intensity?: number;
}): Promise<Buffer> {
  const sample = await ensureSamplePortrait();
  const isOriginal = options.presetId === 'lut_original';
  const cubeMeta = isOriginal
    ? { diskPath: null, hash: 'original', lutSize: 17 }
    : getCubeFileMeta(options.cubeFileUrl);

  const intensityPct = Math.max(0, Math.min(100, Math.round(options.intensity ?? 100)));
  const useDiskCache = intensityPct === 100;
  const safeId = options.presetId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cacheFilename = `${options.mode}_${safeId}_${sample.hash}_${cubeMeta.hash}.jpg`;
  const cachePath = path.join(LUT_PREVIEW_CACHE_DIR, cacheFilename);

  if (useDiskCache && fs.existsSync(cachePath)) {
    return fs.readFileSync(cachePath);
  }

  const targetWidth = options.mode === 'thumb' ? 320 : 840;
  const quality = options.mode === 'thumb' ? 84 : 92;

  const { data: rawRgba, info } = await sharp(sample.diskPath)
    .resize({ width: targetWidth, withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (!isOriginal && cubeMeta.diskPath && intensityPct > 0) {
    try {
      const lut = loadCubeLutFromFile(cubeMeta.diskPath);
      applyCubeLutToRgba(rawRgba, lut, intensityPct / 100);
    } catch (err) {
      console.warn(`[LUT Preview] Fallback to original for ${options.presetId}:`, err);
    }
  }

  const jpegBuf = await sharp(rawRgba, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();

  if (useDiskCache) {
    try {
      fs.mkdirSync(LUT_PREVIEW_CACHE_DIR, { recursive: true });
      fs.writeFileSync(cachePath, jpegBuf);
    } catch {
      // ignore cache write errors
    }
  }

  return jpegBuf;
}
