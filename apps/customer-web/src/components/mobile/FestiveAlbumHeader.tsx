import {
  Camera,
  Clock,
  Download,
  Eye,
  Heart,
  MessageCircle,
  Music,
  Pause,
  Play,
  Share2,
  Sparkles,
  User,
} from 'lucide-react';
import type {
  AlbumEngagement,
  AlbumThemeConfig,
  AlbumThemePreset,
  MobileSessionPhase,
} from '@selfbooth/shared';
import { FestiveEffectsCanvas } from './FestiveEffectsCanvas';

interface FestiveAlbumHeaderProps {
  studioName: string;
  brandShort: string;
  orderCode: string;
  customerName: string;
  roomName: string;
  capturedAt: string;
  mobilePhase: MobileSessionPhase;
  editMinsLeft: number | null;
  photoCount: number;
  slideCount: number;
  zipUrl: string;
  albumTheme: AlbumThemeConfig;
  engagement: AlbumEngagement;
  isHearted: boolean;
  heartBusy: boolean;
  isMusicPlaying: boolean;
  onToggleMusic: () => void;
  onToggleHeart: () => void;
  onOpenMessages: () => void;
  onShare: () => void;
  onOpenSlideshow: () => void;
  onQuickSaveAll?: () => void;
}

const THEME_GRADIENTS: Record<AlbumThemePreset, string> = {
  new_year: 'from-[#0B0C1D] via-[#191438] to-[#14132C]',
  christmas: 'from-[#091714] via-[#22121D] to-[#121626]',
  valentine: 'from-[#1F0B1B] via-[#311129] to-[#161229]',
  default: 'from-[#101122] via-[#1D1B34] to-[#14132A]',
  none: 'from-[#131424] via-[#191A2E] to-[#141426]',
};

export function formatAlbumDateParts(raw: string): { ddmm: string; full: string } {
  const normalized = raw ? raw.replace(' ', 'T') : '';
  const d = normalized ? new Date(normalized) : new Date();
  const safeDate = Number.isNaN(d.getTime()) ? new Date() : d;
  const dd = String(safeDate.getDate()).padStart(2, '0');
  const mm = String(safeDate.getMonth() + 1).padStart(2, '0');
  const yyyy = safeDate.getFullYear();
  const hh = String(safeDate.getHours()).padStart(2, '0');
  const mi = String(safeDate.getMinutes()).padStart(2, '0');
  return {
    ddmm: `${dd}/${mm}`,
    full: `${dd}/${mm}/${yyyy} ${hh}:${mi}`,
  };
}

export function renderAlbumTitle(
  template: string,
  ddmm: string,
  studioName: string
): string {
  const base =
    template && template.trim()
      ? template.trim()
      : 'Những mảnh ghép xinh xẻo ngày {DD/MM} tại {studioName}';
  return base
    .replace(/\{DD\/MM\}/gi, ddmm)
    .replace(/\{studioName\}/gi, studioName);
}

