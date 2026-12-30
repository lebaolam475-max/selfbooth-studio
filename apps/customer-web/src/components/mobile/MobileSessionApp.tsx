import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Clock,
  Cloud,
  Frame as FrameIcon,
  RefreshCw,
} from 'lucide-react';
import type {
  Frame,
  MobileSessionResponse,
  MobileSlotTransform,
} from '@selfbooth/shared';
import { mobileSessionApi } from '../../lib/api';
import { getCustomerSocket } from '../../lib/socket';
import { MobileDownloadDriveTab } from './MobileDownloadDriveTab';
import { MobileUploadFramePrintTab } from './MobileUploadFramePrintTab';

type MobileTab = 1 | 2;

interface MobileSessionAppProps {
  sessionToken: string;
}

function buildDefaultSlotTransforms(
  frame: Frame | undefined,
  preferredIds: string[],
  validIdSet: Set<string>,
  prev?: Record<string, MobileSlotTransform>
): Record<string, MobileSlotTransform> {
  if (!frame) return {};
  const fallbackIds = preferredIds.length > 0 ? preferredIds : Array.from(validIdSet);
  const next: Record<string, MobileSlotTransform> = {};
  frame.slots.forEach((slot, idx) => {
    const existing = prev?.[slot.id];
    if (existing && validIdSet.has(existing.photo_id)) {
      next[slot.id] = existing;
    } else if (fallbackIds.length > 0) {
      next[slot.id] = {
        slot_id: slot.id,
        photo_id: fallbackIds[idx % fallbackIds.length],
        zoom: 1,
        offset_x: 0,
        offset_y: 0,
        rotation: 0,
      };
    }
  });
  return next;
}

