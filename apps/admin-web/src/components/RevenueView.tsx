import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Calendar,
  ChevronRight,
  Clock,
  Download,
  Package,
  QrCode,
  Receipt,
  RefreshCw,
  Tag,
  Trash2,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import type {
  Order,
  RevenueSummaryResponse,
  ShiftDetailResponse,
  ShiftReportListResponse,
  StaffUser,
} from '@selfbooth/shared';
import { api, type RevenueDayResponse } from '../lib/api';
import {
  formatClockTime,
  formatPin,
  formatVnDateLabel,
  formatVnd,
  getVnMonthStartStr,
  getVnTodayDateStr,
  shiftVnDateStr,
} from '../lib/format';

type RevenuePillKey = 'today' | 'yesterday' | 'last7' | 'month' | 'shifts';
type PaymentFilterKey = 'all' | 'CASH' | 'VIETQR';

interface RevenueViewProps {
  refreshSignal: number;
  staff?: StaffUser[];
  trashCount?: number;
  onOpenTrash?: () => void;
  onShowReceipt: (order: Order) => void;
  onNotify: (msg: string) => void;
}

const REVENUE_PILLS: Array<{
  key: RevenuePillKey;
  title: string;
  pastelBg: string;
  dotColor: string;
}> = [
  { key: 'today', title: 'Hôm nay', pastelBg: '#FFE066', dotColor: '#CA8A04' },
  { key: 'yesterday', title: 'Hôm qua', pastelBg: '#D8B4FE', dotColor: '#9333EA' },
  { key: 'last7', title: '7 ngày gần nhất', pastelBg: '#93C5FD', dotColor: '#2563EB' },
  { key: 'month', title: 'Tháng này', pastelBg: '#A7F3D0', dotColor: '#059669' },
  { key: 'shifts', title: 'Báo cáo theo ca', pastelBg: '#FBCFE8', dotColor: '#DB2777' },
];

