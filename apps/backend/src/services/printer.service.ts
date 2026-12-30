import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import type {
  PhotoPaperSize,
  PrintExecutionResult,
  PrinterHealthStatus,
  PrinterSettings,
  SystemPrinterInfo,
} from '@selfbooth/shared';
import { RENDERS_UPLOAD_DIR } from '../db/connection.js';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import { getSanitizedStudio } from './drive-sync.service.js';
import { realtimeHub } from './realtime.service.js';

const POWERSHELL_BIN = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const SCAN_TIMEOUT_MS = 5000;
const PRINT_TIMEOUT_MS = 25000;

export interface ReceiptTicketData {
  studioName: string;
  studioAddress: string;
  studioPhone: string;
  orderCode: string;
  customerName: string;
  packageName: string;
  durationMinutes: number;
  includedPrints: number;
  finalAmount: number;
  paymentMethod: 'CASH' | 'VIETQR';
  pinCode: string;
  printedAt: string;
  isTest?: boolean;
}

function runPowerShell(
  args: string[],
  timeoutMs: number
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      POWERSHELL_BIN,
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', ...args],
      {
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || stdout || err.message || '').trim();
          reject(new Error(detail || 'Lỗi thực thi lệnh máy in Windows.'));
          return;
        }
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      }
    );
  });
}

function mapRawPrinterStatus(raw: unknown): { status: PrinterHealthStatus; label: string } {
  if (raw === null || raw === undefined) {
    return { status: 'ready', label: 'Normal' };
  }
  const str = String(raw).trim();
  const num = Number(str);

  // Windows MSFT_Printer PrinterStatus numeric enum values
  if (!Number.isNaN(num) && str !== '') {
    switch (num) {
      case 0: // Normal
      case 10: // Printing
      case 11: // Processing
      case 12: // Initializing
      case 13: // WarmingUp
      case 15: // Waiting
      case 19: // Busy
        return { status: 'ready', label: num === 0 ? 'Normal' : `Code ${num}` };
      case 1: // Paused
      case 8: // Offline
      case 17: // PowerSave
      case 24: // NotAvailable
        return { status: 'offline', label: num === 8 ? 'Offline' : 'Paused' };
      default:
        return { status: 'error', label: `Error (${num})` };
    }
  }

  const lower = str.toLowerCase();
  if (
    lower.includes('normal') ||
    lower.includes('idle') ||
    lower.includes('ready') ||
    lower.includes('printing') ||
    lower.includes('waiting') ||
    lower.includes('warmup') ||
    lower === '0'
  ) {
    return { status: 'ready', label: str || 'Normal' };
  }
  if (
    lower.includes('offline') ||
    lower.includes('paused') ||
    lower.includes('powersave') ||
    lower.includes('notavailable')
  ) {
    return { status: 'offline', label: str };
  }
  if (
    lower.includes('error') ||
    lower.includes('jam') ||
    lower.includes('paperout') ||
    lower.includes('paper') ||
    lower.includes('door') ||
    lower.includes('toner') ||
    lower.includes('intervention') ||
    lower.includes('fault')
  ) {
    return { status: 'error', label: str };
  }
  return { status: 'ready', label: str || 'Normal' };
}

export function normalizePaperSize(raw: unknown): PhotoPaperSize {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === '2X6') return '2x6';
  if (val === 'A4' || val === 'A4_SHEET') return 'A4';
  return '4x6';
}

export function getPrinterSettings(db: DatabaseSync): PrinterSettings {
  const row = db
    .prepare(
      `SELECT photo_printer_name, photo_paper_size, auto_print_photo,
              receipt_printer_name, auto_print_receipt
       FROM studios WHERE id = ?`
    )
    .get(DEFAULT_STUDIO_ID) as
    | {
        photo_printer_name?: string | null;
        photo_paper_size?: string | null;
        auto_print_photo?: number | null;
        receipt_printer_name?: string | null;
        auto_print_receipt?: number | null;
      }
    | undefined;

  return {
    photo_printer_name: String(row?.photo_printer_name ?? '').trim(),
    photo_paper_size: normalizePaperSize(row?.photo_paper_size),
    auto_print_photo: Boolean(row?.auto_print_photo),
    receipt_printer_name: String(row?.receipt_printer_name ?? '').trim(),
    auto_print_receipt: Boolean(row?.auto_print_receipt),
  };
}

