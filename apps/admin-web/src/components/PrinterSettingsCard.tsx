import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FileText,
  Printer,
  RefreshCw,
  Save,
} from 'lucide-react';
import type {
  PhotoPaperSize,
  PrinterHealthStatus,
  PrinterSettings,
  SystemPrinterInfo,
} from '@selfbooth/shared';
import { api } from '../lib/api';

interface PrinterSettingsCardProps {
  onNotify: (msg: string) => void;
  onSaved?: () => void;
}

const PAPER_SIZE_OPTIONS: Array<{ value: PhotoPaperSize; label: string }> = [
  { value: '4x6', label: '4x6 (10x15cm)' },
  { value: '2x6', label: '2x6' },
  { value: 'A4', label: 'A4' },
];

function getPrinterStatusBadge(
  printerName: string,
  printers: SystemPrinterInfo[]
): { label: string; kind: PrinterHealthStatus | 'browser' } {
  if (!printerName) {
    return { label: 'Trình duyệt', kind: 'browser' };
  }
  const found = printers.find((p) => p.name === printerName);
  if (!found) {
    return { label: 'Ngoại tuyến', kind: 'offline' };
  }
  if (found.status === 'ready') {
    return { label: 'Sẵn sàng', kind: 'ready' };
  }
  if (found.status === 'error') {
    return { label: 'Đang lỗi', kind: 'error' };
  }
  return { label: 'Ngoại tuyến', kind: 'offline' };
}

function StatusPill({ status }: { status: { label: string; kind: PrinterHealthStatus | 'browser' } }) {
  if (status.kind === 'ready') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#A7F3D0] border-[1.5px] border-[#18181B] text-xs font-black text-emerald-950 shrink-0 whitespace-nowrap">
        <Check className="w-3.5 h-3.5 stroke-[3]" />
        <span>{status.label}</span>
      </span>
    );
  }
  if (status.kind === 'error') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FF9AA2] border-[1.5px] border-[#18181B] text-xs font-black text-rose-950 shrink-0 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5" />
        <span>{status.label}</span>
      </span>
    );
  }
  if (status.kind === 'browser') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FFF8E7] border-[1.5px] border-[#18181B] text-xs font-black text-zinc-700 shrink-0 whitespace-nowrap">
        <span>{status.label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-200 border-[1.5px] border-[#18181B] text-xs font-black text-zinc-700 shrink-0 whitespace-nowrap">
      <span>{status.label}</span>
    </span>
  );
}

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2.5 cursor-pointer select-none text-left"
    >
      <span
        className={`relative inline-flex h-6 w-11 items-center rounded-full border-2 border-[#18181B] transition-colors shrink-0 ${
          checked ? 'bg-[#A7F3D0]' : 'bg-white'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full border-2 border-[#18181B] bg-white transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0.5'
          }`}
        />
      </span>
      <span className="text-xs sm:text-[13px] font-bold text-[#18181B]">{label}</span>
    </button>
  );
}

