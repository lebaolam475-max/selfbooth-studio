export type RoomId = 'room_1' | 'room_2';

export interface RoomClientConfig {
  serverUrl: string;
  roomId: RoomId;
  canonBridgeUrl: string;
  deviceName: string;
}

export interface LoadedRoomConfig {
  config: RoomClientConfig;
  hasLocalAgent: boolean;
  needsSetup: boolean;
  source: 'local_agent' | 'query' | 'storage' | 'env' | 'same_origin' | 'unconfigured';
}

const STORAGE_KEY = 'selfbooth_room_client_config_v1';

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function normalizeRoomId(raw?: string | null): RoomId {
  return raw?.trim() === 'room_2' ? 'room_2' : 'room_1';
}

export function resolveServerUrl(serverUrl: string, pathOrUrl: string): string {
  if (!pathOrUrl) return '';
  if (/^(https?:\/\/|data:|blob:)/i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const cleanBase = normalizeServerUrl(serverUrl);
  const cleanPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return cleanBase ? `${cleanBase}${cleanPath}` : cleanPath;
}

export function getStoredConfig(): Partial<RoomClientConfig> | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<RoomClientConfig>;
  } catch {
    return null;
  }
}

async function fetchLocalAgentConfig(): Promise<{
  available: boolean;
  serverUrl?: string;
  roomId?: string;
  canonBridgeUrl?: string;
  deviceName?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch('/local/config', { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { available: false };
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { available: false };
    const data = await res.json();
    if (!data || data.mode !== 'room-client') return { available: false };
    return {
      available: true,
      serverUrl: typeof data.server_url === 'string' ? data.server_url : '',
      roomId: typeof data.room_id === 'string' ? data.room_id : undefined,
      canonBridgeUrl: typeof data.canon_bridge_url === 'string' ? data.canon_bridge_url : undefined,
      deviceName: typeof data.device_name === 'string' ? data.device_name : undefined,
    };
  } catch {
    return { available: false };
  }
}

export async function loadRoomClientConfig(): Promise<LoadedRoomConfig> {
  const params = new URLSearchParams(window.location.search);
  const forceSetup = params.get('setup') === '1';
  const queryServer = normalizeServerUrl(params.get('server') ?? '');
  const queryRoom = params.get('room');

  const stored = getStoredConfig();
  const envServer = normalizeServerUrl(import.meta.env.VITE_SERVER_URL ?? '');
  const envRoom = import.meta.env.VITE_ROOM_ID ?? '';

  const localAgent = await fetchLocalAgentConfig();

  const roomId = normalizeRoomId(
    queryRoom || localAgent.roomId || stored?.roomId || envRoom || 'room_1'
  );
  const canonBridgeUrl = normalizeServerUrl(
    localAgent.canonBridgeUrl || stored?.canonBridgeUrl || 'http://127.0.0.1:5513'
  );
  const deviceName =
    localAgent.deviceName ||
    stored?.deviceName ||
    `BOOTH-PC-${roomId === 'room_2' ? '02' : '01'}`;

  if (localAgent.available) {
    const serverUrl = normalizeServerUrl(queryServer || localAgent.serverUrl || stored?.serverUrl || '');
    return {
      config: { serverUrl, roomId, canonBridgeUrl, deviceName },
      hasLocalAgent: true,
      needsSetup: forceSetup || !serverUrl,
      source: queryServer ? 'query' : localAgent.serverUrl ? 'local_agent' : stored?.serverUrl ? 'storage' : 'unconfigured',
    };
  }

  if (queryServer) {
    return {
      config: { serverUrl: queryServer, roomId, canonBridgeUrl, deviceName },
      hasLocalAgent: false,
      needsSetup: forceSetup,
      source: 'query',
    };
  }

  if (stored?.serverUrl) {
    return {
      config: {
        serverUrl: normalizeServerUrl(stored.serverUrl),
        roomId,
        canonBridgeUrl,
        deviceName,
      },
      hasLocalAgent: false,
      needsSetup: forceSetup,
      source: 'storage',
    };
  }

  if (envServer) {
    return {
      config: { serverUrl: envServer, roomId, canonBridgeUrl, deviceName },
      hasLocalAgent: false,
      needsSetup: forceSetup,
      source: 'env',
    };
  }

  // Opened directly from Counter Server (/booth/) or Vite dev server -> use same origin
  return {
    config: {
      serverUrl: normalizeServerUrl(window.location.origin),
      roomId,
      canonBridgeUrl,
      deviceName,
    },
    hasLocalAgent: false,
    needsSetup: forceSetup,
    source: 'same_origin',
  };
}

export async function saveRoomClientConfig(
  config: RoomClientConfig,
  hasLocalAgent: boolean
): Promise<{ savedToEnv: boolean }> {
  const normalized: RoomClientConfig = {
    serverUrl: normalizeServerUrl(config.serverUrl),
    roomId: normalizeRoomId(config.roomId),
    canonBridgeUrl: normalizeServerUrl(config.canonBridgeUrl || 'http://127.0.0.1:5513'),
    deviceName: config.deviceName.trim() || `BOOTH-PC-${config.roomId === 'room_2' ? '02' : '01'}`,
  };

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota issues
  }

  let savedToEnv = false;
  if (hasLocalAgent) {
    try {
      const res = await fetch('/local/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          server_url: normalized.serverUrl,
          room_id: normalized.roomId,
          canon_bridge_url: normalized.canonBridgeUrl,
          device_name: normalized.deviceName,
        }),
      });
      savedToEnv = res.ok;
    } catch {
      savedToEnv = false;
    }
  }

  return { savedToEnv };
}
