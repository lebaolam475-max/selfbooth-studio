import type { DatabaseSync } from 'node:sqlite';
import type { ShiftReportItem } from '@selfbooth/shared';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { toVnDateKey, toVnTimeString } from './time.service.js';

export interface TelegramConfig {
  bot_token: string;
  chat_id: string;
  configured: boolean;
}

export function getTelegramConfig(db: DatabaseSync): TelegramConfig {
  const row = db
    .prepare(`SELECT telegram_bot_token, telegram_chat_id FROM studios WHERE id = ?`)
    .get(DEFAULT_STUDIO_ID) as
    | { telegram_bot_token?: string | null; telegram_chat_id?: string | null }
    | undefined;

  const bot_token = String(row?.telegram_bot_token ?? '').trim();
  const chat_id = String(row?.telegram_chat_id ?? '').trim();
  return {
    bot_token,
    chat_id,
    configured: Boolean(bot_token && chat_id),
  };
}

function formatVndPlain(amount: number): string {
  const rounded = Math.round(Number(amount) || 0);
  return `${new Intl.NumberFormat('vi-VN').format(rounded)} đ`;
}

function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  const token = botToken.trim();
  const chat = chatId.trim();
  if (!token || !chat) {
    return { ok: false, error: 'Chưa cấu hình Telegram Bot Token hoặc Chat ID.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chat,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data.description || `Telegram API trả về lỗi HTTP ${res.status}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không kết nối được máy chủ Telegram.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function formatShiftCloseTelegramMessage(
  studioName: string,
  shift: ShiftReportItem
): string {
  const dateStr = toVnDateKey(shift.started_at) || '';
  const startHm = toVnTimeString(shift.started_at).slice(0, 5) || '--:--';
  const endHm = shift.ended_at ? toVnTimeString(shift.ended_at).slice(0, 5) : '--:--';
  const diff = Number(shift.cash_diff ?? 0);
  const diffText =
    diff === 0
      ? '✅ Khớp 100% (0 đ)'
      : diff > 0
        ? `🟡 Thừa +${formatVndPlain(diff)}`
        : `🔴 Thiếu -${formatVndPlain(Math.abs(diff))}`;

  const lines = [
    `📊 <b>BÁO CÁO CHỐT CA — ${escapeTelegramHtml(studioName)}</b>`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `👤 <b>Nhân viên:</b> ${escapeTelegramHtml(shift.staff_name)}`,
    `🕒 <b>Ca làm việc:</b> ${escapeTelegramHtml(shift.shift_label)} (${dateStr} · ${startHm} → ${endHm})`,
    `🧾 <b>Số đơn đã thu:</b> ${shift.total_orders} đơn (TM: ${shift.cash_orders_count} · QR: ${shift.vietqr_orders_count})`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `💵 <b>Tiền mặt thu đơn:</b> ${formatVndPlain(shift.cash_orders_revenue)}`,
    `💼 <b>Tiền mặt dự kiến trong két:</b> ${formatVndPlain(shift.expected_cash)}`,
    `📱 <b>Chuyển khoản VietQR:</b> ${formatVndPlain(shift.expected_vietqr)}`,
    `💰 <b>TỔNG DOANH THU CA:</b> <b>${formatVndPlain(shift.total_revenue)}</b>`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `🧮 <b>Tiền két thực tế đếm được:</b> ${formatVndPlain(shift.actual_cash_counted ?? 0)}`,
    `⚖️ <b>Đối soát két:</b> <b>${diffText}</b>`,
  ];

  if (shift.handoff_note && shift.handoff_note.trim()) {
    lines.push(`📝 <b>Ghi chú bàn giao:</b> ${escapeTelegramHtml(shift.handoff_note.trim())}`);
  }

  return lines.join('\n');
}

export async function sendShiftCloseTelegramReport(
  db: DatabaseSync,
  shift: ShiftReportItem
): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  if (process.env.NODE_ENV === 'test') {
    return { ok: true, skipped: true };
  }
  const cfg = getTelegramConfig(db);
  if (!cfg.configured) {
    return { ok: true, skipped: true };
  }
  const studio = db
    .prepare(`SELECT name, brand_short FROM studios WHERE id = ?`)
    .get(DEFAULT_STUDIO_ID) as { name?: string; brand_short?: string } | undefined;
  const title = studio?.brand_short || studio?.name || 'SELFBOOTH STUDIO';
  const msg = formatShiftCloseTelegramMessage(title, shift);
  return sendTelegramMessage(cfg.bot_token, cfg.chat_id, msg);
}