export function MobileSessionApp({ sessionToken }: MobileSessionAppProps) {
  const [session, setSession] = useState<MobileSessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<MobileTab>(1);
  const [selectedDownloadIds, setSelectedDownloadIds] = useState<string[]>([]);
  const [selectedFrameId, setSelectedFrameId] = useState<string>('');
  const [slotTransforms, setSlotTransforms] = useState<Record<string, MobileSlotTransform>>({});
  const [printCopies, setPrintCopies] = useState<number>(2);

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lastRenderMeta, setLastRenderMeta] = useState<{
    width: number;
    height: number;
    dpi: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hydratedOrderIdRef = useRef<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    const iv = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(iv);
  }, []);

  const hydrateFromSession = useCallback(
    (data: MobileSessionResponse) => {
      setSession(data);
      const studioIds = data.photos.map((p) => p.id);
      const uploadedIds = (data.customer_uploads ?? []).map((u) => u.id);
      const validSet = new Set<string>([...uploadedIds, ...studioIds]);
      const preferredForSlots = uploadedIds.length > 0 ? uploadedIds : studioIds;

      if (hydratedOrderIdRef.current !== data.order.id) {
        hydratedOrderIdRef.current = data.order.id;
        setSelectedDownloadIds(studioIds);

        if (data.saved_edit) {
          const saved = data.saved_edit;
          const frame = data.frames.find((f) => f.id === saved.frame_id) ?? data.frames[0];
          setSelectedFrameId(frame?.id ?? '');
          const trMap: Record<string, MobileSlotTransform> = {};
          for (const tr of saved.slot_transforms ?? []) {
            trMap[tr.slot_id] = tr;
          }
          setSlotTransforms(buildDefaultSlotTransforms(frame, preferredForSlots, validSet, trMap));
          setPrintCopies(Math.max(1, saved.print_copies || data.order.included_prints || 2));
          if (data.mobile_phase === 'waiting_print') {
            setActiveTab(2);
          }
        } else {
          const firstFrame = data.frames[0];
          setSelectedFrameId(firstFrame?.id ?? '');
          setSlotTransforms(buildDefaultSlotTransforms(firstFrame, preferredForSlots, validSet));
          setPrintCopies(Math.max(1, data.order.included_prints || 2));
        }
        return;
      }

      // Subsequent refreshes
      setSelectedDownloadIds((prev) => {
        const kept = prev.filter((id) => studioIds.includes(id));
        return kept.length > 0 ? kept : studioIds;
      });
      setSlotTransforms((prev) => {
        const frame = data.frames.find((f) => f.id === selectedFrameId) ?? data.frames[0];
        if (!frame) return prev;
        return buildDefaultSlotTransforms(frame, preferredForSlots, validSet, prev);
      });
    },
    [selectedFrameId]
  );

  const loadSession = useCallback(async () => {
    try {
      const data = await mobileSessionApi.getSession(sessionToken);
      setLoadError(null);
      hydrateFromSession(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Không thể tải phiên chụp.');
    } finally {
      setLoading(false);
    }
  }, [hydrateFromSession, sessionToken]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  // Auto-refresh Drive sync progress every 4s while background upload is still running
  useEffect(() => {
    if (!session?.drive_sync?.is_syncing) return;
    const iv = setInterval(() => {
      void loadSession();
    }, 4000);
    return () => clearInterval(iv);
  }, [session?.drive_sync?.is_syncing, loadSession]);

  // Realtime Socket.IO subscription scoped strictly to this order
  useEffect(() => {
    if (!session?.order.id) return;
    const socket = getCustomerSocket();
    const orderId = session.order.id;

    const joinOrderRoom = () => socket.emit('join:order', { orderId });
    joinOrderRoom();

    const onPhotoCaptured = () => {
      loadSession();
      showToast('📸 Ảnh mới vừa xuất hiện!');
    };

    const onShootingFinished = () => {
      loadSession();
      setActiveTab(1);
      showToast('✨ Phiên chụp đã xong! Hãy tải ảnh về máy hoặc tải ảnh đã chỉnh lên khung để in.');
    };

    const onOrderUpdated = (payload?: { order?: { status?: string }; status?: string }) => {
      const nextStatus = payload?.order?.status ?? payload?.status;
      loadSession();
      if (nextStatus === 'printed') {
        showToast('🎉 Đơn của bạn đã được in xong! Mời nhận ảnh tại quầy & tải ảnh gốc.');
      }
    };

    const onTerminated = () => {
      setLoadError('Đơn hàng này đã bị hủy tại quầy quản trị.');
    };

    socket.on('connect', joinOrderRoom);
    socket.on('photo:captured', onPhotoCaptured);
    socket.on('photo:updated', loadSession);
    socket.on('mobile:shooting-finished', onShootingFinished);
    socket.on('order:updated', onOrderUpdated);
    socket.on('order:terminated', onTerminated);

    return () => {
      socket.off('connect', joinOrderRoom);
      socket.off('photo:captured', onPhotoCaptured);
      socket.off('photo:updated', loadSession);
      socket.off('mobile:shooting-finished', onShootingFinished);
      socket.off('order:updated', onOrderUpdated);
      socket.off('order:terminated', onTerminated);
    };
  }, [session?.order.id, loadSession, showToast]);

  const selectedFrame = useMemo(() => {
    if (!session) return null;
    return session.frames.find((f) => f.id === selectedFrameId) ?? session.frames[0] ?? null;
  }, [session, selectedFrameId]);

  const handleSelectFrame = useCallback(
    (nextFrameId: string) => {
      setSelectedFrameId(nextFrameId);
      if (!session) return;
      const frame = session.frames.find((f) => f.id === nextFrameId);
      const studioIds = session.photos.map((p) => p.id);
      const uploadedIds = (session.customer_uploads ?? []).map((u) => u.id);
      const validSet = new Set<string>([...uploadedIds, ...studioIds]);
      const preferred = uploadedIds.length > 0 ? uploadedIds : studioIds;
      setSlotTransforms(buildDefaultSlotTransforms(frame, preferred, validSet));
    },
    [session]
  );

  function handleToggleDownloadPhoto(photoId: string) {
    setSelectedDownloadIds((prev) =>
      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]
    );
  }

  function handleUpdateSlot(slotId: string, patch: Partial<MobileSlotTransform>) {
    setSlotTransforms((prev) => {
      const cur = prev[slotId] ?? {
        slot_id: slotId,
        photo_id: '',
        zoom: 1,
        offset_x: 0,
        offset_y: 0,
        rotation: 0,
      };
      return {
        ...prev,
        [slotId]: { ...cur, ...patch },
      };
    });
  }

  async function handleUploadEditedFiles(files: File[]) {
    if (!session || files.length === 0) return;
    setUploadError(null);
    setUploading(true);
    try {
      const res = await mobileSessionApi.uploadEditedPhotos(sessionToken, files);
      hydrateFromSession(res.session);

      // Auto-assign newly uploaded photos into the frame slots for effortless UX
      const frame =
        res.session.frames.find((f) => f.id === selectedFrameId) ?? res.session.frames[0];
      if (frame && res.uploaded.length > 0) {
        const uploadedIds = res.uploaded.map((u) => u.id);
        setSlotTransforms((prev) => {
          const next = { ...prev };
          frame.slots.forEach((slot, idx) => {
            const targetUploadId = uploadedIds[idx];
            if (targetUploadId) {
              next[slot.id] = {
                slot_id: slot.id,
                photo_id: targetUploadId,
                zoom: 1,
                offset_x: 0,
                offset_y: 0,
                rotation: 0,
              };
            }
          });
          return next;
        });
      }

      showToast(`✨ Đã tải lên ${res.uploaded.length} ảnh đã chỉnh! Chạm từng ô khung để căn chỉnh.`);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Không thể tải ảnh đã chỉnh lên.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteUploadedPhoto(uploadId: string) {
    if (!session) return;
    try {
      const res = await mobileSessionApi.deleteEditedPhoto(sessionToken, uploadId);
      hydrateFromSession(res.session);
      showToast('Đã xóa ảnh tải lên.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa ảnh.');
    }
  }

  async function handleSubmitPrint() {
    if (!session || !selectedFrame) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      const studioIds = session.photos.map((p) => p.id);
      const uploadedIds = (session.customer_uploads ?? []).map((u) => u.id);
      const validSet = new Set<string>([...uploadedIds, ...studioIds]);
      const preferred = uploadedIds.length > 0 ? uploadedIds : studioIds;

      const ensuredSlots = buildDefaultSlotTransforms(
        selectedFrame,
        preferred,
        validSet,
        slotTransforms
      );
      const slotList = selectedFrame.slots
        .map((slot) => ensuredSlots[slot.id])
        .filter((x): x is MobileSlotTransform => Boolean(x?.photo_id));

      if (slotList.length === 0) {
        setSubmitError('Vui lòng chọn hoặc tải lên ít nhất 1 ảnh vào khung trước khi gửi in.');
        return;
      }

      const res = await mobileSessionApi.submitPrint(sessionToken, {
        selected_photo_ids: slotList.map((s) => s.photo_id),
        edits_per_photo: {},
        frame_id: selectedFrame.id,
        slot_transforms: slotList,
        print_copies: printCopies,
      });

      setLastRenderMeta(res.render_meta);
      hydrateFromSession(res.session);
      showToast(
        res.updated
          ? `🔄 Đã cập nhật khung in (${printCopies} tờ · 300 DPI) về quầy!`
          : `🖨️ Đã gửi in về quầy (${printCopies} tờ · 300 DPI)!`
      );
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Không thể gửi yêu cầu in về quầy.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#F6F1E7] p-6">
        <div className="neo-card bg-[#FFE066] px-5 py-4 text-sm font-black">
          Đang mở phiên chụp Selfbooth...
        </div>
      </div>
    );
  }

  if (loadError || !session) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#F6F1E7] p-5">
        <div className="neo-card bg-white p-6 max-w-sm w-full text-center space-y-3">
          <AlertCircle className="w-10 h-10 mx-auto text-rose-600" />
          <h1 className="text-base font-black uppercase">Không mở được phiên chụp</h1>
          <p className="text-xs font-semibold text-zinc-600">
            {loadError || 'Đường dẫn QR không hợp lệ hoặc đã hết hạn.'}
          </p>
          <button
            type="button"
            onClick={loadSession}
            className="neo-btn bg-[#FFE066] px-4 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Thử tải lại
          </button>
        </div>
      </div>
    );
  }

  const {
    order,
    mobile_phase,
    mobile_expired,
    edit_token_expires_at,
    mobile_session_expires_at,
    photos,
    drive_sync,
  } = session;
  const isPrinted = mobile_phase === 'printed';
  const isShooting = mobile_phase === 'shooting';

  const effectiveExpiresAt = edit_token_expires_at || mobile_session_expires_at;
  const editMinsLeft = effectiveExpiresAt
    ? Math.max(0, Math.ceil((Date.parse(effectiveExpiresAt) - nowMs) / 60000))
    : null;

  return (
    <div className="min-h-dvh flex justify-center bg-[#F6F1E7]">
      <div className="mobile-shell w-full max-w-[480px] border-x-0 sm:border-x-2 border-[#18181B] shadow-xl flex flex-col">
        {/* Sticky Mobile Session Header */}
        <header className="sticky top-0 z-30 bg-[#FFFDF9] border-b-2 border-[#18181B] px-3.5 py-2.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-black text-xs tracking-tight truncate">
                {session.studio.brand_short} · {order.order_code} · {order.customer_name}
              </div>
              <div className="text-[10px] font-bold text-zinc-600 flex items-center gap-1.5 mt-0.5">
                <span>{order.room_name ?? 'Phòng chụp'}</span>
                <span>•</span>
                <span>{photos.length} ảnh gốc</span>
                {!isShooting && !isPrinted && editMinsLeft !== null && (
                  <>
                    <span>•</span>
                    <span className="inline-flex items-center gap-0.5 text-emerald-700 font-black">
                      <Clock className="w-3 h-3" /> Giữ phiên {editMinsLeft}p
                    </span>
                  </>
                )}
              </div>
            </div>

            <span
              className={`px-2.5 py-1 rounded-full border-[1.5px] border-[#18181B] text-[10px] font-black shrink-0 ${
                isPrinted
                  ? 'bg-[#A7F3D0]'
                  : mobile_phase === 'waiting_print'
                    ? 'bg-[#A5D8FF]'
                    : isShooting
                      ? 'bg-[#FFE066]'
                      : 'bg-[#FBCFE8]'
              }`}
            >
              {isPrinted
                ? '✓ Đã in xong'
                : mobile_phase === 'waiting_print'
                  ? '🖨️ Chờ in'
                  : isShooting
                    ? '📸 Đang chụp'
                    : '✨ Nhận ảnh & In'}
            </span>
          </div>

          {/* 2 Clear Tabs: 1. Tải ảnh & Drive | 2. Tải ảnh lên khung & In */}
          {!isShooting && !mobile_expired && (
            <nav role="tablist" aria-label="Quy trình nhận ảnh và gửi in" className="grid grid-cols-2 gap-2">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 1}
                onClick={() => setActiveTab(1)}
                className={`neo-btn py-2 px-2 text-xs flex items-center justify-center gap-1.5 ${
                  activeTab === 1 ? 'bg-[#FFE066]' : 'bg-white'
                }`}
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">1. Tải ảnh &amp; Drive</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 2}
                onClick={() => setActiveTab(2)}
                className={`neo-btn py-2 px-2 text-xs flex items-center justify-center gap-1.5 ${
                  activeTab === 2 ? 'bg-[#FF9AA2]' : 'bg-white'
                }`}
              >
                <FrameIcon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">2. Tải ảnh lên khung &amp; In</span>
              </button>
            </nav>
          )}
        </header>

        {/* Main Content */}
        <main className="flex-1">
          {mobile_expired ? (
            <div className="p-6 text-center space-y-3">
              <div className="neo-card bg-[#FFF3BF] p-6 space-y-2">
                <Clock className="w-10 h-10 mx-auto text-amber-700" />
                <h2 className="text-base font-black">Phiên chỉnh ảnh đã hết hiệu lực</h2>
                <p className="text-xs font-semibold text-zinc-700">
                  Link tự động hết hạn sau khi rời phòng quá thời gian quy định. Vui lòng liên hệ nhân viên tại quầy để được hỗ trợ in ảnh hoặc lấy lại link Google Drive.
                </p>
              </div>
            </div>
          ) : isShooting ? (
            <div className="p-6 text-center">
              <div className="neo-card bg-[#FFF8E7] p-6 space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-[#FFE066] border-2 border-[#18181B] flex items-center justify-center">
                  <Camera className="w-6 h-6 text-[#18181B]" />
                </div>
                <h2 className="text-base font-black text-[#18181B]">Phòng chụp chưa kết thúc</h2>
                <p className="text-xs font-semibold text-zinc-700 leading-relaxed">
                  Phòng chụp chưa kết thúc — vui lòng bấm <strong>Kết thúc chụp</strong> trên màn hình Kiosk để nhận toàn bộ ảnh gốc &amp; link Google Drive.
                </p>
                <button
                  type="button"
                  onClick={loadSession}
                  className="neo-btn bg-white px-4 py-2 text-xs inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Kiểm tra lại
                </button>
              </div>
            </div>
          ) : photos.length === 0 && (session.customer_uploads ?? []).length === 0 ? (
            <div className="p-6 text-center">
              <div className="neo-card bg-white p-6 space-y-2">
                <Camera className="w-10 h-10 mx-auto text-zinc-300" />
                <div className="text-sm font-black">Phiên này chưa có ảnh nào được chụp</div>
                <p className="text-xs text-zinc-500 font-semibold">
                  Vui lòng liên hệ nhân viên quầy để kiểm tra lại phiên chụp {order.order_code}.
                </p>
              </div>
            </div>
          ) : (
            <>
              {activeTab === 1 && (
                <MobileDownloadDriveTab
                  order={order}
                  photos={photos}
                  driveSync={drive_sync}
                  selectedPhotoIds={selectedDownloadIds}
                  onToggleSelectPhoto={handleToggleDownloadPhoto}
                  onSelectAllPhotos={() => setSelectedDownloadIds(photos.map((p) => p.id))}
                  onClearSelectedPhotos={() => setSelectedDownloadIds([])}
                  onGoToFrameTab={() => setActiveTab(2)}
                  onToast={showToast}
                />
              )}

              {activeTab === 2 && (
                <MobileUploadFramePrintTab
                  session={session}
                  selectedFrame={selectedFrame}
                  slotTransforms={slotTransforms}
                  printCopies={printCopies}
                  uploading={uploading}
                  uploadError={uploadError}
                  submitting={submitting}
                  submitError={submitError}
                  lastRenderMeta={lastRenderMeta}
                  onUploadEditedFiles={handleUploadEditedFiles}
                  onDeleteUploadedPhoto={handleDeleteUploadedPhoto}
                  onSelectFrame={handleSelectFrame}
                  onUpdateSlot={handleUpdateSlot}
                  onChangeCopies={setPrintCopies}
                  onSubmitPrint={handleSubmitPrint}
                />
              )}
            </>
          )}
        </main>

        {toast && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] neo-card-sm bg-[#18181B] text-[#FFE066] px-4 py-2 text-xs font-bold max-w-[90vw] text-center">
            {toast}
          </div>
        )}
      </div>
    </div>
  );
}
