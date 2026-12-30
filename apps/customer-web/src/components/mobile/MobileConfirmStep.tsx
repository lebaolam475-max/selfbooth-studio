import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FolderArchive,
  Lock,
  Printer,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type {
  ColorPreset,
  Frame,
  MobilePhotoEdit,
  MobileSessionResponse,
  MobileSlotTransform,
} from '@selfbooth/shared';
import { formatVnd, mobileSessionApi } from '../../lib/api';
import { buildMobilePreviewStyle } from '../../lib/photoFilter';

interface MobileConfirmStepProps {
  session: MobileSessionResponse;
  selectedFrame: Frame | null;
  presets: ColorPreset[];
  editsPerPhoto: Record<string, MobilePhotoEdit>;
  slotTransforms: Record<string, MobileSlotTransform>;
  printCopies: number;
  submitting: boolean;
  submitError: string | null;
  lastRenderMeta: { width: number; height: number; dpi: number } | null;
  onEditAgain: () => void;
  onSubmitPrint: () => Promise<void>;
}

export function MobileConfirmStep({
  session,
  selectedFrame,
  presets,
  editsPerPhoto,
  slotTransforms,
  printCopies,
  submitting,
  submitError,
  lastRenderMeta,
  onEditAgain,
  onSubmitPrint,
}: MobileConfirmStepProps) {
  const { order, photos, print_jobs, album } = session;
  const isPrinted = order.status === 'printed';
  const isWaitingPrint = order.status === 'waiting_print';
  const latestJob = print_jobs[0] ?? null;

  const includedPrints = order.included_prints || 2;
  const extraPrintUnit = order.extra_print_fee ?? 25000;
  const extraPrints = Math.max(0, printCopies - includedPrints);
  const extraPrintFee = extraPrints * extraPrintUnit;
  const expiryDateStr = new Date(album.expires_at).toLocaleDateString('vi-VN');

  return (
    <div className="p-4 space-y-4 pb-28">
      {/* Status Banner when PRINTED (Locked) */}
      {isPrinted && (
        <section className="neo-card bg-[#A7F3D0] p-4 space-y-2.5">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white border-2 border-[#18181B] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-700" />
            </div>
            <div>
              <div className="text-sm font-black uppercase text-[#18181B]">
                Đơn của bạn đã được in — nhận ảnh tại quầy
              </div>
              <p className="text-xs font-semibold text-zinc-800 mt-0.5">
                Yêu cầu in đã hoàn tất và được khóa để tránh trùng lặp. Bạn có thể tải ảnh gốc độ phân giải cao bên dưới (lưu tới {expiryDateStr}).
              </p>
            </div>
          </div>

          {/* Unlocked Download CTA: ZIP + Framed Print */}
          <div className="flex flex-wrap gap-2 pt-1">
            <a
              href={mobileSessionApi.getZipDownloadUrl(order.id)}
              download
              className="neo-btn flex-1 bg-[#FFE066] py-2.5 px-3 text-xs flex items-center justify-center gap-1.5 no-underline text-[#18181B]"
            >
              <FolderArchive className="w-4 h-4" />
              <span>Tải tất cả (.ZIP)</span>
            </a>
            {latestJob?.rendered_image_url && (
              <a
                href={latestJob.rendered_image_url}
                download={`Selfbooth_${order.order_code.replace('#', '')}_300dpi.png`}
                className="neo-btn bg-white py-2.5 px-3 text-xs flex items-center justify-center gap-1.5 no-underline text-[#18181B]"
              >
                <Download className="w-4 h-4" />
                <span>Tải ảnh ghép khung</span>
              </a>
            )}
          </div>
        </section>
      )}

      {/* Status Banner when WAITING_PRINT (Editable & Updatable without duplicates) */}
      {isWaitingPrint && (
        <section className="neo-card bg-[#A5D8FF] p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-black uppercase flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" />
              <span>Đã gửi về quầy — Đang chờ in ({latestJob?.copies ?? printCopies} tờ)</span>
            </div>
          </div>
          <p className="text-xs font-semibold text-zinc-800">
            Quầy đang chuẩn bị in ảnh của bạn. Nếu muốn đổi màu hoặc đổi ảnh trước khi quầy bấm in, bạn có thể quay lại chỉnh và bấm <strong>Chỉnh lại &amp; Gửi cập nhật</strong> (hệ thống sẽ tự ghi đè file cũ, không tạo đơn trùng).
          </p>
          {lastRenderMeta && (
            <div className="text-[11px] font-black text-emerald-900 bg-white/80 rounded-lg px-2.5 py-1 inline-block border border-[#18181B]">
              ✓ Đã render ảnh gốc {lastRenderMeta.width}×{lastRenderMeta.height}px ({lastRenderMeta.dpi} DPI)
            </div>
          )}
        </section>
      )}

      {/* Complete Final Preview of Composed Frame */}
      <section className="neo-card bg-white p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-black uppercase">
            {isPrinted ? 'Bản in đã hoàn tất' : 'Xem trước hoàn chỉnh khung ghép'}
          </h2>
          {selectedFrame && (
            <span className="px-2 py-0.5 rounded-full bg-[#FFF8E7] border border-[#18181B] text-[10px] font-black uppercase">
              {selectedFrame.paper_format} · 300 DPI
            </span>
          )}
        </div>

        <div className="flex justify-center">
          {isPrinted && latestJob?.rendered_image_url ? (
            <div className="border-2 border-[#18181B] rounded-xl overflow-hidden bg-white shadow-[4px_4px_0_#18181B] max-w-[290px]">
              <img
                src={latestJob.rendered_image_url}
                alt="Bản in hoàn chỉnh"
                className="w-full h-auto block"
              />
            </div>
          ) : selectedFrame ? (
            <div
              className="relative border-2 border-[#18181B] rounded-xl overflow-hidden bg-white shadow-[4px_4px_0_#18181B]"
              style={{
                width: '100%',
                maxWidth: selectedFrame.paper_format === '2x6' ? '190px' : '290px',
                aspectRatio: `${selectedFrame.width_px} / ${selectedFrame.height_px}`,
              }}
            >
              {selectedFrame.slots.map((slot) => {
                const tr = slotTransforms[slot.id];
                const photo = photos.find((p) => p.id === tr?.photo_id);
                const photoStyle = photo
                  ? buildMobilePreviewStyle(presets, editsPerPhoto[photo.id])
                  : null;
                return (
                  <div
                    key={slot.id}
                    style={{
                      left: `${(slot.x / selectedFrame.width_px) * 100}%`,
                      top: `${(slot.y / selectedFrame.height_px) * 100}%`,
                      width: `${(slot.width / selectedFrame.width_px) * 100}%`,
                      height: `${(slot.height / selectedFrame.height_px) * 100}%`,
                    }}
                    className="absolute overflow-hidden bg-zinc-200"
                  >
                    {photo && tr && photoStyle && (
                      <div
                        style={{
                          transform: `translate(${tr.offset_x * 0.5}%, ${tr.offset_y * 0.5}%) scale(${tr.zoom}) rotate(${tr.rotation}deg)`,
                        }}
                        className="w-full h-full relative"
                      >
                        <img
                          src={photo.thumb_url || photo.file_url}
                          alt=""
                          style={{
                            filter: photoStyle.filter,
                            transform: photoStyle.mirror ? 'scaleX(-1)' : undefined,
                          }}
                          className="w-full h-full object-cover"
                        />
                        {photoStyle.tempTint !== 'transparent' && (
                          <div
                            style={{
                              backgroundColor: photoStyle.tempTint,
                              mixBlendMode: 'soft-light',
                            }}
                            className="absolute inset-0"
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              <img
                src={selectedFrame.image_url}
                alt={selectedFrame.name}
                className="relative z-10 w-full h-full object-contain block"
              />
            </div>
          ) : null}
        </div>

        {/* Summary Table */}
        <div className="rounded-xl bg-[#FFFDF9] border-2 border-[#18181B] p-3 text-xs space-y-1.5">
          <div className="flex justify-between">
            <span className="text-zinc-600 font-semibold">Mã đơn / Phòng:</span>
            <strong>
              {order.order_code} · {order.room_name ?? 'Phòng 1'}
            </strong>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-600 font-semibold">Khung in:</span>
            <strong>{selectedFrame?.name ?? latestJob?.frame_name ?? '---'}</strong>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-600 font-semibold">Số bản in:</span>
            <strong>{printCopies} tờ (gói gồm {includedPrints} tờ)</strong>
          </div>
          <div className="flex justify-between border-t border-dashed border-zinc-300 pt-1.5">
            <span className="text-zinc-600 font-semibold">Phụ thu in thêm:</span>
            <strong className={extraPrintFee > 0 ? 'text-rose-700' : 'text-emerald-700'}>
              {extraPrintFee > 0 ? `+${formatVnd(extraPrintFee)}` : '0 đ'}
            </strong>
          </div>
        </div>
      </section>

      {/* Unlocked Individual Photo Downloads when PRINTED */}
      {isPrinted && photos.length > 0 && (
        <section className="neo-card bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black uppercase">Tải ảnh lẻ (Gốc Canon R50)</h3>
              <p className="text-[11px] font-semibold text-zinc-600">
                Tổng {photos.length} ảnh · Lưu trữ đến {expiryDateStr}
              </p>
            </div>
            <a
              href={mobileSessionApi.getZipDownloadUrl(order.id)}
              download
              className="neo-btn bg-[#A5D8FF] px-3 py-1.5 text-[11px] flex items-center gap-1 no-underline text-[#18181B]"
            >
              <FolderArchive className="w-3.5 h-3.5" /> Tải tất cả (.ZIP)
            </a>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {photos.map((p, idx) => (
              <div key={p.id} className="neo-card-sm bg-[#FFFDF9] overflow-hidden">
                <div className="aspect-[4/5] bg-zinc-100 relative">
                  <img
                    src={p.thumb_url || p.file_url}
                    alt={`Ảnh #${photos.length - idx}`}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-black">
                    #{String(photos.length - idx).padStart(2, '0')}
                  </span>
                </div>
                <a
                  href={p.file_url}
                  download={`Selfbooth_${order.order_code.replace('#', '')}_${photos.length - idx}.jpg`}
                  className="block w-full py-2 text-center text-xs font-black bg-white border-t border-[#18181B] text-[#18181B] no-underline hover:bg-[#FFE066]"
                >
                  <span className="inline-flex items-center gap-1">
                    <Download className="w-3.5 h-3.5" /> Tải ảnh lẻ
                  </span>
                </a>
              </div>
            ))}
          </div>
        </section>
      )}

      {submitError && (
        <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
          {submitError}
        </div>
      )}

      {/* Sticky Bottom Action Bar */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] bg-[#FFFDF9] border-t-2 border-[#18181B] px-4 py-3 z-30">
        {isPrinted ? (
          <div className="flex gap-2">
            <div className="flex-1 rounded-xl bg-zinc-100 border-2 border-zinc-400 px-3 py-3 text-xs font-black text-zinc-600 flex items-center justify-center gap-1.5">
              <Lock className="w-4 h-4" />
              <span>Đã khóa gửi in (Đã in xong)</span>
            </div>
            <a
              href={mobileSessionApi.getZipDownloadUrl(order.id)}
              download
              className="neo-btn bg-[#A7F3D0] px-4 py-3 text-xs flex items-center gap-1.5 no-underline text-[#18181B]"
            >
              <FolderArchive className="w-4 h-4" />
              <span>Tải .ZIP</span>
            </a>
          </div>
        ) : (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onEditAgain}
              className="neo-btn bg-white px-3 py-3 text-xs flex items-center gap-1"
            >
              <ArrowLeft className="w-4 h-4" /> Chỉnh lại
            </button>
            <button
              type="button"
              disabled={submitting || !selectedFrame}
              onClick={onSubmitPrint}
              className={`neo-btn flex-1 py-3.5 px-3 text-sm flex items-center justify-center gap-2 ${
                isWaitingPrint ? 'bg-[#FFE066]' : 'bg-[#A7F3D0]'
              }`}
            >
              {isWaitingPrint ? (
                <RefreshCw className={`w-4 h-4 ${submitting ? 'animate-spin' : ''}`} />
              ) : (
                <Printer className="w-5 h-5" />
              )}
              <span>
                {submitting
                  ? 'Đang render 300 DPI gửi quầy...'
                  : isWaitingPrint
                    ? 'CHỈNH LẠI & GỬI CẬP NHẬT'
                    : 'GỬI YÊU CẦU IN VỀ QUẦY'}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