export function RevenueView({
  refreshSignal,
  staff = [],
  trashCount = 0,
  onOpenTrash,
  onShowReceipt,
  onNotify,
}: RevenueViewProps) {
  const todayStr = getVnTodayDateStr();
  const [activePill, setActivePill] = useState<RevenuePillKey>('today');
  const [isCustomRange, setIsCustomRange] = useState(false);
  const [fromDate, setFromDate] = useState(todayStr);
  const [toDate, setToDate] = useState(todayStr);
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilterKey>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');

  const [data, setData] = useState<RevenueSummaryResponse | null>(null);
  const [shiftData, setShiftData] = useState<ShiftReportListResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [dayDetail, setDayDetail] = useState<RevenueDayResponse | null>(null);
  const [loadingDay, setLoadingDay] = useState(false);

  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);
  const [shiftDetail, setShiftDetail] = useState<ShiftDetailResponse | null>(null);
  const [loadingShiftDetail, setLoadingShiftDetail] = useState(false);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const [revRes, shiftsRes] = await Promise.all([
        api.getRevenueSummary(fromDate, toDate),
        api
          .getShiftReports(fromDate, toDate, staffFilter !== 'all' ? staffFilter : undefined)
          .catch(() => null),
      ]);
      setData(revRes);
      if (shiftsRes) setShiftData(shiftsRes);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải báo cáo doanh thu');
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, staffFilter, onNotify]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, refreshSignal]);

  const loadDayDetail = useCallback(
    async (dateStr: string) => {
      setSelectedDay(dateStr);
      setLoadingDay(true);
      try {
        const res = await api.getRevenueDayOrders(dateStr);
        setDayDetail(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Không thể tải chi tiết đơn trong ngày');
      } finally {
        setLoadingDay(false);
      }
    },
    [onNotify]
  );

  const loadShiftDetail = useCallback(
    async (shiftId: string) => {
      setSelectedShiftId(shiftId);
      setLoadingShiftDetail(true);
      try {
        const res = await api.getShiftDetail(shiftId);
        setShiftDetail(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Không thể tải chi tiết đơn trong ca');
      } finally {
        setLoadingShiftDetail(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (selectedDay) {
      loadDayDetail(selectedDay);
    }
  }, [refreshSignal]);

  useEffect(() => {
    if (selectedShiftId) {
      loadShiftDetail(selectedShiftId);
    }
  }, [refreshSignal]);

  function applyPill(key: RevenuePillKey) {
    const today = getVnTodayDateStr();
    setActivePill(key);
    setSelectedDay(null);
    setDayDetail(null);
    setSelectedShiftId(null);
    setShiftDetail(null);

    if (key === 'today') {
      setIsCustomRange(false);
      setFromDate(today);
      setToDate(today);
    } else if (key === 'yesterday') {
      setIsCustomRange(false);
      const yest = shiftVnDateStr(today, -1);
      setFromDate(yest);
      setToDate(yest);
    } else if (key === 'last7') {
      setIsCustomRange(false);
      setFromDate(shiftVnDateStr(today, -6));
      setToDate(today);
    } else if (key === 'month') {
      setIsCustomRange(false);
      setFromDate(getVnMonthStartStr());
      setToDate(today);
    }
  }

  const staffOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of staff) {
      map.set(s.id, s.name);
    }
    for (const s of shiftData?.staff_options ?? []) {
      map.set(s.id, s.name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [staff, shiftData]);

  const selectedStaffName = useMemo(() => {
    if (staffFilter === 'all') return null;
    return staffOptions.find((s) => s.id === staffFilter)?.name ?? null;
  }, [staffFilter, staffOptions]);

  const overview = data?.overview;
  const totalRev = overview?.total_revenue ?? 0;
  const cashRev = overview?.cash_revenue ?? 0;
  const qrRev = overview?.vietqr_revenue ?? 0;
  const cashPct = totalRev > 0 ? Math.round((cashRev / totalRev) * 100) : 0;
  const qrPct = totalRev > 0 ? 100 - cashPct : 0;

  const filteredDayOrders = useMemo(() => {
    if (!dayDetail) return [];
    return dayDetail.orders.filter((ord) => {
      if (paymentFilter !== 'all' && ord.payment_method !== paymentFilter) return false;
      if (selectedStaffName && ord.approved_by && ord.approved_by !== selectedStaffName) {
        return false;
      }
      return true;
    });
  }, [dayDetail, paymentFilter, selectedStaffName]);

  const filteredShiftOrders = useMemo(() => {
    if (!shiftDetail) return [];
    return shiftDetail.orders.filter((ord) => {
      if (paymentFilter !== 'all' && ord.payment_method !== paymentFilter) return false;
      return true;
    });
  }, [shiftDetail, paymentFilter]);

  const activePillMeta = REVENUE_PILLS.find((p) => p.key === activePill) ?? REVENUE_PILLS[0];
  const isShiftMode = activePill === 'shifts';

  const csvUrl = isShiftMode
    ? api.getShiftsCsvUrl(fromDate, toDate, staffFilter !== 'all' ? staffFilter : undefined)
    : api.getRevenueCsvUrl(fromDate, toDate);

  function getPillBadge(key: RevenuePillKey): string {
    if (key === 'shifts') {
      return `${shiftData?.summary.total_shifts ?? 0} ca`;
    }
    if (!isCustomRange && activePill === key) {
      return `${overview?.paid_orders_count ?? 0} đơn`;
    }
    if (key === 'today') return 'Ngày';
    if (key === 'yesterday') return '-1 ngày';
    if (key === 'last7') return '7 ngày';
    return 'Tháng';
  }

  return (
    <div className="space-y-4">
      {/* Row 1: Header & Primary Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        <div>
          <h1 className="text-xl lg:text-2xl font-black tracking-tight uppercase">
            DOANH THU &amp; BÁO CÁO CA
          </h1>
          <p className="text-sm text-zinc-600 font-medium mt-0.5">
            Thực thu (<strong className="text-[#18181B]">{overview?.paid_orders_count ?? 0} đơn PAID</strong>):{' '}
            <strong className="text-[#18181B]">{formatVnd(totalRev)}</strong> · Tiền mặt:{' '}
            <strong className="text-emerald-700">{formatVnd(cashRev)}</strong> · VietQR:{' '}
            <strong className="text-sky-700">{formatVnd(qrRev)}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenTrash && (
            <button
              type="button"
              onClick={onOpenTrash}
              className={`neo-btn px-3.5 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap ${
                trashCount > 0 ? 'bg-[#FFE4E6] text-rose-900' : 'bg-white'
              }`}
            >
              <Trash2 className="w-4 h-4" />
              <span>Đã dọn / Thùng rác ({trashCount})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => loadSummary()}
            className="neo-btn bg-white px-3.5 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>

          <a
            href={csvUrl}
            download
            className="neo-btn bg-[#A7F3D0] px-4 py-2 text-sm flex items-center gap-2 no-underline text-[#18181B] whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{isShiftMode ? 'Xuất CSV Ca' : 'Xuất CSV (Excel)'}</span>
          </a>
        </div>
      </div>

      {/* Row 2: 5 Full-Width Horizontal Pills */}
      <div
        role="tablist"
        aria-label="Chế độ xem doanh thu"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5"
      >
        {REVENUE_PILLS.map((pill) => {
          const isSelected = activePill === pill.key && !(isCustomRange && pill.key !== 'shifts');
          return (
            <button
              key={pill.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => applyPill(pill.key)}
              style={isSelected ? { backgroundColor: pill.pastelBg } : undefined}
              className={`relative px-4 py-3 rounded-xl border-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${
                isSelected
                  ? 'border-[#18181B] shadow-[3px_3px_0_#18181B] -translate-y-0.5'
                  : 'bg-white border-[#18181B] shadow-[2px_2px_0_#18181B] hover:bg-zinc-50 hover:-translate-y-0.5'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="inline-flex rounded-full h-3 w-3 border border-[#18181B] shrink-0"
                  style={{ backgroundColor: pill.dotColor }}
                />
                <span className="font-black text-sm lg:text-[15px] text-[#18181B] truncate">
                  {pill.title}
                </span>
              </div>

              <span
                className={`px-2 py-0.5 rounded-lg text-xs font-black border-[1.5px] border-[#18181B] shrink-0 whitespace-nowrap ${
                  isSelected ? 'bg-white text-[#18181B]' : 'bg-[#FFFDF9] text-[#18181B]'
                }`}
              >
                {getPillBadge(pill.key)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Row 3: Slim Sub-filter Bar */}
      <div className="neo-card-sm bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Active View + Date Range */}
        <div className="flex flex-wrap items-center gap-2.5 text-sm font-bold text-[#18181B]">
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span
              className="w-3 h-3 rounded-full border border-[#18181B] shrink-0"
              style={{ backgroundColor: activePillMeta.pastelBg }}
            />
            <span>
              Đang hiển thị:{' '}
              <strong>{isCustomRange && !isShiftMode ? 'Tùy chọn ngày' : activePillMeta.title}</strong>
            </span>
          </div>

          <span className="hidden sm:inline text-zinc-300">|</span>

          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            <Calendar className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
            <span className="text-zinc-600 whitespace-nowrap">Từ</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setIsCustomRange(true);
                setFromDate(e.target.value);
              }}
              className="neo-input px-2 py-1 text-xs font-bold"
            />
            <span className="text-zinc-600 whitespace-nowrap">đến</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setIsCustomRange(true);
                setToDate(e.target.value);
              }}
              className="neo-input px-2 py-1 text-xs font-bold"
            />
          </div>
        </div>

        {/* Right: Payment Method Segmented Filter + Staff Filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border-2 border-[#18181B] bg-[#FFFDF9] p-0.5">
            {(
              [
                { key: 'all', label: 'Tất cả' },
                { key: 'CASH', label: 'Tiền mặt' },
                { key: 'VIETQR', label: 'VietQR' },
              ] as Array<{ key: PaymentFilterKey; label: string }>
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPaymentFilter(opt.key)}
                className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                  paymentFilter === opt.key
                    ? 'bg-[#18181B] text-[#FFE066]'
                    : 'text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
            <select
              aria-label="Lọc theo nhân viên"
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="neo-input px-2.5 py-1 text-xs font-extrabold bg-white"
            >
              <option value="all">Tất cả nhân viên</option>
              {staffOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* MODE A: SHIFT REPORT VIEW */}
      {isShiftMode ? (
        <div className="space-y-4">
          {/* 4 Shift KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <article className="neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FBCFE8]" />
              <div className="p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-black uppercase text-zinc-600">
                  <span>Tổng số ca làm việc</span>
                  <Clock className="w-4 h-4 text-[#18181B]" />
                </div>
                <div className="text-2xl lg:text-3xl font-black tracking-tight whitespace-nowrap">
                  {shiftData?.summary.total_shifts ?? 0} ca
                </div>
                <div className="text-xs font-bold text-zinc-600 whitespace-nowrap">
                  Đang trực: {shiftData?.summary.open_shifts ?? 0} · Đã chốt:{' '}
                  {shiftData?.summary.closed_shifts ?? 0}
                </div>
              </div>
            </article>

            <article className="neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FFE066]" />
              <div className="p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-black uppercase text-zinc-600">
                  <span>Tổng doanh thu các ca</span>
                  <TrendingUp className="w-4 h-4 text-[#18181B]" />
                </div>
                <div className="text-2xl lg:text-3xl font-black tracking-tight whitespace-nowrap">
                  {formatVnd(shiftData?.summary.total_revenue ?? 0)}
                </div>
                <div className="text-xs font-bold text-zinc-600 whitespace-nowrap">
                  Tổng {shiftData?.summary.total_orders ?? 0} đơn đã thu tiền
                </div>
              </div>
            </article>

            <article className="neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#93C5FD]" />
              <div className="p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-black uppercase text-zinc-600">
                  <span>Tiền mặt / VietQR theo ca</span>
                  <Banknote className="w-4 h-4 text-[#18181B]" />
                </div>
                <div className="space-y-1 text-xs font-bold pt-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-emerald-800 whitespace-nowrap">Tiền mặt</span>
                    <strong className="text-sm font-black whitespace-nowrap">
                      {formatVnd(shiftData?.summary.total_cash_revenue ?? 0)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sky-800 whitespace-nowrap">VietQR</span>
                    <strong className="text-sm font-black whitespace-nowrap">
                      {formatVnd(shiftData?.summary.total_vietqr_revenue ?? 0)}
                    </strong>
                  </div>
                </div>
              </div>
            </article>

            <article className="neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#A7F3D0]" />
              <div className="p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-black uppercase text-zinc-600">
                  <span>Tổng chênh lệch két</span>
                  <Receipt className="w-4 h-4 text-[#18181B]" />
                </div>
                <div
                  className={`text-2xl lg:text-3xl font-black tracking-tight whitespace-nowrap ${
                    (shiftData?.summary.total_cash_diff ?? 0) < 0
                      ? 'text-rose-700'
                      : (shiftData?.summary.total_cash_diff ?? 0) > 0
                        ? 'text-emerald-700'
                        : 'text-[#18181B]'
                  }`}
                >
                  {(shiftData?.summary.total_cash_diff ?? 0) > 0 ? '+' : ''}
                  {formatVnd(shiftData?.summary.total_cash_diff ?? 0)}
                </div>
                <div className="text-xs font-bold text-zinc-600 whitespace-nowrap">
                  Thực tế két − Dự kiến két
                </div>
              </div>
            </article>
          </div>

          {/* Shifts Table */}
          <section className="neo-card-sm bg-white overflow-hidden">
            <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FBCFE8]" />
            <div className="px-4 py-3 border-b-2 border-[#18181B] bg-[#FFFDF9] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-black text-base uppercase">Danh sách ca làm việc &amp; Đối soát két</h2>
                <p className="text-xs font-semibold text-zinc-500">
                  Bấm vào một dòng ca để xem chi tiết từng đơn hàng đã thu tiền trong ca đó
                </p>
              </div>
              <span className="px-2.5 py-0.5 rounded-lg bg-[#FBCFE8] border border-[#18181B] text-xs font-black whitespace-nowrap">
                {shiftData?.shifts.length ?? 0} ca
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b-2 border-[#18181B] bg-[#FFF8E7] text-xs font-black uppercase">
                    <th className="py-2.5 px-4 whitespace-nowrap">Ca / Nhân viên</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Khung giờ</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Trạng thái</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Số đơn</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Tiền mặt</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">VietQR</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Chênh lệch két</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Tổng ca</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">CSV</th>
                  </tr>
                </thead>
                <tbody>
                  {!shiftData || shiftData.shifts.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-sm font-semibold text-zinc-400">
                        Chưa có ca làm việc nào trong khoảng thời gian đã chọn.
                      </td>
                    </tr>
                  ) : (
                    shiftData.shifts.map((s) => {
                      const isSelected = selectedShiftId === s.id;
                      const diff = s.cash_diff;
                      return (
                        <tr
                          key={s.id}
                          onClick={() => loadShiftDetail(s.id)}
                          className={`border-b border-zinc-200 cursor-pointer transition-colors ${
                            isSelected ? 'bg-[#FFF3BF]' : 'hover:bg-[#FFFDF9]'
                          }`}
                        >
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-black text-[#18181B]">{s.shift_label}</div>
                            <div className="text-xs font-semibold text-zinc-600">{s.staff_name}</div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap font-semibold text-zinc-700">
                            {formatClockTime(s.started_at)} →{' '}
                            {s.ended_at ? formatClockTime(s.ended_at) : 'Đang trực'}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-md border border-[#18181B] text-[11px] font-black whitespace-nowrap ${
                                s.status === 'OPEN' ? 'bg-[#FFE066]' : 'bg-[#A7F3D0]'
                              }`}
                            >
                              {s.status === 'OPEN' ? 'Đang trực' : 'Đã chốt ca'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-bold whitespace-nowrap">
                            {s.total_orders}
                          </td>
                          <td className="py-3 px-3 text-right font-semibold text-emerald-800 whitespace-nowrap">
                            {formatVnd(s.cash_orders_revenue)}
                          </td>
                          <td className="py-3 px-3 text-right font-semibold text-sky-800 whitespace-nowrap">
                            {formatVnd(s.expected_vietqr)}
                          </td>
                          <td className="py-3 px-3 text-right font-black whitespace-nowrap">
                            {diff === null ? (
                              <span className="text-zinc-400">—</span>
                            ) : diff === 0 ? (
                              <span className="inline-block px-2 py-0.5 rounded-md border border-[#18181B] bg-[#A7F3D0] text-[#18181B] text-[11px] font-black">
                                Khớp 100%
                              </span>
                            ) : diff > 0 ? (
                              <span className="inline-block px-2 py-0.5 rounded-md border border-[#18181B] bg-[#FFE066] text-[#18181B] text-[11px] font-black">
                                Thừa +{formatVnd(diff)}
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded-md border border-[#18181B] bg-[#FF9AA2] text-[#18181B] text-[11px] font-black">
                                Thiếu -{formatVnd(Math.abs(diff))}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-black whitespace-nowrap">
                            {formatVnd(s.total_revenue)}
                          </td>
                          <td
                            className="py-3 px-3 text-center whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <a
                              href={api.getSingleShiftCsvUrl(s.id)}
                              download
                              className="neo-btn bg-white px-2 py-1 text-[11px] inline-flex items-center gap-1 no-underline text-[#18181B]"
                            >
                              <Download className="w-3 h-3" /> CSV
                            </a>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Shift Drill-down */}
          {selectedShiftId && (
            <section className="neo-card-sm bg-white overflow-hidden">
              <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-4 py-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-black text-base uppercase">
                    Chi tiết ca: {shiftDetail?.shift.shift_label ?? '...'} —{' '}
                    {shiftDetail?.shift.staff_name ?? ''}
                  </h3>
                  {shiftDetail?.shift.handoff_note && (
                    <p className="text-xs font-bold text-zinc-800 mt-0.5">
                      Ghi chú bàn giao: {shiftDetail.shift.handoff_note}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedShiftId(null);
                    setShiftDetail(null);
                  }}
                  className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer hover:bg-[#FF9AA2]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="overflow-x-auto">
                {loadingShiftDetail ? (
                  <div className="p-6 text-center text-sm font-bold text-zinc-500">
                    Đang tải danh sách đơn trong ca...
                  </div>
                ) : filteredShiftOrders.length === 0 ? (
                  <div className="p-6 text-center text-sm font-semibold text-zinc-400">
                    Không có đơn nào khớp bộ lọc trong ca này.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b-2 border-[#18181B] bg-[#FFF8E7] text-xs font-black uppercase">
                        <th className="py-2.5 px-3 whitespace-nowrap">Giờ thu</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Mã đơn / PIN</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Khách hàng</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Gói chụp</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Phương thức</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Thực thu</th>
                        <th className="py-2.5 px-3 text-center whitespace-nowrap">Hóa đơn</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredShiftOrders.map((ord) => (
                        <tr key={ord.id} className="border-b border-zinc-200 hover:bg-[#FFFDF9]">
                          <td className="py-2.5 px-3 font-bold whitespace-nowrap">
                            {ord.paid_time_vn?.slice(0, 5) || formatClockTime(ord.paid_at)}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-black">{ord.order_code}</div>
                            <div className="text-[11px] font-bold text-zinc-500">
                              PIN: {formatPin(ord.pin_code)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold">{ord.customer_name}</div>
                            <div className="text-[11px] text-zinc-500">{ord.customer_phone}</div>
                          </td>
                          <td className="py-2.5 px-3 font-bold">{ord.package_name_snapshot}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md border border-[#18181B] text-[11px] font-black whitespace-nowrap ${
                                ord.payment_method === 'VIETQR' ? 'bg-[#A5D8FF]' : 'bg-[#A7F3D0]'
                              }`}
                            >
                              {ord.payment_method === 'VIETQR' ? 'VietQR' : 'Tiền mặt'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-black whitespace-nowrap">
                            {formatVnd(ord.final_amount ?? ord.total_amount)}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onShowReceipt(ord)}
                              className="neo-btn bg-white px-2 py-1 text-[11px] inline-flex items-center gap-1"
                            >
                              <Receipt className="w-3 h-3" /> Xem
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          )}
        </div>
      ) : (
        /* MODE B: DAILY REVENUE VIEW */
        <div className="space-y-4">
          {/* 4 Overview KPI Cards (White cards + pastel top strip matching Tab 1) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <article className="neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FFE066]" />
              <div className="p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-black uppercase text-zinc-600">
                  <span>Tổng doanh thu thực thu</span>
                  <TrendingUp className="w-4 h-4 text-[#18181B]" />
                </div>
                <div className="text-2xl lg:text-3xl font-black tracking-tight whitespace-nowrap">
                  {formatVnd(
                    paymentFilter === 'CASH'
                      ? cashRev
                      : paymentFilter === 'VIETQR'
                        ? qrRev
                        : totalRev
                  )}
                </div>
                <div className="text-xs font-bold text-zinc-600 whitespace-nowrap">
                  Trung bình/đơn: {formatVnd(overview?.average_order_value ?? 0)}
                </div>
              </div>
            </article>

            <article className="neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#A7F3D0]" />
              <div className="p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-black uppercase text-zinc-600">
                  <span>Số đơn đã thu tiền</span>
                  <Receipt className="w-4 h-4 text-[#18181B]" />
                </div>
                <div className="text-2xl lg:text-3xl font-black tracking-tight whitespace-nowrap">
                  {paymentFilter === 'CASH'
                    ? `${overview?.cash_orders_count ?? 0} đơn`
                    : paymentFilter === 'VIETQR'
                      ? `${overview?.vietqr_orders_count ?? 0} đơn`
                      : `${overview?.paid_orders_count ?? 0} đơn`}
                </div>
                <div className="text-xs font-bold text-zinc-600 whitespace-nowrap">
                  Tiền mặt: {overview?.cash_orders_count ?? 0} · VietQR:{' '}
                  {overview?.vietqr_orders_count ?? 0}
                </div>
              </div>
            </article>

            <article className="neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#93C5FD]" />
              <div className="p-4 space-y-2">
                <div className="text-xs font-black uppercase text-zinc-600">
                  Tiền mặt vs Chuyển khoản VietQR
                </div>
                <div className="space-y-1 text-xs font-bold">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      <Banknote className="w-3.5 h-3.5 text-emerald-700" /> Tiền mặt ({cashPct}%)
                    </span>
                    <strong className="text-sm font-black whitespace-nowrap">
                      {formatVnd(cashRev)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      <QrCode className="w-3.5 h-3.5 text-sky-700" /> VietQR ({qrPct}%)
                    </span>
                    <strong className="text-sm font-black whitespace-nowrap">
                      {formatVnd(qrRev)}
                    </strong>
                  </div>
                </div>
                <div className="w-full h-2.5 rounded-full bg-zinc-100 border border-[#18181B] overflow-hidden flex">
                  <div className="h-full bg-emerald-500" style={{ width: `${cashPct}%` }} />
                  <div className="h-full bg-sky-600" style={{ width: `${qrPct}%` }} />
                </div>
              </div>
            </article>

            <article className="neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FBCFE8]" />
              <div className="p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-black uppercase text-zinc-600">
                  <span>Tổng giảm từ Voucher</span>
                  <Tag className="w-4 h-4 text-[#18181B]" />
                </div>
                <div className="text-2xl lg:text-3xl font-black tracking-tight whitespace-nowrap">
                  {formatVnd(overview?.total_voucher_discount ?? 0)}
                </div>
                <div className="text-xs font-bold text-zinc-600 whitespace-nowrap">
                  Áp dụng trên {overview?.voucher_orders_count ?? 0} đơn đã thanh toán
                </div>
              </div>
            </article>
          </div>

          {/* Main Daily Table + Package Breakdown */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Daily Table */}
            <section className="xl:col-span-8 neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#D8B4FE]" />
              <div className="px-4 py-3 border-b-2 border-[#18181B] bg-[#FFFDF9] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-black text-base uppercase">Chi tiết doanh thu theo từng ngày</h2>
                  <p className="text-xs font-semibold text-zinc-500">
                    Bấm vào một dòng ngày để xem toàn bộ danh sách đơn đã thu tiền của ngày đó
                  </p>
                </div>
                <span className="px-2.5 py-0.5 rounded-lg bg-[#D8B4FE] border border-[#18181B] text-xs font-black whitespace-nowrap">
                  {data?.daily.length ?? 0} ngày có giao dịch
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b-2 border-[#18181B] bg-[#FFF8E7] text-xs font-black uppercase">
                      <th className="py-2.5 px-4 whitespace-nowrap">Ngày</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Số đơn</th>
                      {paymentFilter !== 'VIETQR' && (
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Tiền mặt</th>
                      )}
                      {paymentFilter !== 'CASH' && (
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">VietQR</th>
                      )}
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Tổng doanh thu</th>
                      <th className="py-2.5 px-2 w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {!data || data.daily.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-sm font-semibold text-zinc-400">
                          Chưa có đơn hàng nào đã thu tiền trong khoảng ngày đã chọn.
                        </td>
                      </tr>
                    ) : (
                      data.daily.map((row) => {
                        const isSelected = selectedDay === row.date;
                        const rowTotal =
                          paymentFilter === 'CASH'
                            ? row.cash_revenue
                            : paymentFilter === 'VIETQR'
                              ? row.vietqr_revenue
                              : row.total_revenue;
                        return (
                          <tr
                            key={row.date}
                            onClick={() => loadDayDetail(row.date)}
                            className={`border-b border-zinc-200 cursor-pointer transition-colors ${
                              isSelected ? 'bg-[#FFF3BF]' : 'hover:bg-[#FFFDF9]'
                            }`}
                          >
                            <td className="py-3 px-4 font-black whitespace-nowrap">
                              {formatVnDateLabel(row.date)}
                            </td>
                            <td className="py-3 px-3 text-right font-bold whitespace-nowrap">
                              {row.order_count}
                            </td>
                            {paymentFilter !== 'VIETQR' && (
                              <td className="py-3 px-3 text-right font-semibold text-emerald-800 whitespace-nowrap">
                                {formatVnd(row.cash_revenue)}
                              </td>
                            )}
                            {paymentFilter !== 'CASH' && (
                              <td className="py-3 px-3 text-right font-semibold text-sky-800 whitespace-nowrap">
                                {formatVnd(row.vietqr_revenue)}
                              </td>
                            )}
                            <td className="py-3 px-4 text-right font-black whitespace-nowrap">
                              {formatVnd(rowTotal)}
                            </td>
                            <td className="py-3 px-2 text-zinc-500">
                              <ChevronRight className="w-4 h-4" />
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {data && data.daily.length > 0 && (
                    <tfoot>
                      <tr className="bg-[#FFF8E7] border-t-2 border-[#18181B] font-black text-sm">
                        <td className="py-3 px-4 uppercase whitespace-nowrap">Tổng cộng</td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          {overview?.paid_orders_count ?? 0}
                        </td>
                        {paymentFilter !== 'VIETQR' && (
                          <td className="py-3 px-3 text-right text-emerald-800 whitespace-nowrap">
                            {formatVnd(cashRev)}
                          </td>
                        )}
                        {paymentFilter !== 'CASH' && (
                          <td className="py-3 px-3 text-right text-sky-800 whitespace-nowrap">
                            {formatVnd(qrRev)}
                          </td>
                        )}
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatVnd(
                            paymentFilter === 'CASH'
                              ? cashRev
                              : paymentFilter === 'VIETQR'
                                ? qrRev
                                : totalRev
                          )}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </section>

            {/* Secondary Table: Best-Selling Packages */}
            <section className="xl:col-span-4 neo-card-sm bg-white overflow-hidden">
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FBCFE8]" />
              <div className="px-4 py-3 border-b-2 border-[#18181B] bg-[#FFFDF9] flex items-center gap-2">
                <Package className="w-4 h-4" />
                <h2 className="font-black text-base uppercase">Thống kê theo gói chụp</h2>
              </div>

              <div className="p-3 space-y-2.5">
                {!data || data.by_package.length === 0 ? (
                  <div className="py-8 text-center text-xs font-semibold text-zinc-400">
                    Chưa có dữ liệu gói chụp trong khoảng này
                  </div>
                ) : (
                  data.by_package.map((pkg, idx) => {
                    const share =
                      totalRev > 0 ? Math.round((pkg.total_revenue / totalRev) * 100) : 0;
                    return (
                      <div
                        key={pkg.package_id || pkg.package_name}
                        className="neo-card-sm bg-[#FFFDF9] p-3 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-6 h-6 rounded-lg bg-[#FFE066] border border-[#18181B] text-xs font-black flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="font-black text-sm truncate">{pkg.package_name}</div>
                              <div className="text-[11px] font-semibold text-zinc-600 whitespace-nowrap">
                                {pkg.order_count} đơn · {share}% doanh thu
                              </div>
                            </div>
                          </div>
                          <div className="font-black text-sm whitespace-nowrap">
                            {formatVnd(pkg.total_revenue)}
                          </div>
                        </div>
                        <div className="w-full h-2 rounded-full bg-zinc-100 border border-[#18181B] overflow-hidden">
                          <div
                            className="h-full bg-[#FF9AA2]"
                            style={{ width: `${Math.max(4, share)}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[11px] font-semibold text-zinc-600">
                          <span className="whitespace-nowrap">TM: {formatVnd(pkg.cash_revenue)}</span>
                          <span className="whitespace-nowrap">QR: {formatVnd(pkg.vietqr_revenue)}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          {/* Day Drill-down Panel */}
          {selectedDay && (
            <section className="neo-card-sm bg-white overflow-hidden">
              <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-4 py-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-black text-base uppercase">
                    Danh sách đơn đã thu tiền — Ngày {formatVnDateLabel(selectedDay)}
                  </h3>
                  {dayDetail && (
                    <p className="text-xs font-bold text-zinc-800">
                      {filteredDayOrders.length} đơn hiển thị · Tiền mặt:{' '}
                      {formatVnd(dayDetail.summary.cash_revenue)} · VietQR:{' '}
                      {formatVnd(dayDetail.summary.vietqr_revenue)} · Tổng:{' '}
                      {formatVnd(dayDetail.summary.total_revenue)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDay(null);
                    setDayDetail(null);
                  }}
                  className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer hover:bg-[#FF9AA2]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="overflow-x-auto">
                {loadingDay ? (
                  <div className="p-6 text-center text-sm font-bold text-zinc-500">
                    Đang tải danh sách đơn...
                  </div>
                ) : filteredDayOrders.length === 0 ? (
                  <div className="p-6 text-center text-sm font-semibold text-zinc-400">
                    Không có đơn nào khớp bộ lọc trong ngày này.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b-2 border-[#18181B] bg-[#FFF8E7] text-xs font-black uppercase">
                        <th className="py-2.5 px-3 whitespace-nowrap">Giờ thu</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Mã đơn / PIN</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Khách hàng</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Gói chụp</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Phương thức / Đối soát</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Voucher</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Thực thu</th>
                        <th className="py-2.5 px-3 text-center whitespace-nowrap">Hóa đơn</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDayOrders.map((ord) => (
                        <tr key={ord.id} className="border-b border-zinc-200 hover:bg-[#FFFDF9]">
                          <td className="py-2.5 px-3 font-bold whitespace-nowrap">
                            {ord.paid_time_vn?.slice(0, 5) || formatClockTime(ord.paid_at)}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-black">{ord.order_code}</div>
                            <div className="text-[11px] font-bold text-zinc-500">
                              PIN: {formatPin(ord.pin_code)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold">{ord.customer_name}</div>
                            <div className="text-[11px] text-zinc-500">{ord.customer_phone}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold">{ord.package_name_snapshot}</div>
                            <div className="text-[11px] text-zinc-600">
                              {ord.people_count} người
                              {ord.extra_people_fee > 0
                                ? ` (+${formatVnd(ord.extra_people_fee)})`
                                : ''}
                              {ord.extra_prints_fee > 0
                                ? ` · In thêm +${formatVnd(ord.extra_prints_fee)}`
                                : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md border border-[#18181B] text-[11px] font-black whitespace-nowrap ${
                                ord.payment_method === 'VIETQR' ? 'bg-[#A5D8FF]' : 'bg-[#A7F3D0]'
                              }`}
                            >
                              {ord.payment_method === 'VIETQR' ? 'VietQR' : 'Tiền mặt'}
                            </span>
                            {(ord.transfer_code || ord.payment_reference) && (
                              <div className="text-[11px] font-semibold text-zinc-600 mt-0.5">
                                {[ord.transfer_code, ord.payment_reference]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                            {ord.approved_by && (
                              <div className="text-[10px] text-zinc-500">
                                Duyệt: {ord.approved_by}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {ord.discount_amount > 0 ? (
                              <span className="font-bold text-rose-700">
                                -{formatVnd(ord.discount_amount)}
                                {ord.voucher_code ? ` (${ord.voucher_code})` : ''}
                              </span>
                            ) : (
                              <span className="text-zinc-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-black whitespace-nowrap">
                            {formatVnd(ord.final_amount ?? ord.total_amount)}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onShowReceipt(ord)}
                              className="neo-btn bg-white px-2 py-1 text-[11px] inline-flex items-center gap-1"
                            >
                              <Receipt className="w-3 h-3" /> Xem
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
