import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  approveOrderPayment,
  decorateOrderRow,
  expireStaleQrOrders,
  getTodayRevenueStats,
} from '../services/payment.service.js';
import { generateId } from '../services/pin.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { getEnrichedRooms } from './rooms.routes.js';

function safeSecretEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractRequestSecret(headers: Record<string, string | string[] | undefined>): string {
  const direct = headers['x-webhook-secret'];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  const auth = headers['authorization'];
  if (typeof auth === 'string' && auth.trim()) {
    const trimmed = auth.trim();
    const bearer = trimmed.match(/^(?:Bearer|Apikey|ApiKey|Token)\s+(.+)$/i);
    return (bearer ? bearer[1] : trimmed).trim();
  }
  return '';
}

function extractTransferCode(body: Record<string, unknown>): string {
  const direct = typeof body.transfer_code === 'string' ? body.transfer_code.trim() : '';
  if (direct) return direct.toUpperCase();

  const text = String(body.content ?? body.description ?? body.memo ?? '').toUpperCase();
  const match = text.match(/\bSB[A-Z0-9]{3,16}\b/);
  return match ? match[0] : '';
}

export function createPaymentsRouter(db: DatabaseSync): Router {
  const router = Router();

  /**
   * Ready-to-connect Bank Transfer Webhook (SePay / Casso / PayOS compatible).
   * - Authenticated via PAYMENT_WEBHOOK_SECRET in .env
   * - Checks transfer_code, amount >= final_amount
   * - Strictly idempotent on provider_tx_id
   * - Atomically approves PENDING_PAYMENT -> PAID & generates 6-digit UNUSED PIN
   */
  router.post('/webhook', (req, res) => {
    const expectedSecret = (process.env.PAYMENT_WEBHOOK_SECRET ?? '').trim();
    if (!expectedSecret) {
      res.status(503).json({
        error: 'Cổng Webhook chưa được bật (thiếu PAYMENT_WEBHOOK_SECRET trong .env).',
      });
      return;
    }

    const providedSecret = extractRequestSecret(
      req.headers as Record<string, string | string[] | undefined>
    );
    if (!providedSecret || !safeSecretEqual(providedSecret, expectedSecret)) {
      res.status(401).json({ error: 'Xác thực Webhook thất bại (sai PAYMENT_WEBHOOK_SECRET).' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const rawProviderTxId =
      body.provider_tx_id ?? body.transaction_id ?? body.referenceCode ?? body.id;
    const providerTxId =
      rawProviderTxId !== undefined && rawProviderTxId !== null
        ? String(rawProviderTxId).trim()
        : '';

    const rawAmount = body.amount ?? body.transferAmount ?? body.value;
    const amount = Number(rawAmount);
    const transferCode = extractTransferCode(body);

    if (!providerTxId) {
      res.status(400).json({ error: 'Thiếu provider_tx_id để đảm bảo idempotency.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Số tiền giao dịch (amount) không hợp lệ.' });
      return;
    }
    if (!transferCode) {
      res.status(400).json({ error: 'Không tìm thấy transfer_code trong nội dung webhook.' });
      return;
    }

    expireStaleQrOrders(db);

    // 1. Strict Idempotency Check
    const existingEvent = db
      .prepare('SELECT * FROM payment_webhook_events WHERE provider_tx_id = ?')
      .get(providerTxId) as { order_id?: string | null; status: string } | undefined;

    if (existingEvent) {
      const existingOrder = existingEvent.order_id
        ? decorateOrderRow(
            db.prepare('SELECT * FROM orders WHERE id = ?').get(existingEvent.order_id) as
              | Record<string, unknown>
              | undefined
          )
        : null;
      res.status(200).json({
        ok: true,
        idempotent: true,
        event_status: existingEvent.status,
        order: existingOrder,
      });
      return;
    }

    // 2. Match order by transfer_code
    const matched = db
      .prepare('SELECT * FROM orders WHERE UPPER(transfer_code) = ? LIMIT 1')
      .get(transferCode) as Record<string, unknown> | undefined;

    const recordEvent = (orderId: string | null, status: string) => {
      db.prepare(
        `INSERT OR IGNORE INTO payment_webhook_events (
          id, provider_tx_id, transfer_code, order_id, amount, payload_json, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        generateId('whk'),
        providerTxId,
        transferCode,
        orderId,
        Math.round(amount),
        JSON.stringify(body),
        status
      );
    };

    if (!matched) {
      recordEvent(null, 'unmatched');
      res.status(404).json({
        error: `Không tìm thấy đơn hàng khớp transfer_code "${transferCode}".`,
      });
      return;
    }

    const orderId = String(matched.id);
    const finalAmount = Number(matched.final_amount ?? matched.total_amount ?? 0);

    if (matched.payment_status === 'PAID') {
      recordEvent(orderId, 'already_paid');
      res.status(200).json({
        ok: true,
        idempotent: true,
        event_status: 'already_paid',
        order: decorateOrderRow(matched),
      });
      return;
    }

    if (matched.payment_status !== 'PENDING_PAYMENT') {
      recordEvent(orderId, `rejected_${String(matched.payment_status).toLowerCase()}`);
      res.status(409).json({
        error: `Đơn ${matched.order_code} đang ở trạng thái ${matched.payment_status}, không thể duyệt.`,
      });
      return;
    }

    if (amount < finalAmount) {
      recordEvent(orderId, 'insufficient_amount');
      res.status(422).json({
        error: `Số tiền chuyển (${amount}) nhỏ hơn số tiền cần thanh toán (${finalAmount}).`,
        required_amount: finalAmount,
        received_amount: amount,
      });
      return;
    }

    const result = approveOrderPayment(db, orderId, {
      approvedBy: 'WEBHOOK_AUTO',
      paymentReference: providerTxId,
      providerTxId,
      paymentMethod: 'VIETQR',
    });

    if (!result.ok) {
      recordEvent(orderId, `failed_${result.statusCode}`);
      res.status(result.statusCode).json({ error: result.error });
      return;
    }

    recordEvent(orderId, 'approved');

    const stats = getTodayRevenueStats(db);
    realtimeHub.emitAdmin('order:updated', result.order);
    realtimeHub.emitAdmin('revenue:updated', stats);
    realtimeHub.emitStaff('staff:updated', { reason: 'webhook_approved', order_id: orderId });
    realtimeHub.emitOrder(orderId, 'order:updated', { order: result.order });
    realtimeHub.emitQueue('rooms:updated', getEnrichedRooms(db));

    res.status(200).json({
      ok: true,
      approved: true,
      order: result.order,
      stats,
    });
  });

  return router;
}
