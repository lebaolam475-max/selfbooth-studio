import type { DatabaseSync } from 'node:sqlite';
import type {
  OpenShiftHint,
  Order,
  ShiftDetailResponse,
  ShiftReportItem,
  ShiftReportListResponse,
  StaffShiftSummary,
} from '@selfbooth/shared';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { decorateOrderRow } from './payment.service.js';
import { generateId } from './pin.service.js';
import {
  getVnDateString,
  nowVnIso,
  toVnDateKey,
  toVnTimeString,
  VN_TIMEZONE,
} from './time.service.js';

export interface ShiftRow {
  id: string;
  studio_id: string;
  staff_id: string | null;
  staff_name_snapshot: string;
  shift_label: string;
  started_at: string;
  ended_at: string | null;
  opening_cash: number;
  expected_cash: number;
  expected_vietqr: number;
  total_orders: number;
  actual_cash_counted: number | null;
  cash_diff: number | null;
  handoff_note: string | null;
  status: 'OPEN' | 'CLOSED';
  created_at: string;
  updated_at: string;
}

export function suggestShiftLabel(date: Date = new Date()): string {
  const vnTime = toVnTimeString(nowVnIso(date));
  const hour = Number(vnTime.slice(0, 2)) || 0;
  if (hour < 12) return 'Ca sáng';
  if (hour < 18) return 'Ca chiều';
  return 'Ca tối';
}

export function getOpenShiftRow(db: DatabaseSync): ShiftRow | undefined {
  return db
    .prepare(
      `SELECT * FROM shifts WHERE studio_id = ? AND status = 'OPEN' ORDER BY started_at DESC LIMIT 1`
    )
    .get(DEFAULT_STUDIO_ID) as ShiftRow | undefined;
}

export function getOpenShiftHint(db: DatabaseSync): OpenShiftHint | null {
  const row = getOpenShiftRow(db);
  if (!row) return null;
  return {
    id: row.id,
    staff_id: row.staff_id,
    staff_name: row.staff_name_snapshot,
    shift_label: row.shift_label,
    started_at: row.started_at,
  };
}

function queryShiftOrderAggregates(db: DatabaseSync, shiftId: string) {
  const rows = db
    .prepare(
      `SELECT final_amount, total_amount, payment_method
       FROM orders
       WHERE shift_id = ?
         AND payment_status = 'PAID'
         AND deleted_at IS NULL`
    )
    .all(shiftId) as Array<{
    final_amount: number;
    total_amount: number;
    payment_method: string;
  }>;

  let cashOrdersRevenue = 0;
  let cashOrdersCount = 0;
  let vietqrOrdersRevenue = 0;
  let vietqrOrdersCount = 0;

  for (const r of rows) {
    const amt = Number(r.final_amount ?? r.total_amount ?? 0);
    if (String(r.payment_method).toUpperCase() === 'VIETQR') {
      vietqrOrdersRevenue += amt;
      vietqrOrdersCount += 1;
    } else {
      cashOrdersRevenue += amt;
      cashOrdersCount += 1;
    }
  }

  return {
    total_orders: rows.length,
    cash_orders_revenue: cashOrdersRevenue,
    cash_orders_count: cashOrdersCount,
    vietqr_orders_revenue: vietqrOrdersRevenue,
    vietqr_orders_count: vietqrOrdersCount,
  };
}

