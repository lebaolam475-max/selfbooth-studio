#!/usr/bin/env node
/**
 * Selfbooth Studio — Standalone Room Client Runtime (Máy Phòng 1 & Phòng 2)
 *
 * - KHÔNG khởi chạy Backend hay Database (SQLite) riêng.
 * - Chỉ phục vụ giao diện Kiosk cục bộ + module kết nối máy ảnh Canon EOS R50 qua USB-C
 *   (digiCamControl HTTP Bridge trên 127.0.0.1:5513) và fallback Webcam/Test.
 * - Zero external dependencies (chỉ dùng Node.js built-in -> copy sang máy phòng chạy ngay!).
 */

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ENV_FILE = path.join(__dirname, '.env');
const PID_FILE = path.join(__dirname, 'room-client.pid');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function parseArgs(argv) {
  const out = { open: false, noKiosk: false, room: '', server: '', port: '' };
  for (const arg of argv) {
    if (arg === '--open') out.open = true;
    else if (arg === '--no-kiosk') out.noKiosk = true;
    else if (arg.startsWith('--room=')) out.room = arg.slice('--room='.length).trim();
    else if (arg.startsWith('--server=')) out.server = arg.slice('--server='.length).trim();
    else if (arg.startsWith('--port=')) out.port = arg.slice('--port='.length).trim();
  }
  return out;
}

function parseEnvFile(filePath) {
  const data = {};
  if (!fs.existsSync(filePath)) return data;
  const content = fs.readFileSync(filePath, 'utf-8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) data[key] = val;
  }
  return data;
}

function writeEnvFile(filePath, cfg) {
  const lines = [
    '# Cấu hình Máy Phòng Selfbooth Studio (Room Client)',
    '# Máy phòng KHÔNG chạy Backend hay Database — chỉ kết nối tới Máy chủ (Quầy).',
    `SERVER_URL=${cfg.server_url}`,
    `ROOM_ID=${cfg.room_id}`,
    `DEVICE_NAME=${cfg.device_name}`,
    `CANON_BRIDGE_URL=${cfg.canon_bridge_url}`,
    `CAPTURE_DIR=${cfg.capture_dir}`,
    `CLIENT_PORT=${cfg.client_port}`,
    `KIOSK_FULLSCREEN=${cfg.kiosk_fullscreen ? 'true' : 'false'}`,
    '',
  ];
  fs.writeFileSync(filePath, lines.join('\r\n'), 'utf-8');
}

function resolvePublicDir() {
  const candidates = [
    path.join(__dirname, 'public'),
    path.resolve(__dirname, '../booth-desktop/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

function loadConfig(cliArgs) {
  const fileEnv = parseEnvFile(ENV_FILE);
  const roomIdRaw = cliArgs.room || process.env.ROOM_ID || fileEnv.ROOM_ID || 'room_1';
  const roomId = roomIdRaw === 'room_2' ? 'room_2' : 'room_1';
  const serverUrl = (cliArgs.server || process.env.SERVER_URL || fileEnv.SERVER_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const canonBridgeUrl = (
    process.env.CANON_BRIDGE_URL ||
    fileEnv.CANON_BRIDGE_URL ||
    'http://127.0.0.1:5513'
  )
    .trim()
    .replace(/\/+$/, '');
  const captureDir = (process.env.CAPTURE_DIR || fileEnv.CAPTURE_DIR || '').trim();
  const clientPort = Number(cliArgs.port || process.env.CLIENT_PORT || fileEnv.CLIENT_PORT || 4175) || 4175;
  const deviceName =
    (process.env.DEVICE_NAME || fileEnv.DEVICE_NAME || '').trim() ||
    `${os.hostname()}-${roomId === 'room_2' ? 'R2' : 'R1'}`;
  const kioskFullscreen =
    !cliArgs.noKiosk &&
    String(process.env.KIOSK_FULLSCREEN ?? fileEnv.KIOSK_FULLSCREEN ?? 'true').toLowerCase() !== 'false';

  return {
    server_url: serverUrl,
    room_id: roomId,
    device_name: deviceName,
    canon_bridge_url: canonBridgeUrl,
    capture_dir: captureDir,
    client_port: clientPort,
    kiosk_fullscreen: kioskFullscreen,
  };
}

let currentConfig = loadConfig(parseArgs(process.argv.slice(2)));
let lastCameraStatus = {
  connected: false,
  mode: 'fallback_webcam',
  camera_model: 'Webcam / Capture Card (Fallback)',
  message: 'Chưa kiểm tra máy ảnh cục bộ.',
  checked_at: null,
};

async function probeLocalCanonBridge() {
  const bridgeUrl = currentConfig.canon_bridge_url || 'http://127.0.0.1:5513';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    const res = await fetch(`${bridgeUrl}/`, { method: 'GET', signal: controller.signal }).catch(
      () => null
    );
    clearTimeout(timer);

    if (res && res.ok) {
      lastCameraStatus = {
        connected: true,
        mode: 'canon_r50_dcc',
        camera_model: 'Canon EOS R50',
        message: `Connected to Canon EOS R50 via USB-C Bridge (${bridgeUrl})`,
        checked_at: new Date().toISOString(),
      };
      return lastCameraStatus;
    }
  } catch {
    // Fall back to Webcam / Capture Card
  }

  lastCameraStatus = {
    connected: false,
    mode: 'fallback_webcam',
    camera_model: 'Webcam / Capture Card (Fallback)',
    message: `Chưa thấy digiCamControl USB-C Bridge (${bridgeUrl}) trên máy phòng — dùng Webcam / Capture Card hoặc chế độ test.`,
    checked_at: new Date().toISOString(),
  };
  return lastCameraStatus;
}

function listCaptureImages(dir) {
  if (!dir || !fs.existsSync(dir)) return new Map();
  const map = new Map();
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!/\.(jpe?g|png)$/i.test(name)) continue;
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isFile()) {
        map.set(full, stat.mtimeMs);
      }
    }
  } catch {
    // ignore
  }
  return map;
}

