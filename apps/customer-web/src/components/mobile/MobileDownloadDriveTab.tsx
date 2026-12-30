import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CheckSquare,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Info,
  Layers,
  Loader2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { MobileDriveSyncInfo, Order, Photo } from '@selfbooth/shared';
import { mobileSessionApi } from '../../lib/api';

interface MobileDownloadDriveTabProps {
  order: Order;
  photos: Photo[];
  driveSync: MobileDriveSyncInfo;
  selectedPhotoIds: string[];
  onToggleSelectPhoto: (photoId: string) => void;
  onSelectAllPhotos: () => void;
  onClearSelectedPhotos: () => void;
  onGoToFrameTab: () => void;
  onToast: (message: string) => void;
}

interface PhotoWithNumber {
  photo: Photo;
  photoNumber: number;
}

interface SaveBatch {
  index: number;
  label: string;
  items: PhotoWithNumber[];
}

const MAX_BATCH_SIZE = 10;
const SEQUENTIAL_DELAY_MS = 400;

function isIosHttpContext(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const isHttp = window.location.protocol === 'http:';
  if (!isHttp) return false;
  const ua = navigator.userAgent || '';
  const isIosUa = /iPad|iPhone|iPod/i.test(ua);
  const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isIosUa || isIpadOs;
}

function canUseNativeFileShare(files: File[]): boolean {
  try {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files })
    );
  } catch {
    return false;
  }
}

async function fetchImageAsFile(url: string, photoNumber: number): Promise<File> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Không thể tải file ảnh.');
  const blob = await res.blob();
  const isPng = blob.type === 'image/png' || url.toLowerCase().endsWith('.png');
  const ext = isPng ? 'png' : 'jpg';
  const mime = isPng ? 'image/png' : 'image/jpeg';
  const filename = `Selfbooth_${String(photoNumber).padStart(2, '0')}.${ext}`;
  return new File([blob], filename, { type: mime });
}

