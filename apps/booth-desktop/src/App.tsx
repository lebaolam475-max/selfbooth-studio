import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Settings, WifiOff } from 'lucide-react';
import type { Frame, Order, Photo, Room, ServerNetworkInfo } from '@selfbooth/shared';
import { AutoCheckScreen, type StartupCheckItem } from './components/AutoCheckScreen';
import { PinScreen, type OrderPinPreview } from './components/PinScreen';
import { ShootingScreen } from './components/ShootingScreen';
import { PostShootQrScreen } from './components/PostShootQrScreen';
import { EditPrintScreen } from './components/EditPrintScreen';
import { StaffOverrideModal } from './components/StaffOverrideModal';
import { RoomSetupScreen } from './components/RoomSetupScreen';
import {
  loadRoomClientConfig,
  resolveServerUrl,
  saveRoomClientConfig,
  type RoomClientConfig,
  type RoomId,
} from './lib/config';
import { probeAndSyncLocalCamera, type LocalCameraStatus } from './lib/localCamera';
import { createRoomSocket, type LanConnectionState } from './lib/socket';

type BoothStage = 'autocheck' | 'pin' | 'shooting' | 'post_shoot_qr' | 'edit' | 'thankyou';

interface PostShootQrState {
  order: Order;
  qrUrl: string;
  editToken: string;
  editTtlMinutes: number;
  photoCount: number;
}

