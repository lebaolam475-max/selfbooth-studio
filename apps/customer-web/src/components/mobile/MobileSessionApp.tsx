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
  AlbumEngagement,
  AlbumThemeConfig,
  Frame,
  MobileFilmMode,
  MobileSessionResponse,
  MobileSlotTransform,
  Room,
} from '@selfbooth/shared';
import { customerApi, mobileSessionApi } from '../../lib/api';
import { getCustomerSocket } from '../../lib/socket';
import { AlbumMessagesModal } from './AlbumMessagesModal';
import { AlbumSlideshowModal, type SlideshowItem } from './AlbumSlideshowModal';
import { CustomerTopBar } from './CustomerTopBar';
import {
  FestiveAlbumHeader,
  formatAlbumDateParts,
  renderAlbumTitle,
} from './FestiveAlbumHeader';
import { MobileDownloadDriveTab } from './MobileDownloadDriveTab';
import { MobilePhoneGate } from './MobilePhoneGate';
import { MobileQueueScreen } from './MobileQueueScreen';
import { MobileUploadFramePrintTab } from './MobileUploadFramePrintTab';

function isPrivateLanHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) {
    return true;
  }
  if (/^192\.168\.\d+\.\d+$/.test(h) || /^10\.\d+\.\d+\.\d+$/.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d+)\.\d+\.\d+$/);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

const DEFAULT_FALLBACK_THEME: AlbumThemeConfig = {
  album_theme: 'new_year',
  album_cover_url: null,
  album_title_template: 'Những mảnh ghép xinh xẻo ngày {DD/MM} tại {studioName}',
  album_music_enabled: true,
  album_enable_slideshow: true,
  album_enable_interactions: true,
  album_enable_share: true,
  default_track: null,
};

const DEFAULT_FALLBACK_ENGAGEMENT: AlbumEngagement = {
  view_count: 0,
  heart_count: 0,
  message_count: 0,
  messages: [],
};

type MobileTab = 1 | 2;

