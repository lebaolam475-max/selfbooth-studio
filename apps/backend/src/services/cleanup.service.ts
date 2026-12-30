import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { PHOTOS_UPLOAD_DIR, RENDERS_UPLOAD_DIR } from '../db/connection.js';

export interface CleanupSummary {
  deleted_orders: number;
  deleted_print_jobs: number;
  deleted_photos: number;
  deleted_voucher_usages: number;
  deleted_camera_logs: number;
  deleted_webhook_events: number;
  removed_photo_entries: number;
  removed_render_entries: number;
}

function clearDirectoryContents(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  const entries = fs.readdirSync(dirPath);
  let removed = 0;
  for (const name of entries) {
    const full = path.join(dirPath, name);
    fs.rmSync(full, { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}

/**
 * Deletes all transactional/demo data (orders, print jobs, photos, voucher usages,
 * camera logs, webhook events, and temporary photo/render files), while preserving
 * operational config: rooms (Phòng 1 & 2), packages, frames, studio settings, users,
 * vouchers (used_count reset to 0), and LUT color presets.
 */
export function resetTransactionalData(
  db: DatabaseSync,
  options?: { cleanUploadFiles?: boolean }
): CleanupSummary {
  const cleanFiles = options?.cleanUploadFiles !== false;

  let deletedOrders = 0;
  let deletedPrintJobs = 0;
  let deletedPhotos = 0;
  let deletedVoucherUsages = 0;
  let deletedCameraLogs = 0;
  let deletedWebhookEvents = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    deletedPrintJobs = Number(db.prepare('DELETE FROM print_jobs').run().changes ?? 0);
    deletedPhotos = Number(db.prepare('DELETE FROM photos').run().changes ?? 0);
    deletedVoucherUsages = Number(db.prepare('DELETE FROM voucher_usages').run().changes ?? 0);
    deletedCameraLogs = Number(db.prepare('DELETE FROM camera_logs').run().changes ?? 0);
    deletedWebhookEvents = Number(db.prepare('DELETE FROM payment_webhook_events').run().changes ?? 0);
    deletedOrders = Number(db.prepare('DELETE FROM orders').run().changes ?? 0);
    db.prepare('DELETE FROM shifts').run();

    // Reset rooms to idle & release any active order references
    db.prepare(
      `UPDATE rooms
       SET live_status = 'idle',
           current_order_id = NULL,
           updated_at = datetime('now', 'localtime')`
    ).run();

    // Reset voucher usage counters & event print counters
    db.prepare(
      `UPDATE vouchers
       SET used_count = 0,
           updated_at = datetime('now', 'localtime')`
    ).run();
    db.prepare(`UPDATE events SET printed_count = 0`).run();

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }

  let removedPhotoEntries = 0;
  let removedRenderEntries = 0;
  if (cleanFiles) {
    removedPhotoEntries = clearDirectoryContents(PHOTOS_UPLOAD_DIR);
    removedRenderEntries = clearDirectoryContents(RENDERS_UPLOAD_DIR);
  }

  return {
    deleted_orders: deletedOrders,
    deleted_print_jobs: deletedPrintJobs,
    deleted_photos: deletedPhotos,
    deleted_voucher_usages: deletedVoucherUsages,
    deleted_camera_logs: deletedCameraLogs,
    deleted_webhook_events: deletedWebhookEvents,
    removed_photo_entries: removedPhotoEntries,
    removed_render_entries: removedRenderEntries,
  };
}
