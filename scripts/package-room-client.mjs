#!/usr/bin/env node
/**
 * Đóng gói Selfbooth Room Client để copy sang Máy Phòng 1 / Phòng 2.
 * - Build giao diện Kiosk mới nhất từ apps/booth-desktop
 * - Copy room-client.mjs + giao diện vào dist-room-client/Selfbooth-Room-Client
 * - Giữ nguyên file .env hiện có (nếu chưa có sẽ tự tạo theo IP LAN máy hiện tại)
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const boothDist = path.join(rootDir, 'apps', 'booth-desktop', 'dist');
const roomClientSrc = path.join(rootDir, 'apps', 'room-client');
const targetDir = path.join(rootDir, 'dist-room-client', 'Selfbooth-Room-Client');
const targetPublic = path.join(targetDir, 'public');

const VIRTUAL_ADAPTER_REGEX =
  /vethernet|wsl|hyper-v|docker|virtualbox|vbox|vmware|loopback|teredo|isatap|hamachi|radmin/i;

function detectLanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (String(entry.family) !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      let score = 0;
      if (entry.address.startsWith('192.168.')) score += 100;
      else if (entry.address.startsWith('10.')) score += 80;
      else score += 20;
      if (/wi-?fi|wlan|ethernet|lan/i.test(name)) score += 30;
      if (VIRTUAL_ADAPTER_REGEX.test(name)) score -= 120;
      if (/tailscale|zerotier|wireguard/i.test(name)) score -= 40;
      candidates.push({ ip: entry.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip ?? null;
}

const skipBuild = process.argv.includes('--skip-build');

if (!skipBuild) {
  console.log('🔨 Đang build giao diện Kiosk (booth-desktop)...');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const build = spawnSync(
    npmCmd,
    ['run', 'build', '--workspace=@selfbooth/booth-desktop'],
    { cwd: rootDir, stdio: 'inherit', shell: process.platform === 'win32' }
  );
  if (build.status !== 0) {
    process.exit(build.status ?? 1);
  }
}

if (!fs.existsSync(path.join(boothDist, 'index.html'))) {
  console.error('❌ Không tìm thấy apps/booth-desktop/dist/index.html. Hãy build booth-desktop trước.');
  process.exit(1);
}

fs.mkdirSync(targetDir, { recursive: true });
fs.rmSync(targetPublic, { recursive: true, force: true });
fs.cpSync(boothDist, targetPublic, { recursive: true });
fs.copyFileSync(
  path.join(roomClientSrc, 'room-client.mjs'),
  path.join(targetDir, 'room-client.mjs')
);
fs.copyFileSync(
  path.join(roomClientSrc, '.env.example'),
  path.join(targetDir, '.env.example')
);

const envFile = path.join(targetDir, '.env');
if (!fs.existsSync(envFile)) {
  const lanIp = detectLanIp();
  const serverUrl = lanIp ? `http://${lanIp}:4000` : '';
  const lines = [
    '# Cấu hình Máy Phòng Selfbooth Studio (Room Client)',
    '# Máy phòng KHÔNG chạy Backend hay Database — chỉ kết nối tới Máy chủ (Quầy).',
    `SERVER_URL=${serverUrl}`,
    'ROOM_ID=room_1',
    'DEVICE_NAME=BOOTH-PC-01',
    'CANON_BRIDGE_URL=http://127.0.0.1:5513',
    'CAPTURE_DIR=',
    'CLIENT_PORT=4175',
    'KIOSK_FULLSCREEN=true',
    '',
  ];
  fs.writeFileSync(envFile, lines.join('\r\n'), 'utf-8');
  console.log(`📝 Đã tạo .env mặc định: SERVER_URL=${serverUrl || '(trống)'}`);
} else {
  console.log('ℹ️ Giữ nguyên file .env hiện có trong gói (không ghi đè cấu hình).');
}

console.log(`✅ Đã đóng gói Room Client mới nhất tại:\n   ${targetDir}`);
