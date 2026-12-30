import fs from 'node:fs';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';
import {
  generateTestPhotoPng,
  getPrinterSettings,
  normalizePaperSize,
  printPhotoFile,
  printReceiptTicket,
  savePrinterSettings,
  scanWindowsPrinters,
} from '../services/printer.service.js';

const updatePrinterSettingsSchema = z.object({
  photo_printer_name: z.string().max(200).optional(),
  photo_paper_size: z.enum(['4x6', '2x6', 'A4']).optional(),
  auto_print_photo: z.boolean().optional(),
  receipt_printer_name: z.string().max(200).optional(),
  auto_print_receipt: z.boolean().optional(),
});

const testPhotoSchema = z.object({
  printer_name: z.string().max(200).optional(),
  paper_size: z.enum(['4x6', '2x6', 'A4']).optional(),
});

const testReceiptSchema = z.object({
  printer_name: z.string().max(200).optional(),
});

export function createPrintersRouter(db: DatabaseSync): Router {
  const router = Router();

  /**
   * GET /api/admin/printers (OWNER only)
   * Scans installed Windows printers via PowerShell Get-Printer (5s timeout) and returns saved settings.
   */
  router.get('/', async (_req, res) => {
    const settings = getPrinterSettings(db);
    const { printers, warning } = await scanWindowsPrinters();
    res.json({
      printers,
      settings,
      scanned_at: new Date().toISOString(),
      warning,
    });
  });

  /**
   * PUT /api/admin/printers/settings (OWNER only)
   * Persists photo & receipt printer configuration into SQLite studios table.
   */
  router.put('/settings', (req, res) => {
    const parsed = updatePrinterSettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Cấu hình máy in không hợp lệ.',
      });
      return;
    }

    const settings = savePrinterSettings(db, parsed.data);
    res.json({ ok: true, settings });
  });

  /**
   * POST /api/admin/printers/test-photo (OWNER only)
   * Generates a 300 DPI calibration test image and sends it to the selected Windows photo printer.
   */
  router.post('/test-photo', async (req, res) => {
    const parsed = testPhotoSchema.safeParse(req.body ?? {});
    const saved = getPrinterSettings(db);
    const printerName = (parsed.success ? parsed.data.printer_name : undefined) ?? saved.photo_printer_name;
    const paperSize = normalizePaperSize(
      (parsed.success ? parsed.data.paper_size : undefined) ?? saved.photo_paper_size
    );

    if (!printerName.trim()) {
      res.status(400).json({
        error: 'Chưa chọn máy in ảnh vật lý. Vui lòng chọn một máy in Windows trước khi in thử.',
      });
      return;
    }

    const studio = db
      .prepare('SELECT name FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as { name?: string } | undefined;

    let tempFilePath: string | null = null;
    try {
      const generated = await generateTestPhotoPng({
        studioName: studio?.name || 'SNAPPEAK · SELFBOOTH STUDIO',
        paperSize,
      });
      tempFilePath = generated.filePath;

      const result = await printPhotoFile({
        imagePath: generated.filePath,
        printerName: printerName.trim(),
        paperSize,
        copies: 1,
      });

      if (!result.ok) {
        res.status(502).json({ ok: false, error: result.message, result });
        return;
      }

      res.json({ ok: true, message: result.message, result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi tạo hoặc gửi ảnh mẫu ra máy in.',
      });
    } finally {
      if (tempFilePath) {
        try {
          fs.unlinkSync(tempFilePath);
        } catch {
          // ignore
        }
      }
    }
  });

  /**
   * POST /api/admin/printers/test-receipt (OWNER only)
   * Prints a sample PIN receipt (PIN 123 456) to the selected thermal / A4 printer.
   */
  router.post('/test-receipt', async (req, res) => {
    const parsed = testReceiptSchema.safeParse(req.body ?? {});
    const saved = getPrinterSettings(db);
    const printerName = (parsed.success ? parsed.data.printer_name : undefined) ?? saved.receipt_printer_name;

    if (!printerName.trim()) {
      res.status(400).json({
        error: 'Chưa chọn máy in hóa đơn vật lý. Vui lòng chọn máy in nhiệt / A4 trước khi in thử.',
      });
      return;
    }

    const studio = db
      .prepare('SELECT name, address, phone FROM studios WHERE id = ?')
      .get(DEFAULT_STUDIO_ID) as { name?: string; address?: string; phone?: string } | undefined;

    const result = await printReceiptTicket({
      printerName: printerName.trim(),
      ticket: {
        studioName: studio?.name || 'SNAPPEAK · SELFBOOTH STUDIO',
        studioAddress: studio?.address || '',
        studioPhone: studio?.phone || '',
        orderCode: '#TEST-0001',
        customerName: 'Khách In Thử',
        packageName: 'Gói In Thử Khổ Giấy',
        durationMinutes: 15,
        includedPrints: 2,
        finalAmount: 150000,
        paymentMethod: 'CASH',
        pinCode: '123456',
        printedAt: new Date().toLocaleString('vi-VN', { hour12: false }),
        isTest: true,
      },
    });

    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.message, result });
      return;
    }

    res.json({ ok: true, message: result.message, result });
  });

  return router;
}