interface MobileSessionAppProps {
  sessionToken: string;
  onSwitchOrderToken?: (sessionToken: string) => void;
  onGoHome?: (openBooking?: boolean) => void;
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

export function MobileSessionApp({
  sessionToken,
  onSwitchOrderToken,
  onGoHome,
}: MobileSessionAppProps) {
  const [session, setSession] = useState<MobileSessionResponse | null>(null);
  const [liveRooms, setLiveRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<MobileTab>(1);
  const [selectedDownloadIds, setSelectedDownloadIds] = useState<string[]>([]);
  const [selectedFrameId, setSelectedFrameId] = useState<string>('');
  const [slotTransforms, setSlotTransforms] = useState<Record<string, MobileSlotTransform>>({});
  const [printCopies, setPrintCopies] = useState<number>(2);
  const [filmMode, setFilmMode] = useState<MobileFilmMode>('all');
  const [frameLutId, setFrameLutId] = useState<string | null>(null);
  const [frameLutIntensity, setFrameLutIntensity] = useState<number>(100);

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

  // Album festive features: music, slideshow, engagement (views/hearts/messages)
  const [engagement, setEngagement] = useState<AlbumEngagement>(DEFAULT_FALLBACK_ENGAGEMENT);
  const [isHearted, setIsHearted] = useState(false);
  const [heartBusy, setHeartBusy] = useState(false);
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const [isMusicPlaying, setIsMusicPlaying] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const userPausedMusicRef = useRef(false);
  const autoPlayAttemptedRef = useRef(false);
  const viewRecordedOrderRef = useRef<string | null>(null);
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
      if (data.album_engagement) {
        setEngagement(data.album_engagement);
      }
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

          // Restore saved Film LUT settings for waiting_print editing convenience
          const availableLutIds = new Set(
            (data.luts ?? []).map((l) => l.id).filter((id): id is string => Boolean(id))
          );
          const restoredMode: MobileFilmMode =
            saved.film_mode === 'per_slot' ? 'per_slot' : 'all';
          const restoredFrameLut =
            saved.frame_lut_id && availableLutIds.has(saved.frame_lut_id)
              ? saved.frame_lut_id
              : null;
          const restoredIntensity =
            typeof saved.frame_lut_intensity === 'number'
              ? Math.max(0, Math.min(100, Math.round(saved.frame_lut_intensity)))
              : 100;
          setFilmMode(restoredMode);
          setFrameLutId(restoredFrameLut);
          setFrameLutIntensity(restoredIntensity);

          if (data.mobile_phase === 'waiting_print') {
            setActiveTab(2);
          }
        } else {
          const firstFrame = data.frames[0];
          setSelectedFrameId(firstFrame?.id ?? '');
          setSlotTransforms(buildDefaultSlotTransforms(firstFrame, preferredForSlots, validSet));
          setPrintCopies(Math.max(1, data.order.included_prints || 2));
          setFilmMode('all');
          setFrameLutId(null);
          setFrameLutIntensity(100);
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

  // Increment album view_count once per browser session (sessionStorage dedupe) + restore local heart state
  useEffect(() => {
    const orderId = session?.order.id;
    if (!orderId) return;

    try {
      setIsHearted(localStorage.getItem(`sb_album_hearted_${orderId}`) === '1');
    } catch {
      // ignore storage errors
    }

    if (viewRecordedOrderRef.current === orderId) return;
    viewRecordedOrderRef.current = orderId;

    const storageKey = `sb_album_viewed_${orderId}`;
    let alreadyViewed = false;
    try {
      alreadyViewed = sessionStorage.getItem(storageKey) === '1';
    } catch {
      alreadyViewed = false;
    }
    if (alreadyViewed) return;

    try {
      sessionStorage.setItem(storageKey, '1');
    } catch {
      // ignore
    }

    mobileSessionApi
      .recordAlbumView(sessionToken)
      .then((res) => {
        setEngagement((prev) => ({ ...prev, view_count: res.view_count }));
      })
      .catch(() => {
        // non-critical telemetry
      });
  }, [session?.order.id, sessionToken]);

  // Respect mobile autoplay policy: try playing softly on first user gesture if Studio enabled music
  const activeTrackUrl =
    session?.album_theme?.album_music_enabled && session?.album_theme?.default_track?.file_url
      ? session.album_theme.default_track.file_url
      : null;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!activeTrackUrl) {
      audio.pause();
      setIsMusicPlaying(false);
      return;
    }
    autoPlayAttemptedRef.current = false;

    const trySoftPlay = () => {
      if (autoPlayAttemptedRef.current || userPausedMusicRef.current) return;
      autoPlayAttemptedRef.current = true;
      const el = audioRef.current;
      if (!el) return;
      el.play()
        .then(() => setIsMusicPlaying(true))
        .catch(() => {
          // Mobile autoplay blocked — keep silent without console error
          setIsMusicPlaying(false);
        });
    };

    const onFirstInteraction = () => {
      trySoftPlay();
      window.removeEventListener('pointerdown', onFirstInteraction);
      window.removeEventListener('touchstart', onFirstInteraction);
    };

    window.addEventListener('pointerdown', onFirstInteraction, { passive: true });
    window.addEventListener('touchstart', onFirstInteraction, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstInteraction);
      window.removeEventListener('touchstart', onFirstInteraction);
    };
  }, [activeTrackUrl]);

  const handleToggleMusic = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !activeTrackUrl) return;
    if (isMusicPlaying) {
      userPausedMusicRef.current = true;
      audio.pause();
      setIsMusicPlaying(false);
    } else {
      userPausedMusicRef.current = false;
      audio
        .play()
        .then(() => setIsMusicPlaying(true))
        .catch(() => {
          setIsMusicPlaying(false);
          showToast('Trình duyệt đang chặn phát nhạc — vui lòng chạm lại nút Play.');
        });
    }
  }, [activeTrackUrl, isMusicPlaying, showToast]);

  const handleToggleHeart = useCallback(async () => {
    if (!session || heartBusy) return;
    const nextHearted = !isHearted;
    setHeartBusy(true);
    setIsHearted(nextHearted);
    setEngagement((prev) => ({
      ...prev,
      heart_count: Math.max(0, prev.heart_count + (nextHearted ? 1 : -1)),
    }));
    try {
      const res = await mobileSessionApi.toggleAlbumHeart(
        sessionToken,
        nextHearted ? 'add' : 'remove'
      );
      setEngagement((prev) => ({ ...prev, heart_count: res.heart_count }));
      try {
        if (nextHearted) {
          localStorage.setItem(`sb_album_hearted_${session.order.id}`, '1');
        } else {
          localStorage.removeItem(`sb_album_hearted_${session.order.id}`);
        }
      } catch {
        // ignore
      }
      if (nextHearted) {
        showToast('❤️ Đã thả tim cho album khoảnh khắc!');
      }
    } catch {
      setIsHearted(!nextHearted);
    } finally {
      setHeartBusy(false);
    }
  }, [session, heartBusy, isHearted, sessionToken, showToast]);

  const handleSubmitMessage = useCallback(
    async (authorName: string, content: string) => {
      const res = await mobileSessionApi.postAlbumMessage(sessionToken, {
        author_name: authorName || undefined,
        content,
      });
      setEngagement(res.engagement);
      showToast('💌 Đã lưu lời nhắn kỷ niệm!');
    },
    [sessionToken, showToast]
  );

  const handleShareAlbum = useCallback(async () => {
    if (!session) return;
    const shareUrl = window.location.href;
    const isLan = isPrivateLanHost(window.location.hostname);
    const theme = session.album_theme ?? DEFAULT_FALLBACK_THEME;
    const { ddmm } = formatAlbumDateParts(session.order.created_at);
    const shareTitle = renderAlbumTitle(
      theme.album_title_template,
      ddmm,
      session.studio.name
    );

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && !isLan) {
      try {
        await navigator.share({
          title: shareTitle,
          text: `${shareTitle} — ${session.studio.brand_short}`,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      window.prompt('Sao chép đường dẫn Album:', shareUrl);
    }

    if (isLan) {
      showToast(
        'Đã sao chép link! Link mở tốt nhất khi cùng mạng Wi-Fi Studio (hoặc dùng link Drive để gửi bạn bè).'
      );
    } else {
      showToast('Đã sao chép link Album để chia sẻ!');
    }
  }, [session, showToast]);

  const slideshowItems = useMemo<SlideshowItem[]>(() => {
    if (!session) return [];
    const items: SlideshowItem[] = [];
    // Include rendered framed print outputs first if available
    const seenUrls = new Set<string>();
    for (const pj of session.print_jobs ?? []) {
      if (pj.rendered_image_url && !seenUrls.has(pj.rendered_image_url)) {
        seenUrls.add(pj.rendered_image_url);
        items.push({
          id: `pj_${pj.id}`,
          url: pj.rendered_image_url,
          label: `Khung ghép in · ${pj.frame_name}`,
          sublabel: `${pj.copies} bản · 300 DPI`,
        });
      }
    }
    // Include all original studio photos
    session.photos.forEach((p, idx) => {
      const num = session.photos.length - idx;
      items.push({
        id: p.id,
        url: p.thumb_url || p.file_url,
        label: `Ảnh gốc #${String(num).padStart(2, '0')}`,
        sublabel: session.order.room_name ?? undefined,
      });
    });
    return items;
  }, [session]);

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

    const onRoomsUpdated = (updatedRooms: Room[]) => {
      if (Array.isArray(updatedRooms)) {
        setLiveRooms(updatedRooms);
      }
      if (session?.order.status === 'waiting') {
        void loadSession();
      }
    };

    socket.on('connect', joinOrderRoom);
    socket.on('photo:captured', onPhotoCaptured);
    socket.on('photo:updated', loadSession);
    socket.on('presets:updated', loadSession);
    socket.on('mobile:shooting-finished', onShootingFinished);
    socket.on('order:updated', onOrderUpdated);
    socket.on('order:terminated', onTerminated);
    socket.on('rooms:updated', onRoomsUpdated);

    return () => {
      socket.off('connect', joinOrderRoom);
      socket.off('photo:captured', onPhotoCaptured);
      socket.off('photo:updated', loadSession);
      socket.off('presets:updated', loadSession);
      socket.off('mobile:shooting-finished', onShootingFinished);
      socket.off('order:updated', onOrderUpdated);
      socket.off('order:terminated', onTerminated);
      socket.off('rooms:updated', onRoomsUpdated);
    };
  }, [session?.order.id, session?.order.status, loadSession, showToast]);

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

  function handleChangeFilmMode(nextMode: MobileFilmMode, activeSlotId: string | null) {
    if (nextMode === filmMode) return;
    if (nextMode === 'per_slot' && selectedFrame) {
      // Seed per-slot LUTs from current frame-wide LUT so switching mode doesn't wipe the look
      setSlotTransforms((prev) => {
        const next = { ...prev };
        for (const slot of selectedFrame.slots) {
          const cur = next[slot.id];
          if (cur && cur.lut_id === undefined) {
            next[slot.id] = {
              ...cur,
              lut_id: frameLutId,
              lut_intensity: frameLutIntensity,
            };
          }
        }
        return next;
      });
    } else if (nextMode === 'all' && activeSlotId) {
      const curSlot = slotTransforms[activeSlotId];
      if (curSlot && curSlot.lut_id !== undefined) {
        setFrameLutId(curSlot.lut_id ?? null);
        setFrameLutIntensity(curSlot.lut_intensity ?? 100);
      }
    }
    setFilmMode(nextMode);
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
        .filter((x): x is MobileSlotTransform => Boolean(x?.photo_id))
        .map((slot) => ({
          ...slot,
          lut_id: filmMode === 'per_slot' ? (slot.lut_id ?? null) : frameLutId,
          lut_intensity:
            filmMode === 'per_slot'
              ? (slot.lut_intensity ?? 100)
              : frameLutIntensity,
        }));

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
        film_mode: filmMode,
        frame_lut_id: frameLutId,
        frame_lut_intensity: frameLutIntensity,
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

  async function handleBindPhone(phone: string) {
    const res = await mobileSessionApi.bindPhone(sessionToken, phone);
    hydrateFromSession(res.session);
    showToast(`✓ Đã đăng nhập SĐT ${res.customer.formatted_phone} (lưu 5 ngày)!`);
  }

  async function handleCustomerLogout() {
    await customerApi.logout().catch(() => {});
    if (onGoHome) {
      onGoHome(false);
    } else {
      window.location.href = '/my';
    }
  }

  function handleNavigateOrder(nextToken: string) {
    if (onSwitchOrderToken) {
      onSwitchOrderToken(nextToken);
    } else {
      window.location.href = `/m/s/${encodeURIComponent(nextToken)}`;
    }
  }

  function handleNavigateHome(openBooking?: boolean) {
    if (onGoHome) {
      onGoHome(openBooking);
    } else {
      window.location.href = openBooking ? '/my?new=1' : '/my';
    }
  }

  const {
    order,
    mobile_phase,
    mobile_expired,
    edit_token_expires_at,
    mobile_session_expires_at,
    photos,
    drive_sync,
    album,
  } = session;

  // Case 1: Phone Login Gate on QR scan (/m/s/:sessionToken) when order has no phone or device is not logged in
  if (session.needs_phone_login && !mobile_expired) {
    return <MobilePhoneGate session={session} onBindPhone={handleBindPhone} />;
  }

  const isQueueOrPaymentScreen =
    order.payment_status === 'PENDING_PAYMENT' || order.status === 'waiting';
  const isShooting = mobile_phase === 'shooting';

  const effectiveExpiresAt = edit_token_expires_at || mobile_session_expires_at;
  const editMinsLeft = effectiveExpiresAt
    ? Math.max(0, Math.ceil((Date.parse(effectiveExpiresAt) - nowMs) / 60000))
    : null;

  const albumTheme = session.album_theme ?? DEFAULT_FALLBACK_THEME;
  const { ddmm } = formatAlbumDateParts(order.created_at);
  const resolvedAlbumTitle = renderAlbumTitle(
    albumTheme.album_title_template,
    ddmm,
    session.studio.name
  );

  return (
    <div className="min-h-dvh flex justify-center bg-[#F6F1E7]">
      {/* Persistent background audio element (stays mounted across Tab 1, Tab 2 & Slideshow) */}
      {activeTrackUrl && !isQueueOrPaymentScreen && (
        <audio
          ref={audioRef}
          src={activeTrackUrl}
          loop
          preload="none"
          onPlay={() => setIsMusicPlaying(true)}
          onPause={() => setIsMusicPlaying(false)}
          onEnded={() => setIsMusicPlaying(false)}
        />
      )}

      <div className="mobile-shell w-full max-w-[480px] border-x-0 sm:border-x-2 border-[#18181B] shadow-xl flex flex-col">
        {/* Logged-in Customer Phone Header (👤 0987 654 321 + Multi-order Quick Switcher) */}
        {session.customer && (
          <CustomerTopBar
            brandShort={session.studio.brand_short}
            customer={session.customer}
            orders={session.customer_orders ?? []}
            currentOrderId={order.id}
            onSelectOrder={handleNavigateOrder}
            onGoHome={handleNavigateHome}
            onLogout={() => void handleCustomerLogout()}
          />
        )}

        {/* MÀN 1 — Chờ thanh toán VietQR/Tiền mặt & Hàng chờ Realtime + Mã PIN 6 số */}
        {isQueueOrPaymentScreen && !mobile_expired ? (
          <main className="flex-1">
            <MobileQueueScreen
              session={session}
              liveRooms={liveRooms.length > 0 ? liveRooms : (session.rooms ?? [])}
              onRefresh={() => void loadSession()}
              onToast={showToast}
              onOpenOrderToken={handleNavigateOrder}
            />
          </main>
        ) : (
          <>
            {/* Festive Album Cover Banner + Quick Action Bar */}
            <FestiveAlbumHeader
              studioName={session.studio.name}
              brandShort={session.studio.brand_short}
              orderCode={order.order_code}
              customerName={order.customer_name}
              roomName={order.room_name ?? 'Phòng chụp'}
              capturedAt={order.created_at}
              mobilePhase={mobile_phase}
              editMinsLeft={editMinsLeft}
              photoCount={photos.length}
              slideCount={slideshowItems.length}
              zipUrl={mobileSessionApi.getZipDownloadUrl(order.id)}
              albumTheme={albumTheme}
              engagement={engagement}
              isHearted={isHearted}
              heartBusy={heartBusy}
              isMusicPlaying={isMusicPlaying}
              onToggleMusic={handleToggleMusic}
              onToggleHeart={handleToggleHeart}
              onOpenMessages={() => setMessagesOpen(true)}
              onShare={handleShareAlbum}
              onOpenSlideshow={() => setSlideshowOpen(true)}
              onQuickSaveAll={() => {
                setActiveTab(1);
                setTimeout(() => {
                  document
                    .getElementById('album-gallery-section')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 60);
              }}
            />

            {/* 5-Day Album Storage Countdown Banner */}
            {album?.countdown_label && !mobile_expired && (
              <div className="bg-[#FFE066] border-y-2 border-[#18181B] px-3.5 py-2 flex items-center justify-between gap-2 text-[#18181B]">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-black">
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  <span>{album.countdown_label}</span>
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white border border-[#18181B] text-[10px] font-black shrink-0">
                  {album.expiry_days} ngày
                </span>
              </div>
            )}

            {/* Sticky 2 Clear Tabs: 1. Tải ảnh & Drive | 2. Tải ảnh lên khung & In */}
            {!isShooting && !mobile_expired && (
              <header className="sticky top-[49px] z-30 bg-[#14132C]/95 backdrop-blur-md border-b border-white/15 px-3.5 py-2.5">
                <nav
                  role="tablist"
                  aria-label="Quy trình nhận ảnh và gửi in"
                  className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#1F1D3D] border border-white/15"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 1}
                    onClick={() => setActiveTab(1)}
                    className={`py-2 px-2 rounded-xl text-[11px] sm:text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                      activeTab === 1
                        ? 'bg-gradient-to-r from-[#F9DD73] to-[#EEBE43] text-[#18181B] shadow-[0_0_12px_rgba(249,221,115,0.35)]'
                        : 'text-indigo-100/85 hover:bg-white/10'
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">1. TẢI ẢNH &amp; DRIVE ({photos.length})</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 2}
                    onClick={() => setActiveTab(2)}
                    className={`py-2 px-2 rounded-xl text-[11px] sm:text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                      activeTab === 2
                        ? 'bg-gradient-to-r from-[#FF9AA2] to-[#F472B6] text-[#18181B] shadow-[0_0_12px_rgba(255,154,162,0.35)]'
                        : 'text-indigo-100/85 hover:bg-white/10'
                    }`}
                  >
                    <FrameIcon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">2. TẢI ẢNH LÊN KHUNG &amp; IN</span>
                  </button>
                </nav>
              </header>
            )}

            {/* Main Content */}
            <main className="flex-1">
              {mobile_expired ? (
                <div className="p-6 text-center space-y-3">
                  <div className="neo-card bg-[#FFF3BF] p-6 space-y-2">
                    <Clock className="w-10 h-10 mx-auto text-amber-700" />
                    <h2 className="text-base font-black">Album đã hết hạn lưu trữ 5 ngày</h2>
                    <p className="text-xs font-semibold text-zinc-700">
                      Link Album tự động hết hạn sau 5 ngày kể từ khi thanh toán. Vui lòng liên hệ nhân viên tại quầy để được hỗ trợ.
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
                      sessionToken={sessionToken}
                      session={session}
                      selectedFrame={selectedFrame}
                      slotTransforms={slotTransforms}
                      printCopies={printCopies}
                      filmMode={filmMode}
                      frameLutId={frameLutId}
                      frameLutIntensity={frameLutIntensity}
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
                      onChangeFilmMode={handleChangeFilmMode}
                      onChangeFrameLut={(lutId) => {
                        setFrameLutId(lutId);
                        if (lutId && frameLutIntensity <= 0) setFrameLutIntensity(100);
                      }}
                      onChangeFrameLutIntensity={setFrameLutIntensity}
                      onSubmitPrint={handleSubmitPrint}
                    />
                  )}
                </>
              )}
            </main>
          </>
        )}

        {/* Full-screen Slideshow Modal */}
        <AlbumSlideshowModal
          open={slideshowOpen}
          items={slideshowItems}
          title={resolvedAlbumTitle}
          hasMusic={Boolean(activeTrackUrl)}
          isMusicPlaying={isMusicPlaying}
          onToggleMusic={handleToggleMusic}
          onClose={() => setSlideshowOpen(false)}
        />

        {/* Guestbook Messages Modal */}
        <AlbumMessagesModal
          open={messagesOpen}
          messages={engagement.messages}
          defaultAuthor={order.customer_name}
          onClose={() => setMessagesOpen(false)}
          onSubmitMessage={handleSubmitMessage}
        />

        {toast && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[80] neo-card-sm bg-[#18181B] text-[#FFE066] px-4 py-2 text-xs font-bold max-w-[90vw] text-center">
            {toast}
          </div>
        )}
      </div>
    </div>
  );
}
