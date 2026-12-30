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
    <div className="p-4 space-y-4 pb-32">
      {/* Compact Guidance Tip */}
      <div className="neo-card-sm bg-[#FFF8E7] px-3.5 py-2.5 flex items-start gap-2">
        <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <p className="text-xs font-bold text-[#18181B] leading-relaxed">
          Bạn có thể tải ảnh về tự chỉnh bằng app yêu thích, sau đó chuyển sang bước 2 để tải ảnh lên khung và gửi in.
        </p>
      </div>

      {/* Prominent Google Drive Card */}
      <section className="neo-card bg-[#E6FBF0] p-4 space-y-3">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white border-2 border-[#18181B] flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5 text-emerald-700" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs font-black uppercase text-[#18181B]">
                Link Google Drive (Toàn bộ ảnh gốc)
              </h2>
              <p className="text-[11px] font-bold text-zinc-700 mt-0.5">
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
            <Loader2 className="w-4 h-4 text-emerald-700 animate-spin shrink-0 mt-1" />
          )}
        </div>

        {/* Live Sync Progress Bar */}
        {driveSync.connected && driveSync.total_photos > 0 && (driveSync.is_syncing || !syncDone) && (
          <div className="space-y-1">
            <div className="w-full h-2.5 rounded-full bg-white border-[1.5px] border-[#18181B] overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${Math.max(8, syncPct)}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] font-extrabold text-emerald-900">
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
              className="neo-btn bg-[#FFE066] py-2.5 px-3 text-xs flex items-center justify-center gap-1.5 no-underline text-[#18181B]"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span>Mở Google Drive</span>
            </a>
            <button
              type="button"
              onClick={handleCopyDriveLink}
              className="neo-btn bg-white py-2.5 px-3 text-xs flex items-center justify-center gap-1.5 text-[#18181B]"
            >
              {copiedDrive ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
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
          <div className="rounded-xl bg-white/80 border border-[#18181B] px-3 py-2 text-[11px] font-semibold text-zinc-700">
            {driveSync.connected && driveSync.mode === 'google_oauth'
              ? 'Đang tạo thư mục Google Drive riêng cho đơn hàng, link sẽ tự hiển thị sau vài giây...'
              : 'Studio chưa bật liên kết Google Drive Online — bạn có thể tải trực tiếp toàn bộ ảnh gốc chất lượng cao ngay bên dưới.'}
          </div>
        )}
      </section>

      {/* Gallery Header + Batch Download Controls */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-xs font-black uppercase text-[#18181B]">
            Ảnh vừa chụp ({photos.length} tấm)
          </h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={allSelected ? onClearSelectedPhotos : onSelectAllPhotos}
              className="neo-btn bg-white px-2.5 py-1 text-[11px] flex items-center gap-1"
            >
              {allSelected ? (
                <>
                  <Square className="w-3.5 h-3.5" /> Bỏ chọn
                </>
              ) : (
                <>
                  <CheckSquare className="w-3.5 h-3.5" /> Chọn tất cả
                </>
              )}
            </button>
            <a
              href={mobileSessionApi.getZipDownloadUrl(order.id)}
              download
              className="neo-btn bg-[#FFF8E7] px-2.5 py-1 text-[11px] flex items-center gap-1 no-underline text-[#18181B]"
            >
              <FolderArchive className="w-3.5 h-3.5" /> .ZIP
            </a>
          </div>
        </div>

        {/* Batch Download Button */}
        <button
          type="button"
          disabled={downloadingBatch || photos.length === 0}
          onClick={handleDownloadSelected}
          className="neo-btn w-full bg-[#FFE066] py-3 px-4 text-xs sm:text-sm flex items-center justify-center gap-2"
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
        <div className="grid grid-cols-2 gap-2.5">
          {photos.map((photo, idx) => {
            const photoNumber = photos.length - idx;
            const isSelected = selectedPhotoIds.includes(photo.id);
            const isDownloading = downloadingId === photo.id;

            return (
              <div
                key={photo.id}
                className={`neo-card-sm bg-white overflow-hidden flex flex-col transition-transform ${
                  isSelected ? 'ring-2 ring-[#FF2E63]' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onToggleSelectPhoto(photo.id)}
                  className="relative aspect-[4/5] bg-zinc-100 w-full overflow-hidden cursor-pointer block"
                >
                  <img
                    src={photo.thumb_url || photo.file_url}
                    alt={`Ảnh #${photoNumber}`}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-black">
                    #{String(photoNumber).padStart(2, '0')}
                  </span>
                  <span
                    className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-md border-[1.5px] border-[#18181B] flex items-center justify-center ${
                      isSelected ? 'bg-[#FFE066] text-[#18181B]' : 'bg-white/90 text-zinc-400'
                    }`}
                  >
                    {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={() => handleDownloadSingle(photo, photoNumber)}
                  className="w-full py-2 px-2 text-xs font-black bg-white hover:bg-[#FFE066] border-t-[1.5px] border-[#18181B] text-[#18181B] flex items-center justify-center gap-1 cursor-pointer"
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
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#FFFDF9] border-t-2 border-[#18181B] px-4 py-3 z-30">
        <button
          type="button"
          onClick={onGoToFrameTab}
          className="neo-btn w-full bg-[#FF9AA2] py-3 px-4 text-sm flex items-center justify-center gap-2"
        >
          <span>Chuyển sang Bước 2: Tải ảnh lên khung &amp; In</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
