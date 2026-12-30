import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { DriveStatusResponse, DriveSyncMode, MobileDriveSyncInfo } from '@selfbooth/shared';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { PHOTOS_UPLOAD_DIR } from '../db/connection.js';
import { decorateOrderRow } from './payment.service.js';
import { realtimeHub } from './realtime.service.js';
import { resolveOriginalPhotoPath } from './render-engine.service.js';

interface RawStudioRow {
  id: string;
  drive_connected: number;
  drive_mode?: string | null;
  drive_local_folder?: string | null;
  drive_root_folder_id?: string | null;
  drive_root_folder_name?: string | null;
  drive_email?: string | null;
  drive_oauth_client_id?: string | null;
  drive_oauth_client_secret?: string | null;
  drive_refresh_token?: string | null;
  drive_last_sync_at?: string | null;
  drive_last_error?: string | null;
  [key: string]: unknown;
}

interface PendingOAuthState {
  callbackUrl: string;
  createdAt: number;
}

const pendingOAuthStates = new Map<string, PendingOAuthState>();
let cachedAccessToken: { token: string; expiresAt: number; refreshTokenHash: string } | null = null;
let syncRunning = false;

function hashSecret(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function getEffectiveOAuthCredentials(studio: RawStudioRow | undefined): {
  clientId: string;
  clientSecret: string;
} {
  const clientId = String(
    studio?.drive_oauth_client_id || process.env.GOOGLE_DRIVE_CLIENT_ID || ''
  ).trim();
  const clientSecret = String(
    studio?.drive_oauth_client_secret || process.env.GOOGLE_DRIVE_CLIENT_SECRET || ''
  ).trim();
  return { clientId, clientSecret };
}

function normalizeDriveMode(raw: unknown): DriveSyncMode {
  if (raw === 'local_folder' || raw === 'google_oauth') return raw;
  return 'disabled';
}

export function sanitizeStudioRow<T extends Record<string, unknown> | undefined>(row: T): T {
  if (!row) return row;
  const raw = row as RawStudioRow;
  const {
    drive_oauth_client_secret,
    drive_refresh_token,
    owner_password_hash,
    auth_secret,
    telegram_bot_token,
    ...safe
  } = raw;
  const creds = getEffectiveOAuthCredentials(raw);
  return {
    ...safe,
    has_owner_password: Boolean(owner_password_hash && String(owner_password_hash).trim()),
    telegram_bot_token_configured: Boolean(telegram_bot_token && String(telegram_bot_token).trim()),
    drive_mode: normalizeDriveMode(raw.drive_mode),
    drive_oauth_client_id: creds.clientId || null,
    drive_has_client_secret: Boolean(creds.clientSecret),
    drive_oauth_connected: Boolean(drive_refresh_token && String(drive_refresh_token).trim()),
  } as unknown as T;
}

export function getRawStudio(db: DatabaseSync): RawStudioRow | undefined {
  return db.prepare('SELECT * FROM studios WHERE id = ?').get(DEFAULT_STUDIO_ID) as
    | RawStudioRow
    | undefined;
}

export function getSanitizedStudio(db: DatabaseSync): Record<string, unknown> | undefined {
  return sanitizeStudioRow(getRawStudio(db));
}

export function detectLocalGoogleDriveFolders(): Array<{
  label: string;
  path: string;
  exists: boolean;
}> {
  const candidates: Array<{ label: string; path: string }> = [];
  const seen = new Set<string>();

  const addCandidate = (label: string, folderPath: string) => {
    const normalized = path.normalize(folderPath);
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ label, path: normalized });
  };

  if (process.platform === 'win32') {
    const driveLetters = ['G', 'H', 'I', 'J', 'K', 'F', 'E', 'D'];
    for (const letter of driveLetters) {
      for (const sub of ['My Drive', 'Drive của tôi']) {
        const root = `${letter}:\\${sub}`;
        if (fs.existsSync(root)) {
          addCandidate(`Google Drive (${letter}:\\${sub})`, path.join(root, 'Selfbooth Studio'));
        }
      }
    }
    const home = os.homedir();
    for (const sub of ['Google Drive', 'My Drive']) {
      const candidate = path.join(home, sub);
      if (fs.existsSync(candidate)) {
        addCandidate(`Thư mục ${sub}`, path.join(candidate, 'Selfbooth Studio'));
      }
    }
  } else {
    const home = os.homedir();
    for (const sub of ['Google Drive', 'My Drive']) {
      const candidate = path.join(home, sub);
      if (fs.existsSync(candidate)) {
        addCandidate(sub, path.join(candidate, 'Selfbooth Studio'));
      }
    }
  }

  return candidates.map((c) => ({
    ...c,
    exists: fs.existsSync(c.path),
  }));
}

