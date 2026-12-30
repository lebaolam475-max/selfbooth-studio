import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import type { DatabaseSync } from 'node:sqlite';
import { STORAGE_ORDERS_DIR, UPLOADS_DIR } from './db/connection.js';
import { createStudioRouter } from './routes/studio.routes.js';
import { createRoomsRouter } from './routes/rooms.routes.js';
import { createPackagesRouter } from './routes/packages.routes.js';
import { createVouchersRouter } from './routes/vouchers.routes.js';
import { createFramesRouter } from './routes/frames.routes.js';
import { createOrdersRouter } from './routes/orders.routes.js';
import { createPrintJobsRouter } from './routes/print-jobs.routes.js';
import { createCustomerRouter } from './routes/customer.routes.js';
import { createPhotosRouter } from './routes/photos.routes.js';
import { createBoothRouter } from './routes/booth.routes.js';
import { createKioskRouter } from './routes/kiosk.routes.js';
import { createMobileRouter } from './routes/mobile.routes.js';
import { createPresetsRouter } from './routes/presets.routes.js';
import { createPaymentsRouter } from './routes/payments.routes.js';
import { createRevenueRouter } from './routes/revenue.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createStaffRouter } from './routes/staff.routes.js';
import { createPrintersRouter } from './routes/printers.routes.js';
import { ensureDefaultColorPresets } from './db/seed.js';
import { ensureAuthBootstrap, requireOwner } from './services/auth.service.js';
import { getNetworkInfo, isAllowedCorsOrigin } from './services/network.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(db: DatabaseSync) {
  ensureDefaultColorPresets(db);
  ensureAuthBootstrap(db);
  const app = express();

  // Trust reverse proxy headers when running behind Cloudflare Tunnel / ngrok / Nginx
  app.set('trust proxy', true);

  // Support Chrome Private Network Access (HTTPS tunnel -> LAN IP) and full LAN/Tunnel CORS
  app.use((req, res, next) => {
    if (req.headers['access-control-request-private-network']) {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    next();
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        if (isAllowedCorsOrigin(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Requested-With',
        'X-Kiosk-Staff-Pin',
        'ngrok-skip-browser-warning',
        'Bypass-Tunnel-Reminder',
      ],
    })
  );

  app.use(express.json({ limit: '25mb' }));
  app.use('/uploads', express.static(UPLOADS_DIR));
  app.use('/storage/orders', express.static(STORAGE_ORDERS_DIR));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'selfbooth-backend',
      mode: 'server',
      phase: 3,
      network: getNetworkInfo(),
      timestamp: new Date().toISOString(),
    });
  });

  const ownerOnly = requireOwner(db);

  // Authentication & Staff Counter APIs
  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/staff', createStaffRouter(db));

  // Owner-only Management APIs (strict 401/403 enforcement)
  app.use('/api/studio', createStudioRouter(db));
  app.use('/api/rooms', ownerOnly, createRoomsRouter(db));
  app.use('/api/packages', ownerOnly, createPackagesRouter(db));
  app.use('/api/vouchers', ownerOnly, createVouchersRouter(db));
  app.use('/api/frames', ownerOnly, createFramesRouter(db));
  app.use('/api/orders', createOrdersRouter(db));
  app.use('/api/print-jobs', ownerOnly, createPrintJobsRouter(db));
  app.use('/api/admin/printers', ownerOnly, createPrintersRouter(db));
  const presetsRouter = createPresetsRouter(db);
  app.use('/api/presets', ownerOnly, presetsRouter);
  app.use('/api/admin/luts', ownerOnly, presetsRouter);
  app.use('/api/revenue', ownerOnly, createRevenueRouter(db));

  // Kiosk Booth, Mobile QR Session (/m/s/:sessionToken), Photos & Webhook
  app.use('/api/customer', createCustomerRouter(db));
  app.use('/api/photos', createPhotosRouter(db));
  app.use('/api/booth', createBoothRouter(db));
  app.use('/api/kiosk', createKioskRouter(db));
  app.use('/api/mobile', createMobileRouter(db));
  app.use('/api/payments', createPaymentsRouter(db));

  // Serve built Booth Kiosk App at /booth/ when available (also usable standalone on Room PCs)
  const boothDistDir = path.resolve(__dirname, '../../booth-desktop/dist');
  if (fs.existsSync(boothDistDir)) {
    app.get('/booth', (req, res, next) => {
      if (req.path === '/booth') {
        const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
        res.redirect(302, `/booth/${qs}`);
        return;
      }
      next();
    });
    app.use('/booth', express.static(boothDistDir));
    app.get(/^\/booth(\/.*)?$/, (_req, res) => {
      res.sendFile(path.join(boothDistDir, 'index.html'));
    });
  }

  // Redirect /m (old counter payment notice) straight to /staff, while preserving /m/s/:sessionToken 100%
  app.get(/^\/m\/?$/, (_req, res) => {
    res.redirect(302, '/staff');
  });

  // Serve built Customer Mobile Web at /m when available (preserves /m/s/:sessionToken 100%)
  const customerDistDir = path.resolve(__dirname, '../../customer-web/dist');
  if (fs.existsSync(customerDistDir)) {
    app.use('/m', express.static(customerDistDir));
    app.get(/^\/m(\/.*)?$/, (_req, res) => {
      res.sendFile(path.join(customerDistDir, 'index.html'));
    });
  }

  // Redirect root / to /admin (Owner portal with login gate)
  app.get('/', (_req, res) => {
    res.redirect(302, '/admin');
  });

  // Serve built Admin (/admin) & Staff (/staff) Web bundle when available
  const adminDistDir = path.resolve(__dirname, '../../admin-web/dist');
  if (fs.existsSync(adminDistDir)) {
    app.use(express.static(adminDistDir, { index: false }));
    app.get(/^\/(admin|staff)(\/.*)?$/, (_req, res) => {
      res.sendFile(path.join(adminDistDir, 'index.html'));
    });
    app.get(/^\/(?!api|uploads|socket\.io|m(\/|$)|booth(\/|$)).*/, (_req, res) => {
      res.redirect(302, '/admin');
    });
  }

  return app;
}
