import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  Heart,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Music,
  Pause,
  Play,
  Save,
  Share2,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AlbumThemeConfig,
  AlbumThemePreset,
  AlbumTrack,
  Studio,
} from '@selfbooth/shared';
import { api } from '../lib/api';

interface AlbumThemeSettingsCardProps {
  studio: Studio | null;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

const THEME_OPTIONS: Array<{
  value: AlbumThemePreset;
  label: string;
  desc: string;
  swatch: string;
}> = [
  {
    value: 'default',
    label: 'Mặc định Studio',
    desc: 'Lấp lánh tối giản, nền tối sang trọng',
    swatch: 'from-[#11121A] via-[#262335] to-[#0F1016]',
  },
  {
    value: 'new_year',
    label: 'Năm mới / Pháo hoa',
    desc: 'Hiệu ứng pháo hoa lễ hội nhẹ pin',
    swatch: 'from-[#0B0F20] via-[#231542] to-[#120D1F]',
  },
  {
    value: 'christmas',
    label: 'Giáng sinh',
    desc: 'Tuyết rơi dịu mắt & sắc ấm Noel',
    swatch: 'from-[#0A1914] via-[#251319] to-[#0E161A]',
  },
  {
    value: 'valentine',
    label: 'Valentine',
    desc: 'Trái tim hồng bay nhẹ lãng mạn',
    swatch: 'from-[#220B18] via-[#3A142B] to-[#150A14]',
  },
  {
    value: 'none',
    label: 'Tắt hiệu ứng',
    desc: 'Nền tối tĩnh / chỉ hiện ảnh bìa',
    swatch: 'from-[#151519] to-[#1F1F26]',
  },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function interpolatePreviewTitle(template: string, studioName: string): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const base =
    template.trim() || 'Những mảnh ghép xinh xẻo ngày {DD/MM} tại {studioName}';
  return base.replace(/\{DD\/MM\}/gi, `${dd}/${mm}`).replace(/\{studioName\}/gi, studioName);
}

export function AlbumThemeSettingsCard({
  studio,
  onRefresh,
  onNotify,
}: AlbumThemeSettingsCardProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingTrack, setUploadingTrack] = useState(false);
  const [busyTrackId, setBusyTrackId] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const [config, setConfig] = useState<AlbumThemeConfig>({
    album_theme: 'new_year',
    album_cover_url: null,
    album_title_template: 'Những mảnh ghép xinh xẻo ngày {DD/MM} tại {studioName}',
    album_music_enabled: true,
    album_enable_slideshow: true,
    album_enable_interactions: true,
    album_enable_share: true,
    default_track: null,
  });
  const [tracks, setTracks] = useState<AlbumTrack[]>([]);