export function savePrinterSettings(
  db: DatabaseSync,
  patch: Partial<PrinterSettings>
): PrinterSettings {
  const current = getPrinterSettings(db);
  const next: PrinterSettings = {
    photo_printer_name:
      patch.photo_printer_name !== undefined
        ? String(patch.photo_printer_name).trim()
        : current.photo_printer_name,
    photo_paper_size:
      patch.photo_paper_size !== undefined
        ? normalizePaperSize(patch.photo_paper_size)
        : current.photo_paper_size,
    auto_print_photo:
      patch.auto_print_photo !== undefined
        ? Boolean(patch.auto_print_photo)
        : current.auto_print_photo,
    receipt_printer_name:
      patch.receipt_printer_name !== undefined
        ? String(patch.receipt_printer_name).trim()
        : current.receipt_printer_name,
    auto_print_receipt:
      patch.auto_print_receipt !== undefined
        ? Boolean(patch.auto_print_receipt)
        : current.auto_print_receipt,
  };

  const displayName = next.photo_printer_name || 'Chỉ xuất file / In qua trình duyệt';

  db.prepare(
    `UPDATE studios
     SET photo_printer_name = ?,
         photo_paper_size = ?,
         auto_print_photo = ?,
         receipt_printer_name = ?,
         auto_print_receipt = ?,
         printer_name = ?,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(
    next.photo_printer_name,
    next.photo_paper_size,
    next.auto_print_photo ? 1 : 0,
    next.receipt_printer_name,
    next.auto_print_receipt ? 1 : 0,
    displayName,
    DEFAULT_STUDIO_ID
  );

  const studio = getSanitizedStudio(db);
  if (studio) {
    realtimeHub.emitAdmin('studio:updated', studio);
  }
  return next;
}

/**
 * Scans installed Windows printers using PowerShell Get-Printer with a strict 5s timeout.
 * Includes safe fallback when Print Spooler/CIM is restricted or no printers are installed.
 */
export async function scanWindowsPrinters(): Promise<{
  printers: SystemPrinterInfo[];
  warning: string | null;
}> {
  if (process.env.NODE_ENV === 'test') {
    return { printers: [], warning: null };
  }

  if (process.platform !== 'win32') {
    return {
      printers: [],
      warning: 'Máy chủ không chạy Windows — chỉ hỗ trợ chế độ xuất file / in qua trình duyệt.',
    };
  }

  const psCommand = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
    '$list = @(Get-Printer -ErrorAction Stop | Select-Object Name, PrinterStatus, PortName, Default);',
    'if ($list.Count -eq 0) { "[]" } else { ConvertTo-Json -InputObject $list -Depth 2 -Compress }',
  ].join(' ');

  try {
    const { stdout } = await runPowerShell(['-Command', psCommand], SCAN_TIMEOUT_MS);
    const trimmed = stdout.trim();
    if (!trimmed) {
      return { printers: [], warning: null };
    }
    const parsed = JSON.parse(trimmed) as unknown;
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const printers: SystemPrinterInfo[] = items
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const mapped = mapRawPrinterStatus(item.PrinterStatus);
        return {
          name: String(item.Name ?? '').trim(),
          status: mapped.status,
          raw_status: mapped.label,
          port_name: String(item.PortName ?? '').trim(),
          is_default: Boolean(item.Default),
        };
      })
      .filter((p) => p.name.length > 0);

    return { printers, warning: null };
  } catch (primaryErr) {
    // Fallback to .NET System.Drawing.Printing.PrinterSettings if Get-Printer CIM fails
    const fallbackCmd = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
      'Add-Type -AssemblyName System.Drawing;',
      '$def = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName;',
      '$list = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters | ForEach-Object { [PSCustomObject]@{ Name = $_; PrinterStatus = "Normal"; PortName = "Windows Spooler"; Default = ($_ -eq $def) } });',
      'if ($list.Count -eq 0) { "[]" } else { ConvertTo-Json -InputObject $list -Depth 2 -Compress }',
    ].join(' ');

    try {
      const { stdout } = await runPowerShell(['-Command', fallbackCmd], SCAN_TIMEOUT_MS);
      const trimmed = stdout.trim();
      if (!trimmed) return { printers: [], warning: null };
      const parsed = JSON.parse(trimmed) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const printers: SystemPrinterInfo[] = items
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          name: String(item.Name ?? '').trim(),
          status: 'ready' as PrinterHealthStatus,
          raw_status: 'Normal',
          port_name: String(item.PortName ?? 'Windows Spooler').trim(),
          is_default: Boolean(item.Default),
        }))
        .filter((p) => p.name.length > 0);
      return { printers, warning: null };
    } catch {
      const msg =
        primaryErr instanceof Error ? primaryErr.message : 'Không thể truy vấn dịch vụ in Windows.';
      return {
        printers: [],
        warning: `Không thể quét danh sách máy in Windows (${msg.slice(0, 140)}).`,
      };
    }
  }
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates a 300 DPI test calibration PNG with studio name, margin alignment grid, and color bars.
 */
export async function generateTestPhotoPng(options: {
  studioName: string;
  paperSize: PhotoPaperSize;
}): Promise<{ filePath: string; width: number; height: number }> {
  const dims =
    options.paperSize === '2x6'
      ? { width: 600, height: 1800 }
      : options.paperSize === 'A4'
        ? { width: 2480, height: 3508 }
        : { width: 1200, height: 1800 };

  const { width, height } = dims;
  const pad = Math.round(Math.min(width, height) * 0.045);
  const safePad = pad * 2;
  const cx = Math.round(width / 2);
  const cy = Math.round(height / 2);
  const scale = width / 1200;
  const titleSize = Math.max(26, Math.round(52 * scale));
  const subSize = Math.max(18, Math.round(28 * scale));
  const smallSize = Math.max(14, Math.round(22 * scale));

  const nowStr = new Date().toLocaleString('vi-VN', { hour12: false });
  const colors = ['#00AEEF', '#EC008C', '#FFF200', '#18181B', '#EF4444', '#22C55E', '#3B82F6', '#A7F3D0', '#FFE066', '#FBCFE8'];
  const barAreaW = width - safePad * 2;
  const barW = Math.floor(barAreaW / colors.length);
  const barH = Math.max(50, Math.round(110 * scale));
  const barY = Math.round(height * 0.62);

  const colorRects = colors
    .map(
      (hex, i) =>
        `<rect x="${safePad + i * barW}" y="${barY}" width="${barW}" height="${barH}" fill="${hex}" stroke="#18181B" stroke-width="2" />`
    )
    .join('\n');

  const graySteps = 8;
  const grayW = Math.floor(barAreaW / graySteps);
  const grayY = barY + barH + Math.round(28 * scale);
  const grayH = Math.max(36, Math.round(70 * scale));
  const grayRects = Array.from({ length: graySteps }, (_, i) => {
    const v = Math.round((i / (graySteps - 1)) * 255);
    return `<rect x="${safePad + i * grayW}" y="${grayY}" width="${grayW}" height="${grayH}" fill="rgb(${v},${v},${v})" stroke="#18181B" stroke-width="2" />`;
  }).join('\n');

  // Grid lines every 10%
  const gridLines: string[] = [];
  for (let i = 1; i < 10; i++) {
    const gx = Math.round((width * i) / 10);
    const gy = Math.round((height * i) / 10);
    gridLines.push(`<line x1="${gx}" y1="${pad}" x2="${gx}" y2="${height - pad}" stroke="#E4E4E7" stroke-width="2" />`);
    gridLines.push(`<line x1="${pad}" y1="${gy}" x2="${width - pad}" y2="${gy}" stroke="#E4E4E7" stroke-width="2" />`);
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="#FFFDF9" />
    ${gridLines.join('\n')}
    <!-- Outer trim border -->
    <rect x="${pad}" y="${pad}" width="${width - pad * 2}" height="${height - pad * 2}" fill="none" stroke="#18181B" stroke-width="6" />
    <!-- Inner safe zone border -->
    <rect x="${safePad}" y="${safePad}" width="${width - safePad * 2}" height="${height - safePad * 2}" fill="none" stroke="#3B82F6" stroke-width="4" stroke-dasharray="18 12" />
    <!-- Center crosshair -->
    <line x1="${cx - 60}" y1="${cy}" x2="${cx + 60}" y2="${cy}" stroke="#EF4444" stroke-width="4" />
    <line x1="${cx}" y1="${cy - 60}" x2="${cx}" y2="${cy + 60}" stroke="#EF4444" stroke-width="4" />
    <circle cx="${cx}" cy="${cy}" r="36" fill="none" stroke="#EF4444" stroke-width="4" />

    <!-- Header banner -->
    <rect x="${safePad}" y="${safePad + 20}" width="${width - safePad * 2}" height="${Math.round(180 * scale)}" rx="18" fill="#FFE066" stroke="#18181B" stroke-width="5" />
    <text x="${cx}" y="${safePad + Math.round(92 * scale)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${titleSize}" font-weight="900" fill="#18181B">${escapeXml(options.studioName)}</text>
    <text x="${cx}" y="${safePad + Math.round(150 * scale)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${subSize}" font-weight="700" fill="#18181B">TEST PRINT 300 DPI · ${escapeXml(options.paperSize)} (${width}x${height}px)</text>

    <!-- Color & Grayscale calibration bars -->
    <text x="${safePad}" y="${barY - 14}" font-family="Arial, sans-serif" font-size="${smallSize}" font-weight="800" fill="#18181B">COLOR &amp; ALIGNMENT CALIBRATION</text>
    ${colorRects}
    ${grayRects}

    <!-- Footer timestamp -->
    <text x="${cx}" y="${height - safePad - Math.round(30 * scale)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${smallSize}" font-weight="700" fill="#3F3F46">Printed: ${escapeXml(nowStr)}</text>
  </svg>`;

  const filePath = path.join(os.tmpdir(), `selfbooth_test_photo_${Date.now()}.png`);
  await sharp(Buffer.from(svg))
    .png()
    .withMetadata({ density: 300 })
    .toFile(filePath);

  return { filePath, width, height };
}

/**
 * Silent-prints a 300 DPI image file directly to a named Windows printer via .NET PrintDocument.
 */
export async function printPhotoFile(options: {
  imagePath: string;
  printerName: string;
  paperSize: PhotoPaperSize;
  copies?: number;
}): Promise<PrintExecutionResult> {
  const printerName = options.printerName.trim();
  if (!printerName) {
    return {
      ok: false,
      mode: 'browser_fallback',
      code: 'NO_PRINTER_CONFIGURED',
      message: 'Chưa cấu hình máy in ảnh vật lý (đang ở chế độ xuất file / trình duyệt).',
    };
  }

  if (!fs.existsSync(options.imagePath)) {
    return {
      ok: false,
      mode: 'error',
      code: 'NO_RENDERED_FILE',
      printer_name: printerName,
      message: 'Không tìm thấy file ảnh 300 DPI để gửi tới máy in.',
      error: 'Không tìm thấy file ảnh 300 DPI.',
    };
  }

  if (process.env.NODE_ENV === 'test') {
    return {
      ok: true,
      mode: 'spooler',
      printer_name: printerName,
      message: `[TEST] Đã đẩy lệnh in ảnh tới ${printerName}`,
    };
  }

  if (process.platform !== 'win32') {
    return {
      ok: false,
      mode: 'error',
      code: 'PRINT_ERROR',
      printer_name: printerName,
      message: 'In trực tiếp Windows Spooler chỉ hoạt động trên máy chủ Windows.',
      error: 'Unsupported OS for Windows Spooler',
    };
  }

  const copies = Math.max(1, Math.min(20, Math.floor(options.copies ?? 1)));
  const scriptPath = path.join(os.tmpdir(), `selfbooth_print_photo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.ps1`);

  const psScript = `
param(
  [string]$PrinterName,
  [string]$ImagePath,
  [string]$PaperSize,
  [int]$Copies
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# Check printer online status if Get-Printer is available
try {
  $pInfo = Get-Printer -Name $PrinterName -ErrorAction Stop
  $st = [string]$pInfo.PrinterStatus
  if ($st -match 'Offline|Error|PaperJam|PaperOut|DoorOpen|NoToner|2|4|5|8') {
    throw "Máy in '$PrinterName' đang ở trạng thái lỗi/ngoại tuyến ($st). Vui lòng kiểm tra cáp USB hoặc giấy in."
  }
} catch [Microsoft.Management.Infrastructure.CimException] {
  # Proceed to PrintDocument if CIM is unavailable
}

$pd = New-Object System.Drawing.Printing.PrintDocument
$pd.PrinterSettings.PrinterName = $PrinterName
if (-not $pd.PrinterSettings.IsValid) {
  throw "Không tìm thấy máy in '$PrinterName' trong Windows."
}
$pd.PrinterSettings.Copies = [int16]$Copies
$pd.PrintController = New-Object System.Drawing.Printing.StandardPrintController
$pd.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)

# Best-effort match requested paper size
$targetPattern = switch ($PaperSize) {
  'A4'  { 'A4' }
  '2x6' { '2x6|50x150|4x6|10x15|Postcard' }
  default { '4x6|10x15|100x150|Postcard|KG' }
}
foreach ($ps in $pd.PrinterSettings.PaperSizes) {
  if ($ps.PaperName -match $targetPattern) {
    $pd.DefaultPageSettings.PaperSize = $ps
    break
  }
}

$img = [System.Drawing.Image]::FromFile($ImagePath)
try {
  if ($img.Width -gt $img.Height) {
    $pd.DefaultPageSettings.Landscape = $true
  } else {
    $pd.DefaultPageSettings.Landscape = $false
  }

  $handler = [System.Drawing.Printing.PrintPageEventHandler]{
    param($sender, $e)
    $g = $e.Graphics
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

    $bounds = $e.PageBounds
    $scaleX = $bounds.Width / [double]$img.Width
    $scaleY = $bounds.Height / [double]$img.Height
    $ratio = [Math]::Min($scaleX, $scaleY)
    $drawW = [int][Math]::Round($img.Width * $ratio)
    $drawH = [int][Math]::Round($img.Height * $ratio)
    $drawX = $bounds.X + [int][Math]::Floor(($bounds.Width - $drawW) / 2)
    $drawY = $bounds.Y + [int][Math]::Floor(($bounds.Height - $drawH) / 2)

    $destRect = New-Object System.Drawing.Rectangle($drawX, $drawY, $drawW, $drawH)
    $g.DrawImage($img, $destRect)
    $e.HasMorePages = $false
  }
  $pd.add_PrintPage($handler)
  $pd.Print()
} finally {
  $img.Dispose()
  $pd.Dispose()
}
`;

  try {
    fs.writeFileSync(scriptPath, '\uFEFF' + psScript, 'utf8');
    await runPowerShell(
      [
        '-File',
        scriptPath,
        '-PrinterName',
        printerName,
        '-ImagePath',
        options.imagePath,
        '-PaperSize',
        options.paperSize,
        '-Copies',
        String(copies),
      ],
      PRINT_TIMEOUT_MS
    );
    return {
      ok: true,
      mode: 'spooler',
      printer_name: printerName,
      message: `Đã gửi lệnh in ảnh (${copies} bản · ${options.paperSize}) tới máy in ${printerName}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi đẩy lệnh xuống máy in ảnh.';
    return {
      ok: false,
      mode: 'error',
      code: 'PRINT_ERROR',
      printer_name: printerName,
      message: `Lỗi in ảnh (${printerName}): ${msg}`,
      error: msg,
    };
  } finally {
    try {
      fs.unlinkSync(scriptPath);
    } catch {
      // ignore temp cleanup errors
    }
  }
}

/**
 * Silent-prints a Vietnamese Unicode PIN & payment receipt directly to a thermal (K80/K58) or A4 Windows printer.
 */
export async function printReceiptTicket(options: {
  printerName: string;
  ticket: ReceiptTicketData;
}): Promise<PrintExecutionResult> {
  const printerName = options.printerName.trim();
  if (!printerName) {
    return {
      ok: false,
      mode: 'browser_fallback',
      code: 'NO_PRINTER_CONFIGURED',
      message: 'Chưa cấu hình máy in hóa đơn vật lý — dùng hộp thoại in trình duyệt.',
    };
  }

  if (process.env.NODE_ENV === 'test') {
    return {
      ok: true,
      mode: 'spooler',
      printer_name: printerName,
      message: `[TEST] Đã in phiếu PIN ${options.ticket.pinCode} tới ${printerName}`,
    };
  }

  if (process.platform !== 'win32') {
    return {
      ok: false,
      mode: 'error',
      code: 'PRINT_ERROR',
      printer_name: printerName,
      message: 'In trực tiếp Windows Spooler chỉ hoạt động trên máy chủ Windows.',
      error: 'Unsupported OS for Windows Spooler',
    };
  }

  const dataPath = path.join(
    os.tmpdir(),
    `selfbooth_receipt_data_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`
  );
  const scriptPath = path.join(
    os.tmpdir(),
    `selfbooth_print_receipt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.ps1`
  );

  const formattedPin =
    options.ticket.pinCode.length === 6
      ? `${options.ticket.pinCode.slice(0, 3)} ${options.ticket.pinCode.slice(3)}`
      : options.ticket.pinCode;

  const formattedAmount = `${new Intl.NumberFormat('vi-VN').format(options.ticket.finalAmount)} đ`;

  const payloadJson = JSON.stringify({
    studioName: options.ticket.studioName,
    studioAddress: options.ticket.studioAddress,
    studioPhone: options.ticket.studioPhone,
    orderCode: options.ticket.orderCode,
    customerName: options.ticket.customerName,
    packageName: options.ticket.packageName,
    durationMinutes: options.ticket.durationMinutes,
    includedPrints: options.ticket.includedPrints,
    formattedAmount,
    paymentLabel: options.ticket.paymentMethod === 'VIETQR' ? 'VietQR' : 'Tiền mặt',
    formattedPin,
    printedAt: options.ticket.printedAt,
    isTest: Boolean(options.ticket.isTest),
  });

  const psScript = `
param(
  [string]$PrinterName,
  [string]$DataPath
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

try {
  $pInfo = Get-Printer -Name $PrinterName -ErrorAction Stop
  $st = [string]$pInfo.PrinterStatus
  if ($st -match 'Offline|Error|PaperJam|PaperOut|DoorOpen|NoToner|2|4|5|8') {
    throw "Máy in hóa đơn '$PrinterName' đang ngoại tuyến hoặc báo lỗi ($st)."
  }
} catch [Microsoft.Management.Infrastructure.CimException] {
  # Proceed to PrintDocument
}

$data = Get-Content -Path $DataPath -Raw -Encoding UTF8 | ConvertFrom-Json

$pd = New-Object System.Drawing.Printing.PrintDocument
$pd.PrinterSettings.PrinterName = $PrinterName
if (-not $pd.PrinterSettings.IsValid) {
  throw "Không tìm thấy máy in '$PrinterName' trong Windows."
}
$pd.PrintController = New-Object System.Drawing.Printing.StandardPrintController
$pd.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(8, 8, 8, 8)

$handler = [System.Drawing.Printing.PrintPageEventHandler]{
  param($sender, $e)
  $g = $e.Graphics
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

  $availW = [Math]::Min($e.PageBounds.Width - 16, 300)
  $leftX = 8
  $y = 10

  $black = [System.Drawing.Brushes]::Black
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::Black, 1.5)
  $dashPen = New-Object System.Drawing.Pen([System.Drawing.Color]::Black, 1.2)
  $dashPen.DashStyle = [System.Drawing.Drawing2D.DashStyle]::Dash

  $centerFmt = New-Object System.Drawing.StringFormat
  $centerFmt.Alignment = [System.Drawing.StringAlignment]::Center

  $leftFmt = New-Object System.Drawing.StringFormat
  $leftFmt.Alignment = [System.Drawing.StringAlignment]::Near

  $fontTitle = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold)
  $fontSub = New-Object System.Drawing.Font('Segoe UI', 8, [System.Drawing.FontStyle]::Regular)
  $fontBold = New-Object System.Drawing.Font('Segoe UI', 9, [System.Drawing.FontStyle]::Bold)
  $fontPin = New-Object System.Drawing.Font('Segoe UI', 22, [System.Drawing.FontStyle]::Bold)

  # Studio Header
  $rect = New-Object System.Drawing.RectangleF($leftX, $y, $availW, 24)
  $g.DrawString($data.studioName, $fontTitle, $black, $rect, $centerFmt)
  $y += 22

  if ($data.studioAddress) {
    $rect = New-Object System.Drawing.RectangleF($leftX, $y, $availW, 26)
    $g.DrawString($data.studioAddress, $fontSub, $black, $rect, $centerFmt)
    $y += 22
  }
  if ($data.studioPhone) {
    $rect = New-Object System.Drawing.RectangleF($leftX, $y, $availW, 18)
    $g.DrawString("Hotline: " + $data.studioPhone, $fontSub, $black, $rect, $centerFmt)
    $y += 18
  }

  $g.DrawLine($dashPen, $leftX, $y, $leftX + $availW, $y)
  $y += 8

  $headerText = if ($data.isTest) { "PHIẾU IN THỬ MÃ PIN (TEST)" } else { "PHIẾU THANH TOÁN & MÃ PIN" }
  $rect = New-Object System.Drawing.RectangleF($leftX, $y, $availW, 20)
  $g.DrawString($headerText, $fontBold, $black, $rect, $centerFmt)
  $y += 22

  $lines = @(
    ("Mã đơn: " + $data.orderCode),
    ("Khách: " + $data.customerName),
    ("Gói: " + $data.packageName + " (" + $data.durationMinutes + " phút)"),
    ("Thanh toán: " + $data.formattedAmount + " (" + $data.paymentLabel + ")"),
    ("Giờ in: " + $data.printedAt)
  )
  foreach ($line in $lines) {
    $rect = New-Object System.Drawing.RectangleF($leftX, $y, $availW, 18)
    $g.DrawString($line, $fontSub, $black, $rect, $leftFmt)
    $y += 16
  }

  $y += 6
  # PIN Box
  $boxH = 74
  $g.DrawRectangle($pen, $leftX, $y, $availW, $boxH)
  $rect = New-Object System.Drawing.RectangleF($leftX, $y + 6, $availW, 18)
  $g.DrawString("MÃ PIN VÀO PHÒNG CHỤP", $fontBold, $black, $rect, $centerFmt)

  $rect = New-Object System.Drawing.RectangleF($leftX, $y + 24, $availW, 42)
  $g.DrawString($data.formattedPin, $fontPin, $black, $rect, $centerFmt)
  $y += $boxH + 10

  $rect = New-Object System.Drawing.RectangleF($leftX, $y, $availW, 34)
  $g.DrawString("Dùng được tại cả Phòng 1 & Phòng 2 (Hiệu lực 1 lần). Chúc bạn có ảnh thật xinh!", $fontSub, $black, $rect, $centerFmt)

  $fontTitle.Dispose()
  $fontSub.Dispose()
  $fontBold.Dispose()
  $fontPin.Dispose()
  $pen.Dispose()
  $dashPen.Dispose()
  $e.HasMorePages = $false
}

try {
  $pd.add_PrintPage($handler)
  $pd.Print()
} finally {
  $pd.Dispose()
}
`;

  try {
    fs.writeFileSync(dataPath, '\uFEFF' + payloadJson, 'utf8');
    fs.writeFileSync(scriptPath, '\uFEFF' + psScript, 'utf8');
    await runPowerShell(['-File', scriptPath, '-PrinterName', printerName, '-DataPath', dataPath], PRINT_TIMEOUT_MS);
    return {
      ok: true,
      mode: 'spooler',
      printer_name: printerName,
      message: `Đã in phiếu PIN (${formattedPin}) ra máy in ${printerName}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi đẩy lệnh xuống máy in hóa đơn.';
    return {
      ok: false,
      mode: 'error',
      code: 'PRINT_ERROR',
      printer_name: printerName,
      message: `Lỗi in phiếu PIN (${printerName}): ${msg}`,
      error: msg,
    };
  } finally {
    try {
      fs.unlinkSync(dataPath);
    } catch {
      // ignore
    }
    try {
      fs.unlinkSync(scriptPath);
    } catch {
      // ignore
    }
  }
}

function resolveRenderedImagePath(renderedImageUrl: string | null | undefined): string | null {
  if (!renderedImageUrl || !renderedImageUrl.startsWith('/uploads/renders/')) return null;
  const candidate = path.resolve(RENDERS_UPLOAD_DIR, path.basename(renderedImageUrl));
  if (!candidate.startsWith(path.resolve(RENDERS_UPLOAD_DIR) + path.sep)) return null;
  return fs.existsSync(candidate) ? candidate : null;
}

/**
 * Executes a central print_jobs entry directly to the configured Windows photo printer.
 * On hardware/spooler failure, marks job status='failed' with PRINT_ERROR and broadcasts toast to /admin.
 */
export async function executePrintJob(
  db: DatabaseSync,
  jobId: string
): Promise<{ ok: boolean; job: Record<string, unknown> | null; result: PrintExecutionResult }> {
  const jobRow = db
    .prepare(
      `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
       FROM print_jobs pj
       LEFT JOIN orders o ON o.id = pj.order_id
       WHERE pj.id = ?`
    )
    .get(jobId) as
    | {
        id: string;
        order_id: string;
        order_code?: string;
        customer_name?: string;
        paper_format: string;
        copies: number;
        rendered_image_url: string | null;
      }
    | undefined;

  if (!jobRow) {
    return {
      ok: false,
      job: null,
      result: {
        ok: false,
        mode: 'error',
        code: 'PRINT_ERROR',
        message: 'Không tìm thấy lệnh in.',
        error: 'Print job not found',
      },
    };
  }

  const settings = getPrinterSettings(db);
  if (!settings.photo_printer_name) {
    return {
      ok: true,
      job: jobRow as unknown as Record<string, unknown>,
      result: {
        ok: true,
        mode: 'browser_fallback',
        code: 'NO_PRINTER_CONFIGURED',
        message: 'Đang ở chế độ xuất file / in qua trình duyệt (chưa chọn máy in ảnh vật lý).',
      },
    };
  }

  const imagePath = resolveRenderedImagePath(jobRow.rendered_image_url);
  if (!imagePath) {
    const errText = 'PRINT_ERROR: Chưa có file ảnh ghép 300 DPI cho đơn này.';
    db.prepare(`UPDATE print_jobs SET status = 'failed', error_message = ? WHERE id = ?`).run(
      errText,
      jobId
    );
    const failedJob = db
      .prepare(
        `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
         FROM print_jobs pj LEFT JOIN orders o ON o.id = pj.order_id WHERE pj.id = ?`
      )
      .get(jobId) as Record<string, unknown>;
    realtimeHub.emitAdmin('print_job:updated', failedJob);
    realtimeHub.emitAdmin('order:updated', { id: jobRow.order_id });
    realtimeHub.emitAdmin('print:error', {
      order_id: jobRow.order_id,
      order_code: jobRow.order_code,
      job_id: jobId,
      error: errText,
    });
    return {
      ok: false,
      job: failedJob,
      result: {
        ok: false,
        mode: 'error',
        code: 'NO_RENDERED_FILE',
        printer_name: settings.photo_printer_name,
        message: errText,
        error: errText,
      },
    };
  }

  // Transition to 'printing'
  db.prepare(`UPDATE print_jobs SET status = 'printing', error_message = NULL WHERE id = ?`).run(jobId);
  const printingJob = db
    .prepare(
      `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
       FROM print_jobs pj LEFT JOIN orders o ON o.id = pj.order_id WHERE pj.id = ?`
    )
    .get(jobId) as Record<string, unknown>;
  realtimeHub.emitAdmin('print_job:updated', printingJob);

  const paperSize = normalizePaperSize(jobRow.paper_format || settings.photo_paper_size);
  const printRes = await printPhotoFile({
    imagePath,
    printerName: settings.photo_printer_name,
    paperSize,
    copies: jobRow.copies || 1,
  });

  if (!printRes.ok) {
    const errText = `PRINT_ERROR: ${printRes.error || printRes.message}`;
    db.prepare(`UPDATE print_jobs SET status = 'failed', error_message = ? WHERE id = ?`).run(
      errText,
      jobId
    );
    const failedJob = db
      .prepare(
        `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
         FROM print_jobs pj LEFT JOIN orders o ON o.id = pj.order_id WHERE pj.id = ?`
      )
      .get(jobId) as Record<string, unknown>;
    realtimeHub.emitAdmin('print_job:updated', failedJob);
    realtimeHub.emitAdmin('order:updated', { id: jobRow.order_id });
    realtimeHub.emitAdmin('print:error', {
      order_id: jobRow.order_id,
      order_code: jobRow.order_code,
      job_id: jobId,
      error: errText,
    });
    return { ok: false, job: failedJob, result: printRes };
  }

  // Mark job printed & update order status if all jobs for this order are printed
  db.prepare(
    `UPDATE print_jobs SET status = 'printed', error_message = NULL, printed_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(jobId);

  const pending = db
    .prepare(`SELECT COUNT(*) AS cnt FROM print_jobs WHERE order_id = ? AND status != 'printed'`)
    .get(jobRow.order_id) as { cnt: number };
  if (pending.cnt === 0) {
    db.prepare(
      `UPDATE orders
       SET status = 'printed',
           printed_at = datetime('now', 'localtime'),
           card_tint = '#E6FBF0',
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(jobRow.order_id);
  }

  const doneJob = db
    .prepare(
      `SELECT pj.*, o.order_code, o.pin_code, o.customer_name
       FROM print_jobs pj LEFT JOIN orders o ON o.id = pj.order_id WHERE pj.id = ?`
    )
    .get(jobId) as Record<string, unknown>;

  realtimeHub.emitAdmin('print_job:updated', doneJob);
  realtimeHub.emitAdmin('order:updated', { id: jobRow.order_id });
  realtimeHub.emitOrder(jobRow.order_id, 'order:updated', {
    id: jobRow.order_id,
    print_job: doneJob,
    status: pending.cnt === 0 ? 'printed' : undefined,
  });

  return { ok: true, job: doneJob, result: printRes };
}

/**
 * Loads an order and silent-prints its PIN receipt to the configured receipt printer.
 * If no receipt printer is configured, returns mode='browser_fallback'.
 */
export async function printOrderReceipt(
  db: DatabaseSync,
  orderId: string
): Promise<PrintExecutionResult> {
  const settings = getPrinterSettings(db);
  if (!settings.receipt_printer_name) {
    return {
      ok: true,
      mode: 'browser_fallback',
      code: 'NO_PRINTER_CONFIGURED',
      message: 'Chưa cấu hình máy in hóa đơn vật lý — mở hộp thoại in trình duyệt.',
    };
  }

  const order = db
    .prepare(
      `SELECT order_code, customer_name, package_name_snapshot, duration_minutes,
              included_prints, final_amount, total_amount, payment_method, pin_code
       FROM orders WHERE id = ? AND deleted_at IS NULL`
    )
    .get(orderId) as
    | {
        order_code: string;
        customer_name: string;
        package_name_snapshot: string;
        duration_minutes: number;
        included_prints: number;
        final_amount: number | null;
        total_amount: number;
        payment_method: 'CASH' | 'VIETQR';
        pin_code: string | null;
      }
    | undefined;

  if (!order || !order.pin_code) {
    return {
      ok: false,
      mode: 'error',
      code: 'PRINT_ERROR',
      message: 'Đơn hàng chưa có mã PIN hợp lệ để in phiếu.',
      error: 'Missing PIN code',
    };
  }

  const studio = db
    .prepare('SELECT name, address, phone FROM studios WHERE id = ?')
    .get(DEFAULT_STUDIO_ID) as { name?: string; address?: string; phone?: string } | undefined;

  const result = await printReceiptTicket({
    printerName: settings.receipt_printer_name,
    ticket: {
      studioName: studio?.name || 'SELFBOOTH STUDIO',
      studioAddress: studio?.address || '',
      studioPhone: studio?.phone || '',
      orderCode: order.order_code,
      customerName: order.customer_name,
      packageName: order.package_name_snapshot,
      durationMinutes: order.duration_minutes,
      includedPrints: order.included_prints,
      finalAmount: Number(order.final_amount ?? order.total_amount ?? 0),
      paymentMethod: order.payment_method,
      pinCode: order.pin_code,
      printedAt: new Date().toLocaleString('vi-VN', { hour12: false }),
    },
  });

  if (!result.ok && result.mode === 'error') {
    realtimeHub.emitAdmin('print:error', {
      order_id: orderId,
      order_code: order.order_code,
      error: `PRINT_ERROR: ${result.error || result.message}`,
    });
  }

  return result;
}

/**
 * Triggers automatic silent PIN receipt printing if auto_print_receipt is enabled.
 * Runs non-blocking so payment approval / POS checkout never stalls.
 */
export function triggerAutoPrintReceipt(db: DatabaseSync, orderId: string): void {
  const settings = getPrinterSettings(db);
  if (!settings.auto_print_receipt || !settings.receipt_printer_name) {
    return;
  }
  void printOrderReceipt(db, orderId).catch(() => {});
}

/**
 * Triggers automatic silent photo printing if auto_print_photo is enabled.
 * Runs non-blocking when customer submits a print request from phone.
 */
export function triggerAutoPrintPhoto(db: DatabaseSync, jobId: string): void {
  const settings = getPrinterSettings(db);
  if (!settings.auto_print_photo || !settings.photo_printer_name) {
    return;
  }
  void executePrintJob(db, jobId).catch(() => {});
}
