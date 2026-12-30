import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clock,
  Frame as FrameIcon,
  Palette,
  Printer,
  RefreshCw,
} from 'lucide-react';
import type {
  Frame,
  MobilePhotoEdit,
  MobileSessionResponse,
  MobileSlotTransform,
} from '@selfbooth/shared';
import { mobileSessionApi } from '../../lib/api';
import { DEFAULT_MOBILE_PHOTO_EDIT } from '../../lib/photoFilter';
import { getCustomerSocket } from '../../lib/socket';
import { MobileColorStep } from './MobileColorStep';
import { MobileFrameStep } from './MobileFrameStep';
import { MobileConfirmStep } from './MobileConfirmStep';

type EditorTab = 1 | 2 | 3;

interface MobileSessionAppProps {
  sessionToken: string;
}

function buildDefaultSlotTransforms(
  frame: Frame | undefined,
  preferredPhotoIds: string[],
  allPhotoIds: string[],
  prev?: Record<string, MobileSlotTransform>
): Record<string, MobileSlotTransform> {
  if (!frame) return {};
  const sourceIds = preferredPhotoIds.length > 0 ? preferredPhotoIds : allPhotoIds;
  const next: Record<string, MobileSlotTransform> = {};
  frame.slots.forEach((slot, idx) => {
    const existing = prev?.[slot.id];
    if (existing && allPhotoIds.includes(existing.photo_id)) {
      next[slot.id] = existing;
    } else if (sourceIds.length > 0) {
      next[slot.id] = {
        slot_id: slot.id,
        photo_id: sourceIds[idx % sourceIds.length],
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

  const [activeTab, setActiveTab] = useState<EditorTab>(1);
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([]);
  const [focusedPhotoId, setFocusedPhotoId] = useState<string | null>(null);
  const [editsPerPhoto, setEditsPerPhoto] = useState<Record<string, MobilePhotoEdit>>({});
  const [selectedFrameId, setSelectedFrameId] = useState<string>('');
  const [slotTransforms, setSlotTransforms] = useState<Record<string, MobileSlotTransform>>({});
  const [printCopies, setPrintCopies] = useState<number>(2);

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

  const hydrateFromSession = useCallback((data: MobileSessionResponse) => {
    setSession(data);
    const allIds = data.photos.map((p) => p.id);

    if (hydratedOrderIdRef.current !== data.order.id) {
      hydratedOrderIdRef.current = data.order.id;

      if (data.saved_edit) {
        const saved = data.saved_edit;
        const validSelected = saved.selected_photo_ids.filter((id) => allIds.includes(id));
        const initSelected =
          validSelected.length > 0 ? validSelected : allIds.slice(0, Math.min(4, allIds.length));
        setSelectedPhotoIds(initSelected);
        setFocusedPhotoId(initSelected[0] ?? allIds[0] ?? null);
        setEditsPerPhoto(saved.edits_per_photo ?? {});
        const frame =
          data.frames.find((f) => f.id === saved.frame_id) ?? data.frames[0];
        setSelectedFrameId(frame?.id ?? '');
        const trMap: Record<string, MobileSlotTransform> = {};
        for (const tr of saved.slot_transforms ?? []) {
          trMap[tr.slot_id] = tr;
        }
        setSlotTransforms(buildDefaultSlotTransforms(frame, initSelected, allIds, trMap));
        setPrintCopies(Math.max(1, saved.print_copies || data.order.included_prints || 2));
        if (data.mobile_phase === 'waiting_print' || data.mobile_phase === 'printed') {
          setActiveTab(3);
        }
      } else {
        const favIds = data.photos.filter((p) => p.is_favorite).map((p) => p.id);
        const defaultCount = Math.max(4, Number(data.order.selectable_photos || 4));
        const initSelected =
          favIds.length > 0 ? favIds : allIds.slice(0, Math.min(defaultCount, allIds.length));
        setSelectedPhotoIds(initSelected);
        setFocusedPhotoId(initSelected[0] ?? allIds[0] ?? null);
        const firstFrame = data.frames[0];
        setSelectedFrameId(firstFrame?.id ?? '');
        setSlotTransforms(buildDefaultSlotTransforms(firstFrame, initSelected, allIds));
        setPrintCopies(Math.max(1, data.order.included_prints || 2));
        if (data.mobile_phase === 'printed') {
          setActiveTab(3);
        }
      }
      return;
    }

    // Subsequent refreshes: ensure newly captured photos appear nicely & frame slots are populated if empty
    setSelectedPhotoIds((prev) => {
      if (prev.length === 0 && allIds.length > 0) {
        return allIds.slice(0, Math.min(4, allIds.length));
      }
      return prev.filter((id) => allIds.includes(id));
    });
    setFocusedPhotoId((prev) => (prev && allIds.includes(prev) ? prev : allIds[0] ?? null));
    setSlotTransforms((prev) => {
      const frame = data.frames.find((f) => f.id === selectedFrameId) ?? data.frames[0];
      if (!frame) return prev;
      const hasAny = Object.keys(prev).length > 0;
      return hasAny ? prev : buildDefaultSlotTransforms(frame, allIds.slice(0, 4), allIds);
    });
    if (data.mobile_phase === 'printed') {
      setActiveTab(3);
    }
  }, [selectedFrameId]);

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
      showToast('✨ Phiên chụp đã xong! Hãy chọn ảnh, chỉnh màu & gửi in ngay trên điện thoại.');
    };

    const onOrderUpdated = (payload?: { order?: { status?: string }; status?: string }) => {
      const nextStatus = payload?.order?.status ?? payload?.status;
      loadSession();
      if (nextStatus === 'printed') {
        setActiveTab(3);
        showToast('🎉 Đơn của bạn đã được in xong! Mời nhận ảnh tại quầy & tải ảnh gốc.');
      }
    };

    const onTerminated = () => {
      setLoadError('Đơn hàng này đã bị hủy tại quầy quản trị.');
    };

    socket.on('connect', joinOrderRoom);
    socket.on('photo:captured', onPhotoCaptured);
    socket.on('photo:updated', loadSession);
    socket.on('presets:updated', loadSession);
    socket.on('mobile:shooting-finished', onShootingFinished);
    socket.on('order:updated', onOrderUpdated);
    socket.on('order:terminated', onTerminated);

    return () => {
      socket.off('connect', joinOrderRoom);
      socket.off('photo:captured', onPhotoCaptured);
      socket.off('photo:updated', loadSession);
      socket.off('presets:updated', loadSession);
      socket.off('mobile:shooting-finished', onShootingFinished);
      socket.off('order:updated', onOrderUpdated);
      socket.off('order:terminated', onTerminated);
    };
  }, [session?.order.id, loadSession, showToast]);

  const selectedFrame = useMemo(() => {
    if (!session) return null;
    return session.frames.find((f) => f.id === selectedFrameId) ?? session.frames[0] ?? null;
  }, [session, selectedFrameId]);

  // Keep slotTransforms synced when user switches frame or first enters Step 2
  const handleSelectFrame = useCallback(
    (nextFrameId: string) => {
      setSelectedFrameId(nextFrameId);
      if (!session) return;
      const frame = session.frames.find((f) => f.id === nextFrameId);
      const allIds = session.photos.map((p) => p.id);
      setSlotTransforms(buildDefaultSlotTransforms(frame, selectedPhotoIds, allIds));
    },
    [selectedPhotoIds, session]
  );

  function handleToggleSelectPhoto(photoId: string) {
    setSelectedPhotoIds((prev) =>
      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]
    );
  }

  function handleUpdatePhotoEdit(photoId: string, patch: Partial<MobilePhotoEdit>) {
    setEditsPerPhoto((prev) => ({
      ...prev,
      [photoId]: {
        ...DEFAULT_MOBILE_PHOTO_EDIT,
        ...(prev[photoId] ?? {}),
        ...patch,
      },
    }));
  }

  function handleApplyToAllPhotos(sourceEdit: MobilePhotoEdit) {
    if (!session) return;
    const next: Record<string, MobilePhotoEdit> = {};
    for (const p of session.photos) {
      next[p.id] = { ...sourceEdit };
    }
    setEditsPerPhoto(next);
  }

  function handleUpdateSlot(slotId: string, patch: Partial<MobileSlotTransform>) {
    setSlotTransforms((prev) => {
      const cur = prev[slotId];
      if (!cur) return prev;
      return {
        ...prev,
        [slotId]: { ...cur, ...patch },
      };
    });
  }

  async function handleSubmitPrint() {
    if (!session || !selectedFrame) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      const allIds = session.photos.map((p) => p.id);
      const ensuredSlots = buildDefaultSlotTransforms(
        selectedFrame,
        selectedPhotoIds,
        allIds,
        slotTransforms
      );
      const slotList = selectedFrame.slots
        .map((slot) => ensuredSlots[slot.id])
        .filter((x): x is MobileSlotTransform => Boolean(x?.photo_id));

      // Send lightweight JSON edits for all photos referenced in slots or selected
      const relevantIds = new Set<string>([
        ...selectedPhotoIds,
        ...slotList.map((s) => s.photo_id),
      ]);
      const compactEdits: Record<string, MobilePhotoEdit> = {};
      for (const pid of relevantIds) {
        compactEdits[pid] = {
          ...DEFAULT_MOBILE_PHOTO_EDIT,
          ...(editsPerPhoto[pid] ?? {}),
        };
      }

      const res = await mobileSessionApi.submitPrint(sessionToken, {
        selected_photo_ids: selectedPhotoIds.length > 0 ? selectedPhotoIds : slotList.map((s) => s.photo_id),
        edits_per_photo: compactEdits,
        frame_id: selectedFrame.id,
        slot_transforms: slotList,
        print_copies: printCopies,
      });

      setLastRenderMeta(res.render_meta);
      hydrateFromSession(res.session);
      setActiveTab(3);
      showToast(
        res.updated
          ? `🔄 Đã cập nhật yêu cầu in (${printCopies} tờ · 300 DPI) về quầy!`
          : `🖨️ Đã gửi yêu cầu in (${printCopies} tờ · 300 DPI) về quầy!`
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
    frames,
    presets,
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
        <header className="sticky top-0 z-30 bg-[#FFFDF9] border-b-2 border-[#18181B] px-3.5 py-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-black text-xs tracking-tight truncate">
                {session.studio.brand_short} · {order.order_code} · {order.customer_name}
              </div>
              <div className="text-[10px] font-bold text-zinc-600 flex items-center gap-1.5 mt-0.5">
                <span>{order.room_name ?? 'Phòng chụp'}</span>
                <span>•</span>
                <span>{photos.length} ảnh</span>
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
                      : 'bg-[#D8B4FE]'
              }`}
            >
              {isPrinted
                ? '✓ Đã in xong'
                : mobile_phase === 'waiting_print'
                  ? '🖨️ Chờ in'
                  : isShooting
                    ? '📸 Đang chụp'
                    : '✨ Đang chỉnh ảnh'}
            </span>
          </div>

          {/* 3-Step Tab Bar for Stage B (Editing / Waiting Print / Printed) */}
          {!isShooting && !mobile_expired && (
            <nav role="tablist" aria-label="Các bước chỉnh ảnh và gửi in" className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 1}
                onClick={() => setActiveTab(1)}
                className={`neo-btn py-1.5 px-1 text-[11px] flex items-center justify-center gap-1 ${
                  activeTab === 1 ? 'bg-[#FFE066]' : 'bg-white'
                }`}
              >
                <Palette className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">1. Chỉnh màu</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 2}
                onClick={() => {
                  // Ensure slots are populated with selected photos when stepping into Frame Composer
                  if (selectedFrame) {
                    const allIds = photos.map((p) => p.id);
                    setSlotTransforms((prev) =>
                      buildDefaultSlotTransforms(selectedFrame, selectedPhotoIds, allIds, prev)
                    );
                  }
                  setActiveTab(2);
                }}
                className={`neo-btn py-1.5 px-1 text-[11px] flex items-center justify-center gap-1 ${
                  activeTab === 2 ? 'bg-[#A5D8FF]' : 'bg-white'
                }`}
              >
                <FrameIcon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">2. Khung &amp; In</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 3}
                onClick={() => {
                  if (selectedFrame) {
                    const allIds = photos.map((p) => p.id);
                    setSlotTransforms((prev) =>
                      buildDefaultSlotTransforms(selectedFrame, selectedPhotoIds, allIds, prev)
                    );
                  }
                  setActiveTab(3);
                }}
                className={`neo-btn py-1.5 px-1 text-[11px] flex items-center justify-center gap-1 ${
                  activeTab === 3 ? 'bg-[#A7F3D0]' : 'bg-white'
                }`}
              >
                {isPrinted ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Printer className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{isPrinted ? '3. Tải ảnh' : '3. Gửi in'}</span>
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
                  Link chỉnh ảnh tự động hết hạn sau khi rời phòng quá thời gian quy định. Vui lòng liên hệ nhân viên tại quầy để được hỗ trợ in ảnh.
                </p>
              </div>
            </div>
          ) : isShooting ? (
            <div className="p-6 text-center">
              <div className="neo-card bg-[#FFF8E7] p-6 space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-[#FFE066] border-2 border-[#18181B] flex items-center justify-center">
                  <Camera className="w-6 h-6 text-[#18181B]" />
                </div>
                <h2 className="text-base font-black text-[#18181B]">
                  Phòng chụp chưa kết thúc
                </h2>
                <p className="text-xs font-semibold text-zinc-700 leading-relaxed">
                  Phòng chụp chưa kết thúc — vui lòng bấm <strong>Kết thúc chụp</strong> trên màn hình Kiosk để nhận toàn bộ ảnh chỉnh sửa.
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
          ) : photos.length === 0 ? (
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
                <MobileColorStep
                  photos={photos}
                  presets={presets}
                  selectedPhotoIds={selectedPhotoIds}
                  focusedPhotoId={focusedPhotoId}
                  editsPerPhoto={editsPerPhoto}
                  disabled={isPrinted}
                  onFocusPhoto={setFocusedPhotoId}
                  onToggleSelectPhoto={handleToggleSelectPhoto}
                  onUpdatePhotoEdit={handleUpdatePhotoEdit}
                  onApplyToAllPhotos={handleApplyToAllPhotos}
                  onNextStep={() => {
                    if (selectedFrame) {
                      const allIds = photos.map((p) => p.id);
                      setSlotTransforms((prev) =>
                        buildDefaultSlotTransforms(selectedFrame, selectedPhotoIds, allIds, prev)
                      );
                    }
                    setActiveTab(2);
                  }}
                />
              )}

              {activeTab === 2 && (
                <MobileFrameStep
                  order={order}
                  photos={photos}
                  selectedPhotoIds={selectedPhotoIds}
                  frames={frames}
                  presets={presets}
                  editsPerPhoto={editsPerPhoto}
                  selectedFrameId={selectedFrame?.id ?? ''}
                  slotTransforms={slotTransforms}
                  printCopies={printCopies}
                  disabled={isPrinted}
                  onSelectFrame={handleSelectFrame}
                  onUpdateSlot={handleUpdateSlot}
                  onChangeCopies={setPrintCopies}
                  onPrevStep={() => setActiveTab(1)}
                  onNextStep={() => setActiveTab(3)}
                />
              )}

              {activeTab === 3 && (
                <MobileConfirmStep
                  session={session}
                  selectedFrame={selectedFrame}
                  presets={presets}
                  editsPerPhoto={editsPerPhoto}
                  slotTransforms={slotTransforms}
                  printCopies={printCopies}
                  submitting={submitting}
                  submitError={submitError}
                  lastRenderMeta={lastRenderMeta}
                  onEditAgain={() => setActiveTab(1)}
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