export function getDriveSyncStats(db: DatabaseSync) {
  const rows = db
    .prepare('SELECT drive_status, COUNT(*) AS cnt FROM photos GROUP BY drive_status')
    .all() as Array<{ drive_status: string; cnt: number }>;
  const map: Record<string, number> = { synced: 0, pending: 0, uploading: 0, failed: 0 };
  let total = 0;
  for (const r of rows) {
    const count = Number(r.cnt || 0);
    total += count;
    if (r.drive_status in map) {
      map[r.drive_status] = count;
    }
  }
  return {
    total,
    synced: map.synced,
    pending: map.pending,
    uploading: map.uploading,
    failed: map.failed,
  };
}

export function getDriveStatus(db: DatabaseSync, callbackBaseUrl: string): DriveStatusResponse {
  const studio = getRawStudio(db);
  const creds = getEffectiveOAuthCredentials(studio);
  const cleanBase = callbackBaseUrl.replace(/\/+$/, '');
  return {
    connected: Boolean(studio?.drive_connected),
    mode: normalizeDriveMode(studio?.drive_mode),
    email: studio?.drive_email ? String(studio.drive_email) : null,
    local_folder: studio?.drive_local_folder ? String(studio.drive_local_folder) : null,
    root_folder_id: studio?.drive_root_folder_id ? String(studio.drive_root_folder_id) : null,
    root_folder_name: String(studio?.drive_root_folder_name || 'Selfbooth Studio'),
    oauth_client_id: creds.clientId || null,
    has_client_secret: Boolean(creds.clientSecret),
    oauth_connected: Boolean(studio?.drive_refresh_token && String(studio.drive_refresh_token).trim()),
    oauth_callback_url: `${cleanBase}/api/studio/drive/oauth/callback`,
    last_sync_at: studio?.drive_last_sync_at ? String(studio.drive_last_sync_at) : null,
    last_error: studio?.drive_last_error ? String(studio.drive_last_error) : null,
    stats: getDriveSyncStats(db),
    detected_local_folders: detectLocalGoogleDriveFolders(),
  };
}

