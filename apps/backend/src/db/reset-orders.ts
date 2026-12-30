import { createDatabase } from './connection.js';
import { ensureOperationalDefaults } from './seed.js';
import { resetTransactionalData } from '../services/cleanup.service.js';

const db = createDatabase();
ensureOperationalDefaults(db);
const summary = resetTransactionalData(db, { cleanUploadFiles: true });

console.log('🧹 Đã dọn sạch dữ liệu giao dịch test/demo Selfbooth Studio:');
console.log(JSON.stringify(summary, null, 2));

const remaining = {
  rooms: (db.prepare('SELECT COUNT(*) AS c FROM rooms').get() as { c: number }).c,
  packages: (db.prepare('SELECT COUNT(*) AS c FROM packages').get() as { c: number }).c,
  frames: (db.prepare('SELECT COUNT(*) AS c FROM frames').get() as { c: number }).c,
  vouchers: (db.prepare('SELECT COUNT(*) AS c FROM vouchers').get() as { c: number }).c,
  presets: (db.prepare('SELECT COUNT(*) AS c FROM color_presets').get() as { c: number }).c,
  users: (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c,
  orders: (db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c,
};
console.log('✅ Cấu hình vận hành được giữ nguyên:', JSON.stringify(remaining));

db.close();
