import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Music,
  Pause,
  Play,
  VolumeX,
  X,
} from 'lucide-react';

export interface SlideshowItem {
  id: string;
  url: string;
  label: string;
  sublabel?: string;
}

interface AlbumSlideshowModalProps {
  open: boolean;
  items: SlideshowItem[];
  title: string;
  hasMusic: boolean;
  isMusicPlaying: boolean;
  onToggleMusic: () => void;
  onClose: () => void;
}

export function AlbumSlideshowModal({
  open,
  items,
  title,
  hasMusic,
  isMusicPlaying,
  onToggleMusic,
  onClose,
}: AlbumSlideshowModalProps) {
  const [index, setIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const touchStartXRef = useRef<number | null>(null);

  const safeIndex = useMemo(() => {
    if (items.length === 0) return 0;
    return ((index % items.length) + items.length) % items.length;
  }, [index, items.length]);

  useEffect(() => {
    if (!open) return;
    setIndex(0);
    setIsPlaying(true);
  }, [open]);

  useEffect(() => {
    if (!open || !isPlaying || items.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % items.length);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [open, isPlaying, items.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') setIndex((prev) => (prev + 1) % Math.max(1, items.length));
      else if (e.key === 'ArrowLeft')
        setIndex((prev) => (prev - 1 + Math.max(1, items.length)) % Math.max(1, items.length));
      else if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, items.length, onClose]);

  if (!open || items.length === 0) return null;

  const current = items[safeIndex];

  function handlePrev() {
    setIndex((prev) => (prev - 1 + items.length) % items.length);
  }

  function handleNext() {
    setIndex((prev) => (prev + 1) % items.length);
  }

  function handleTouchStart(e: React.TouchEvent) {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  }

  function handleTouchEnd(e: React.TouchEvent) {
    if (touchStartXRef.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const delta = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(delta) < 42) return;
    if (delta < 0) {
      handleNext();
    } else {
      handlePrev();
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Trình chiếu Slideshow Album"
      className="fixed inset-0 z-[70] bg-[#090A10]/95 backdrop-blur-sm text-white flex flex-col select-none"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top Bar */}
      <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-2 bg-gradient-to-b from-black/70 to-transparent">
        <div className="min-w-0">
          <div className="text-xs font-black truncate text-amber-200">{title}</div>
          <div className="text-[11px] font-bold text-zinc-300">
            {safeIndex + 1} / {items.length} · {current.label}
            {current.sublabel ? ` · ${current.sublabel}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {hasMusic && (
            <button
              type="button"
              onClick={onToggleMusic}
              aria-label={isMusicPlaying ? 'Tạm dừng nhạc nền' : 'Phát nhạc nền'}
              className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 flex items-center justify-center cursor-pointer"
            >
              {isMusicPlaying ? (
                <Music className="w-4 h-4 text-amber-300" />
              ) : (
                <VolumeX className="w-4 h-4 text-zinc-300" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng slideshow"
            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Progress Dots / Bar */}
      <div className="px-4 pb-2 flex gap-1">
        {items.slice(0, 24).map((item, idx) => (
          <button
            key={item.id}
            type="button"
            aria-label={`Xem ảnh ${idx + 1}`}
            onClick={() => setIndex(idx)}
            className={`h-1 flex-1 rounded-full transition-all cursor-pointer ${
              idx === safeIndex
                ? 'bg-amber-300'
                : idx < safeIndex
                  ? 'bg-white/55'
                  : 'bg-white/20'
            }`}
          />
        ))}
      </div>

      {/* Main Photo Stage */}
      <div className="flex-1 relative flex items-center justify-center px-3 py-2 overflow-hidden">
        <img
          key={current.id}
          src={current.url}
          alt={current.label}
          className="max-h-full max-w-full object-contain rounded-xl shadow-2xl"
        />

        {items.length > 1 && (
          <>
            <button
              type="button"
              onClick={handlePrev}
              aria-label="Ảnh trước"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 border border-white/20 flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={handleNext}
              aria-label="Ảnh tiếp theo"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 border border-white/20 flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="px-4 py-4 flex items-center justify-center gap-3 bg-gradient-to-t from-black/75 to-transparent">
        <button
          type="button"
          onClick={handlePrev}
          disabled={items.length <= 1}
          className="px-3.5 py-2 rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-40 text-xs font-bold flex items-center gap-1 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" /> Trước
        </button>

        <button
          type="button"
          onClick={() => setIsPlaying((p) => !p)}
          className="px-5 py-2.5 rounded-full bg-amber-300 text-[#18181B] text-xs font-black flex items-center gap-1.5 shadow-lg cursor-pointer"
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
          <span>{isPlaying ? 'Tạm dừng' : 'Tiếp tục'}</span>
        </button>

        <button
          type="button"
          onClick={handleNext}
          disabled={items.length <= 1}
          className="px-3.5 py-2 rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-40 text-xs font-bold flex items-center gap-1 cursor-pointer"
        >
          Sau <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