export function FestiveAlbumHeader({
  studioName,
  brandShort,
  orderCode,
  customerName,
  roomName,
  capturedAt,
  mobilePhase,
  editMinsLeft,
  photoCount,
  slideCount,
  zipUrl,
  albumTheme,
  engagement,
  isHearted,
  heartBusy,
  isMusicPlaying,
  onToggleMusic,
  onToggleHeart,
  onOpenMessages,
  onShare,
  onOpenSlideshow,
  onQuickSaveAll,
}: FestiveAlbumHeaderProps) {
  const { ddmm, full } = formatAlbumDateParts(capturedAt);
  const displayTitle = renderAlbumTitle(albumTheme.album_title_template, ddmm, studioName);
  const gradientClass = THEME_GRADIENTS[albumTheme.album_theme] ?? THEME_GRADIENTS.new_year;
  const hasMusic = Boolean(albumTheme.album_music_enabled && albumTheme.default_track);

  const isPrinted = mobilePhase === 'printed';
  const isShooting = mobilePhase === 'shooting';

  return (
    <section className="bg-[#14132C] text-white">
      {/* Dark Festive Hero Banner (~250-285px on mobile so 2 tabs stay visible below) */}
      <div
        className={`relative overflow-hidden bg-gradient-to-b ${gradientClass} px-4 pt-3.5 pb-4 min-h-[248px] flex flex-col justify-between`}
      >
        {/* Optional Studio Cover Image */}
        {albumTheme.album_cover_url && (
          <img
            src={albumTheme.album_cover_url}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-35"
          />
        )}

        {/* Ambient Festive Glow + Readability Scrim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#14132C] via-black/25 to-black/35"
        />

        {/* Lightweight Battery-Friendly Canvas Theme Effect */}
        <FestiveEffectsCanvas theme={albumTheme.album_theme} />

        {/* Top Centered Brand Identity + Status Pill */}
        <div className="relative z-10 flex items-center justify-between gap-2">
          <span className="px-2 py-0.5 rounded-full bg-white/10 backdrop-blur-sm border border-white/15 text-[10px] font-bold text-zinc-200 truncate max-w-[110px]">
            {orderCode}
          </span>

          <div className="flex items-center gap-1.5 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#67E8F9] via-[#C084FC] to-[#F472B6] p-[1.5px] shrink-0 shadow-[0_0_12px_rgba(192,132,252,0.45)]">
              <div className="w-full h-full rounded-[10px] bg-[#14132C] flex items-center justify-center">
                <Camera className="w-3.5 h-3.5 text-[#F0ABFC]" />
              </div>
            </div>
            <span className="font-black text-sm tracking-tight bg-gradient-to-r from-[#A5F3FC] via-[#E9D5FF] to-[#F9A8D4] bg-clip-text text-transparent truncate">
              {brandShort}
            </span>
          </div>

          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
              isPrinted
                ? 'bg-emerald-400/20 text-emerald-200 border border-emerald-300/40'
                : mobilePhase === 'waiting_print'
                  ? 'bg-sky-400/20 text-sky-200 border border-sky-300/40'
                  : isShooting
                    ? 'bg-amber-300/20 text-amber-200 border border-amber-300/40'
                    : 'bg-pink-400/20 text-pink-200 border border-pink-300/40'
            }`}
          >
            {isPrinted
              ? '✓ Đã in'
              : mobilePhase === 'waiting_print'
                ? '🖨️ Chờ in'
                : isShooting
                  ? '📸 Đang chụp'
                  : '✨ Nhận ảnh'}
          </span>
        </div>

        {/* Floating Glassmorphic Mini Music Player Pill */}
        <div className="relative z-10 mt-3 mb-2">
          {hasMusic && albumTheme.default_track ? (
            <div className="inline-flex items-center gap-2.5 max-w-full rounded-full bg-white/10 backdrop-blur-md border border-white/20 pl-1.5 pr-2 py-1 shadow-lg">
              <div
                className={`w-7 h-7 rounded-full bg-[#F4D058] text-[#18181B] flex items-center justify-center shrink-0 ${
                  isMusicPlaying ? 'ring-2 ring-[#F4D058]/50' : ''
                }`}
              >
                <Music className="w-3.5 h-3.5" />
              </div>

              <div className="min-w-0 pr-1">
                <div className="text-[11px] font-extrabold text-white truncate leading-tight max-w-[165px]">
                  {albumTheme.default_track.title}
                </div>
                <div className="text-[10px] font-medium text-indigo-200/80 truncate leading-tight max-w-[165px]">
                  {albumTheme.default_track.artist || studioName}
                </div>
              </div>

              {/* Animated Equalizer Bars */}
              <div className="flex items-end gap-[2px] h-3.5 px-0.5 shrink-0" aria-hidden="true">
                <span
                  className={`w-[2px] rounded-full bg-[#F4D058] transition-all ${
                    isMusicPlaying ? 'h-3 animate-pulse' : 'h-1.5 opacity-50'
                  }`}
                />
                <span
                  className={`w-[2px] rounded-full bg-[#F472B6] transition-all ${
                    isMusicPlaying ? 'h-3.5 animate-pulse' : 'h-2 opacity-50'
                  }`}
                />
                <span
                  className={`w-[2px] rounded-full bg-[#67E8F9] transition-all ${
                    isMusicPlaying ? 'h-2.5 animate-pulse' : 'h-1 opacity-50'
                  }`}
                />
              </div>

              <button
                type="button"
                onClick={onToggleMusic}
                aria-label={isMusicPlaying ? 'Tạm dừng nhạc nền' : 'Phát nhạc nền'}
                className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-95"
              >
                {isMusicPlaying ? (
                  <Pause className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3 h-3 fill-current ml-0.5" />
                )}
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/8 border border-white/15 text-[10px] font-bold text-indigo-200">
              <Sparkles className="w-3 h-3 text-[#F4D058]" />
              <span>Album Khoảnh Khắc · {photoCount} tấm ảnh gốc</span>
            </div>
          )}
        </div>

        {/* Golden Friendly Hero Title + Studio / Timestamp Line */}
        <div className="relative z-10 space-y-2">
          <h1 className="text-[19px] sm:text-[21px] font-black leading-snug tracking-tight text-[#F7DC88] drop-shadow-[0_2px_8px_rgba(0,0,0,0.65)]">
            {displayTitle}
          </h1>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-indigo-100/85">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-4 rounded-full bg-[#F4D058] text-[#18181B] inline-flex items-center justify-center shrink-0">
                <User className="w-2.5 h-2.5 stroke-[2.75]" />
              </span>
              <span className="font-bold text-white truncate max-w-[140px]">
                {customerName}
              </span>
            </span>
            <span className="text-white/40">•</span>
            <span>{roomName}</span>
            <span className="text-white/40">•</span>
            <span>{full}</span>
            {!isShooting && !isPrinted && editMinsLeft !== null && (
              <>
                <span className="text-white/40">•</span>
                <span className="inline-flex items-center gap-0.5 text-emerald-300 font-bold">
                  <Clock className="w-3 h-3" /> {editMinsLeft}p
                </span>
              </>
            )}
            <Sparkles className="w-3 h-3 text-[#F7DC88]/80 shrink-0" />
          </div>
        </div>
      </div>

      {/* Quick Action Bar right below Banner (Seamless Dark Festive Bar) */}
      <div className="px-3.5 pt-2 pb-3 flex items-center justify-between gap-2 bg-[#14132C]">
        {/* Left: View / Heart / Message counters */}
        {albumTheme.album_enable_interactions ? (
          <div className="flex items-center gap-2.5 text-xs font-bold text-indigo-100/90">
            <span
              title="Lượt xem album"
              className="inline-flex items-center gap-1"
            >
              <Eye className="w-3.5 h-3.5 text-indigo-200/80" />
              <span>{engagement.view_count}</span>
            </span>

            <button
              type="button"
              disabled={heartBusy}
              onClick={onToggleHeart}
              aria-label="Thả tim album"
              className={`inline-flex items-center gap-1 transition-transform active:scale-90 cursor-pointer ${
                isHearted ? 'text-rose-400' : 'text-indigo-100/90 hover:text-rose-300'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${isHearted ? 'fill-rose-500 text-rose-500' : ''}`} />
              <span>{engagement.heart_count}</span>
            </button>

            <button
              type="button"
              onClick={onOpenMessages}
              aria-label="Xem và gửi lời nhắn"
              className="inline-flex items-center gap-1 text-indigo-100/90 hover:text-[#F7DC88] cursor-pointer"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>{engagement.message_count}</span>
            </button>
          </div>
        ) : (
          <div className="text-[11px] font-bold text-indigo-200/80">
            {photoCount} ảnh gốc
          </div>
        )}

        {/* Right: Share + Download All (.ZIP) with (N) badge + Golden Circular Slideshow Play */}
        <div className="flex items-center gap-2 ml-auto">
          {albumTheme.album_enable_share && (
            <button
              type="button"
              onClick={onShare}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/18 border border-white/20 text-[11px] font-bold text-white cursor-pointer transition-colors"
            >
              <Share2 className="w-3 h-3" />
              <span>Chia sẻ</span>
            </button>
          )}

          {photoCount > 0 && (
            onQuickSaveAll ? (
              <button
                type="button"
                onClick={onQuickSaveAll}
                className="relative inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-gradient-to-r from-[#F9DD73] to-[#EEBE43] text-[11px] font-black text-[#18181B] shadow-[0_2px_10px_rgba(244,208,88,0.3)] hover:brightness-105 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Lưu ảnh</span>
                <span className="absolute -top-2 -right-1.5 px-1.5 py-0.2 rounded-full bg-[#18181B] text-[#F9DD73] border border-[#F9DD73]/70 text-[9px] font-black leading-tight shadow">
                  ({photoCount})
                </span>
              </button>
            ) : (
              <a
                href={zipUrl}
                download
                className="relative inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-gradient-to-r from-[#F9DD73] to-[#EEBE43] text-[11px] font-black text-[#18181B] no-underline shadow-[0_2px_10px_rgba(244,208,88,0.3)] hover:brightness-105"
              >
                <Download className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Lưu ảnh</span>
                <span className="absolute -top-2 -right-1.5 px-1.5 py-0.2 rounded-full bg-[#18181B] text-[#F9DD73] border border-[#F9DD73]/70 text-[9px] font-black leading-tight shadow">
                  ({photoCount})
                </span>
              </a>
            )
          )}

          {albumTheme.album_enable_slideshow && slideCount > 0 && (
            <button
              type="button"
              onClick={onOpenSlideshow}
              title="Mở Slideshow toàn màn hình"
              aria-label="Phát Slideshow"
              className="w-11 h-11 rounded-full bg-gradient-to-br from-[#FCE37D] to-[#E5B232] text-[#18181B] ring-2 ring-[#FCE37D]/40 shadow-[0_0_14px_rgba(252,227,125,0.45)] flex flex-col items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-95"
            >
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              <span className="text-[7px] font-black leading-none mt-0.5 tracking-tight">
                Slideshow
              </span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