  // New track upload form
  const [trackTitle, setTrackTitle] = useState('');
  const [trackArtist, setTrackArtist] = useState('');
  const [trackFile, setTrackFile] = useState<File | null>(null);
  const trackInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  const loadAlbumConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAlbumConfig();
      setConfig(res.config);
      setTracks(res.tracks);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải cấu hình giao diện Album');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadAlbumConfig();
  }, [loadAlbumConfig]);

  useEffect(() => {
    if (!previewOpen && previewAudioRef.current) {
      previewAudioRef.current.pause();
      setPreviewPlaying(false);
    }
  }, [previewOpen]);

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateAlbumConfig({
        album_theme: config.album_theme,
        album_title_template: config.album_title_template,
        album_music_enabled: config.album_music_enabled,
        album_enable_slideshow: config.album_enable_slideshow,
        album_enable_interactions: config.album_enable_interactions,
        album_enable_share: config.album_enable_share,
      });
      setConfig(res.config);
      setTracks(res.tracks);
      onNotify('✅ Đã lưu cấu hình Giao diện Album khách hàng!');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu cấu hình giao diện Album');
    } finally {
      setSaving(false);
    }
  }

  async function handleUploadCover(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCover(true);
    try {
      const res = await api.uploadAlbumCover(file);
      setConfig(res.config);
      setTracks(res.tracks);
      onNotify('✅ Đã cập nhật ảnh bìa Album khách!');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải ảnh bìa lên');
    } finally {
      setUploadingCover(false);
      if (coverInputRef.current) coverInputRef.current.value = '';
    }
  }

  async function handleDeleteCover() {
    setUploadingCover(true);
    try {
      const res = await api.deleteAlbumCover();
      setConfig(res.config);
      setTracks(res.tracks);
      onNotify('Đã gỡ ảnh bìa tùy chọn.');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa ảnh bìa');
    } finally {
      setUploadingCover(false);
    }
  }

  async function handleUploadTrack(e: React.FormEvent) {
    e.preventDefault();
    if (!trackFile) {
      onNotify('Vui lòng chọn file nhạc .mp3 (tối đa 15MB).');
      return;
    }
    if (trackFile.size > 15 * 1024 * 1024) {
      onNotify('File nhạc .mp3 vượt quá giới hạn 15MB.');
      return;
    }
    setUploadingTrack(true);
    try {
      const fallbackName = trackFile.name.replace(/\.mp3$/i, '').replace(/[_-]+/g, ' ').trim();
      const res = await api.uploadAlbumTrack({
        file: trackFile,
        title: trackTitle.trim() || fallbackName || 'Nhạc nền Studio',
        artist: trackArtist.trim(),
        is_default: tracks.length === 0,
      });
      setConfig(res.config);
      setTracks(res.tracks);
      setTrackTitle('');
      setTrackArtist('');
      setTrackFile(null);
      if (trackInputRef.current) trackInputRef.current.value = '';
      onNotify(`🎵 Đã tải lên bài nhạc "${res.track.title}"!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải file nhạc .mp3');
    } finally {
      setUploadingTrack(false);
    }
  }

  async function handleSetDefaultTrack(track: AlbumTrack) {
    setBusyTrackId(track.id);
    try {
      const res = await api.setDefaultAlbumTrack(track.id);
      setConfig(res.config);
      setTracks(res.tracks);
      onNotify(`🎵 Đã chọn "${track.title}" làm nhạc phát mặc định.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể đổi nhạc mặc định');
    } finally {
      setBusyTrackId(null);
    }
  }

  async function handleDeleteTrack(track: AlbumTrack) {
    setBusyTrackId(track.id);
    try {
      const res = await api.deleteAlbumTrack(track.id);
      setConfig(res.config);
      setTracks(res.tracks);
      onNotify(`Đã xóa bài nhạc "${track.title}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa bài nhạc');
    } finally {
      setBusyTrackId(null);
    }
  }

  function handleTogglePreviewAudio() {
    const el = previewAudioRef.current;
    if (!el || !config.default_track?.file_url) return;
    if (previewPlaying) {
      el.pause();
      setPreviewPlaying(false);
    } else {
      el.play()
        .then(() => setPreviewPlaying(true))
        .catch(() => setPreviewPlaying(false));
    }
  }

  if (loading) {
    return (
      <div className="neo-card bg-white p-8 flex items-center justify-center gap-2 text-sm font-bold text-zinc-600">
        <Loader2 className="w-4 h-4 animate-spin" /> Đang tải cấu hình Giao diện Album khách...
      </div>
    );
  }

  const studioName = studio?.name || 'SELFBOOTH STUDIO';
  const brandShort = studio?.brand_short || 'SELFBOOTH';
  const previewTitle = interpolatePreviewTitle(config.album_title_template, studioName);
  const activeSwatch =
    THEME_OPTIONS.find((t) => t.value === config.album_theme)?.swatch ??
    THEME_OPTIONS[1].swatch;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Left Card: Theme, Cover, Title Template & Feature Toggles */}
        <form onSubmit={handleSaveConfig} className="neo-card bg-white p-5 space-y-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-black uppercase flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-500" />
                Giao diện Album khách (/m/s/:sessionToken)
              </h2>
              <p className="text-xs font-medium text-zinc-600 mt-0.5">
                Tùy chỉnh bìa lễ hội, tiêu đề tự động và các tính năng tương tác trên điện thoại khách.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="neo-btn bg-[#FFE066] px-3.5 py-2 text-xs flex items-center gap-1.5 shrink-0"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Xem thử giao diện Album</span>
            </button>
          </div>

          {/* 1. Theme Preset Picker */}
          <div className="space-y-2">
            <label className="block text-xs font-black uppercase text-zinc-700">
              1. Chủ đề bìa &amp; hiệu ứng
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {THEME_OPTIONS.map((opt) => {
                const selected = config.album_theme === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, album_theme: opt.value }))}
                    className={`p-2.5 rounded-xl border-2 text-left flex items-center gap-2.5 cursor-pointer transition-all ${
                      selected
                        ? 'border-[#18181B] bg-[#FFF8E7] shadow-[2px_2px_0_#18181B]'
                        : 'border-zinc-300 bg-white hover:border-[#18181B]'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-lg border border-black/30 bg-gradient-to-br ${opt.swatch} shrink-0`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-black text-[#18181B] truncate">{opt.label}</div>
                      <div className="text-[11px] font-medium text-zinc-500 truncate">{opt.desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Cover Image Upload */}
          <div className="space-y-2 pt-1 border-t border-zinc-200">
            <label className="block text-xs font-black uppercase text-zinc-700">
              Ảnh bìa tùy chọn (tối đa 10MB)
            </label>
            <div className="flex items-center gap-3 flex-wrap">
              {config.album_cover_url ? (
                <div className="relative w-36 h-20 rounded-xl overflow-hidden border-2 border-[#18181B] shrink-0">
                  <img
                    src={config.album_cover_url}
                    alt="Ảnh bìa Album"
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div className="w-36 h-20 rounded-xl border-2 border-dashed border-zinc-300 bg-zinc-50 flex flex-col items-center justify-center text-[11px] font-bold text-zinc-400 shrink-0">
                  <ImageIcon className="w-5 h-5 mb-0.5" />
                  Chưa có ảnh bìa
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleUploadCover}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingCover}
                  onClick={() => coverInputRef.current?.click()}
                  className="neo-btn bg-white px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
                >
                  {uploadingCover ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>{config.album_cover_url ? 'Đổi ảnh bìa' : 'Tải ảnh bìa lên'}</span>
                </button>
                {config.album_cover_url && (
                  <button
                    type="button"
                    disabled={uploadingCover}
                    onClick={handleDeleteCover}
                    className="text-xs font-bold text-rose-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Gỡ ảnh bìa (dùng nền tối chủ đề)
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 2. Title Template */}
          <div className="space-y-1.5 pt-1 border-t border-zinc-200">
            <label className="block text-xs font-black uppercase text-zinc-700">
              2. Mẫu tiêu đề Album
            </label>
            <input
              type="text"
              maxLength={160}
              value={config.album_title_template}
              onChange={(e) =>
                setConfig((c) => ({ ...c, album_title_template: e.target.value }))
              }
              placeholder="Những mảnh ghép xinh xẻo ngày {DD/MM} tại {studioName}"
              className="neo-input w-full px-3 py-2 text-sm font-bold"
            />
            <p className="text-[11px] font-medium text-zinc-500">
              Hỗ trợ biến tự động: <code className="font-bold text-zinc-800">{'{DD/MM}'}</code> và{' '}
              <code className="font-bold text-zinc-800">{'{studioName}'}</code>. Xem trước:{' '}
              <strong className="text-[#18181B]">“{previewTitle}”</strong>
            </p>
          </div>

          {/* 4. Feature Switches */}
          <div className="space-y-2 pt-1 border-t border-zinc-200">
            <label className="block text-xs font-black uppercase text-zinc-700">
              4. Công tắc tính năng trên Album khách
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[
                {
                  key: 'album_music_enabled' as const,
                  label: 'Phát nhạc nền (.mp3)',
                  desc: 'Hiện trình phát nhạc mini trên bìa',
                },
                {
                  key: 'album_enable_slideshow' as const,
                  label: 'Chế độ Slideshow',
                  desc: 'Nút Play trình chiếu toàn màn hình',
                },
                {
                  key: 'album_enable_interactions' as const,
                  label: 'Thả tim & Lời nhắn',
                  desc: 'Hiện lượt xem, thả tim & gửi lời nhắn',
                },
                {
                  key: 'album_enable_share' as const,
                  label: 'Nút Chia sẻ',
                  desc: 'Cho phép khách copy / chia sẻ link',
                },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-2.5 p-2.5 rounded-xl border border-zinc-300 bg-[#FFFDF9] cursor-pointer hover:border-[#18181B]"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(config[item.key])}
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, [item.key]: e.target.checked }))
                    }
                    className="mt-0.5 w-4 h-4 accent-[#18181B]"
                  />
                  <div>
                    <div className="text-xs font-black text-[#18181B]">{item.label}</div>
                    <div className="text-[11px] font-medium text-zinc-500">{item.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              type="submit"
              disabled={saving}
              className="neo-btn bg-[#A7F3D0] px-5 py-2.5 text-sm flex items-center gap-2"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{saving ? 'Đang lưu...' : 'Lưu cấu hình Album'}</span>
            </button>
          </div>
        </form>

        {/* Right Card: 3. Background Music (.mp3) Library */}
        <div className="neo-card bg-white p-5 space-y-4 flex flex-col">
          <div>
            <h2 className="text-base font-black uppercase flex items-center gap-2">
              <Music className="w-4 h-4 text-rose-500" />
              3. Kho nhạc nền (.mp3)
            </h2>
            <p className="text-xs font-medium text-zinc-600 mt-0.5">
              Tải file nhạc <code>.mp3</code> (tối đa 15MB/bài) và chọn 1 bài phát mặc định trên trang Album khách.
            </p>
          </div>

          {/* Upload MP3 Form */}
          <form
            onSubmit={handleUploadTrack}
            className="rounded-xl border-2 border-[#18181B] bg-[#FFF8E7] p-3.5 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={trackTitle}
                onChange={(e) => setTrackTitle(e.target.value)}
                maxLength={120}
                placeholder="Tên bài hát (VD: Ngày Xuân Long Phụng Sum Vầy)"
                className="neo-input px-3 py-2 text-xs font-bold"
              />
              <input
                type="text"
                value={trackArtist}
                onChange={(e) => setTrackArtist(e.target.value)}
                maxLength={100}
                placeholder="Ca sĩ / Nguồn (không bắt buộc)"
                className="neo-input px-3 py-2 text-xs font-semibold"
              />
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <input
                ref={trackInputRef}
                type="file"
                accept=".mp3,audio/mpeg"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setTrackFile(f);
                  if (f && !trackTitle.trim()) {
                    setTrackTitle(f.name.replace(/\.mp3$/i, '').replace(/[_-]+/g, ' ').trim());
                  }
                }}
                className="text-xs font-bold text-zinc-700 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-[1.5px] file:border-[#18181B] file:bg-white file:text-xs file:font-black file:cursor-pointer"
              />

              <button
                type="submit"
                disabled={uploadingTrack || !trackFile}
                className="neo-btn bg-[#FFE066] px-4 py-2 text-xs flex items-center gap-1.5 shrink-0"
              >
                {uploadingTrack ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>{uploadingTrack ? 'Đang tải...' : 'Tải lên .mp3'}</span>
              </button>
            </div>
          </form>

          {/* Uploaded Tracks List */}
          <div className="flex-1 space-y-2">
            <div className="text-xs font-black uppercase text-zinc-600">
              Danh sách nhạc đã tải ({tracks.length} bài)
            </div>

            {tracks.length === 0 ? (
              <div className="rounded-xl border-2 border-dashed border-zinc-300 p-6 text-center text-xs font-semibold text-zinc-500">
                Chưa có bài nhạc nền nào. Hãy tải lên 1 file <code>.mp3</code> ở phía trên để bật trình phát nhạc mini trên Album khách!
              </div>
            ) : (
              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {tracks.map((track) => {
                  const isDefault = track.is_default === 1;
                  const busy = busyTrackId === track.id;
                  return (
                    <div
                      key={track.id}
                      className={`rounded-xl border-2 p-3 flex items-center justify-between gap-2.5 ${
                        isDefault
                          ? 'border-[#18181B] bg-[#E6FBF0]'
                          : 'border-zinc-300 bg-white'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <Music className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                          <span className="text-xs font-black text-[#18181B] truncate">
                            {track.title}
                          </span>
                          {isDefault && (
                            <span className="px-1.5 py-0.5 rounded bg-[#18181B] text-[#FFE066] text-[10px] font-black shrink-0 inline-flex items-center gap-0.5">
                              <CheckCircle2 className="w-2.5 h-2.5" /> Mặc định
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-semibold text-zinc-500 truncate mt-0.5">
                          {track.artist || 'Nhạc nền Studio'} · {formatBytes(track.size_bytes)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isDefault && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleSetDefaultTrack(track)}
                            className="neo-btn bg-white px-2.5 py-1.5 text-[11px] flex items-center gap-1"
                          >
                            <Star className="w-3 h-3 text-amber-500" />
                            <span>Chọn mặc định</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteTrack(track)}
                          aria-label={`Xóa bài ${track.title}`}
                          className="p-1.5 rounded-lg border-[1.5px] border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Mobile Album Preview Modal */}
      {previewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem thử giao diện Album khách"
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewOpen(false);
          }}
        >
          <div className="w-full max-w-[420px] bg-[#FFFDF9] border-2 border-[#18181B] rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-4 py-2.5 bg-[#FFE066] border-b-2 border-[#18181B] flex items-center justify-between">
              <span className="text-xs font-black uppercase text-[#18181B]">
                Xem thử Album trên điện thoại khách
              </span>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="w-7 h-7 rounded-lg bg-white border-[1.5px] border-[#18181B] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {config.album_music_enabled && config.default_track?.file_url && (
              <audio
                ref={previewAudioRef}
                src={config.default_track.file_url}
                loop
                onPause={() => setPreviewPlaying(false)}
                onPlay={() => setPreviewPlaying(true)}
              />
            )}

            {/* Simulated Festive Banner */}
            <div
              className={`relative overflow-hidden bg-gradient-to-b ${activeSwatch} text-white px-4 pt-3.5 pb-4 min-h-[242px] flex flex-col justify-between`}
            >
              {config.album_cover_url && (
                <img
                  src={config.album_cover_url}
                  alt=""
                  className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-35"
                />
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#14132C] via-black/25 to-black/35" />

              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-bold text-zinc-200">
                  #SB-9595
                </span>
                <span className="font-black text-sm bg-gradient-to-r from-[#A5F3FC] via-[#E9D5FF] to-[#F9A8D4] bg-clip-text text-transparent">
                  {brandShort}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-pink-400/20 text-pink-200 border border-pink-300/40 text-[10px] font-black">
                  ✨ Nhận ảnh
                </span>
              </div>

              <div className="relative z-10 my-2.5">
                {config.album_music_enabled && config.default_track ? (
                  <div className="inline-flex items-center gap-2 rounded-full bg-white/10 backdrop-blur-md border border-white/20 pl-1.5 pr-2 py-1">
                    <div className="w-7 h-7 rounded-full bg-[#F4D058] text-[#18181B] flex items-center justify-center shrink-0">
                      <Music className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0 pr-1">
                      <div className="text-[11px] font-extrabold truncate max-w-[150px]">
                        {config.default_track.title}
                      </div>
                      <div className="text-[10px] text-indigo-200/80 truncate max-w-[150px]">
                        {config.default_track.artist || studioName}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleTogglePreviewAudio}
                      className="w-7 h-7 rounded-full bg-white/15 border border-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {previewPlaying ? (
                        <Pause className="w-3 h-3 fill-current" />
                      ) : (
                        <Play className="w-3 h-3 fill-current ml-0.5" />
                      )}
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[10px] text-indigo-200 font-bold">
                    <Sparkles className="w-3 h-3 text-[#F4D058]" />
                    {config.album_music_enabled
                      ? 'Chưa tải bài nhạc .mp3 nào'
                      : 'Nhạc nền đang tắt'}
                  </div>
                )}
              </div>

              <div className="relative z-10 space-y-1.5">
                <h3 className="text-lg font-black leading-snug text-[#F7DC88]">
                  {previewTitle}
                </h3>
                <div className="text-[11px] font-semibold text-indigo-100/85">
                  Phòng 1 • {new Date().toLocaleDateString('vi-VN')} 14:30 •{' '}
                  {THEME_OPTIONS.find((t) => t.value === config.album_theme)?.label}
                </div>
              </div>
            </div>

            {/* Simulated Dark Action Bar */}
            <div className="px-3.5 py-2.5 bg-[#14132C] text-white flex items-center justify-between gap-2">
              {config.album_enable_interactions ? (
                <div className="flex items-center gap-2.5 text-[11px] font-bold text-indigo-100">
                  <span className="inline-flex items-center gap-1">
                    <Eye className="w-3.5 h-3.5" /> 142
                  </span>
                  <span className="inline-flex items-center gap-1 text-rose-400">
                    <Heart className="w-3.5 h-3.5 fill-rose-500" /> 36
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MessageCircle className="w-3.5 h-3.5" /> 8
                  </span>
                </div>
              ) : (
                <span className="text-[11px] font-bold text-indigo-200/80">12 ảnh gốc</span>
              )}

              <div className="flex items-center gap-1.5">
                {config.album_enable_share && (
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-white/10 border border-white/20 text-[10px] font-bold">
                    <Share2 className="w-3 h-3" /> Chia sẻ
                  </span>
                )}
                <span className="relative inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gradient-to-r from-[#F9DD73] to-[#EEBE43] text-[#18181B] text-[10px] font-black">
                  <Download className="w-3 h-3" /> Tải tất cả (.ZIP)
                  <span className="absolute -top-2 -right-1.5 px-1 rounded-full bg-[#18181B] text-[#F9DD73] border border-[#F9DD73]/60 text-[8px] font-black">
                    (12)
                  </span>
                </span>
                {config.album_enable_slideshow && (
                  <span className="w-9 h-9 rounded-full bg-gradient-to-br from-[#FCE37D] to-[#E5B232] text-[#18181B] flex flex-col items-center justify-center shadow">
                    <Play className="w-3 h-3 fill-current ml-0.5" />
                    <span className="text-[6px] font-black leading-none mt-0.5">Slideshow</span>
                  </span>
                )}
              </div>
            </div>

            {/* Simulated 2 Tabs */}
            <div className="p-3 bg-[#14132C] border-t border-white/10">
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#1F1D3D] border border-white/15">
                <div className="rounded-lg bg-gradient-to-r from-[#F9DD73] to-[#EEBE43] text-[#18181B] py-1.5 text-center text-[11px] font-black">
                  1. TẢI ẢNH &amp; DRIVE (12)
                </div>
                <div className="rounded-lg text-indigo-100 py-1.5 text-center text-[11px] font-bold">
                  2. TẢI ẢNH LÊN KHUNG &amp; IN
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
