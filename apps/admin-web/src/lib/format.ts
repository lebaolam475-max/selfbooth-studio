const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatVnd(amount: number): string {
  return `${Math.round(amount || 0).toLocaleString('vi-VN')} đ`;
}

export function formatPin(pin: string | null | undefined): string {
  if (!pin) return '--- ---';
  const clean = pin.replace(/\D/g, '').slice(0, 6);
  if (clean.length === 6) {
    return `${clean.slice(0, 3)} ${clean.slice(3)}`;
  }
  return pin;
}

export function maskPhone(phone: string): string {
  const clean = phone.replace(/\s+/g, '');
  if (clean.length >= 9) {
    return `${clean.slice(0, 4)} ••• ${clean.slice(-3)}`;
  }
  return phone;
}

export function formatCountdown(endsAt: string | null | undefined, nowMs: number): {
  label: string;
  remainingSec: number;
  progressPct: number;
} {
  if (!endsAt) return { label: '--:--', remainingSec: 0, progressPct: 0 };
  const diffSec = Math.max(0, Math.floor((Date.parse(endsAt) - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    label: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    remainingSec: diffSec,
    progressPct: 0,
  };
}

export function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16) || '--:--';
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  return `${pad2(vn.getUTCHours())}:${pad2(vn.getUTCMinutes())}`;
}

export function getVnTodayDateStr(nowMs: number = Date.now()): string {
  const vn = new Date(nowMs + VN_OFFSET_MS);
  return `${vn.getUTCFullYear()}-${pad2(vn.getUTCMonth() + 1)}-${pad2(vn.getUTCDate())}`;
}

export function shiftVnDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays);
  const dt = new Date(utc);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function getVnMonthStartStr(nowMs: number = Date.now()): string {
  const today = getVnTodayDateStr(nowMs);
  return `${today.slice(0, 7)}-01`;
}

export function formatVnDateLabel(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}
