import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const assetsDir = path.resolve(__dirname, '../assets');

fs.mkdirSync(assetsDir, { recursive: true });

// Neo-brutalism Pastel Pop Camera Icon (512x512 viewBox)
const svgIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <!-- Hard Neo-brutalism outer shadow -->
  <rect x="44" y="44" width="440" height="440" rx="108" fill="#18181B"/>
  <!-- Pastel Pop Butter Yellow Card -->
  <rect x="28" y="28" width="440" height="440" rx="108" fill="#FFE66D" stroke="#18181B" stroke-width="20"/>

  <!-- Subtle decorative pastel corner dots -->
  <circle cx="96" cy="96" r="16" fill="#72EFDD" stroke="#18181B" stroke-width="8"/>
  <circle cx="400" cy="96" r="14" fill="#FF8FAB" stroke="#18181B" stroke-width="8"/>

  <!-- Camera hard shadow -->
  <rect x="108" y="176" width="308" height="214" rx="44" fill="#18181B"/>

  <!-- Camera top prism / viewfinder bump -->
  <path d="M180 166 L204 124 Q212 112 226 112 L286 112 Q300 112 308 124 L332 166 Z"
        fill="#72EFDD" stroke="#18181B" stroke-width="18" stroke-linejoin="round"/>

  <!-- Shutter button -->
  <rect x="122" y="134" width="48" height="32" rx="12" fill="#A78BFA" stroke="#18181B" stroke-width="14"/>

  <!-- Camera Body (Pastel Bubblegum Pink) -->
  <rect x="94" y="162" width="308" height="214" rx="44" fill="#FF8FAB" stroke="#18181B" stroke-width="20"/>

  <!-- Accent stripe -->
  <rect x="104" y="246" width="288" height="46" fill="#FFCAD4"/>

  <!-- Flash window -->
  <rect x="330" y="190" width="42" height="28" rx="10" fill="#FFFDF7" stroke="#18181B" stroke-width="12"/>

  <!-- Lens hard shadow -->
  <circle cx="256" cy="276" r="76" fill="#18181B"/>
  <!-- Outer Lens Ring (Cream) -->
  <circle cx="248" cy="268" r="76" fill="#FFFDF7" stroke="#18181B" stroke-width="18"/>
  <!-- Mid Lens Ring (Sky Blue) -->
  <circle cx="248" cy="268" r="50" fill="#74C0FC" stroke="#18181B" stroke-width="14"/>
  <!-- Inner Lens Glass -->
  <circle cx="248" cy="268" r="24" fill="#18181B"/>
  <!-- Lens Glint -->
  <circle cx="236" cy="256" r="10" fill="#FFFFFF"/>
  <circle cx="262" cy="280" r="5" fill="#72EFDD"/>
</svg>`;

/**
 * Packs an array of { size, pngBuffer } into a valid Windows ICO binary.
 * PNG-encoded ICO frames are natively supported on Windows Vista+ and Electron/NSIS.
 */
function buildIcoBuffer(frames) {
  const count = frames.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + count * dirEntrySize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: 1 = ICO
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  for (const frame of frames) {
    const entry = Buffer.alloc(dirEntrySize);
    const dim = frame.size >= 256 ? 0 : frame.size;
    entry.writeUInt8(dim, 0); // width (0 = 256)
    entry.writeUInt8(dim, 1); // height (0 = 256)
    entry.writeUInt8(0, 2);   // color palette
    entry.writeUInt8(0, 3);   // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(frame.buffer.length, 8); // image data size
    entry.writeUInt32LE(offset, 12); // offset
    offset += frame.buffer.length;
    dirEntries.push(entry);
  }

  return Buffer.concat([header, ...dirEntries, ...frames.map((f) => f.buffer)]);
}

async function main() {
  const svgBuf = Buffer.from(svgIcon, 'utf-8');
  fs.writeFileSync(path.join(assetsDir, 'icon.svg'), svgBuf);

  // 512x512 PNG for window/about/docs
  const png512 = await sharp(svgBuf).resize(512, 512).png().toBuffer();
  fs.writeFileSync(path.join(assetsDir, 'icon.png'), png512);

  // 32x32 crisp PNG for Windows System Tray
  const trayPng = await sharp(svgBuf).resize(32, 32).png().toBuffer();
  fs.writeFileSync(path.join(assetsDir, 'tray-icon.png'), trayPng);

  // Multi-resolution ICO (16, 24, 32, 48, 64, 128, 256)
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const frames = [];
  for (const size of sizes) {
    const buffer = await sharp(svgBuf).resize(size, size).png().toBuffer();
    frames.push({ size, buffer });
  }

  const icoBuffer = buildIcoBuffer(frames);
  fs.writeFileSync(path.join(assetsDir, 'icon.ico'), icoBuffer);
  console.log(`Generated icon assets in ${assetsDir}: icon.ico (${icoBuffer.length} bytes), icon.png, tray-icon.png`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
