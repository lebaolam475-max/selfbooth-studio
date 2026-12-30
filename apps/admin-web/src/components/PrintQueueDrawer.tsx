import { AlertTriangle, CheckCircle2, FolderOpen, Printer, X } from 'lucide-react';
import type { PrintJob, PrintJobStatus } from '@selfbooth/shared';
import { formatClockTime, formatPin } from '../lib/format';

interface PrintQueueDrawerProps {
  open: boolean;
  jobs: PrintJob[];
  printerName: string;
  onClose: () => void;
  onUpdateJobStatus: (jobId: string, status: PrintJobStatus) => void;
  onDirectPrintJob: (jobId: string) => void;
  onOpenOriginals: (orderId: string) => void;
}

export function PrintQueueDrawer({
  open,
  jobs,
  printerName,
  onClose,
  onUpdateJobStatus,
  onDirectPrintJob,
  onOpenOriginals,
}: PrintQueueDrawerProps) {
  if (!open) return null;

  const pendingJobs = jobs.filter((j) => j.status !== 'printed');
  const completedJobs = jobs.filter((j) => j.status === 'printed');

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onClose}>
      <aside
        className="w-full max-w-md bg-[#FFFDF9] border-l-2 border-[#18181B] h-full flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#A5D8FF] border-b-2 border-[#18181B] px-5 py-4 flex items-center justify-between">
          <div>
            <h2 className="font-black text-lg flex items-center gap-2">
              <Printer className="w-5 h-5" />
              <span>HÀNG ĐỢI IN TRUNG TÂM</span>
            </h2>
            <p className="text-xs font-semibold text-zinc-800 mt-0.5">
              Máy in: {printerName} · Gom tự động Phòng 1 &amp; Phòng 2
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {/* Active Queue */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-black uppercase text-zinc-600">
              Đang chờ / Đang in ({pendingJobs.length})
            </h3>
            {pendingJobs.length === 0 ? (
              <div className="neo-card-sm bg-white p-6 text-center text-xs font-bold text-zinc-400">
                Hàng đợi in đang trống — mọi ảnh đã in xong!
              </div>
            ) : (
              pendingJobs.map((job) => {
                const isRoom1 = job.room_name.includes('1');
                return (
                  <div key={job.id} className="neo-card-sm bg-white p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full border border-[#18181B] text-xs font-black ${
                          isRoom1 ? 'bg-[#FFE066]' : 'bg-[#A5D8FF]'
                        }`}
                      >
                        {job.room_name}
                      </span>
                      <span className="text-xs font-bold text-zinc-500">
                        {formatClockTime(job.created_at)}
                      </span>
                    </div>

                    <div className="flex items-start gap-3">
                      {job.rendered_image_url && (
                        <a
                          href={job.rendered_image_url}
                          target="_blank"
                          rel="noreferrer"
                          title="Mở ảnh ghép 300 DPI bản gốc"
                          className="w-16 h-22 rounded-lg border-2 border-[#18181B] bg-zinc-100 overflow-hidden shrink-0 block"
                        >
                          <img
                            src={job.rendered_image_url}
                            alt={job.frame_name}
                            className="w-full h-full object-contain"
                          />
                        </a>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-sm font-black">
                          {job.customer_name ?? 'Khách'} · PIN {formatPin(job.pin_code ?? '')}
                        </div>
                        <div className="text-xs font-semibold text-zinc-700">
                          Khung: <strong>{job.frame_name}</strong> · Khổ{' '}
                          <span className="uppercase">{job.paper_format}</span> ·{' '}
                          <strong>{job.copies} bản</strong>
                        </div>
                        {job.rendered_image_url && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <span className="px-1.5 py-0.5 rounded bg-[#E6FBF0] border border-emerald-600 text-[10px] font-black text-emerald-800">
                              300 DPI · Gốc R50
                            </span>
                            <a
                              href={job.rendered_image_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] font-black text-blue-700 underline"
                            >
                              Xem trước / Tải PNG
                            </a>
                          </div>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenOriginals(job.order_id)}
                      className="w-full py-1 px-2 rounded-lg bg-[#FFFDF9] hover:bg-[#FFF8E7] border border-zinc-300 text-[11px] font-bold text-zinc-700 flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Mở thư mục ảnh gốc (Capture One)</span>
                    </button>

                    {job.status === 'failed' && (
                      <div className="rounded-lg bg-[#FFE4E6] border-[1.5px] border-rose-700 px-2.5 py-2 text-[11px] font-bold text-rose-900 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-700" />
                        <span className="break-words">
                          <strong className="uppercase">PRINT_ERROR:</strong>{' '}
                          {(job.error_message || 'Máy in lỗi / mất kết nối').replace(/^PRINT_ERROR:\s*/i, '')}
                        </span>
                      </div>
                    )}

                    <div className="flex gap-2 pt-1">
                      {job.status !== 'printing' ? (
                        <button
                          type="button"
                          onClick={() => onDirectPrintJob(job.id)}
                          className={`neo-btn flex-1 py-1.5 text-xs ${
                            job.status === 'failed' ? 'bg-[#FF9AA2]' : 'bg-[#FFE066]'
                          }`}
                        >
                          {job.status === 'failed' ? 'In lại ảnh ngay (300 DPI)' : 'In ảnh ngay (300 DPI)'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onUpdateJobStatus(job.id, 'printed')}
                          className="neo-btn flex-1 bg-[#A7F3D0] py-1.5 text-xs"
                        >
                          ✓ Xác nhận đã in xong
                        </button>
                      )}
                      {job.status !== 'printing' && (
                        <button
                          type="button"
                          onClick={() => onUpdateJobStatus(job.id, 'printed')}
                          className="neo-btn bg-[#A7F3D0] px-3 py-1.5 text-xs"
                        >
                          Hoàn tất
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Completed History */}
          {completedJobs.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-black uppercase text-zinc-500">
                Đã hoàn tất ({completedJobs.length})
              </h3>
              {completedJobs.slice(0, 8).map((job) => (
                <div
                  key={job.id}
                  className="rounded-xl border-2 border-zinc-200 bg-[#E6FBF0]/60 p-3 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-bold">
                      {job.room_name} · {job.customer_name} ({job.copies} bản)
                    </div>
                    <div className="text-zinc-600">{job.frame_name}</div>
                  </div>
                  <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    {formatClockTime(job.printed_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