function triggerDirectBlobDownload(file: File): void {
  const objUrl = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function MobileDownloadDriveTab({
  order,
  photos,
  driveSync,
  selectedPhotoIds,
  onToggleSelectPhoto,
  onSelectAllPhotos,
  onClearSelectedPhotos,
  onGoToFrameTab,
  onToast,
}: MobileDownloadDriveTabProps) {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadingBatch, setDownloadingBatch] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{
    current: number;
    total: number;
    phase: 'fetching' | 'saving';
  } | null>(null);
  const [copiedDrive, setCopiedDrive] = useState(false);

  // Batch modal state when > 10 photos are selected
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [activeBatchIdx, setActiveBatchIdx] = useState<number | null>(null);
  const [completedBatches, setCompletedBatches] = useState<Record<number, boolean>>({});

  const showIosHttpTip = useMemo(() => isIosHttpContext(), []);
  const allSelected = photos.length > 0 && selectedPhotoIds.length === photos.length;

  const photosWithNumbers = useMemo<PhotoWithNumber[]>(
    () =>
      photos.map((photo, idx) => ({
        photo,
        photoNumber: photos.length - idx,
      })),
    [photos]
  );

  // Selected items ordered chronologically (#01 -> #N) for intuitive batch labels
  const selectedTargets = useMemo<PhotoWithNumber[]>(() => {
    const picked =
      selectedPhotoIds.length > 0
        ? photosWithNumbers.filter((item) => selectedPhotoIds.includes(item.photo.id))
        : photosWithNumbers;
    return [...picked].sort((a, b) => a.photoNumber - b.photoNumber);
  }, [photosWithNumbers, selectedPhotoIds]);

  const batches = useMemo<SaveBatch[]>(() => {
    const result: SaveBatch[] = [];
    for (let i = 0; i < selectedTargets.length; i += MAX_BATCH_SIZE) {
      const slice = selectedTargets.slice(i, i + MAX_BATCH_SIZE);
      const firstNum = String(slice[0].photoNumber).padStart(2, '0');
      const lastNum = String(slice[slice.length - 1].photoNumber).padStart(2, '0');
      result.push({
        index: result.length,
        label:
          slice.length === 1
            ? `Lô ${result.length + 1} (Ảnh #${firstNum})`
            : `Lô ${result.length + 1} (Ảnh #${firstNum} – #${lastNum})`,
        items: slice,
      });
    }
    return result;
  }, [selectedTargets]);

  const syncPct =
    driveSync.total_photos > 0
      ? Math.min(100, Math.round((driveSync.synced_photos / driveSync.total_photos) * 100))
      : 0;
  const syncDone =
    driveSync.connected &&
    driveSync.total_photos > 0 &&
    driveSync.synced_photos >= driveSync.total_photos &&
    !driveSync.is_syncing;

  async function handleCopyDriveLink() {
    if (!driveSync.folder_url) return;
    try {
      await navigator.clipboard.writeText(driveSync.folder_url);
      setCopiedDrive(true);
      onToast('Đã sao chép link Google Drive!');
      setTimeout(() => setCopiedDrive(false), 2500);
    } catch {
      window.prompt('Sao chép link Google Drive:', driveSync.folder_url);
    }
  }

  /**
   * Core direct-save routine for 1..10 photos (no ZIP):
   * 1. Fetch each photo as Blob -> File (`Selfbooth_XX.jpg`, `image/jpeg`)
   * 2. Prefer `navigator.share({ files })` when `navigator.canShare({ files })` is true (iOS/Android HTTPS)
   * 3. Fallback to sequential `.JPG` downloads with 400ms delay + live progress indicator
   */
  async function savePhotoGroupDirect(items: PhotoWithNumber[]): Promise<boolean> {
    if (items.length === 0) return false;
    const total = items.length;
    const files: File[] = [];

    for (let i = 0; i < total; i++) {
      setDownloadProgress({ current: i + 1, total, phase: 'fetching' });
      const item = items[i];
      const file = await fetchImageAsFile(item.photo.file_url, item.photoNumber);
      files.push(file);
    }

    if (canUseNativeFileShare(files)) {
      try {
        await navigator.share({
          files,
          title:
            files.length === 1
              ? files[0].name
              : `Ảnh Selfbooth ${order.order_code} (${files.length} ảnh)`,
        });
        onToast(
          files.length === 1
            ? `Đã mở hộp thoại lưu ảnh ${files[0].name} vào Thư viện!`
            : `Đã chọn ${files.length} ảnh — bấm "Lưu ${files.length} hình ảnh" vào Thư viện!`
        );
        return true;
      } catch (shareErr) {
        if (shareErr instanceof DOMException && shareErr.name === 'AbortError') {
          return false;
        }
        // Fall through to sequential direct download
      }
    }

    for (let i = 0; i < files.length; i++) {
      setDownloadProgress({ current: i + 1, total: files.length, phase: 'saving' });
      triggerDirectBlobDownload(files[i]);
      if (i < files.length - 1) {
        await delay(SEQUENTIAL_DELAY_MS);
      }
    }

    onToast(
      files.length === 1
        ? `Đã tải ${files[0].name} trực tiếp vào máy!`
        : `Đã tải xong ${files.length}/${files.length} ảnh trực tiếp vào máy!`
    );
    return true;
  }

  async function handleDownloadSingle(photo: Photo, photoNumber: number) {
    if (downloadingId || downloadingBatch) return;
    setDownloadingId(photo.id);
    try {
      await savePhotoGroupDirect([{ photo, photoNumber }]);
    } catch {
      onToast('Không thể tải ảnh này, vui lòng thử lại.');
    } finally {
      setDownloadingId(null);
      setDownloadProgress(null);
    }
  }

  async function handlePrimarySaveClick() {
    if (downloadingBatch || selectedTargets.length === 0) return;

    // Auto-split into safe batches of 10 when > 10 photos are selected
    if (selectedTargets.length > MAX_BATCH_SIZE) {
      setCompletedBatches({});
      setActiveBatchIdx(null);
      setBatchModalOpen(true);
      return;
    }

    setDownloadingBatch(true);
    try {
      await savePhotoGroupDirect(selectedTargets);
    } catch {
      onToast('Lỗi khi tải ảnh — vui lòng thử lại hoặc tải từng ảnh.');
    } finally {
      setDownloadingBatch(false);
      setDownloadProgress(null);
    }
  }

  async function handleRunBatch(batch: SaveBatch) {
    if (downloadingBatch) return;
    setDownloadingBatch(true);
    setActiveBatchIdx(batch.index);
    try {
      const ok = await savePhotoGroupDirect(batch.items);
      if (ok) {
        setCompletedBatches((prev) => ({ ...prev, [batch.index]: true }));
      }
    } catch {
      onToast(`Không thể tải ${batch.label}, vui lòng thử lại.`);
    } finally {
      setDownloadingBatch(false);
      setActiveBatchIdx(null);
      setDownloadProgress(null);
    }
  }

  const completedBatchCount = Object.values(completedBatches).filter(Boolean).length;

  return (
    <div className="p-4 space-y-4 pb-32 bg-gradient-to-b from-[#161532] via-[#1C1A3B] to-[#14132C] min-h-[60dvh] text-white">
      {/* Compact Guidance Tip */}
      <div className="rounded-2xl bg-white/8 backdrop-blur-sm border border-white/15 px-3.5 py-2.5 flex items-start gap-2">
        <Sparkles className="w-4 h-4 text-[#F9DD73] shrink-0 mt-0.5" />
        <p className="text-xs font-semibold text-indigo-100 leading-relaxed">
          Lưu ảnh trực tiếp vào Thư viện máy (không cần giải nén .ZIP), tự chỉnh bằng app yêu thích rồi sang Bước 2 ghép khung gửi in.
        </p>
      </div>

      {/* Prominent Google Drive Card */}
      <section className="rounded-2xl bg-[#1F2442]/95 border border-emerald-400/35 p-4 space-y-3 shadow-lg">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-400/15 border border-emerald-300/40 flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs font-black uppercase text-emerald-200">
                Link Google Drive (Toàn bộ ảnh gốc)
              </h2>
              <p className="text-[11px] font-semibold text-indigo-100/80 mt-0.5">
                {driveSync.is_syncing
                  ? `Đang đồng bộ lên Drive: ${driveSync.synced_photos}/${driveSync.total_photos} ảnh...`
                  : syncDone
                    ? `Đã đồng bộ đủ ${driveSync.synced_photos}/${driveSync.total_photos} ảnh gốc lên Drive`
                    : driveSync.folder_url
                      ? 'Thư mục riêng của đơn hàng đã sẵn sàng'
                      : driveSync.connected && driveSync.mode === 'local_folder'
                        ? `Đang sao lưu ảnh gốc (${driveSync.synced_photos}/${driveSync.total_photos} ảnh)`
                        : 'Ảnh gốc luôn sẵn sàng lưu trực tiếp bên dưới'}
              </p>
            </div>
          </div>

          {driveSync.is_syncing && (
            <Loader2 className="w-4 h-4 text-emerald-300 animate-spin shrink-0 mt-1" />
          )}
        </div>

        {/* Live Sync Progress Bar */}
        {driveSync.connected && driveSync.total_photos > 0 && (driveSync.is_syncing || !syncDone) && (
          <div className="space-y-1">
            <div className="w-full h-2 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-emerald-400 transition-all duration-500"
                style={{ width: `${Math.max(8, syncPct)}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] font-bold text-emerald-200">
              <span>Đang đồng bộ tự động (tự cập nhật)...</span>
              <span>
                {driveSync.synced_photos}/{driveSync.total_photos} ảnh ({syncPct}%)
              </span>
            </div>
          </div>
        )}

        {/* Open & Copy Buttons when Drive URL is available */}
        {driveSync.folder_url ? (
          <div className="grid grid-cols-2 gap-2">
            <a
              href={driveSync.folder_url}
              target="_blank"
              rel="noopener noreferrer"
              className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-[#F9DD73] to-[#EEBE43] text-xs font-black flex items-center justify-center gap-1.5 no-underline text-[#18181B]"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span>Mở Google Drive</span>
            </a>
            <button
              type="button"
              onClick={handleCopyDriveLink}
              className="py-2.5 px-3 rounded-xl bg-white/12 hover:bg-white/20 border border-white/20 text-xs font-bold flex items-center justify-center gap-1.5 text-white cursor-pointer"
            >
              {copiedDrive ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  <span>Đã sao chép!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>Sao chép link</span>
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="rounded-xl bg-white/8 border border-white/15 px-3 py-2 text-[11px] font-medium text-indigo-100/80">
            {driveSync.connected && driveSync.mode === 'google_oauth'
              ? 'Đang tạo thư mục Google Drive riêng cho đơn hàng, link sẽ tự hiển thị sau vài giây...'
              : 'Studio chưa bật liên kết Google Drive Online — bạn có thể lưu trực tiếp toàn bộ ảnh gốc chất lượng cao ngay bên dưới.'}
          </div>
        )}
      </section>

      {/* Gallery Header + Direct Save Controls */}
      <section id="album-gallery-section" className="space-y-3">
        {/* Centered Festive Section Divider */}
        <div className="flex items-center gap-3 pt-1">
          <div className="h-px flex-1 bg-gradient-to-r from-transparent via-white/30 to-white/20" />
          <h2 className="text-xs font-black uppercase tracking-[0.14em] text-white shrink-0">
            KHOẢNH KHẮC ({photos.length})
          </h2>
          <div className="h-px flex-1 bg-gradient-to-l from-transparent via-white/30 to-white/20" />
        </div>

        {/* Quick Select All / Clear Selection Controls */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSelectAllPhotos}
              disabled={allSelected || photos.length === 0}
              className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/18 border border-white/20 text-[11px] font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <CheckSquare className="w-3.5 h-3.5 text-[#F9DD73]" />
              <span>Chọn tất cả</span>
            </button>

            <button
              type="button"
              onClick={onClearSelectedPhotos}
              disabled={selectedPhotoIds.length === 0}
              className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/18 border border-white/20 text-[11px] font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Bỏ chọn</span>
            </button>
          </div>

          <span className="text-[11px] font-bold text-indigo-200">
            Đã chọn <strong className="text-[#F9DD73]">{selectedPhotoIds.length}</strong>/{photos.length} ảnh
          </span>
        </div>

        {/* PRIMARY CTA: Direct Save to Device (NO .ZIP) */}
        <button
          type="button"
          disabled={downloadingBatch || photos.length === 0}
          onClick={handlePrimarySaveClick}
          className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-[#F9DD73] to-[#EEBE43] text-[#18181B] font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[0_4px_16px_rgba(244,208,88,0.34)] cursor-pointer disabled:opacity-50 transition-transform active:scale-[0.99]"
        >
          {downloadingBatch ? (
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          ) : selectedTargets.length > MAX_BATCH_SIZE ? (
            <Layers className="w-4 h-4 shrink-0" />
          ) : (
            <Download className="w-4 h-4 shrink-0" />
          )}
          <span>
            {downloadingBatch && downloadProgress
              ? `Đang tải ${downloadProgress.current}/${downloadProgress.total} ảnh...`
              : selectedPhotoIds.length > 0
                ? `LƯU ẢNH ĐÃ CHỌN VÀO MÁY (${selectedPhotoIds.length} ảnh)`
                : `LƯU ẢNH ĐÃ CHỌN VÀO MÁY (${photos.length} ảnh)`}
          </span>
        </button>

        {/* Live Sequential Download Progress Bar */}
        {downloadingBatch && downloadProgress && !batchModalOpen && (
          <div className="rounded-xl bg-white/10 border border-[#F9DD73]/40 px-3.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className="text-[#F9DD73]">
                {downloadProgress.phase === 'fetching'
                  ? `Đang chuẩn bị ảnh ${downloadProgress.current}/${downloadProgress.total}...`
                  : `Đang tải ${downloadProgress.current}/${downloadProgress.total} ảnh...`}
              </span>
              <span className="text-indigo-100">
                {Math.round((downloadProgress.current / downloadProgress.total) * 100)}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#F9DD73] to-emerald-400 transition-all duration-300"
                style={{
                  width: `${Math.max(8, Math.round((downloadProgress.current / downloadProgress.total) * 100))}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Subtle iOS HTTP Tip */}
        {showIosHttpTip && (
          <div className="rounded-xl bg-amber-300/12 border border-amber-300/35 px-3 py-2 flex items-start gap-2 text-[11px] font-semibold text-amber-100">
            <Info className="w-3.5 h-3.5 text-[#F9DD73] shrink-0 mt-0.5" />
            <span>
              Mẹo: Nhấn giữ vào ảnh → <strong>Lưu vào Ảnh</strong> nếu trình duyệt tải về mục Tệp.
            </span>
          </div>
        )}

        {/* Photo Grid */}
        <div className="grid grid-cols-2 gap-3">
          {photosWithNumbers.map(({ photo, photoNumber }) => {
            const isSelected = selectedPhotoIds.includes(photo.id);
            const isDownloading = downloadingId === photo.id;

            return (
              <div
                key={photo.id}
                className={`rounded-2xl bg-white p-1 overflow-hidden flex flex-col shadow-xl transition-transform ${
                  isSelected ? 'ring-2 ring-[#F9DD73]' : 'ring-1 ring-white/20'
                }`}
              >
                <div className="relative aspect-[4/5] bg-zinc-900 w-full rounded-xl overflow-hidden">
                  <img
                    src={photo.thumb_url || photo.file_url}
                    alt={`Ảnh #${photoNumber}`}
                    loading="lazy"
                    onClick={() => onToggleSelectPhoto(photo.id)}
                    className="w-full h-full object-cover cursor-pointer"
                  />
                  <span className="pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-xs text-white text-[10px] font-black">
                    #{String(photoNumber).padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    aria-label={isSelected ? `Bỏ chọn ảnh #${photoNumber}` : `Chọn ảnh #${photoNumber}`}
                    onClick={() => onToggleSelectPhoto(photo.id)}
                    className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full border-[1.5px] flex items-center justify-center cursor-pointer ${
                      isSelected
                        ? 'bg-[#F9DD73] border-[#18181B] text-[#18181B]'
                        : 'bg-black/45 border-white/70 text-white/70'
                    }`}
                  >
                    {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isDownloading || downloadingBatch}
                  onClick={() => handleDownloadSingle(photo, photoNumber)}
                  className="w-full py-2 px-2 mt-1 rounded-xl text-xs font-black bg-[#18182B] hover:bg-[#252447] text-[#F9DD73] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                >
                  {isDownloading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{isDownloading ? 'Đang lưu...' : 'Tải ảnh'}</span>
                </button>
              </div>
            );
          })}
        </div>

        {/* Subtle Secondary .ZIP Link at the very bottom for Desktop users */}
        {photos.length > 0 && (
          <div className="pt-3 pb-1 text-center">
            <a
              href={mobileSessionApi.getZipDownloadUrl(order.id)}
              download
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-200/70 hover:text-[#F9DD73] underline underline-offset-2"
            >
              <FolderArchive className="w-3 h-3" />
              <span>Hoặc tải dạng file nén .ZIP cho máy tính</span>
            </a>
          </div>
        )}
      </section>

      {/* Safe Auto-Batching Modal (> 10 photos) to prevent iPhone Safari RAM crashes */}
      {batchModalOpen && (
        <div className="fixed inset-0 z-[75] bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-[440px] rounded-2xl border-2 border-[#18181B] bg-[#FFFDF9] text-[#18181B] shadow-2xl overflow-hidden max-h-[85dvh] flex flex-col">
            <div className="bg-[#FFE066] border-b-2 border-[#18181B] px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Layers className="w-4 h-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-black uppercase truncate">
                    Chia lô lưu an toàn ({selectedTargets.length} ảnh)
                  </div>
                  <div className="text-[10px] font-bold text-zinc-700">
                    Tối đa 10 ảnh/lần để điện thoại không bị tràn RAM
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={downloadingBatch}
                onClick={() => setBatchModalOpen(false)}
                aria-label="Đóng"
                className="neo-btn bg-white p-1.5 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto">
              <div className="flex items-center justify-between text-xs font-bold text-zinc-700">
                <span>Bấm lần lượt từng lô để lưu thẳng vào máy:</span>
                <span className="px-2 py-0.5 rounded-full bg-[#A7F3D0] border border-[#18181B] text-[10px] font-black">
                  Đã lưu {completedBatchCount}/{batches.length} lô
                </span>
              </div>

              {downloadingBatch && downloadProgress && (
                <div className="neo-card-sm bg-[#FFF8E7] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-black">
                    <span>
                      Đang tải {downloadProgress.current}/{downloadProgress.total} ảnh...
                    </span>
                    <span>
                      {Math.round((downloadProgress.current / downloadProgress.total) * 100)}%
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-zinc-200 border border-[#18181B] overflow-hidden">
                    <div
                      className="h-full bg-[#A7F3D0] transition-all duration-300"
                      style={{
                        width: `${Math.max(8, Math.round((downloadProgress.current / downloadProgress.total) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {batches.map((batch) => {
                  const done = Boolean(completedBatches[batch.index]);
                  const running = activeBatchIdx === batch.index && downloadingBatch;
                  return (
                    <button
                      key={batch.index}
                      type="button"
                      disabled={downloadingBatch}
                      onClick={() => void handleRunBatch(batch)}
                      className={`w-full neo-btn px-3.5 py-3 text-xs flex items-center justify-between gap-2 ${
                        done
                          ? 'bg-[#A7F3D0] text-[#18181B]'
                          : running
                            ? 'bg-[#FFE066] text-[#18181B]'
                            : 'bg-white text-[#18181B] hover:bg-[#FFF8E7]'
                      }`}
                    >
                      <span className="flex items-center gap-2 font-black">
                        {running ? (
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        ) : done ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        ) : (
                          <Download className="w-4 h-4 shrink-0" />
                        )}
                        <span>{batch.label}</span>
                      </span>

                      <span className="text-[11px] font-black shrink-0">
                        {running
                          ? 'Đang tải...'
                          : done
                            ? '✓ Đã lưu'
                            : `Lưu ${batch.items.length} ảnh`}
                      </span>
                    </button>
                  );
                })}
              </div>

              {showIosHttpTip && (
                <div className="rounded-xl bg-[#FFF8E7] border border-[#18181B]/25 px-3 py-2 text-[11px] font-semibold text-zinc-700">
                  Mẹo: Nhấn giữ vào ảnh → <strong>Lưu vào Ảnh</strong> nếu trình duyệt tải về mục Tệp.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Sticky CTA to Step 2 */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#14132C]/95 backdrop-blur-md border-t border-white/15 px-4 py-3 z-30">
        <button
          type="button"
          onClick={onGoToFrameTab}
          className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-[#FF9AA2] to-[#F472B6] text-[#18181B] font-black text-sm flex items-center justify-center gap-2 shadow-[0_4px_14px_rgba(244,114,182,0.3)] cursor-pointer"
        >
          <span>Chuyển sang Bước 2: Tải ảnh lên khung &amp; In</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