export function recalculateShiftTotals(
  db: DatabaseSync,
  shiftId: string
): ShiftReportItem | null {
  const row = db.prepare(`SELECT * FROM shifts WHERE id = ?`).get(shiftId) as
    | ShiftRow
    | undefined;
  if (!row) return null;

  const agg = queryShiftOrderAggregates(db, shiftId);
  const openingCash = Math.max(0, Math.round(Number(row.opening_cash) || 0));
  const expectedCash = agg.cash_orders_revenue;
  const expectedVietqr = agg.vietqr_orders_revenue;
  const cashDiff =
    row.status === 'CLOSED' && row.actual_cash_counted !== null
      ? Number(row.actual_cash_counted) - expectedCash
      : null;

  db.prepare(
    `UPDATE shifts
     SET expected_cash = ?,
         expected_vietqr = ?,
         total_orders = ?,
         cash_diff = ?,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(expectedCash, expectedVietqr, agg.total_orders, cashDiff, shiftId);

  return {
    id: row.id,
    staff_id: row.staff_id,
    staff_name: row.staff_name_snapshot,
    shift_label: row.shift_label,
    started_at: row.started_at,
    ended_at: row.ended_at,
    opening_cash: openingCash,
    cash_orders_revenue: agg.cash_orders_revenue,
    expected_cash: expectedCash,
    expected_vietqr: expectedVietqr,
    total_revenue: agg.cash_orders_revenue + agg.vietqr_orders_revenue,
    total_orders: agg.total_orders,
    cash_orders_count: agg.cash_orders_count,
    vietqr_orders_count: agg.vietqr_orders_count,
    actual_cash_counted: row.actual_cash_counted !== null ? Number(row.actual_cash_counted) : null,
    cash_diff: cashDiff,
    handoff_note: row.handoff_note ?? '',
    status: row.status,
  };
}

/**
 * Returns STRICTLY BLIND shift summary for /staff (never exposes expected_cash, vietqr, or revenue!).
 */
export function toStaffShiftSummary(
  db: DatabaseSync,
  shiftRow: ShiftRow | undefined
): StaffShiftSummary | null {
  if (!shiftRow) return null;
  const agg = queryShiftOrderAggregates(db, shiftRow.id);
  return {
    id: shiftRow.id,
    staff_id: shiftRow.staff_id,
    staff_name: shiftRow.staff_name_snapshot,
    shift_label: shiftRow.shift_label,
    started_at: shiftRow.started_at,
    opening_cash: Math.max(0, Math.round(Number(shiftRow.opening_cash) || 0)),
    total_orders: agg.total_orders,
    status: shiftRow.status,
  };
}

export function doesShiftBelongToActor(
  shift: ShiftRow,
  actorId: string,
  actorName?: string
): boolean {
  if (shift.staff_id) {
    return shift.staff_id === actorId;
  }
  if (actorId === 'staff_counter') return true;
  if (actorName && shift.staff_name_snapshot.toLowerCase() === actorName.toLowerCase()) {
    return true;
  }
  return false;
}

export type OpenShiftResult =
  | { ok: true; shift: ShiftRow; resumed: boolean }
  | { ok: false; statusCode: number; error: string };

export function openOrResumeShift(
  db: DatabaseSync,
  opts: {
    staffId: string | null;
    staffName: string;
    openingCash?: number;
    shiftLabel?: string;
  }
): OpenShiftResult {
  const existing = getOpenShiftRow(db);
  if (existing) {
    const actorKey = opts.staffId ?? 'staff_counter';
    if (doesShiftBelongToActor(existing, actorKey, opts.staffName)) {
      return { ok: true, shift: existing, resumed: true };
    }
    const startHm = toVnTimeString(existing.started_at).slice(0, 5) || '';
    return {
      ok: false,
      statusCode: 409,
      error: `Ca "${existing.shift_label}" của ${existing.staff_name_snapshot} đang mở (từ ${startHm}). Vui lòng chốt ca hiện tại trước khi mở ca mới.`,
    };
  }

  const openingCash = 0;
  const shiftLabel = (opts.shiftLabel ?? '').trim() || suggestShiftLabel();
  const id = generateId('shf');
  const startedAt = nowVnIso();

  // Verify staffId exists in staff_members before inserting FK
  let validStaffId: string | null = null;
  if (opts.staffId) {
    const exists = db
      .prepare(`SELECT id FROM staff_members WHERE id = ?`)
      .get(opts.staffId) as { id: string } | undefined;
    if (exists) validStaffId = exists.id;
  }

  db.prepare(
    `INSERT INTO shifts (
      id, studio_id, staff_id, staff_name_snapshot, shift_label,
      started_at, ended_at, opening_cash, expected_cash, expected_vietqr,
      total_orders, actual_cash_counted, cash_diff, handoff_note, status
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, 0, NULL, NULL, '', 'OPEN')`
  ).run(
    id,
    DEFAULT_STUDIO_ID,
    validStaffId,
    opts.staffName.trim() || 'Nhân viên quầy',
    shiftLabel,
    startedAt,
    openingCash,
    openingCash
  );

  const created = db.prepare(`SELECT * FROM shifts WHERE id = ?`).get(id) as unknown as ShiftRow;
  return { ok: true, shift: created, resumed: false };
}

export type CloseShiftResult =
  | { ok: true; shift: ShiftReportItem }
  | { ok: false; statusCode: number; error: string };

export function closeActiveShift(
  db: DatabaseSync,
  opts: {
    actorId: string;
    actorName?: string;
    actorRole: 'OWNER' | 'STAFF';
    actualCashCounted: number;
    handoffNote?: string;
  }
): CloseShiftResult {
  const openShift = getOpenShiftRow(db);
  if (!openShift) {
    return {
      ok: false,
      statusCode: 404,
      error: 'Hiện không có ca làm việc nào đang mở để chốt.',
    };
  }

  if (
    opts.actorRole === 'STAFF' &&
    !doesShiftBelongToActor(openShift, opts.actorId, opts.actorName)
  ) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Bạn không có quyền chốt ca của nhân viên khác.',
    };
  }

  const actualCash = Math.max(0, Math.round(Number(opts.actualCashCounted) || 0));
  const handoffNote = (opts.handoffNote ?? '').trim();
  const endedAt = nowVnIso();

  db.exec('BEGIN IMMEDIATE');
  try {
    const agg = queryShiftOrderAggregates(db, openShift.id);
    const openingCash = Math.max(0, Math.round(Number(openShift.opening_cash) || 0));
    const expectedCash = agg.cash_orders_revenue;
    const expectedVietqr = agg.vietqr_orders_revenue;
    const cashDiff = actualCash - expectedCash;

    const upd = db
      .prepare(
        `UPDATE shifts
         SET ended_at = ?,
             expected_cash = ?,
             expected_vietqr = ?,
             total_orders = ?,
             actual_cash_counted = ?,
             cash_diff = ?,
             handoff_note = ?,
             status = 'CLOSED',
             updated_at = datetime('now', 'localtime')
         WHERE id = ? AND status = 'OPEN'`
      )
      .run(
        endedAt,
        expectedCash,
        expectedVietqr,
        agg.total_orders,
        actualCash,
        cashDiff,
        handoffNote,
        openShift.id
      );

    if (upd.changes !== 1) {
      db.exec('ROLLBACK');
      return { ok: false, statusCode: 409, error: 'Ca làm việc này đã được chốt trước đó.' };
    }

    db.exec('COMMIT');

    const report: ShiftReportItem = {
      id: openShift.id,
      staff_id: openShift.staff_id,
      staff_name: openShift.staff_name_snapshot,
      shift_label: openShift.shift_label,
      started_at: openShift.started_at,
      ended_at: endedAt,
      opening_cash: openingCash,
      cash_orders_revenue: agg.cash_orders_revenue,
      expected_cash: expectedCash,
      expected_vietqr: expectedVietqr,
      total_revenue: agg.cash_orders_revenue + agg.vietqr_orders_revenue,
      total_orders: agg.total_orders,
      cash_orders_count: agg.cash_orders_count,
      vietqr_orders_count: agg.vietqr_orders_count,
      actual_cash_counted: actualCash,
      cash_diff: cashDiff,
      handoff_note: handoffNote,
      status: 'CLOSED',
    };

    return { ok: true, shift: report };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    return {
      ok: false,
      statusCode: 500,
      error: `Lỗi chốt ca: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}

export function getShiftReports(
  db: DatabaseSync,
  filters: { from: string; to: string; staffId?: string }
): ShiftReportListResponse {
  const allRows = db
    .prepare(
      `SELECT * FROM shifts WHERE studio_id = ? ORDER BY CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END, started_at DESC`
    )
    .all(DEFAULT_STUDIO_ID) as unknown as ShiftRow[];

  const todayVn = getVnDateString();
  const cleanStaffId = (filters.staffId ?? '').trim();

  const filtered = allRows.filter((row) => {
    if (cleanStaffId && cleanStaffId !== 'all') {
      if (row.staff_id !== cleanStaffId) return false;
    }
    if (row.status === 'OPEN' && filters.to >= todayVn) {
      return true;
    }
    const vnDate = toVnDateKey(row.started_at);
    return vnDate !== null && vnDate >= filters.from && vnDate <= filters.to;
  });

  const shifts: ShiftReportItem[] = filtered
    .map((row) => recalculateShiftTotals(db, row.id))
    .filter((item): item is ShiftReportItem => item !== null);

  let openShifts = 0;
  let closedShifts = 0;
  let totalOrders = 0;
  let totalCashRevenue = 0;
  let totalVietqrRevenue = 0;
  let totalCashDiff = 0;

  for (const s of shifts) {
    if (s.status === 'OPEN') openShifts += 1;
    else closedShifts += 1;
    totalOrders += s.total_orders;
    totalCashRevenue += s.cash_orders_revenue;
    totalVietqrRevenue += s.expected_vietqr;
    if (s.cash_diff !== null) {
      totalCashDiff += s.cash_diff;
    }
  }

  const staffOptions = db
    .prepare(
      `SELECT id, name, is_active FROM staff_members WHERE studio_id = ? ORDER BY is_active DESC, name ASC`
    )
    .all(DEFAULT_STUDIO_ID) as Array<{ id: string; name: string; is_active: number }>;

  return {
    range: {
      from: filters.from,
      to: filters.to,
      timezone: VN_TIMEZONE,
    },
    summary: {
      total_shifts: shifts.length,
      open_shifts: openShifts,
      closed_shifts: closedShifts,
      total_orders: totalOrders,
      total_cash_revenue: totalCashRevenue,
      total_vietqr_revenue: totalVietqrRevenue,
      total_revenue: totalCashRevenue + totalVietqrRevenue,
      total_cash_diff: totalCashDiff,
    },
    shifts,
    staff_options: staffOptions,
  };
}

export function getShiftDetail(
  db: DatabaseSync,
  shiftId: string
): ShiftDetailResponse | null {
  const shift = recalculateShiftTotals(db, shiftId);
  if (!shift) return null;

  const orderRows = db
    .prepare(
      `SELECT o.*, r.name AS room_name
       FROM orders o
       LEFT JOIN rooms r ON r.id = COALESCE(o.bound_room_id, o.room_id)
       WHERE o.shift_id = ?
         AND o.payment_status = 'PAID'
         AND o.deleted_at IS NULL
       ORDER BY o.paid_at DESC, o.created_at DESC`
    )
    .all(shiftId) as Array<Record<string, unknown>>;

  const orders = orderRows.map((row) => {
    const decorated = decorateOrderRow(row) as unknown as Order;
    return {
      ...decorated,
      paid_time_vn: toVnTimeString(decorated.paid_at),
    };
  });

  return { shift, orders };
}