export function configureLocalFolderDrive(
  db: DatabaseSync,
  input: { folder_path: string; email?: string | null }
): Record<string, unknown> {
  const rawPath = input.folder_path.trim();
  if (!rawPath) {
    throw new Error('Vui lòng nhập đường dẫn thư mục Google Drive trên máy.');
  }

  const resolved = path.resolve(rawPath);
  try {
    fs.mkdirSync(resolved, { recursive: true });
    const probeFile = path.join(resolved, `.selfbooth-write-test-${Date.now()}.tmp`);
    fs.writeFileSync(probeFile, 'ok', 'utf-8');
    fs.unlinkSync(probeFile);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Không thể ghi vào thư mục "${resolved}": ${msg}`);
  }

  const email = input.email && input.email.trim() ? input.email.trim().toLowerCase() : null;

  db.prepare(
    `UPDATE studios
     SET drive_connected = 1,
         drive_mode = 'local_folder',
         drive_local_folder = ?,
         drive_email = ?,
         drive_last_error = NULL,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(resolved, email, DEFAULT_STUDIO_ID);

  const sanitized = getSanitizedStudio(db)!;
  realtimeHub.emitAdmin('studio:updated', sanitized);
  return sanitized;
}

export function saveOAuthConfig(
  db: DatabaseSync,
  input: {
    client_id?: string | null;
    client_secret?: string | null;
    root_folder_id?: string | null;
    root_folder_name?: string | null;
  }
): Record<string, unknown> {
  const studio = getRawStudio(db);
  const nextClientId =
    input.client_id !== undefined ? (input.client_id?.trim() || null) : (studio?.drive_oauth_client_id ?? null);
  const nextClientSecret =
    input.client_secret !== undefined && input.client_secret !== null && input.client_secret.trim() !== ''
      ? input.client_secret.trim()
      : (studio?.drive_oauth_client_secret ?? null);
  const nextFolderId =
    input.root_folder_id !== undefined
      ? (input.root_folder_id?.trim() || null)
      : (studio?.drive_root_folder_id ?? null);
  const nextFolderName =
    input.root_folder_name !== undefined
      ? (input.root_folder_name?.trim() || 'Selfbooth Studio')
      : String(studio?.drive_root_folder_name || 'Selfbooth Studio');

  db.prepare(
    `UPDATE studios
     SET drive_oauth_client_id = ?,
         drive_oauth_client_secret = ?,
         drive_root_folder_id = ?,
         drive_root_folder_name = ?,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(nextClientId, nextClientSecret, nextFolderId, nextFolderName, DEFAULT_STUDIO_ID);

  const sanitized = getSanitizedStudio(db)!;
  realtimeHub.emitAdmin('studio:updated', sanitized);
  return sanitized;
}

export function buildOAuthStartUrl(db: DatabaseSync, callbackBaseUrl: string): string {
  const studio = getRawStudio(db);
  const { clientId, clientSecret } = getEffectiveOAuthCredentials(studio);
  if (!clientId || !clientSecret) {
    throw new Error(
      'Chưa có Google OAuth Client ID / Client Secret. Vui lòng lưu thông tin OAuth trước khi đăng nhập.'
    );
  }

  // Cleanup expired OAuth states (>15 min)
  const now = Date.now();
  for (const [k, v] of pendingOAuthStates.entries()) {
    if (now - v.createdAt > 15 * 60 * 1000) {
      pendingOAuthStates.delete(k);
    }
  }

  const state = crypto.randomBytes(24).toString('hex');
  const callbackUrl = `${callbackBaseUrl.replace(/\/+$/, '')}/api/studio/drive/oauth/callback`;
  pendingOAuthStates.set(state, { callbackUrl, createdAt: now });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function fetchGoogleAccessTokenFromRefresh(
  clientId: string,
  clientSecret: string,
  refreshToken: string
): Promise<string> {
  const rtHash = hashSecret(refreshToken);
  if (
    cachedAccessToken &&
    cachedAccessToken.refreshTokenHash === rtHash &&
    cachedAccessToken.expiresAt > Date.now() + 60_000
  ) {
    return cachedAccessToken.token;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(
      `Không thể làm mới Google Access Token: ${data.error_description || data.error || res.status}`
    );
  }

  cachedAccessToken = {
    token: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
    refreshTokenHash: rtHash,
  };
  return data.access_token;
}

async function findOrCreateGoogleDriveFolder(
  accessToken: string,
  folderName: string,
  parentId?: string | null
): Promise<string> {
  const escaped = folderName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const parentClause = parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;
  const q = `mimeType='application/vnd.google-apps.folder' and name='${escaped}' and trashed=false${parentClause}`;

  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (listRes.ok) {
    const listData = (await listRes.json().catch(() => ({}))) as {
      files?: Array<{ id: string; name: string }>;
    };
    if (listData.files && listData.files[0]?.id) {
      return listData.files[0].id;
    }
  }

  const metadata: Record<string, unknown> = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });
  const createData = (await createRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!createRes.ok || !createData.id) {
    throw new Error(
      `Không thể tạo thư mục Google Drive "${folderName}": ${createData.error?.message || createRes.status}`
    );
  }
  return createData.id;
}

export async function handleOAuthCallback(
  db: DatabaseSync,
  params: { code?: string; state?: string; error?: string }
): Promise<{ email: string; rootFolderId: string }> {
  if (params.error) {
    throw new Error(`Google từ chối đăng nhập: ${params.error}`);
  }
  if (!params.code || !params.state) {
    throw new Error('Thiếu mã xác thực (code/state) từ Google.');
  }

  const stateEntry = pendingOAuthStates.get(params.state);
  if (!stateEntry) {
    throw new Error('Phiên đăng nhập Google đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.');
  }
  pendingOAuthStates.delete(params.state);

  const studio = getRawStudio(db);
  const { clientId, clientSecret } = getEffectiveOAuthCredentials(studio);
  if (!clientId || !clientSecret) {
    throw new Error('Thiếu Google OAuth Client ID / Client Secret.');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: params.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: stateEntry.callbackUrl,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      `Lỗi đổi mã OAuth Google: ${tokenData.error_description || tokenData.error || tokenRes.status}`
    );
  }

  const refreshToken = tokenData.refresh_token || String(studio?.drive_refresh_token || '').trim();
  if (!refreshToken) {
    throw new Error(
      'Google không trả về refresh_token. Hãy gỡ quyền ứng dụng trong tài khoản Google rồi đăng nhập lại.'
    );
  }

  const accessToken = tokenData.access_token;
  cachedAccessToken = {
    token: accessToken,
    expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000,
    refreshTokenHash: hashSecret(refreshToken),
  };

  // Resolve REAL Google account email
  let email = '';
  const aboutRes = await fetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)',
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (aboutRes.ok) {
    const about = (await aboutRes.json().catch(() => ({}))) as {
      user?: { emailAddress?: string };
    };
    email = about.user?.emailAddress?.trim() || '';
  }
  if (!email) {
    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (userRes.ok) {
      const info = (await userRes.json().catch(() => ({}))) as { email?: string };
      email = info.email?.trim() || '';
    }
  }
  if (!email) {
    throw new Error('Không lấy được địa chỉ Gmail từ tài khoản Google vừa đăng nhập.');
  }

  const rootFolderName = String(studio?.drive_root_folder_name || 'Selfbooth Studio').trim() || 'Selfbooth Studio';
  let rootFolderId = String(studio?.drive_root_folder_id || '').trim();
  if (!rootFolderId) {
    rootFolderId = await findOrCreateGoogleDriveFolder(accessToken, rootFolderName, null);
  }

  db.prepare(
    `UPDATE studios
     SET drive_connected = 1,
         drive_mode = 'google_oauth',
         drive_email = ?,
         drive_refresh_token = ?,
         drive_root_folder_id = ?,
         drive_root_folder_name = ?,
         drive_last_error = NULL,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(email.toLowerCase(), refreshToken, rootFolderId, rootFolderName, DEFAULT_STUDIO_ID);

  const sanitized = getSanitizedStudio(db)!;
  realtimeHub.emitAdmin('studio:updated', sanitized);

  return { email: email.toLowerCase(), rootFolderId };
}

export function disconnectDrive(db: DatabaseSync): Record<string, unknown> {
  cachedAccessToken = null;
  db.prepare(
    `UPDATE studios
     SET drive_connected = 0,
         drive_mode = 'disabled',
         drive_email = NULL,
         drive_local_folder = NULL,
         drive_root_folder_id = NULL,
         drive_refresh_token = NULL,
         drive_last_error = NULL,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(DEFAULT_STUDIO_ID);

  const sanitized = getSanitizedStudio(db)!;
  realtimeHub.emitAdmin('studio:updated', sanitized);
  return sanitized;
}

function sanitizeFileSegment(input: string): string {
  return (
    input
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .replace(/\s+/g, '_')
      .replace(/[^A-Za-z0-9._-]/g, '')
      .slice(0, 48) || 'Khach'
  );
}

function updateOrderSyncedCount(db: DatabaseSync, orderId: string): Record<string, unknown> | undefined {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM photos WHERE order_id = ? AND drive_status = 'synced'`)
    .get(orderId) as { cnt: number };
  db.prepare(
    `UPDATE orders SET drive_synced_count = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(Number(row?.cnt || 0), orderId);
  const raw = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
    | Record<string, unknown>
    | undefined;
  return decorateOrderRow(raw);
}

function buildGoogleDriveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}?usp=sharing`;
}

async function enablePublicViewerPermission(accessToken: string, folderId: string): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}/permissions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    }
  );
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    console.warn(
      `[Drive] Could not set Anyone-Viewer permission on folder ${folderId}: ${errBody.error?.message || res.status}`
    );
  }
}

