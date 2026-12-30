export const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

/**
 * Returns current date string YYYY-MM-DD in Vietnam timezone (Asia/Ho_Chi_Minh, UTC+7).
 */
export function getVnDateString(date: Date = new Date()): string {
  const vn = new Date(date.getTime() + VN_OFFSET_MS);
  return `${vn.getUTCFullYear()}-${pad2(vn.getUTCMonth() + 1)}-${pad2(vn.getUTCDate())}`;
}

/**
 * Returns ISO-8601 timestamp with explicit +07:00 offset (Asia/Ho_Chi_Minh).
 * Example: "2026-12-29T22:55:12.345+07:00"
 */
export function nowVnIso(date: Date = new Date()): string {
  const vn = new Date(date.getTime() + VN_OFFSET_MS);
  const y = vn.getUTCFullYear();
  const m = pad2(vn.getUTCMonth() + 1);
  const d = pad2(vn.getUTCDate());
  const hh = pad2(vn.getUTCHours());
  const mm = pad2(vn.getUTCMinutes());
  const ss = pad2(vn.getUTCSeconds());
  const ms = pad3(vn.getUTCMilliseconds());
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}.${ms}+07:00`;
}

/**
 * Extracts YYYY-MM-DD date in Vietnam timezone (Asia/Ho_Chi_Minh) from any stored timestamp
 * (ISO with Z, ISO with +07:00, or legacy SQLite "YYYY-MM-DD HH:MM:SS").
 */
export function toVnDateKey(timestamp: string | null | undefined): string | null {
  if (!timestamp) return null;
  const raw = String(timestamp).trim();
  if (!raw) return null;

  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }

  // ISO with explicit timezone (Z or +/-HH:MM)
  if (/(Z|[+-]\d{2}:\d{2})$/i.test(raw)) {
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) {
      return getVnDateString(new Date(ms));
    }
  }

  // Legacy SQLite localtime "YYYY-MM-DD HH:MM:SS"
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/**
 * Extracts HH:mm:ss time in Vietnam timezone (Asia/Ho_Chi_Minh) from any stored timestamp.
 */
export function toVnTimeString(timestamp: string | null | undefined): string {
  if (!timestamp) return '';
  const raw = String(timestamp).trim();
  if (!raw) return '';

  if (/(Z|[+-]\d{2}:\d{2})$/i.test(raw)) {
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) {
      const vn = new Date(ms + VN_OFFSET_MS);
      return `${pad2(vn.getUTCHours())}:${pad2(vn.getUTCMinutes())}:${pad2(vn.getUTCSeconds())}`;
    }
  }

  const m = raw.match(/\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2}(?::\d{2})?)/);
  return m ? m[1] : '';
}

export function isValidDateKey(val: string | undefined | null): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}
