import type { DatabaseSync } from 'node:sqlite';
import type {
  AlbumEngagement,
  AlbumMessage,
  AlbumThemeConfig,
  AlbumThemePreset,
  AlbumTrack,
} from '@selfbooth/shared';
import { DEFAULT_STUDIO_ID } from '../db/seed.js';

export const DEFAULT_ALBUM_TITLE_TEMPLATE =
  'Những mảnh ghép xinh xẻo ngày {DD/MM} tại {studioName}';

const VALID_THEMES = new Set<AlbumThemePreset>([
  'default',
  'new_year',
  'christmas',
  'valentine',
  'none',
]);

export function normalizeAlbumTheme(raw: unknown): AlbumThemePreset {
  const s = String(raw ?? '').trim() as AlbumThemePreset;
  return VALID_THEMES.has(s) ? s : 'new_year';
}

export function listAlbumTracks(db: DatabaseSync): AlbumTrack[] {
  return db
    .prepare(
      `SELECT id, studio_id, title, artist, file_url, size_bytes, is_default, created_at
       FROM album_tracks
       WHERE studio_id = ?
       ORDER BY is_default DESC, created_at DESC`
    )
    .all(DEFAULT_STUDIO_ID) as unknown as AlbumTrack[];
}

export function getAlbumThemeConfig(db: DatabaseSync): AlbumThemeConfig {
  const row = db
    .prepare(
      `SELECT album_theme, album_cover_url, album_title_template,
              album_music_enabled, album_enable_slideshow,
              album_enable_interactions, album_enable_share
       FROM studios
       WHERE id = ?`
    )
    .get(DEFAULT_STUDIO_ID) as
    | {
        album_theme?: string | null;
        album_cover_url?: string | null;
        album_title_template?: string | null;
        album_music_enabled?: number | null;
        album_enable_slideshow?: number | null;
        album_enable_interactions?: number | null;
        album_enable_share?: number | null;
      }
    | undefined;

  const defaultTrack = db
    .prepare(
      `SELECT id, studio_id, title, artist, file_url, size_bytes, is_default, created_at
       FROM album_tracks
       WHERE studio_id = ?
       ORDER BY is_default DESC, created_at DESC
       LIMIT 1`
    )
    .get(DEFAULT_STUDIO_ID) as AlbumTrack | undefined;

  const titleTemplate =
    row?.album_title_template && row.album_title_template.trim()
      ? row.album_title_template.trim()
      : DEFAULT_ALBUM_TITLE_TEMPLATE;

  return {
    album_theme: normalizeAlbumTheme(row?.album_theme),
    album_cover_url: row?.album_cover_url ? String(row.album_cover_url) : null,
    album_title_template: titleTemplate,
    album_music_enabled: Number(row?.album_music_enabled ?? 1) === 1,
    album_enable_slideshow: Number(row?.album_enable_slideshow ?? 1) === 1,
    album_enable_interactions: Number(row?.album_enable_interactions ?? 1) === 1,
    album_enable_share: Number(row?.album_enable_share ?? 1) === 1,
    default_track: defaultTrack ?? null,
  };
}

export function getOrderAlbumEngagement(db: DatabaseSync, orderId: string): AlbumEngagement {
  const counts = db
    .prepare(
      `SELECT COALESCE(album_view_count, 0) AS view_count,
              COALESCE(album_heart_count, 0) AS heart_count
       FROM orders
       WHERE id = ?`
    )
    .get(orderId) as { view_count: number; heart_count: number } | undefined;

  const messages = db
    .prepare(
      `SELECT id, order_id, author_name, content, created_at
       FROM album_messages
       WHERE order_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 50`
    )
    .all(orderId) as unknown as AlbumMessage[];

  const totalRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM album_messages WHERE order_id = ?')
    .get(orderId) as { cnt: number } | undefined;

  return {
    view_count: Number(counts?.view_count ?? 0),
    heart_count: Number(counts?.heart_count ?? 0),
    message_count: Number(totalRow?.cnt ?? messages.length),
    messages,
  };
}

/**
 * Strips HTML tags, angle brackets, and control characters to prevent XSS in guestbook messages.
 */
export function sanitizePlainText(input: string, maxLength: number): string {
  return input
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}