async function waitForNewImageFile(dir, beforeMap, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const nowMap = listCaptureImages(dir);
    let newest = null;
    for (const [filePath, mtime] of nowMap.entries()) {
      const prev = beforeMap.get(filePath);
      if (prev === undefined || mtime > prev) {
        if (!newest || mtime > newest.mtime) {
          newest = { filePath, mtime };
        }
      }
    }
    if (newest) {
      // Brief settle wait so Canon/digiCamControl finishes flushing JPEG to disk
      await new Promise((r) => setTimeout(r, 250));
      try {
        const buf = fs.readFileSync(newest.filePath);
        if (buf.length > 1024) {
          return {
            buffer: buf,
            contentType: /\.png$/i.test(newest.filePath) ? 'image/png' : 'image/jpeg',
          };
        }
      } catch {
        // retry on next tick
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}

async function captureFromCanonBridge() {
  const probe = await probeLocalCanonBridge();
  if (!probe.connected) return null;

  const bridgeUrl = currentConfig.canon_bridge_url || 'http://127.0.0.1:5513';
  const beforeFiles = listCaptureImages(currentConfig.capture_dir);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    await fetch(`${bridgeUrl}/?CMD=Capture`, { method: 'GET', signal: controller.signal }).catch(
      () => null
    );
    clearTimeout(timer);
  } catch {
    return null;
  }

  // Method 1: Watch CAPTURE_DIR for newly saved full-resolution Canon EOS R50 JPEG
  if (currentConfig.capture_dir && fs.existsSync(currentConfig.capture_dir)) {
    const captured = await waitForNewImageFile(currentConfig.capture_dir, beforeFiles, 6000);
    if (captured) return captured;
  }

  // Method 2: Fetch latest preview image exposed by digiCamControl HTTP server
  for (const endpoint of ['/preview.jpg', '/image/last.jpg']) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(`${bridgeUrl}${endpoint}`, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.startsWith('image/')) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 1024) {
            return { buffer: buf, contentType: ct };
          }
        }
      }
    } catch {
      // try next endpoint
    }
  }

  return null;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('Body quá lớn'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function openKioskBrowser(port, roomId, fullscreen) {
  const url = `http://127.0.0.1:${port}/?room=${encodeURIComponent(roomId)}`;
  if (process.platform !== 'win32') {
    console.log(`🌐 Mở Kiosk trên trình duyệt tại: ${url}`);
    return;
  }

  const browserCandidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const browser = browserCandidates.find((p) => fs.existsSync(p));
  if (!browser) {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    return;
  }

  const profileDir = path.join(os.tmpdir(), `selfbooth-kiosk-profile-${roomId}`);
  fs.mkdirSync(profileDir, { recursive: true });

  const args = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-infobars',
    '--disable-pinch',
    '--overscroll-history-navigation=0',
    '--autoplay-policy=no-user-gesture-required',
  ];

  if (fullscreen) {
    args.push('--kiosk', url);
  } else {
    args.push(`--app=${url}`, '--start-maximized');
  }

  const child = spawn(browser, args, { detached: true, stdio: 'ignore' });
  child.unref();
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    sock.setTimeout(400);
    sock.once('connect', () => {
      sock.destroy();
      resolve(true);
    });
    sock.once('timeout', () => {
      sock.destroy();
      resolve(false);
    });
    sock.once('error', () => {
      sock.destroy();
      resolve(false);
    });
  });
}

