import { useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckSquare,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Loader2,
  Sparkles,
  Square,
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

async function fetchImageAsFile(url: string, filename: string): Promise<File> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Không thể tải file ảnh.');
  const blob = await res.blob();
  const mime = blob.type || (filename.endsWith('.png') ? 'image/png' : 'image/jpeg');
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
  setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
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
  const [copiedDrive, setCopiedDrive] = useState(false);

  const safeCode = order.order_code.replace(/[^A-Za-z0-9_-]/g, '') || 'Selfbooth';
  const allSelected = photos.length > 0 && selectedPhotoIds.length === photos.length;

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

  async function handleDownloadSingle(photo: Photo, indexFromEnd: number) {
    setDownloadingId(photo.id);
    try {
      const ext = photo.file_url.toLowerCase().endsWith('.png') ? 'png' : 'jpg';
      const filename = `Selfbooth_${safeCode}_${String(indexFromEnd).padStart(2, '0')}.${ext}`;
      const file = await fetchImageAsFile(photo.file_url, filename);

      // Prioritize native phone gallery save via Web Share API on iOS/Android
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          await navigator.share({
            files: [file],
            title: filename,
          });
          onToast('Đã mở hộp thoại lưu vào thư viện ảnh!');
          return;
        } catch (shareErr) {
          if (shareErr instanceof DOMException && shareErr.name === 'AbortError') {
            return;
          }
          // Fall through to direct download
        }
      }

      triggerDirectBlobDownload(file);
      onToast(`Đã tải ảnh #${String(indexFromEnd).padStart(2, '0')} về máy!`);
    } catch {
      onToast('Không thể tải ảnh này, vui lòng thử lại.');
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleDownloadSelected() {
    const targets =
      selectedPhotoIds.length > 0
        ? photos.filter((p) => selectedPhotoIds.includes(p.id))
        : photos;
    if (targets.length === 0) return;

    setDownloadingBatch(true);
    try {
      const files: File[] = [];
      for (let i = 0; i < targets.length; i++) {
        const p = targets[i];
        const origIdx = photos.length - photos.findIndex((x) => x.id === p.id);
        const ext = p.file_url.toLowerCase().endsWith('.png') ? 'png' : 'jpg';
        const filename = `Selfbooth_${safeCode}_${String(origIdx).padStart(2, '0')}.${ext}`;
        files.push(await fetchImageAsFile(p.file_url, filename));
      }

      // Prioritize native mobile share sheet ("Save X Images" straight into Photos/Gallery)
      if (
        files.length <= 10 &&
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files })
      ) {
        try {
          await navigator.share({
            files,
            title: `Ảnh Selfbooth ${order.order_code}`,
          });
          onToast(`Đã chọn ${files.length} ảnh để lưu vào thư viện!`);
          return;
        } catch (shareErr) {
          if (shareErr instanceof DOMException && shareErr.name === 'AbortError') {
            return;
          }
        }
      }

      // Fallback: sequential individual image downloads (avoids ZIP extraction on phone)
      for (let i = 0; i < files.length; i++) {
        triggerDirectBlobDownload(files[i]);
        if (i < files.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 280));
        }
      }
      onToast(`Đã bắt đầu tải ${files.length} ảnh về điện thoại!`);
    } catch {
      onToast('Lỗi tải ảnh hàng loạt — thử tải từng ảnh hoặc dùng Link Google Drive.');
    } finally {
      setDownloadingBatch(false);
    }
  }

  return (
    <div className="p-4 space-y-4 pb-32 bg-gradient-to-b from-[#161532] via-[#1C1A3B] to-[#14132C] min-h-[60dvh] text-white">
      {/* Compact Guidance Tip */}
      <div className="rounded-2xl bg-white/8 backdrop-blur-sm border border-white/15 px-3.5 py-2.5 flex items-start gap-2">
        <Sparkles className="w-4 h-4 text-[#F9DD73] shrink-0 mt-0.5" />
        <p className="text-xs font-semibold text-indigo-100 leading-relaxed">
          Bạn có thể tải ảnh về tự chỉnh bằng app yêu thích, sau đó chuyển sang bước 2 để tải ảnh lên khung và gửi in.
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
                        : 'Ảnh gốc luôn sẵn sàng tải trực tiếp bên dưới'}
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
              : 'Studio chưa bật liên kết Google Drive Online — bạn có thể tải trực tiếp toàn bộ ảnh gốc chất lượng cao ngay bên dưới.'}
          </div>
        )}
      </section>

      {/* Gallery Header + Batch Download Controls */}
      <section className="space-y-3">
        {/* Centered Festive Section Divider */}
        <div className="flex items-center gap-3 pt-1">
          <div className="h-px flex-1 bg-gradient-to-r from-transparent via-white/30 to-white/20" />
          <h2 className="text-xs font-black uppercase tracking-[0.14em] text-white shrink-0">
            KHOẢNH KHẮC ({photos.length})
          </h2>
          <div className="h-px flex-1 bg-gradient-to-l from-transparent via-white/30 to-white/20" />
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={allSelected ? onClearSelectedPhotos : onSelectAllPhotos}
            className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/18 border border-white/20 text-[11px] font-bold text-white flex items-center gap-1.5 cursor-pointer"
          >
            {allSelected ? (
              <>
                <Square className="w-3.5 h-3.5" /> Bỏ chọn tất cả
              </>
            ) : (
              <>
                <CheckSquare className="w-3.5 h-3.5 text-[#F9DD73]" /> Chọn tất cả
              </>
            )}
          </button>

          <a
            href={mobileSessionApi.getZipDownloadUrl(order.id)}
            download
            className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/18 border border-white/20 text-[11px] font-bold flex items-center gap-1.5 no-underline text-[#F9DD73]"
          >
            <FolderArchive className="w-3.5 h-3.5" /> Tải file .ZIP
          </a>
        </div>

        {/* Batch Download Button */}
        <button
          type="button"
          disabled={downloadingBatch || photos.length === 0}
          onClick={handleDownloadSelected}
          className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-[#F9DD73] to-[#EEBE43] text-[#18181B] font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[0_4px_14px_rgba(244,208,88,0.28)] cursor-pointer disabled:opacity-50"
        >
          {downloadingBatch ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Download className="w-4 h-4" />
          )}
          <span>
            {downloadingBatch
              ? 'Đang chuẩn bị ảnh lưu vào thư viện...'
              : selectedPhotoIds.length > 0
                ? `Tải các ảnh đã chọn (${selectedPhotoIds.length} tấm)`
                : `Tải tất cả ảnh về máy (${photos.length} tấm)`}
          </span>
        </button>

        {/* Photo Grid */}
        <div className="grid grid-cols-2 gap-3">
          {photos.map((photo, idx) => {
            const photoNumber = photos.length - idx;
            const isSelected = selectedPhotoIds.includes(photo.id);
            const isDownloading = downloadingId === photo.id;

            return (
              <div
                key={photo.id}
                className={`rounded-2xl bg-white p-1 overflow-hidden flex flex-col shadow-xl transition-transform ${
                  isSelected ? 'ring-2 ring-[#F9DD73]' : 'ring-1 ring-white/20'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onToggleSelectPhoto(photo.id)}
                  className="relative aspect-[4/5] bg-zinc-900 w-full rounded-xl overflow-hidden cursor-pointer block"
                >
                  <img
                    src={photo.thumb_url || photo.file_url}
                    alt={`Ảnh #${photoNumber}`}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-xs text-white text-[10px] font-black">
                    #{String(photoNumber).padStart(2, '0')}
                  </span>
                  <span
                    className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full border-[1.5px] flex items-center justify-center ${
                      isSelected
                        ? 'bg-[#F9DD73] border-[#18181B] text-[#18181B]'
                        : 'bg-black/45 border-white/70 text-white/70'
                    }`}
                  >
                    {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={() => handleDownloadSingle(photo, photoNumber)}
                  className="w-full py-2 px-2 mt-1 rounded-xl text-xs font-black bg-[#18182B] hover:bg-[#252447] text-[#F9DD73] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {isDownloading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{isDownloading ? 'Đang tải...' : 'Tải ảnh này'}</span>
                </button>
              </div>
            );
          })}
        </div>
      </section>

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
