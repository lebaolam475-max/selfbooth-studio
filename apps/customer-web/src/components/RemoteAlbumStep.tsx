import {
  Camera,
  Download,
  FolderArchive,
  Heart,
  Image as ImageIcon,
  Sparkles,
} from 'lucide-react';
import type { CustomerOrderDetail } from '@selfbooth/shared';
import { customerApi } from '../lib/api';

interface RemoteAlbumStepProps {
  detail: CustomerOrderDetail;
  onRefresh: () => void;
  onOpenComposer: () => void;
}

export function RemoteAlbumStep({ detail, onRefresh, onOpenComposer }: RemoteAlbumStepProps) {
  const { order, photos, album } = detail;
  const favCount = photos.filter((p) => p.is_favorite).length;
  const expiryDateStr = new Date(album.expires_at).toLocaleDateString('vi-VN');

  async function handleToggleFavorite(photoId: string) {
    await customerApi.toggleFavorite(photoId);
    onRefresh();
  }

  return (
    <div className="p-4 space-y-4 pb-24">
      <section className="neo-card bg-[#FFF3BF] p-4 space-y-1.5">
        <div className="text-xs font-black uppercase text-[#18181B]">
          📸 Chụp trực tiếp tại {order.room_name ?? 'Phòng chụp'}
        </div>
        <p className="text-xs font-semibold text-zinc-700">
          Sau khi chụp xong trên màn hình Kiosk, ảnh sẽ hiển thị ngay bên dưới để bạn chọn, chỉnh màu và ghép khung in.
        </p>
      </section>

      {/* Realtime Album Header */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-black text-base flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4" />
              <span>Album ảnh tức thì ({photos.length})</span>
            </h2>
            <p className="text-[11px] font-semibold text-zinc-600">
              ❤️ Đã thả tim: <strong>{favCount} ảnh</strong> · Hạn tải gốc tới {expiryDateStr} ({album.expiry_days} ngày)
            </p>
          </div>

          {photos.length > 0 && (
            <a
              href={customerApi.getZipDownloadUrl(order.id)}
              download
              className="neo-btn bg-[#A5D8FF] px-3 py-1.5 text-xs flex items-center gap-1 no-underline text-[#18181B]"
            >
              <FolderArchive className="w-3.5 h-3.5" />
              <span>Tải .ZIP</span>
            </a>
          )}
        </div>

        {/* Photo Grid */}
        {photos.length === 0 ? (
          <div className="neo-card bg-white p-8 text-center space-y-2">
            <Camera className="w-10 h-10 mx-auto text-zinc-300" />
            <div className="text-sm font-black text-zinc-500">Chưa có ảnh nào trong Album</div>
            <p className="text-xs text-zinc-400 font-semibold">
              Bấm nút <strong>BẤM CHỤP NGAY</strong> ở trên để ảnh tự động xuất hiện tức thì tại đây!
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {photos.map((photo, idx) => {
              const fav = Boolean(photo.is_favorite);
              return (
                <div key={photo.id} className="neo-card-sm bg-white overflow-hidden">
                  <div className="relative aspect-[4/5] bg-zinc-100">
                    <img
                      src={photo.thumb_url || photo.file_url}
                      alt={`Ảnh #${photos.length - idx}`}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[#18181B]/80 text-white text-[10px] font-black">
                      #{String(photos.length - idx).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleFavorite(photo.id)}
                      className={`absolute top-2 right-2 w-8 h-8 rounded-full border-2 border-[#18181B] flex items-center justify-center cursor-pointer ${
                        fav ? 'bg-[#FF6B81] text-white' : 'bg-white/90 text-[#18181B]'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${fav ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                  <div className="p-2 flex items-center justify-between bg-[#FFFDF9] border-t border-zinc-200">
                    <span className="text-[11px] font-bold text-zinc-600">
                      {fav ? '❤️ Đã chọn' : 'Chạm tim để chọn'}
                    </span>
                    <a
                      href={photo.file_url}
                      download={`selfbooth-${photo.id}.png`}
                      className="text-xs font-black text-[#18181B] inline-flex items-center gap-0.5"
                    >
                      <Download className="w-3.5 h-3.5" /> Gốc
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom Sticky CTA to Mobile Frame Composer */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#FFFDF9] border-t-2 border-[#18181B] px-4 py-3 z-30">
        <button
          type="button"
          disabled={photos.length === 0}
          onClick={onOpenComposer}
          className="neo-btn w-full bg-[#FFE066] py-3 text-sm flex items-center justify-center gap-2"
        >
          <Sparkles className="w-4 h-4" />
          <span>Ghép khung &amp; Gửi in ngay ({photos.length} ảnh)</span>
        </button>
      </div>
    </div>
  );
}