export function PrinterSettingsCard({ onNotify, onSaved }: PrinterSettingsCardProps) {
  const [printers, setPrinters] = useState<SystemPrinterInfo[]>([]);
  const [settings, setSettings] = useState<PrinterSettings>({
    photo_printer_name: '',
    photo_paper_size: '4x6',
    auto_print_photo: false,
    receipt_printer_name: '',
    auto_print_receipt: false,
  });
  const [scanWarning, setScanWarning] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingPhoto, setTestingPhoto] = useState(false);
  const [testingReceipt, setTestingReceipt] = useState(false);

  const scanPrinters = useCallback(async (showToast = false) => {
    setScanning(true);
    try {
      const res = await api.getPrinters();
      setPrinters(res.printers ?? []);
      setSettings(res.settings);
      setScanWarning(res.warning ?? null);
      if (showToast) {
        onNotify(
          res.printers.length > 0
            ? `Đã quét thấy ${res.printers.length} máy in trên máy chủ Windows.`
            : 'Không tìm thấy máy in vật lý nào trên Windows (có thể dùng chế độ in qua trình duyệt).'
        );
      }
    } catch (err) {
      if (showToast) {
        onNotify(err instanceof Error ? err.message : 'Không thể quét danh sách máy in');
      }
    } finally {
      setScanning(false);
    }
  }, [onNotify]);

  useEffect(() => {
    scanPrinters(false);
  }, [scanPrinters]);

  async function handleSaveSettings(nextSettings?: PrinterSettings) {
    const payload = nextSettings ?? settings;
    setSaving(true);
    try {
      const res = await api.updatePrinterSettings(payload);
      setSettings(res.settings);
      onNotify('Đã lưu cấu hình máy in & in tự động!');
      onSaved?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu cấu hình máy in');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestPhoto() {
    if (!settings.photo_printer_name) {
      onNotify('Vui lòng chọn máy in ảnh Windows trước khi bấm In thử ảnh mẫu.');
      return;
    }
    setTestingPhoto(true);
    try {
      const res = await api.testPhotoPrinter({
        printer_name: settings.photo_printer_name,
        paper_size: settings.photo_paper_size,
      });
      onNotify(res.message || 'Đã gửi ảnh mẫu 300 DPI tới máy in!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'In thử ảnh mẫu thất bại');
    } finally {
      setTestingPhoto(false);
    }
  }

  async function handleTestReceipt() {
    if (!settings.receipt_printer_name) {
      onNotify('Vui lòng chọn máy in hóa đơn / nhiệt trước khi bấm In thử phiếu PIN.');
      return;
    }
    setTestingReceipt(true);
    try {
      const res = await api.testReceiptPrinter({
        printer_name: settings.receipt_printer_name,
      });
      onNotify(res.message || 'Đã gửi phiếu PIN mẫu (123 456) tới máy in!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'In thử phiếu PIN thất bại');
    } finally {
      setTestingReceipt(false);
    }
  }

  const photoStatus = getPrinterStatusBadge(settings.photo_printer_name, printers);
  const receiptStatus = getPrinterStatusBadge(settings.receipt_printer_name, printers);

  const photoHasMissingSaved =
    Boolean(settings.photo_printer_name) &&
    !printers.some((p) => p.name === settings.photo_printer_name);
  const receiptHasMissingSaved =
    Boolean(settings.receipt_printer_name) &&
    !printers.some((p) => p.name === settings.receipt_printer_name);

  return (
    <section className="neo-card-sm bg-white overflow-hidden">
      {/* Card Header */}
      <div className="px-5 py-4 border-b-2 border-[#18181B] flex items-center justify-between gap-3">
        <h2 className="font-black text-base uppercase tracking-tight">
          KẾT NỐI MÁY IN &amp; IN TỰ ĐỘNG
        </h2>
        <button
          type="button"
          disabled={scanning}
          onClick={() => scanPrinters(true)}
          className="neo-btn bg-white px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
          <span>{scanning ? 'Đang quét...' : 'Quét lại máy in'}</span>
        </button>
      </div>

      <div className="p-5 space-y-4">
        {scanWarning && (
          <div className="rounded-xl bg-[#FFF8E7] border-[1.5px] border-[#18181B] px-3 py-2 text-xs font-semibold text-zinc-700 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{scanWarning}</span>
          </div>
        )}

        {/* SUB-CARD 1: PHOTO PRINTER (300 DPI) */}
        <div className="rounded-2xl border-2 border-[#18181B] shadow-[3px_3px_0_#18181B] bg-white overflow-hidden">
          <div className="h-2.5 w-full bg-[#A5D8FF] border-b-[1.5px] border-[#18181B]" />
          <div className="p-4 space-y-3.5">
            <div className="font-black text-sm uppercase tracking-tight text-[#18181B]">
              1. MÁY IN ẢNH (300 DPI)
            </div>

            {/* Dropdown + Status */}
            <div className="flex items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <label className="block text-[11px] font-bold text-zinc-600 mb-1">
                  Chọn máy in ảnh (Windows)
                </label>
                <select
                  value={settings.photo_printer_name}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, photo_printer_name: e.target.value }))
                  }
                  className="neo-input w-full px-3 py-2 text-xs sm:text-sm font-bold bg-white"
                >
                  <option value="">Chỉ xuất file / In qua trình duyệt</option>
                  {photoHasMissingSaved && (
                    <option value={settings.photo_printer_name}>
                      {settings.photo_printer_name} (Ngoại tuyến)
                    </option>
                  )}
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                      {p.is_default ? ' (Mặc định)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pt-5">
                <StatusPill status={photoStatus} />
              </div>
            </div>

            {/* Paper Size Pills */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-zinc-700 mr-1">Khổ giấy in:</span>
              {PAPER_SIZE_OPTIONS.map((opt) => {
                const active = settings.photo_paper_size === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setSettings((prev) => ({ ...prev, photo_paper_size: opt.value }))
                    }
                    className={`px-3 py-1 rounded-full text-xs cursor-pointer transition-all ${
                      active
                        ? 'bg-white border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] font-black text-[#18181B]'
                        : 'bg-[#FFFDF9] border border-zinc-300 font-semibold text-zinc-600 hover:border-[#18181B]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Toggle + Test Photo Button */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <ToggleSwitch
                checked={settings.auto_print_photo}
                onChange={(next) =>
                  setSettings((prev) => ({ ...prev, auto_print_photo: next }))
                }
                label="Tự động in khi khách gửi"
              />

              <button
                type="button"
                disabled={testingPhoto}
                onClick={handleTestPhoto}
                className="neo-btn bg-[#FFE066] px-3.5 py-2 text-xs flex items-center gap-1.5 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{testingPhoto ? 'Đang in thử...' : 'In thử ảnh mẫu'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* SUB-CARD 2: RECEIPT & PIN PRINTER */}
        <div className="rounded-2xl border-2 border-[#18181B] shadow-[3px_3px_0_#18181B] bg-white overflow-hidden">
          <div className="h-2.5 w-full bg-[#FBCFE8] border-b-[1.5px] border-[#18181B]" />
          <div className="p-4 space-y-3.5">
            <div className="font-black text-sm uppercase tracking-tight text-[#18181B]">
              2. MÁY IN HÓA ĐƠN &amp; MÃ PIN
            </div>

            {/* Dropdown + Status */}
            <div className="flex items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <label className="block text-[11px] font-bold text-zinc-600 mb-1">
                  Chọn máy in nhiệt / A4
                </label>
                <select
                  value={settings.receipt_printer_name}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, receipt_printer_name: e.target.value }))
                  }
                  className="neo-input w-full px-3 py-2 text-xs sm:text-sm font-bold bg-white"
                >
                  <option value="">Chỉ in qua trình duyệt</option>
                  {receiptHasMissingSaved && (
                    <option value={settings.receipt_printer_name}>
                      {settings.receipt_printer_name} (Ngoại tuyến)
                    </option>
                  )}
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                      {p.is_default ? ' (Mặc định)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pt-5">
                <StatusPill status={receiptStatus} />
              </div>
            </div>

            {/* Toggle + Test Receipt Button */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <ToggleSwitch
                checked={settings.auto_print_receipt}
                onChange={(next) =>
                  setSettings((prev) => ({ ...prev, auto_print_receipt: next }))
                }
                label="Tự in phiếu PIN khi thu tiền"
              />

              <button
                type="button"
                disabled={testingReceipt}
                onClick={handleTestReceipt}
                className="neo-btn bg-white px-3.5 py-2 text-xs flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{testingReceipt ? 'Đang in thử...' : 'In thử phiếu PIN'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Save Button */}
        <button
          type="button"
          disabled={saving}
          onClick={() => handleSaveSettings()}
          className="neo-btn w-full bg-[#A7F3D0] py-2.5 text-sm flex items-center justify-center gap-2"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'Đang lưu cấu hình máy in...' : 'Lưu cấu hình máy in'}</span>
        </button>
      </div>
    </section>
  );
}