async function main() {
  const cliArgs = parseArgs(process.argv.slice(2));
  currentConfig = loadConfig(cliArgs);

  const publicDir = resolvePublicDir();
  if (!publicDir) {
    console.error(
      '❌ Không tìm thấy thư mục giao diện Kiosk (public/ hoặc apps/booth-desktop/dist). Hãy chạy `npm run package:room-client` trên máy chủ trước.'
    );
    process.exit(1);
  }

  // If Room Client agent is already running on this port, just open the Kiosk window
  if (await isPortOpen(currentConfig.client_port)) {
    console.log(`ℹ️ Room Client đang chạy sẵn tại http://127.0.0.1:${currentConfig.client_port}`);
    if (cliArgs.open) {
      openKioskBrowser(
        currentConfig.client_port,
        currentConfig.room_id,
        currentConfig.kiosk_fullscreen
      );
    }
    return;
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${currentConfig.client_port}`);
    const pathname = reqUrl.pathname;

    // Local Room Client APIs (Configuration + Local Canon EOS R50 Camera Bridge)
    if (pathname === '/local/config' && req.method === 'GET') {
      sendJson(res, 200, {
        mode: 'room-client',
        ...currentConfig,
        camera: lastCameraStatus,
      });
      return;
    }

    if (pathname === '/local/config' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        currentConfig = {
          ...currentConfig,
          server_url:
            typeof body.server_url === 'string'
              ? body.server_url.trim().replace(/\/+$/, '')
              : currentConfig.server_url,
          room_id: body.room_id === 'room_2' ? 'room_2' : 'room_1',
          canon_bridge_url:
            typeof body.canon_bridge_url === 'string' && body.canon_bridge_url.trim()
              ? body.canon_bridge_url.trim().replace(/\/+$/, '')
              : currentConfig.canon_bridge_url,
          device_name:
            typeof body.device_name === 'string' && body.device_name.trim()
              ? body.device_name.trim()
              : currentConfig.device_name,
          capture_dir:
            typeof body.capture_dir === 'string'
              ? body.capture_dir.trim()
              : currentConfig.capture_dir,
        };
        writeEnvFile(ENV_FILE, currentConfig);
        sendJson(res, 200, { ok: true, mode: 'room-client', ...currentConfig });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Lỗi lưu cấu hình' });
      }
      return;
    }

    if (pathname === '/local/camera/status' && req.method === 'GET') {
      sendJson(res, 200, lastCameraStatus);
      return;
    }

    if (pathname === '/local/camera/probe' && req.method === 'POST') {
      const status = await probeLocalCanonBridge();
      sendJson(res, 200, status);
      return;
    }

    if (pathname === '/local/camera/capture' && req.method === 'POST') {
      const captured = await captureFromCanonBridge();
      if (captured) {
        res.writeHead(200, {
          'Content-Type': captured.contentType,
          'Content-Length': String(captured.buffer.length),
          'Cache-Control': 'no-store',
        });
        res.end(captured.buffer);
        return;
      }
      sendJson(res, 200, { ok: false, fallback: 'webcam' });
      return;
    }

    // Serve built Kiosk static files (SPA)
    let relPath = decodeURIComponent(pathname).replace(/^\/+/, '');
    if (!relPath || relPath.endsWith('/')) {
      relPath = 'index.html';
    }
    const candidate = path.resolve(publicDir, relPath);
    const safeInsidePublic =
      candidate === publicDir || candidate.startsWith(publicDir + path.sep);
    const filePath =
      safeInsidePublic && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        ? candidate
        : path.join(publicDir, 'index.html');

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
    });
    fs.createReadStream(filePath).pipe(res);
  });

  server.listen(currentConfig.client_port, '127.0.0.1', async () => {
    try {
      fs.writeFileSync(PID_FILE, String(process.pid), 'utf-8');
    } catch {
      // non-fatal
    }
    const cam = await probeLocalCanonBridge();
    console.log(`🖥️ Selfbooth ROOM CLIENT đã khởi động (KHÔNG chạy Backend/Database riêng)`);
    console.log(`   • Kiosk UI cục bộ  : http://127.0.0.1:${currentConfig.client_port}/?room=${currentConfig.room_id}`);
    console.log(`   • Phòng (ROOM_ID)  : ${currentConfig.room_id}`);
    console.log(`   • Máy chủ (SERVER) : ${currentConfig.server_url || '(Chưa cấu hình — sẽ mở màn hình cài đặt lần đầu)'}`);
    console.log(`   • Máy ảnh cục bộ   : ${cam.camera_model} (${cam.mode})`);

    if (cliArgs.open) {
      openKioskBrowser(
        currentConfig.client_port,
        currentConfig.room_id,
        currentConfig.kiosk_fullscreen
      );
    }
  });

  const shutdown = () => {
    try {
      if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    } catch {
      // ignore
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