async function uploadBufferToGoogleDrive(
  accessToken: string,
  folderId: string,
  fileName: string,
  mimeType: string,
  fileBuffer: Buffer
): Promise<string> {
  const boundary = `selfbooth_${crypto.randomBytes(12).toString('hex')}`;
  const metadataJson = JSON.stringify({
    name: fileName,
    parents: [folderId],
  });

  const preamble = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataJson}\r\n` +
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    'utf-8'
  );
  const epilogue = Buffer.from(`\r\n--${boundary}--`, 'utf-8');
  const multipartBody = Buffer.concat([preamble, fileBuffer, epilogue]);

  const uploadRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  const uploadData = (await uploadRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!uploadRes.ok || !uploadData.id) {
    throw new Error(
      `Upload Google Drive thất bại: ${uploadData.error?.message || uploadRes.status}`
    );
  }
  return uploadData.id;
}

export async function ensureOrderDriveFolder(
  db: DatabaseSync,
  orderId: string
): Promise<{
  mode: DriveSyncMode;
  folderId: string | null;
  folderUrl: string | null;
  accessToken?: string;
}> {
  const studio = getRawStudio(db);
  const mode = normalizeDriveMode(studio?.drive_mode);
  if (!studio || !studio.drive_connected || mode === 'disabled') {
    return { mode: 'disabled', folderId: null, folderUrl: null };
  }

  const order = db
    .prepare(
      'SELECT id, order_code, pin_code, customer_name, drive_folder_id, drive_folder_url, created_at FROM orders WHERE id = ?'
    )
    .get(orderId) as
    | {
        id: string;
        order_code: string;
        pin_code: string | null;
        customer_name: string;
        drive_folder_id: string | null;
        drive_folder_url: string | null;
        created_at: string;
      }
    | undefined;
  if (!order) {
    throw new Error('Không tìm thấy đơn hàng.');
  }

  const safeCode = sanitizeFileSegment(order.order_code.replace('#', ''));
  const safePin = order.pin_code ? sanitizeFileSegment(order.pin_code) : '';
  const safeCustomer = sanitizeFileSegment(order.customer_name);
  const datePrefix = String(order.created_at || new Date().toISOString()).slice(0, 10);

  if (mode === 'local_folder') {
    const rootDir = String(studio.drive_local_folder || '').trim();
    if (!rootDir) {
      throw new Error('Chưa cấu hình đường dẫn thư mục Google Drive cục bộ.');
    }
    const folderLeaf = safePin
      ? `${safeCode}_PIN${safePin}_${safeCustomer}`
      : `${safeCode}_${safeCustomer}`;
    const orderDir = path.join(rootDir, datePrefix, folderLeaf);
    fs.mkdirSync(orderDir, { recursive: true });
    if (orderDir !== order.drive_folder_id) {
      db.prepare(`UPDATE orders SET drive_folder_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
        orderDir,
        order.id
      );
    }
    return { mode, folderId: orderDir, folderUrl: order.drive_folder_url ?? null };
  }

  // google_oauth mode
  const { clientId, clientSecret } = getEffectiveOAuthCredentials(studio);
  const refreshToken = String(studio.drive_refresh_token || '').trim();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Thiếu thông tin xác thực Google OAuth.');
  }
  const accessToken = await fetchGoogleAccessTokenFromRefresh(clientId, clientSecret, refreshToken);

  let rootFolderId = String(studio.drive_root_folder_id || '').trim();
  if (!rootFolderId) {
    const rootName = String(studio.drive_root_folder_name || 'Selfbooth Studio');
    rootFolderId = await findOrCreateGoogleDriveFolder(accessToken, rootName, null);
    db.prepare('UPDATE studios SET drive_root_folder_id = ? WHERE id = ?').run(
      rootFolderId,
      DEFAULT_STUDIO_ID
    );
  }

  let orderFolderId = order.drive_folder_id;
  let createdOrChanged = false;
  if (!orderFolderId || orderFolderId.includes('\\') || orderFolderId.includes('/')) {
    const pinLabel = order.pin_code ? ` - PIN ${order.pin_code}` : '';
    const folderLabel = `${datePrefix} - ${order.order_code}${pinLabel} - ${order.customer_name}`.slice(0, 120);
    orderFolderId = await findOrCreateGoogleDriveFolder(accessToken, folderLabel, rootFolderId);
    createdOrChanged = true;
  }

  let folderUrl = order.drive_folder_url?.trim() || '';
  if (createdOrChanged || !folderUrl) {
    await enablePublicViewerPermission(accessToken, orderFolderId);
    folderUrl = buildGoogleDriveFolderUrl(orderFolderId);
    db.prepare(
      `UPDATE orders
       SET drive_folder_id = ?, drive_folder_url = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(orderFolderId, folderUrl, order.id);

    const updatedOrder = decorateOrderRow(
      db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) as
        | Record<string, unknown>
        | undefined
    );
    if (updatedOrder) {
      realtimeHub.emitAdmin('order:updated', updatedOrder);
      realtimeHub.emitOrder(order.id, 'order:updated', { order: updatedOrder });
    }
  }

  return { mode, folderId: orderFolderId, folderUrl, accessToken };
}

export function getOrderDriveSyncInfo(db: DatabaseSync, orderId: string): MobileDriveSyncInfo {
  const studio = getRawStudio(db);
  const mode = normalizeDriveMode(studio?.drive_mode);
  const connected = Boolean(studio?.drive_connected) && mode !== 'disabled';
  const orderRow = decorateOrderRow(
    db
      .prepare('SELECT drive_folder_id, drive_folder_url FROM orders WHERE id = ?')
      .get(orderId) as Record<string, unknown> | undefined
  );

  const counts = db
    .prepare('SELECT drive_status, COUNT(*) AS cnt FROM photos WHERE order_id = ? GROUP BY drive_status')
    .all(orderId) as Array<{ drive_status: string; cnt: number }>;

  let total = 0;
  let synced = 0;
  let uploading = 0;
  let pending = 0;
  let failed = 0;
  for (const row of counts) {
    const c = Number(row.cnt || 0);
    total += c;
    if (row.drive_status === 'synced') synced = c;
    else if (row.drive_status === 'uploading') uploading = c;
    else if (row.drive_status === 'pending') pending = c;
    else if (row.drive_status === 'failed') failed = c;
  }

  const folderUrl =
    typeof orderRow?.drive_folder_url === 'string' && orderRow.drive_folder_url.trim()
      ? orderRow.drive_folder_url.trim()
      : null;

  return {
    connected,
    mode,
    folder_url: folderUrl,
    total_photos: total,
    synced_photos: synced,
    uploading_photos: uploading,
    pending_photos: pending,
    failed_photos: failed,
    is_syncing: connected && total > 0 && (uploading > 0 || pending > 0),
  };
}

export async function syncSinglePhotoToDrive(
  db: DatabaseSync,
  photoId: string
): Promise<{ synced: boolean; error?: string }> {
  const studio = getRawStudio(db);
  const mode = normalizeDriveMode(studio?.drive_mode);
  if (!studio || !studio.drive_connected || mode === 'disabled') {
    return { synced: false };
  }

  const photo = db
    .prepare('SELECT * FROM photos WHERE id = ?')
    .get(photoId) as
    | { id: string; order_id: string; file_url: string; drive_status: string }
    | undefined;
  if (!photo || photo.drive_status === 'synced') {
    return { synced: photo?.drive_status === 'synced' };
  }

  const order = db
    .prepare('SELECT id, order_code, customer_name, drive_folder_id, created_at FROM orders WHERE id = ?')
    .get(photo.order_id) as
    | {
        id: string;
        order_code: string;
        customer_name: string;
        drive_folder_id: string | null;
        created_at: string;
      }
    | undefined;
  if (!order) {
    return { synced: false, error: 'Không tìm thấy đơn hàng.' };
  }

  const diskPath =
    resolveOriginalPhotoPath(photo.file_url) ??
    path.join(PHOTOS_UPLOAD_DIR, order.id, path.basename(photo.file_url));
  if (!fs.existsSync(diskPath)) {
    db.prepare(`UPDATE photos SET drive_status = 'failed' WHERE id = ?`).run(photoId);
    return { synced: false, error: 'Không tìm thấy file ảnh gốc trên đĩa.' };
  }

  db.prepare(`UPDATE photos SET drive_status = 'uploading' WHERE id = ?`).run(photoId);

  const safeCode = sanitizeFileSegment(order.order_code.replace('#', ''));
  const ext = path.extname(diskPath) || '.jpg';
  const fileName = `Selfbooth_${safeCode}_${photo.id.slice(-6)}${ext}`;

  try {
    const folder = await ensureOrderDriveFolder(db, order.id);
    if (!folder.folderId) {
      return { synced: false };
    }

    let driveFileId = '';
    if (folder.mode === 'local_folder') {
      const targetPath = path.join(folder.folderId, fileName);
      fs.copyFileSync(diskPath, targetPath);
      driveFileId = targetPath;
    } else if (folder.mode === 'google_oauth' && folder.accessToken) {
      const fileBuffer = fs.readFileSync(diskPath);
      const mimeType = ext.toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
      driveFileId = await uploadBufferToGoogleDrive(
        folder.accessToken,
        folder.folderId,
        fileName,
        mimeType,
        fileBuffer
      );
    }

    db.prepare(`UPDATE photos SET drive_status = 'synced', drive_file_id = ? WHERE id = ?`).run(
      driveFileId,
      photoId
    );
    const updatedOrder = updateOrderSyncedCount(db, order.id);

    db.prepare(
      `UPDATE studios
       SET drive_last_sync_at = datetime('now', 'localtime'),
           drive_last_error = NULL
       WHERE id = ?`
    ).run(DEFAULT_STUDIO_ID);

    const updatedPhoto = db.prepare('SELECT * FROM photos WHERE id = ?').get(photoId);
    realtimeHub.emitOrder(order.id, 'photo:updated', updatedPhoto);
    if (updatedOrder) {
      realtimeHub.emitAdmin('order:updated', updatedOrder);
      realtimeHub.emitOrder(order.id, 'order:updated', { order: updatedOrder });
    }
    return { synced: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare(`UPDATE photos SET drive_status = 'failed' WHERE id = ?`).run(photoId);
    db.prepare(`UPDATE studios SET drive_last_error = ? WHERE id = ?`).run(msg, DEFAULT_STUDIO_ID);
    return { synced: false, error: msg };
  }
}

export async function syncOrderPhotosToDrive(db: DatabaseSync, orderId: string): Promise<void> {
  const studio = getRawStudio(db);
  if (!studio?.drive_connected || normalizeDriveMode(studio.drive_mode) === 'disabled') {
    return;
  }

  try {
    await ensureOrderDriveFolder(db, orderId);
    const unsynced = db
      .prepare(
        `SELECT id FROM photos WHERE order_id = ? AND drive_status IN ('pending', 'failed') ORDER BY captured_at ASC`
      )
      .all(orderId) as Array<{ id: string }>;

    for (const row of unsynced) {
      await syncSinglePhotoToDrive(db, row.id);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare(`UPDATE studios SET drive_last_error = ? WHERE id = ?`).run(msg, DEFAULT_STUDIO_ID);
  }
}

export function queueOrderDriveSync(db: DatabaseSync, orderId: string): void {
  const studio = getRawStudio(db);
  if (!studio?.drive_connected || normalizeDriveMode(studio.drive_mode) === 'disabled') {
    return;
  }
  setImmediate(() => {
    void syncOrderPhotosToDrive(db, orderId);
  });
}

export async function syncRenderedPrintToDrive(
  db: DatabaseSync,
  orderId: string,
  renderedDiskPath: string,
  displayFileName?: string
): Promise<{ synced: boolean; error?: string }> {
  const studio = getRawStudio(db);
  const mode = normalizeDriveMode(studio?.drive_mode);
  if (!studio || !studio.drive_connected || mode === 'disabled') {
    return { synced: false };
  }
  if (!fs.existsSync(renderedDiskPath)) {
    return { synced: false, error: 'Không tìm thấy file khung in trên đĩa.' };
  }

  try {
    const folder = await ensureOrderDriveFolder(db, orderId);
    if (!folder.folderId) return { synced: false };

    const order = db.prepare('SELECT order_code FROM orders WHERE id = ?').get(orderId) as
      | { order_code: string }
      | undefined;
    const safeCode = sanitizeFileSegment((order?.order_code || orderId).replace('#', ''));
    const fileName = displayFileName || `KhungIn_${safeCode}_300dpi.png`;

    if (folder.mode === 'local_folder') {
      const targetPath = path.join(folder.folderId, fileName);
      fs.copyFileSync(renderedDiskPath, targetPath);
    } else if (folder.mode === 'google_oauth' && folder.accessToken) {
      const fileBuffer = fs.readFileSync(renderedDiskPath);
      await uploadBufferToGoogleDrive(
        folder.accessToken,
        folder.folderId,
        fileName,
        'image/png',
        fileBuffer
      );
    }

    db.prepare(
      `UPDATE studios
       SET drive_last_sync_at = datetime('now', 'localtime'),
           drive_last_error = NULL
       WHERE id = ?`
    ).run(DEFAULT_STUDIO_ID);

    return { synced: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare(`UPDATE studios SET drive_last_error = ? WHERE id = ?`).run(msg, DEFAULT_STUDIO_ID);
    return { synced: false, error: msg };
  }
}

export function queueRenderedPrintDriveSync(
  db: DatabaseSync,
  orderId: string,
  renderedDiskPath: string,
  displayFileName?: string
): void {
  const studio = getRawStudio(db);
  if (!studio?.drive_connected || normalizeDriveMode(studio.drive_mode) === 'disabled') {
    return;
  }
  setImmediate(() => {
    void syncRenderedPrintToDrive(db, orderId, renderedDiskPath, displayFileName);
  });
}

export function queuePhotoDriveSync(db: DatabaseSync, photoId: string): void {
  const studio = getRawStudio(db);
  if (!studio?.drive_connected || normalizeDriveMode(studio.drive_mode) === 'disabled') {
    return;
  }
  setImmediate(() => {
    void syncSinglePhotoToDrive(db, photoId);
  });
}

export async function syncPendingPhotosToDrive(db: DatabaseSync): Promise<{
  attempted: number;
  synced: number;
  failed: number;
  last_error: string | null;
}> {
  const studio = getRawStudio(db);
  if (!studio?.drive_connected || normalizeDriveMode(studio.drive_mode) === 'disabled') {
    throw new Error('Google Drive chưa được kết nối. Vui lòng cấu hình trước khi đồng bộ.');
  }

  if (syncRunning) {
    return { attempted: 0, synced: 0, failed: 0, last_error: null };
  }

  syncRunning = true;
  let attempted = 0;
  let synced = 0;
  let failed = 0;
  let lastError: string | null = null;

  try {
    const rows = db
      .prepare(
        `SELECT id FROM photos WHERE drive_status IN ('pending', 'failed') ORDER BY captured_at ASC LIMIT 200`
      )
      .all() as Array<{ id: string }>;

    for (const row of rows) {
      attempted += 1;
      const result = await syncSinglePhotoToDrive(db, row.id);
      if (result.synced) {
        synced += 1;
      } else {
        failed += 1;
        if (result.error) lastError = result.error;
      }
    }
  } finally {
    syncRunning = false;
  }

  realtimeHub.emitAdmin('studio:updated', getSanitizedStudio(db));
  return { attempted, synced, failed, last_error: lastError };
}
