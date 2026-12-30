import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Loads `.env` files (root monorepo `.env` and `apps/backend/.env`) into `process.env`
 * without overriding variables already provided by the OS or shell.
 */
export function loadServerEnv(): string[] {
  const backendRoot = path.resolve(__dirname, '../..');
  const monorepoRoot = path.resolve(backendRoot, '../..');
  const candidates = [
    path.join(backendRoot, '.env'),
    path.join(monorepoRoot, '.env'),
  ];

  const loadedFiles: string[] = [];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = parseEnvContent(fs.readFileSync(filePath, 'utf-8'));
      for (const [k, v] of Object.entries(parsed)) {
        if (process.env[k] === undefined || process.env[k] === '') {
          process.env[k] = v;
        }
      }
      loadedFiles.push(filePath);
    } catch {
      // Non-fatal if unreadable
    }
  }

  return loadedFiles;
}
