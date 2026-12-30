import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { Server as SocketIOServer } from 'socket.io';
import { loadServerEnv } from './services/env.service.js';
import {
  getNetworkInfo,
  getServerHost,
  getServerPort,
  isAllowedCorsOrigin,
} from './services/network.service.js';
import { createDatabase, DATA_DIR } from './db/connection.js';
import { ensureOperationalDefaults } from './db/seed.js';
import { expireStaleQrOrders } from './services/payment.service.js';
import { createApp } from './app.js';
import { realtimeHub } from './services/realtime.service.js';

loadServerEnv();

const PORT = getServerPort();
const HOST = getServerHost();
const PID_FILE = path.join(DATA_DIR, 'server.pid');

function isPortOccupied(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    socket.setTimeout(500);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function bootstrap() {
  // Single-instance port guard to prevent EADDRINUSE if launched twice
  const alreadyListening = await isPortOccupied(PORT);
  if (alreadyListening) {
    console.log(
      `ℹ️ Selfbooth Studio Backend đã đang chạy trên cổng ${PORT} — bỏ qua khởi chạy trùng lặp.`
    );
    process.exit(0);
  }

  const db = createDatabase();
  // Production-safe startup: only ensures essential operational defaults (rooms, packages, frames, studio).
  // NEVER auto-seeds demo orders on startup! Run `npm run seed` explicitly for demo data.
  ensureOperationalDefaults(db);
  expireStaleQrOrders(db);

  // Auto-expire stale PENDING_PAYMENT QR orders every 30s (unref so it never blocks shutdown)
  const qrExpiryInterval = setInterval(() => {
    try {
      const expired = expireStaleQrOrders(db);
      if (expired.length > 0) {
        realtimeHub.emitAdmin('order:updated', { expired_ids: expired });
        realtimeHub.emitStaff('staff:updated', { reason: 'qr_expired' });
      }
    } catch {
      // non-fatal
    }
  }, 30_000);
  qrExpiryInterval.unref();

  const app = createApp(db);
  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: {
      origin: (origin, callback) => {
        if (isAllowedCorsOrigin(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin không được phép kết nối WebSocket: ${origin}`));
      },
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      credentials: true,
    },
    pingInterval: 10000,
    pingTimeout: 20000,
  });

  realtimeHub.attach(io, db);

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`ℹ️ Cổng ${PORT} đang được sử dụng — giữ nguyên tiến trình máy chủ hiện có.`);
      process.exit(0);
    }
    console.error('❌ Lỗi máy chủ:', err);
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    try {
      fs.writeFileSync(PID_FILE, String(process.pid), 'utf-8');
    } catch {
      // non-fatal
    }
    const netInfo = getNetworkInfo(PORT);
    console.log(`🚀 Selfbooth Studio SERVER running on http://${HOST}:${PORT} (PID ${process.pid})`);
    console.log(`   • Admin (Chủ studio): http://localhost:${PORT}/admin`);
    console.log(`   • Staff (Quầy thu)  : ${netInfo.staff_url ?? `${netInfo.server_lan_url}/staff`}`);
    console.log(`   • Server LAN URL    : ${netInfo.server_lan_url}`);
    console.log(
      `   • Public QR Base URL: ${netInfo.public_base_url} (${netInfo.public_base_url_source})`
    );
    console.log(`   • Customer Mobile   : ${netInfo.customer_base_url}/s/:sessionToken`);
  });

  const gracefulShutdown = () => {
    clearInterval(qrExpiryInterval);
    try {
      if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    } catch {
      // ignore
    }
    io.close();
    server.close(() => {
      try {
        db.close();
      } catch {
        // ignore
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.on('SIGINT', gracefulShutdown);
  process.on('SIGTERM', gracefulShutdown);
}

bootstrap();