export default function App() {
  const [configReady, setConfigReady] = useState(false);
  const [hasLocalAgent, setHasLocalAgent] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [config, setConfig] = useState<RoomClientConfig>({
    serverUrl: '',
    roomId: 'room_1',
    canonBridgeUrl: 'http://127.0.0.1:5513',
    deviceName: 'BOOTH-PC-01',
  });

  const [room, setRoom] = useState<Room | null>(null);
  const [serverNetwork, setServerNetwork] = useState<ServerNetworkInfo | null>(null);
  const [localCamera, setLocalCamera] = useState<LocalCameraStatus | null>(null);
  const [checks, setChecks] = useState<StartupCheckItem[]>([]);
  const [allOk, setAllOk] = useState(false);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [stage, setStage] = useState<BoothStage>('autocheck');

  const [bootError, setBootError] = useState<string | null>(null);
  const [lanState, setLanState] = useState<LanConnectionState>('connected');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  // Section 9: 2-step PIN preview -> Atomic Burn
  const [pinPreview, setPinPreview] = useState<OrderPinPreview | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);

  const [staffOpen, setStaffOpen] = useState(false);
  const [finishingSession, setFinishingSession] = useState(false);
  const [postShootQr, setPostShootQr] = useState<PostShootQrState | null>(null);
  const [kioskNotice, setKioskNotice] = useState<string | null>(null);

  const activeOrderRef = useRef<Order | null>(null);
  activeOrderRef.current = activeOrder;

  const localCameraRef = useRef<LocalCameraStatus | null>(null);
  localCameraRef.current = localCamera;

  const apiUrl = useCallback(
    (path: string) => resolveServerUrl(config.serverUrl, path),
    [config.serverUrl]
  );

  // Step 0: Load Room Client config (.env via local agent -> query -> localStorage -> same-origin)
  useEffect(() => {
    let active = true;
    loadRoomClientConfig().then((loaded) => {
      if (!active) return;
      setConfig(loaded.config);
      setHasLocalAgent(loaded.hasLocalAgent);
      setShowSetup(loaded.needsSetup);
      setConfigReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const loadPhotos = useCallback(
    async (orderId: string, serverUrlOverride = config.serverUrl) => {
      const res = await fetch(resolveServerUrl(serverUrlOverride, `/api/photos/order/${orderId}`)).then(
        (r) => r.json()
      );
      setPhotos(res.photos ?? []);
    },
    [config.serverUrl]
  );

  const loadBoothState = useCallback(
    async (targetConfig = config) => {
      if (!targetConfig.serverUrl) return;
      try {
        const res = await fetch(
          resolveServerUrl(targetConfig.serverUrl, `/api/booth/${targetConfig.roomId}/auto-check`)
        );
        if (!res.ok) {
          throw new Error(`Máy chủ phản hồi lỗi HTTP ${res.status}`);
        }
        const data = await res.json();
        setBootError(null);
        setRoom(data.room);
        setServerNetwork(data.network ?? null);
        setChecks(data.checks ?? []);
        setAllOk(Boolean(data.all_ok));
        setFrames(data.frames ?? []);
        document.title = `${data.room?.name ?? 'Phòng chụp'} · SELFBOOTH KIOSK`;
        if (data.active_order) {
          setActiveOrder(data.active_order);
          await loadPhotos(data.active_order.id, targetConfig.serverUrl);
        } else {
          setActiveOrder(null);
          setPhotos([]);
        }
      } catch (err) {
        setBootError(
          err instanceof Error
            ? `Không kết nối được Máy chủ (${targetConfig.serverUrl}): ${err.message}`
            : `Không kết nối được Máy chủ (${targetConfig.serverUrl})`
        );
      }
    },
    [config, loadPhotos]
  );

  const runLocalCameraProbe = useCallback(
    async (targetConfig = config) => {
      if (!targetConfig.serverUrl) return;
      const cam = await probeAndSyncLocalCamera(targetConfig, hasLocalAgent);
      setLocalCamera(cam);
      await loadBoothState(targetConfig);
    },
    [config, hasLocalAgent, loadBoothState]
  );

  const sendHeartbeat = useCallback(
    (targetConfig = config) => {
      if (!targetConfig.serverUrl) return;
      const cam = localCameraRef.current;
      fetch(resolveServerUrl(targetConfig.serverUrl, `/api/booth/${targetConfig.roomId}/heartbeat`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_name: targetConfig.deviceName,
          camera_status: cam?.camera_status,
          camera_model: cam?.camera_model,
        }),
      }).catch(() => {});
    },
    [config]
  );

  // Resume session via recovery_token (URL ?recovery=... or pushed from Admin)
  const resumeByRecoveryToken = useCallback(
    async (token: string, targetConfig = config) => {
      if (!targetConfig.serverUrl) return;
      try {
        const res = await fetch(
          resolveServerUrl(targetConfig.serverUrl, '/api/kiosk/resume-session'),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ room_id: targetConfig.roomId, recovery_token: token }),
          }
        );
        if (!res.ok) return;
        const data = await res.json();
        setActiveOrder(data.order);
        setPhotos(data.photos ?? []);
        setPinPreview(null);
        setPinError(null);
        setStage('shooting');
      } catch {
        // ignore network hiccup
      }
    },
    [config]
  );

  // Startup probe + periodic heartbeat when config is active
  useEffect(() => {
    if (!configReady || showSetup || !config.serverUrl) return;

    let cancelled = false;
    (async () => {
      await runLocalCameraProbe(config);
      if (cancelled) return;
      const params = new URLSearchParams(window.location.search);
      const rec = params.get('recovery');
      if (rec) {
        await resumeByRecoveryToken(rec, config);
      }
    })();

    sendHeartbeat(config);
    const hb = setInterval(() => sendHeartbeat(config), 15000);
    return () => {
      cancelled = true;
      clearInterval(hb);
    };
  }, [configReady, showSetup, config, runLocalCameraProbe, resumeByRecoveryToken, sendHeartbeat]);

  // ESC key opens Staff Override modal
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setStaffOpen((v) => !v);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Persistent, resilient Room-isolated Socket.IO connection with automatic LAN reconnect
  useEffect(() => {
    if (!configReady || showSetup || !config.serverUrl) return;

    const socket = createRoomSocket(config.serverUrl, config.roomId, {
      onStateChange: (state, attempt) => {
        setLanState(state);
        if (typeof attempt === 'number') setReconnectAttempt(attempt);
        if (state === 'connected') setReconnectAttempt(0);
      },
      onConnectedOrReconnected: () => {
        sendHeartbeat(config);
        loadBoothState(config);
      },
    });

    socket.on(
      'kiosk:recover-session',
      (payload: { room_id: string; recovery_token: string }) => {
        if (payload.room_id === config.roomId && payload.recovery_token) {
          resumeByRecoveryToken(payload.recovery_token, config);
        }
      }
    );

    socket.on(
      'kiosk:session-terminated',
      (payload: { room_id: string; order_id?: string; message?: string }) => {
        if (payload.room_id !== config.roomId) return;
        const currentOrder = activeOrderRef.current;
        if (!payload.order_id || !currentOrder || currentOrder.id === payload.order_id) {
          setActiveOrder(null);
          setPhotos([]);
          setPinPreview(null);
          setPinError(payload.message || 'Phiên chụp đã được kết thúc từ quầy quản trị.');
          setStage('pin');
          loadBoothState(config);
        }
      }
    );

    socket.on(
      'kiosk:shooting-finished',
      (payload: { room_id: string; order_id?: string; message?: string }) => {
        if (payload.room_id !== config.roomId) return;
        const currentOrder = activeOrderRef.current;
        if (!payload.order_id || !currentOrder || currentOrder.id === payload.order_id) {
          setActiveOrder(null);
          setPhotos([]);
          setPinPreview(null);
          setPinError(null);
          setStage('pin');
          setKioskNotice(
            payload.message ||
              'Đã kết thúc chụp — khách tiếp tục chỉnh ảnh & gửi in trên điện thoại. Phòng sẵn sàng đón khách mới!'
          );
          setTimeout(() => setKioskNotice(null), 5000);
          loadBoothState(config);
        }
      }
    );

    return () => {
      socket.disconnect();
    };
  }, [configReady, showSetup, config, sendHeartbeat, loadBoothState, resumeByRecoveryToken]);

  async function handleSaveSetup(nextConfig: RoomClientConfig) {
    await saveRoomClientConfig(nextConfig, hasLocalAgent);
    const url = new URL(window.location.href);
    url.searchParams.set('room', nextConfig.roomId);
    url.searchParams.delete('setup');
    window.history.replaceState({}, '', url.toString());

    setConfig(nextConfig);
    setRoom(null);
    setBootError(null);
    setActiveOrder(null);
    setPhotos([]);
    setPinPreview(null);
    setStage('autocheck');
    setShowSetup(false);
  }

  // Step 2 (Section 9): Preview Verify — does NOT burn the PIN!
  async function handleVerifyPinPreview(pinCode: string) {
    setPinError(null);
    setPinBusy(true);
    try {
      const res = await fetch(apiUrl('/api/kiosk/verify-pin'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin_code: pinCode, room_id: config.roomId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPinError(data.error || 'Mã đã được sử dụng hoặc không hợp lệ');
        return;
      }
      setPinPreview(data.order_preview);
    } catch {
      setPinError('Không kết nối được máy chủ Studio qua mạng LAN.');
    } finally {
      setPinBusy(false);
    }
  }

  // Step 3 (Section 9): Atomic Burn & Start Session!
  async function handleAtomicStartSession(pinCode: string) {
    setPinError(null);
    setPinBusy(true);
    try {
      const res = await fetch(apiUrl('/api/kiosk/start-session'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin_code: pinCode, room_id: config.roomId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPinError(data.error || 'Mã đã được sử dụng hoặc không hợp lệ');
        if (res.status === 409) {
          setPinPreview(null);
        }
        return;
      }
      setActiveOrder(data.order);
      setPinPreview(null);
      await loadPhotos(data.order.id);
      setStage('shooting');
    } catch {
      setPinError('Không kết nối được máy chủ Studio qua mạng LAN.');
    } finally {
      setPinBusy(false);
    }
  }

  const handleFinishShootingAndShowQr = useCallback(async () => {
    const current = activeOrderRef.current;
    if (!current || finishingSession) return;
    setFinishingSession(true);
    try {
      const res = await fetch(apiUrl('/api/kiosk/finish-shooting'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: current.id, room_id: config.roomId }),
      });
      const data = await res.json().catch(() => ({}));
      const cleanPublicBase = (
        serverNetwork?.public_base_url ||
        config.serverUrl ||
        window.location.origin
      ).replace(/\/+$/, '');
      const editToken = String(data.edit_token || current.edit_token || current.session_token);
      const qrUrl = String(data.qr_url || `${cleanPublicBase}/m/s/${editToken}`);
      const editTtlMinutes = Number(data.edit_ttl_minutes || 60);

      setPostShootQr({
        order: data.order || current,
        qrUrl,
        editToken,
        editTtlMinutes,
        photoCount: photos.length || Number(data.order?.shots_taken ?? current.shots_taken ?? 0),
      });
      setActiveOrder(null);
      setPhotos([]);
      setPinPreview(null);
      setPinError(null);
      setStage('post_shoot_qr');
      loadBoothState();
    } catch {
      const cleanPublicBase = (
        serverNetwork?.public_base_url ||
        config.serverUrl ||
        window.location.origin
      ).replace(/\/+$/, '');
      const fallbackToken = current.edit_token || current.session_token;
      setPostShootQr({
        order: current,
        qrUrl: `${cleanPublicBase}/m/s/${fallbackToken}`,
        editToken: fallbackToken,
        editTtlMinutes: 60,
        photoCount: photos.length || Number(current.shots_taken ?? 0),
      });
      setActiveOrder(null);
      setPhotos([]);
      setPinPreview(null);
      setPinError(null);
      setStage('post_shoot_qr');
      loadBoothState();
    } finally {
      setFinishingSession(false);
    }
  }, [apiUrl, config.roomId, config.serverUrl, finishingSession, loadBoothState, photos.length, serverNetwork?.public_base_url]);

  const handleClosePostShootQr = useCallback(() => {
    const finishedOrder = postShootQr?.order;
    const ttl = postShootQr?.editTtlMinutes ?? 60;
    setPostShootQr(null);
    setStage('pin');
    if (finishedOrder) {
      setKioskNotice(
        `Phiên ${finishedOrder.order_code} đang chỉnh ảnh trên điện thoại (giữ link ${ttl} phút). Phòng sẵn sàng đón khách mới!`
      );
      setTimeout(() => setKioskNotice(null), 5000);
    }
    loadBoothState();
  }, [loadBoothState, postShootQr]);

  async function handleEndSessionEarly() {
    if (activeOrder) {
      await fetch(apiUrl('/api/kiosk/finish-shooting'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: activeOrder.id, room_id: config.roomId }),
      });
    }
    setActiveOrder(null);
    setPhotos([]);
    setPinPreview(null);
    setStage('pin');
    loadBoothState();
  }

  async function handleSwitchRoom(nextRoomId: RoomId) {
    const nextConfig: RoomClientConfig = {
      ...config,
      roomId: nextRoomId,
      deviceName: /^BOOTH-PC-0[12]$/.test(config.deviceName)
        ? nextRoomId === 'room_2'
          ? 'BOOTH-PC-02'
          : 'BOOTH-PC-01'
        : config.deviceName,
    };
    await saveRoomClientConfig(nextConfig, hasLocalAgent);
    const url = new URL(window.location.href);
    url.searchParams.set('room', nextRoomId);
    window.history.replaceState({}, '', url.toString());
    setConfig(nextConfig);
    setActiveOrder(null);
    setPinPreview(null);
    setPhotos([]);
    setStage('pin');
    setStaffOpen(false);
  }

  if (!configReady) {
    return (
      <div className="h-screen w-screen bg-[#FFFDF9] flex items-center justify-center">
        <div className="kiosk-card bg-[#FFE066] px-6 py-4 font-black">
          Đang đọc cấu hình máy phòng...
        </div>
      </div>
    );
  }

  if (showSetup) {
    return (
      <RoomSetupScreen
        initialConfig={config}
        hasLocalAgent={hasLocalAgent}
        connectionError={bootError}
        onSave={handleSaveSetup}
        onCancel={room ? () => setShowSetup(false) : undefined}
      />
    );
  }

  if (!room) {
    return (
      <div className="h-screen w-screen bg-[#FFFDF9] flex items-center justify-center p-6">
        <div className="kiosk-card bg-white p-7 max-w-lg w-full text-center space-y-4">
          <div className="inline-block px-3 py-1 rounded-full bg-[#FFE066] border-2 border-[#18181B] text-xs font-black">
            ROOM CLIENT · {config.roomId === 'room_2' ? 'PHÒNG 2' : 'PHÒNG 1'}
          </div>
          <h1 className="text-xl font-black">
            {bootError ? 'Chưa kết nối được Máy chủ Quầy' : 'Đang kết nối Kiosk tới Máy chủ Studio...'}
          </h1>
          <div className="text-xs font-bold text-zinc-600 break-all">
            SERVER_URL: <code>{config.serverUrl}</code>
          </div>
          {bootError && (
            <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
              {bootError}
            </div>
          )}
          <div className="flex gap-2.5 justify-center pt-1">
            <button
              type="button"
              onClick={() => runLocalCameraProbe(config)}
              className="kiosk-key bg-[#A7F3D0] px-4 py-2.5 text-xs flex items-center gap-1.5"
            >
              <RefreshCw className="w-4 h-4" /> Thử kết nối lại
            </button>
            <button
              type="button"
              onClick={() => setShowSetup(true)}
              className="kiosk-key bg-[#FFE066] px-4 py-2.5 text-xs flex items-center gap-1.5"
            >
              <Settings className="w-4 h-4" /> Cài đặt SERVER_URL / Phòng
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Auto-reconnect LAN status banner when WebSocket drops */}
      {lanState !== 'connected' && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[60] px-4 py-2 rounded-full bg-rose-600 text-white border-2 border-[#18181B] shadow-[3px_3px_0_#18181B] text-xs font-black flex items-center gap-2">
          <WifiOff className="w-4 h-4 animate-pulse" />
          <span>
            Mất kết nối LAN tới Máy chủ ({config.serverUrl}) — đang tự kết nối lại
            {reconnectAttempt > 0 ? ` (lần ${reconnectAttempt})` : ''}...
          </span>
        </div>
      )}

      {kioskNotice && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] px-5 py-3 rounded-2xl bg-[#18181B] text-[#FFE066] border-2 border-[#FFE066] shadow-xl text-sm font-black max-w-xl text-center">
          {kioskNotice}
        </div>
      )}

      {stage === 'autocheck' && (
        <AutoCheckScreen
          roomName={room.name}
          checks={checks}
          allOk={allOk}
          onReconnectCamera={() => runLocalCameraProbe(config)}
          onEnterKiosk={() => setStage(activeOrder ? 'shooting' : 'pin')}
        />
      )}

      {stage === 'pin' && (
        <PinScreen
          room={room}
          preview={pinPreview}
          error={pinError}
          busy={pinBusy}
          onVerifyPin={handleVerifyPinPreview}
          onCancelPreview={() => {
            setPinPreview(null);
            setPinError(null);
          }}
          onConfirmStartSession={handleAtomicStartSession}
          onOpenStaff={() => setStaffOpen(true)}
        />
      )}

      {stage === 'shooting' && activeOrder && (
        <ShootingScreen
          room={room}
          order={activeOrder}
          photos={photos}
          serverUrl={config.serverUrl}
          hasLocalAgent={hasLocalAgent}
          localCamera={localCamera}
          finishing={finishingSession}
          onPhotoUploaded={() => loadPhotos(activeOrder.id)}
          onFinishShooting={handleFinishShootingAndShowQr}
          onOpenStaff={() => setStaffOpen(true)}
        />
      )}

      {stage === 'post_shoot_qr' && postShootQr && (
        <PostShootQrScreen
          room={room}
          order={postShootQr.order}
          qrUrl={postShootQr.qrUrl}
          editToken={postShootQr.editToken}
          editTtlMinutes={postShootQr.editTtlMinutes}
          photoCount={postShootQr.photoCount}
          autoCloseSeconds={90}
          onDoneReleaseRoom={handleClosePostShootQr}
        />
      )}

      {stage === 'edit' && activeOrder && (
        <EditPrintScreen
          order={activeOrder}
          photos={photos}
          frames={frames}
          serverUrl={config.serverUrl}
          onBackToShoot={() => setStage('shooting')}
          onFinished={() => {
            setStage('thankyou');
            setTimeout(() => {
              setActiveOrder(null);
              setPhotos([]);
              setStage('pin');
              loadBoothState();
            }, 4500);
          }}
        />
      )}

      {stage === 'thankyou' && (
        <div className="h-screen w-screen bg-[#A7F3D0] flex items-center justify-center p-6">
          <div className="kiosk-card bg-white p-10 text-center max-w-lg space-y-3">
            <div className="text-5xl">🎉</div>
            <h1 className="text-3xl font-black">ĐÃ GỬI IN THÀNH CÔNG!</h1>
            <p className="text-base font-semibold text-zinc-700">
              Mời bạn ra quầy lễ tân nhận ảnh in sắc nét. Cảm ơn bạn đã chụp tại Selfbooth Studio!
            </p>
          </div>
        </div>
      )}

      <StaffOverrideModal
        open={staffOpen}
        roomId={config.roomId}
        roomName={room.name}
        serverUrl={config.serverUrl}
        hasActiveSession={Boolean(activeOrder)}
        onClose={() => setStaffOpen(false)}
        onOpenNetworkSetup={() => {
          setStaffOpen(false);
          setShowSetup(true);
        }}
        onSwitchRoom={(nextId) => handleSwitchRoom(nextId as RoomId)}
        onSkipToEdit={() => setStage('edit')}
        onEndSessionEarly={handleEndSessionEarly}
        onReconnectLocalCamera={() => runLocalCameraProbe(config)}
        onSessionRecovered={(order, recoveredPhotos) => {
          setActiveOrder(order);
          setPhotos(recoveredPhotos);
          setPinPreview(null);
          setStage('shooting');
        }}
      />
    </>
  );
}
