import os from 'node:os';
import type { ServerNetworkInfo } from '@selfbooth/shared';

const VIRTUAL_ADAPTER_REGEX =
  /vethernet|wsl|hyper-v|docker|virtualbox|vbox|vmware|loopback|teredo|isatap|hamachi|radmin/i;

function isPrivateLanIpv4(ip: string): boolean {
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('10.')) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) {
    return true;
  }
  return false;
}

function adapterPriority(ifaceName: string, ip: string): number {
  let score = 0;
  if (ip.startsWith('192.168.')) score += 100;
  else if (ip.startsWith('10.')) score += 80;
  else if (isPrivateLanIpv4(ip)) score += 60;
  else score += 20;

  if (/wi-?fi|wlan|ethernet|lan/i.test(ifaceName)) score += 30;
  if (VIRTUAL_ADAPTER_REGEX.test(ifaceName)) score -= 120;
  if (/tailscale|zerotier|wireguard/i.test(ifaceName)) score -= 40;
  return score;
}

export function getLanIpv4Addresses(): string[] {
  const ifaces = os.networkInterfaces();
  const candidates: Array<{ ip: string; score: number }> = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (String(entry.family) !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue; // Ignore APIPA link-local
      candidates.push({
        ip: entry.address,
        score: adapterPriority(name, entry.address),
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return [...new Set(candidates.map((c) => c.ip))];
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function getServerPort(): number {
  const parsed = Number(process.env.PORT ?? 4000);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 4000;
}

export function getServerHost(): string {
  const raw = (process.env.HOST ?? '0.0.0.0').trim();
  // Never accidentally lock server to localhost/127.0.0.1 unless explicitly forced via FORCE_LOOPBACK=true
  if ((raw === '127.0.0.1' || raw === 'localhost') && process.env.FORCE_LOOPBACK !== 'true') {
    return '0.0.0.0';
  }
  return raw || '0.0.0.0';
}

export function resolvePublicBaseUrl(port = getServerPort()): {
  url: string;
  source: 'env' | 'lan_auto' | 'localhost_fallback';
  lanIp: string | null;
  lanIps: string[];
} {
  const lanIps = getLanIpv4Addresses();
  const lanIp = lanIps[0] ?? null;

  const envUrl = process.env.PUBLIC_BASE_URL?.trim();
  if (envUrl) {
    return {
      url: normalizeBaseUrl(envUrl),
      source: 'env',
      lanIp,
      lanIps,
    };
  }

  if (lanIp) {
    return {
      url: `http://${lanIp}:${port}`,
      source: 'lan_auto',
      lanIp,
      lanIps,
    };
  }

  return {
    url: `http://127.0.0.1:${port}`,
    source: 'localhost_fallback',
    lanIp: null,
    lanIps: [],
  };
}

export function getNetworkInfo(port = getServerPort()): ServerNetworkInfo {
  const host = getServerHost();
  const resolved = resolvePublicBaseUrl(port);
  const serverLanUrl = resolved.lanIp ? `http://${resolved.lanIp}:${port}` : `http://127.0.0.1:${port}`;
  const publicBaseUrl = resolved.url;

  return {
    mode: 'server',
    host,
    port,
    lan_ip: resolved.lanIp,
    lan_ips: resolved.lanIps,
    server_lan_url: serverLanUrl,
    public_base_url: publicBaseUrl,
    public_base_url_source: resolved.source,
    admin_url: `${serverLanUrl}/admin`,
    staff_url: `${serverLanUrl}/staff`,
    customer_base_url: `${publicBaseUrl}/m`,
    room_1_url: `${serverLanUrl}/booth/?room=room_1`,
    room_2_url: `${serverLanUrl}/booth/?room=room_2`,
  };
}

const TUNNEL_HOST_PATTERNS = [
  /\.trycloudflare\.com$/i,
  /\.cfargotunnel\.com$/i,
  /\.ngrok\.io$/i,
  /\.ngrok-free\.app$/i,
  /\.ngrok-free\.dev$/i,
  /\.ngrok\.app$/i,
  /\.loca\.lt$/i,
  /\.serveo\.net$/i,
  /\.zrok\.io$/i,
  /\.ts\.net$/i,
  /\.local$/i,
];

/**
 * Validates whether a CORS Origin is allowed:
 * - No origin (non-browser / native / curl / same-origin)
 * - Wildcard `*` when CORS_ALLOWED_ORIGINS is unset or includes `*`
 * - Localhost & any private LAN IPv4 (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
 * - Known Tunnel domains (Cloudflare Tunnel, ngrok, localtunnel, Tailscale, etc.)
 * - The configured PUBLIC_BASE_URL origin
 * - Any explicitly whitelisted origins in CORS_ALLOWED_ORIGINS (comma-separated)
 */
export function isAllowedCorsOrigin(origin?: string): boolean {
  if (!origin) return true;

  const rawConfigured = (process.env.CORS_ALLOWED_ORIGINS ?? '*').trim();
  const configuredList = rawConfigured
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (configuredList.includes('*')) {
    return true;
  }

  const cleanOrigin = normalizeBaseUrl(origin);
  if (configuredList.some((allowed) => normalizeBaseUrl(allowed).toLowerCase() === cleanOrigin.toLowerCase())) {
    return true;
  }

  const publicUrl = process.env.PUBLIC_BASE_URL?.trim();
  if (publicUrl) {
    try {
      if (new URL(publicUrl).origin.toLowerCase() === cleanOrigin.toLowerCase()) {
        return true;
      }
    } catch {
      // ignore malformed env
    }
  }

  try {
    const { hostname } = new URL(cleanOrigin);
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      isPrivateLanIpv4(hostname)
    ) {
      return true;
    }
    if (TUNNEL_HOST_PATTERNS.some((re) => re.test(hostname))) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}
