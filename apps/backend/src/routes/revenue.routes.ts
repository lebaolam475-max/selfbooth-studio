import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { expireStaleQrOrders } from '../services/payment.service.js';
import { getShiftDetail, getShiftReports } from '../services/shift.service.js';
import {
  getVnDateString,
  isValidDateKey,
  toVnDateKey,
  toVnTimeString,
  VN_TIMEZONE,
} from '../services/time.service.js';

interface PaidOrderRow {
  id: string;
  order_code: string;
  pin_code: string | null;
  customer_name: string;
  customer_phone: string;
  package_id: string;
  package_name_snapshot: string;
  people_count: number;
  extra_people_fee: number;
  extra_prints_count: number;
  extra_prints_fee: number;
  subtotal: number;
  voucher_code: string | null;
  discount_amount: number;
  total_amount: number;
  final_amount: number;
  payment_method: string;
  payment_status: string;
  transfer_code: string | null;
  paid_at: string;
  approved_by: string | null;
  payment_reference: string | null;
  status: string;
}

function queryPaidOrdersInRange(db: DatabaseSync, from: string, to: string): PaidOrderRow[] {
  const rows = db
    .prepare(
      `SELECT id, order_code, pin_code, customer_name, customer_phone,
              package_id, package_name_snapshot, people_count,
              extra_people_fee, extra_prints_count, extra_prints_fee,
              subtotal, voucher_code, discount_amount, total_amount, final_amount,
              payment_method, payment_status, transfer_code, paid_at,
              approved_by, payment_reference, status
       FROM orders
       WHERE payment_status = 'PAID' AND paid_at IS NOT NULL AND deleted_at IS NULL
       ORDER BY paid_at DESC`
    )
    .all() as unknown as PaidOrderRow[];

  return rows.filter((r) => {
    const vnDate = toVnDateKey(r.paid_at);
    return vnDate !== null && vnDate >= from && vnDate <= to;
  });
}

function csvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function createRevenueRouter(db: DatabaseSync): Router {
  const router = Router();

  /**
   * GET /api/revenue/summary?from=YYYY-MM-DD&to=YYYY-MM-DD
   * Strictly counts ONLY payment_status = 'PAID' orders grouped by paid_at in Asia/Ho_Chi_Minh,
   * using final_amount (actual collected amount including extras minus voucher discount).
   */
  router.get('/summary', (req, res) => {
    expireStaleQrOrders(db);

    const todayVn = getVnDateString();
    const rawFrom = String(req.query.from ?? '').trim();
    const rawTo = String(req.query.to ?? '').trim();

    let from = isValidDateKey(rawFrom) ? rawFrom : todayVn;
    let to = isValidDateKey(rawTo) ? rawTo : todayVn;
    if (from > to) {
      [from, to] = [to, from];
    }

    const paidOrders = queryPaidOrdersInRange(db, from, to);

    let totalRevenue = 0;
    let cashRevenue = 0;
    let cashOrdersCount = 0;
    let vietqrRevenue = 0;
    let vietqrOrdersCount = 0;
    let totalVoucherDiscount = 0;
    let voucherOrdersCount = 0;

    const dailyMap = new Map<
      string,
      {
        date: string;
        order_count: number;
        cash_revenue: number;
        vietqr_revenue: number;
        voucher_discount: number;
        total_revenue: number;
      }
    >();

    const packageMap = new Map<
      string,
      {
        package_id: string;
        package_name: string;
        order_count: number;
        cash_revenue: number;
        vietqr_revenue: number;
        total_revenue: number;
      }
    >();

    for (const o of paidOrders) {
      const dateKey = toVnDateKey(o.paid_at)!;
      const amt = Number(o.final_amount ?? o.total_amount ?? 0);
      const disc = Number(o.discount_amount ?? 0);
      const isQr = String(o.payment_method).toUpperCase() === 'VIETQR';

      totalRevenue += amt;
      if (isQr) {
        vietqrRevenue += amt;
        vietqrOrdersCount += 1;
      } else {
        cashRevenue += amt;
        cashOrdersCount += 1;
      }
      if (disc > 0) {
        totalVoucherDiscount += disc;
        voucherOrdersCount += 1;
      }

      const dEntry = dailyMap.get(dateKey) ?? {
        date: dateKey,
        order_count: 0,
        cash_revenue: 0,
        vietqr_revenue: 0,
        voucher_discount: 0,
        total_revenue: 0,
      };
      dEntry.order_count += 1;
      dEntry.total_revenue += amt;
      dEntry.voucher_discount += disc;
      if (isQr) dEntry.vietqr_revenue += amt;
      else dEntry.cash_revenue += amt;
      dailyMap.set(dateKey, dEntry);

      const pkgKey = o.package_id || o.package_name_snapshot;
      const pEntry = packageMap.get(pkgKey) ?? {
        package_id: o.package_id,
        package_name: o.package_name_snapshot,
        order_count: 0,
        cash_revenue: 0,
        vietqr_revenue: 0,
        total_revenue: 0,
      };
      pEntry.order_count += 1;
      pEntry.total_revenue += amt;
      if (isQr) pEntry.vietqr_revenue += amt;
      else pEntry.cash_revenue += amt;
      packageMap.set(pkgKey, pEntry);
    }

    const daily = Array.from(dailyMap.values()).sort((a, b) => b.date.localeCompare(a.date));
    const by_package = Array.from(packageMap.values()).sort(
      (a, b) => b.total_revenue - a.total_revenue || b.order_count - a.order_count
    );

    const paidOrdersCount = paidOrders.length;
    res.json({
      range: { from, to, timezone: VN_TIMEZONE },
      overview: {
        total_revenue: totalRevenue,
        paid_orders_count: paidOrdersCount,
        cash_revenue: cashRevenue,
        cash_orders_count: cashOrdersCount,
        vietqr_revenue: vietqrRevenue,
        vietqr_orders_count: vietqrOrdersCount,
        total_voucher_discount: totalVoucherDiscount,
        voucher_orders_count: voucherOrdersCount,
        average_order_value: paidOrdersCount > 0 ? Math.round(totalRevenue / paidOrdersCount) : 0,
      },
      daily,
      by_package,
    });
  });

  /**
   * GET /api/revenue/day/:date (YYYY-MM-DD in Asia/Ho_Chi_Minh)
   * Returns list of PAID orders collected on that exact Vietnam date.
   */
  router.get('/day/:date', (req, res) => {
    expireStaleQrOrders(db);
    const date = String(req.params.date ?? '').trim();
    if (!isValidDateKey(date)) {
      res.status(400).json({ error: 'Định dạng ngày không hợp lệ (cần YYYY-MM-DD).' });
      return;
    }

    const orders = queryPaidOrdersInRange(db, date, date).map((o) => ({
      ...o,
      final_amount: Number(o.final_amount ?? o.total_amount ?? 0),
      total_amount: Number(o.final_amount ?? o.total_amount ?? 0),
      paid_time_vn: toVnTimeString(o.paid_at),
    }));

    const totalRevenue = orders.reduce((s, o) => s + o.final_amount, 0);
    const cashRevenue = orders
      .filter((o) => String(o.payment_method).toUpperCase() !== 'VIETQR')
      .reduce((s, o) => s + o.final_amount, 0);
    const vietqrRevenue = orders
      .filter((o) => String(o.payment_method).toUpperCase() === 'VIETQR')
      .reduce((s, o) => s + o.final_amount, 0);

    res.json({
      date,
      timezone: VN_TIMEZONE,
      summary: {
        order_count: orders.length,
        total_revenue: totalRevenue,
        cash_revenue: cashRevenue,
        vietqr_revenue: vietqrRevenue,
      },
      orders,
    });
  });

  /**
   * GET /api/revenue/export-csv?from=YYYY-MM-DD&to=YYYY-MM-DD
   * UTF-8 with BOM (\uFEFF) so Vietnamese Excel opens without broken fonts.
   */
  router.get('/export-csv', (req, res) => {
    expireStaleQrOrders(db);

    const todayVn = getVnDateString();
    const rawFrom = String(req.query.from ?? '').trim();
    const rawTo = String(req.query.to ?? '').trim();
    let from = isValidDateKey(rawFrom) ? rawFrom : todayVn;
    let to = isValidDateKey(rawTo) ? rawTo : todayVn;
    if (from > to) {
      [from, to] = [to, from];
    }

    const orders = queryPaidOrdersInRange(db, from, to);

    const header = [
      'Ngày thu tiền',
      'Giờ thu tiền',
      'Mã đơn',
      'Khách hàng',
      'Số điện thoại',
      'Gói chụp',
      'Số người',
      'Phụ thu người (VND)',
      'In thêm (tờ)',
      'Phụ thu in thêm (VND)',
      'Mã Voucher',
      'Giảm giá Voucher (VND)',
      'Thực thu (VND)',
      'Phương thức',
      'Nội dung CK / Mã đối soát',
      'Người duyệt',
    ];

    const lines: string[] = [header.map(csvCell).join(',')];

    let totalFinal = 0;
    let totalDiscount = 0;

    for (const o of orders) {
      const amt = Number(o.final_amount ?? o.total_amount ?? 0);
      const disc = Number(o.discount_amount ?? 0);
      totalFinal += amt;
      totalDiscount += disc;

      const methodLabel =
        String(o.payment_method).toUpperCase() === 'VIETQR' ? 'Chuyển khoản VietQR' : 'Tiền mặt';
      const ref = [o.transfer_code, o.payment_reference].filter(Boolean).join(' / ');

      lines.push(
        [
          toVnDateKey(o.paid_at) ?? '',
          toVnTimeString(o.paid_at),
          o.order_code,
          o.customer_name,
          o.customer_phone,
          o.package_name_snapshot,
          o.people_count,
          o.extra_people_fee,
          o.extra_prints_count,
          o.extra_prints_fee,
          o.voucher_code ?? '',
          disc,
          amt,
          methodLabel,
          ref,
          o.approved_by ?? '',
        ]
          .map(csvCell)
          .join(',')
      );
    }

    // Summary row
    lines.push(
      [
        'TỔNG CỘNG',
        `${orders.length} đơn`,
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        totalDiscount,
        totalFinal,
        '',
        '',
        '',
      ]
        .map(csvCell)
        .join(',')
    );

    const bom = '\uFEFF';
    const csvContent = bom + lines.join('\r\n') + '\r\n';
    const filename = `doanh-thu-selfbooth-${from}-den-${to}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvContent);
  });

  /**
   * GET /api/revenue/shifts?from=YYYY-MM-DD&to=YYYY-MM-DD&staff_id=...
   * Owner-only Shift Revenue & Cash Reconciliation Report.
   */
  router.get('/shifts', (req, res) => {
    expireStaleQrOrders(db);
    const todayVn = getVnDateString();
    const rawFrom = String(req.query.from ?? '').trim();
    const rawTo = String(req.query.to ?? '').trim();
    const staffId = String(req.query.staff_id ?? '').trim() || undefined;

    let from = isValidDateKey(rawFrom) ? rawFrom : todayVn;
    let to = isValidDateKey(rawTo) ? rawTo : todayVn;
    if (from > to) {
      [from, to] = [to, from];
    }

    const report = getShiftReports(db, { from, to, staffId });
    res.json(report);
  });

  /**
   * GET /api/revenue/shifts/export-csv?from=YYYY-MM-DD&to=YYYY-MM-DD&staff_id=...
   * UTF-8 BOM CSV summary of shifts in range.
   */
  router.get('/shifts/export-csv', (req, res) => {
    expireStaleQrOrders(db);
    const todayVn = getVnDateString();
    const rawFrom = String(req.query.from ?? '').trim();
    const rawTo = String(req.query.to ?? '').trim();
    const staffId = String(req.query.staff_id ?? '').trim() || undefined;

    let from = isValidDateKey(rawFrom) ? rawFrom : todayVn;
    let to = isValidDateKey(rawTo) ? rawTo : todayVn;
    if (from > to) {
      [from, to] = [to, from];
    }

    const report = getShiftReports(db, { from, to, staffId });
    const header = [
      'Ngày mở ca',
      'Tên ca',
      'Nhân viên',
      'Giờ mở ca',
      'Giờ chốt ca',
      'Trạng thái',
      'Số đơn đã thu',
      'Tiền mặt thu đơn (VND)',
      'Tiền mặt dự kiến két (VND)',
      'VietQR (VND)',
      'Tổng doanh thu ca (VND)',
      'Tiền két thực tế (VND)',
      'Chênh lệch két (VND)',
      'Ghi chú bàn giao',
    ];

    const lines: string[] = [header.map(csvCell).join(',')];
    for (const s of report.shifts) {
      lines.push(
        [
          toVnDateKey(s.started_at) ?? '',
          s.shift_label,
          s.staff_name,
          toVnTimeString(s.started_at).slice(0, 5),
          s.ended_at ? toVnTimeString(s.ended_at).slice(0, 5) : 'Đang trực',
          s.status === 'OPEN' ? 'Đang trực' : 'Đã chốt ca',
          s.total_orders,
          s.cash_orders_revenue,
          s.expected_cash,
          s.expected_vietqr,
          s.total_revenue,
          s.actual_cash_counted ?? '',
          s.cash_diff ?? '',
          s.handoff_note,
        ]
          .map(csvCell)
          .join(',')
      );
    }

    const csvContent = '\uFEFF' + lines.join('\r\n') + '\r\n';
    const filename = `bao-cao-ca-selfbooth-${from}-den-${to}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvContent);
  });

  /**
   * GET /api/revenue/shifts/:id
   * Detailed orders inside a specific shift.
   */
  router.get('/shifts/:id', (req, res) => {
    expireStaleQrOrders(db);
    const detail = getShiftDetail(db, req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Không tìm thấy ca làm việc.' });
      return;
    }
    res.json(detail);
  });

  /**
   * GET /api/revenue/shifts/:id/export-csv
   * UTF-8 BOM CSV for a single shift (summary + itemized orders).
   */
  router.get('/shifts/:id/export-csv', (req, res) => {
    expireStaleQrOrders(db);
    const detail = getShiftDetail(db, req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Không tìm thấy ca làm việc.' });
      return;
    }

    const { shift, orders } = detail;
    const dateKey = toVnDateKey(shift.started_at) ?? 'shift';
    const lines: string[] = [];

    lines.push(['BÁO CÁO CHI TIẾT CA LÀM VIỆC', shift.shift_label, shift.staff_name].map(csvCell).join(','));
    lines.push(['Ngày', dateKey, 'Khung giờ', `${toVnTimeString(shift.started_at).slice(0, 5)} - ${shift.ended_at ? toVnTimeString(shift.ended_at).slice(0, 5) : 'Đang trực'}`].map(csvCell).join(','));
    lines.push(['Tiền mặt thu đơn', shift.cash_orders_revenue, 'Tiền mặt dự kiến két', shift.expected_cash].map(csvCell).join(','));
    lines.push(['VietQR', shift.expected_vietqr, 'Tổng doanh thu ca', shift.total_revenue, 'Số đơn đã thu', shift.total_orders].map(csvCell).join(','));
    lines.push(['Tiền két thực tế', shift.actual_cash_counted ?? '', 'Chênh lệch két', shift.cash_diff ?? '', 'Ghi chú bàn giao', shift.handoff_note].map(csvCell).join(','));
    lines.push('');

    const header = [
      'Giờ thu',
      'Mã đơn',
      'Mã PIN',
      'Khách hàng',
      'SĐT',
      'Gói chụp',
      'Số người',
      'Giảm Voucher (VND)',
      'Thực thu (VND)',
      'Phương thức',
      'Nội dung CK / Đối soát',
      'Người duyệt',
    ];
    lines.push(header.map(csvCell).join(','));

    for (const o of orders) {
      const methodLabel =
        String(o.payment_method).toUpperCase() === 'VIETQR' ? 'Chuyển khoản VietQR' : 'Tiền mặt';
      const ref = [o.transfer_code, o.payment_reference].filter(Boolean).join(' / ');
      lines.push(
        [
          o.paid_time_vn ?? toVnTimeString(o.paid_at),
          o.order_code,
          o.pin_code ?? '',
          o.customer_name,
          o.customer_phone,
          o.package_name_snapshot,
          o.people_count,
          o.discount_amount,
          o.final_amount ?? o.total_amount,
          methodLabel,
          ref,
          o.approved_by ?? '',
        ]
          .map(csvCell)
          .join(',')
      );
    }

    const csvContent = '\uFEFF' + lines.join('\r\n') + '\r\n';
    const filename = `ca-${dateKey}-${shift.id}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvContent);
  });

  return router;
}
