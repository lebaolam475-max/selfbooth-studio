import { PNG } from 'pngjs';

const BACKDROP_PALETTES: Array<{
  top: [number, number, number];
  bottom: [number, number, number];
  accent: [number, number, number];
}> = [
  { top: [255, 232, 240], bottom: [255, 202, 218], accent: [255, 118, 150] }, // Pastel Pink
  { top: [224, 242, 254], bottom: [186, 230, 253], accent: [56, 189, 248] },  // Pastel Sky
  { top: [254, 249, 195], bottom: [253, 230, 138], accent: [245, 158, 11] },  // Pastel Butter
  { top: [220, 252, 231], bottom: [167, 243, 208], accent: [16, 185, 129] },  // Pastel Mint
  { top: [243, 232, 255], bottom: [216, 180, 254], accent: [168, 85, 247] },  // Pastel Lavender
];

/**
 * Generates a realistic studio portrait placeholder PNG (640x800) with smooth studio backdrop gradient,
 * soft studio vignette, cute stylized couple/subject silhouette & geometric bokeh so Phase 2
 * Remote Capture & Mobile Frame Composer can be tested seamlessly without a physical Canon R50.
 */
export function generateSimulatedPhotoPng(shotIndex: number): Buffer {
  const width = 640;
  const height = 800;
  const png = new PNG({ width, height });
  const palette = BACKDROP_PALETTES[(shotIndex - 1) % BACKDROP_PALETTES.length];

  const cx1 = width * 0.39 + ((shotIndex % 3) - 1) * 14;
  const cx2 = width * 0.62 + ((shotIndex % 2) === 0 ? 8 : -8);
  const headY1 = height * 0.43;
  const headY2 = height * 0.46;

  for (let y = 0; y < height; y++) {
    const t = y / (height - 1);
    const bgR = Math.round(palette.top[0] * (1 - t) + palette.bottom[0] * t);
    const bgG = Math.round(palette.top[1] * (1 - t) + palette.bottom[1] * t);
    const bgB = Math.round(palette.top[2] * (1 - t) + palette.bottom[2] * t);

    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      let r = bgR;
      let g = bgG;
      let b = bgB;

      // Soft studio key light glow in center
      const lx = (x - width * 0.5) / (width * 0.6);
      const ly = (y - height * 0.38) / (height * 0.6);
      const distSq = lx * lx + ly * ly;
      const glow = Math.max(0, 1 - distSq) * 28;
      r = Math.min(255, Math.round(r + glow));
      g = Math.min(255, Math.round(g + glow));
      b = Math.min(255, Math.round(b + glow));

      // Floating studio bokeh circles
      const b1 = (x - 110) ** 2 + (y - 130) ** 2;
      const b2 = (x - 535) ** 2 + (y - 175) ** 2;
      const b3 = (x - 510) ** 2 + (y - 620) ** 2;
      if (b1 < 2200 || b2 < 1600 || b3 < 1900) {
        r = Math.min(255, Math.round(r * 0.72 + 255 * 0.28));
        g = Math.min(255, Math.round(g * 0.72 + 255 * 0.28));
        b = Math.min(255, Math.round(b * 0.72 + 255 * 0.28));
      }

      // Stylized Portrait Subject 1 (Left) — head + shoulders
      const dHead1 = (x - cx1) ** 2 + (y - headY1) ** 2;
      const dBody1 = ((x - cx1) / 118) ** 2 + ((y - height * 0.86) / 215) ** 2;
      // Stylized Portrait Subject 2 (Right) — head + shoulders
      const dHead2 = (x - cx2) ** 2 + (y - headY2) ** 2;
      const dBody2 = ((x - cx2) / 112) ** 2 + ((y - height * 0.88) / 205) ** 2;

      if (dBody1 < 1) {
        r = 250;
        g = 247;
        b = 240;
      }
      if (dBody2 < 1) {
        r = Math.round(palette.accent[0] * 0.45 + 255 * 0.55);
        g = Math.round(palette.accent[1] * 0.45 + 255 * 0.55);
        b = Math.round(palette.accent[2] * 0.45 + 255 * 0.55);
      }
      if (dHead1 < 4400) {
        // Warm skin tone
        r = 252;
        g = 220;
        b = 198;
        // Hair cap
        if (y < headY1 - 12 && (x - cx1) ** 2 + (y - (headY1 - 18)) ** 2 < 4600) {
          r = 42;
          g = 36;
          b = 38;
        }
        // Cute eyes
        if (
          (x - (cx1 - 20)) ** 2 + (y - (headY1 + 2)) ** 2 < 36 ||
          (x - (cx1 + 20)) ** 2 + (y - (headY1 + 2)) ** 2 < 36
        ) {
          r = 28;
          g = 28;
          b = 32;
        }
        // Rosy cheeks
        if (
          (x - (cx1 - 32)) ** 2 + (y - (headY1 + 18)) ** 2 < 120 ||
          (x - (cx1 + 32)) ** 2 + (y - (headY1 + 18)) ** 2 < 120
        ) {
          r = 252;
          g = 178;
          b = 182;
        }
      }
      if (dHead2 < 3900) {
        r = 253;
        g = 224;
        b = 204;
        if (y < headY2 - 10 && (x - cx2) ** 2 + (y - (headY2 - 16)) ** 2 < 4200) {
          r = 56;
          g = 40;
          b = 34;
        }
        if (
          (x - (cx2 - 18)) ** 2 + (y - (headY2 + 2)) ** 2 < 34 ||
          (x - (cx2 + 18)) ** 2 + (y - (headY2 + 2)) ** 2 < 34
        ) {
          r = 28;
          g = 28;
          b = 32;
        }
        if (
          (x - (cx2 - 30)) ** 2 + (y - (headY2 + 16)) ** 2 < 110 ||
          (x - (cx2 + 30)) ** 2 + (y - (headY2 + 16)) ** 2 < 110
        ) {
          r = 252;
          g = 178;
          b = 182;
        }
      }

      // Crisp pastel accent corner marker showing shot index strip at bottom
      if (y > height - 22 && x > 24 && x < 24 + Math.min(590, shotIndex * 42)) {
        r = palette.accent[0];
        g = palette.accent[1];
        b = palette.accent[2];
      }

      png.data[idx] = r;
      png.data[idx + 1] = g;
      png.data[idx + 2] = b;
      png.data[idx + 3] = 255;
    }
  }

  return PNG.sync.write(png);
}
