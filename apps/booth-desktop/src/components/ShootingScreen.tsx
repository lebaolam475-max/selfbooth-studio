import { useCallback, useEffect, useRef, useState } from 'react';
import { Building2, Camera, Clock, FlipHorizontal, QrCode } from 'lucide-react';
import type { Order, Photo, Room } from '@selfbooth/shared';
import { resolveServerUrl } from '../lib/config';
import {
  captureFromLocalCanonBridge,
  detectPreferredBrowserCamera,
  saveCameraDeviceId,
  type LocalCameraStatus,
} from '../lib/localCamera';

interface ShootingScreenProps {
  room: Room;
  order: Order;
  photos: Photo[];
  serverUrl: string;
  hasLocalAgent: boolean;
  localCamera: LocalCameraStatus | null;
  finishing?: boolean;
  onPhotoUploaded: () => void;
  onFinishShooting: () => void;
  onOpenStaff: () => void;
}

export function ShootingScreen({
  room,
  order,
  photos,
  serverUrl,
  hasLocalAgent,
  localCamera,
  finishing = false,
  onPhotoUploaded,
  onFinishShooting,
  onOpenStaff,
}: ShootingScreenProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hasLiveWebcam, setHasLiveWebcam] = useState(false);
  const [cameraDevices, setCameraDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [activeCameraLabel, setActiveCameraLabel] = useState<string>('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraRetryTick, setCameraRetryTick] = useState(0);
  const [mirrored, setMirrored] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [flash, setFlash] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const capturingRef = useRef(false);
  const autoEndedOrderRef = useRef<string | null>(null);

  // Live 1s countdown clock
  useEffect(() => {
    const iv = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(iv);
  }, []);

  // Attempt to open local Live View, prioritizing room-specific Canon camera
  useEffect(() => {
    let stream: MediaStream | null = null;
    let active = true;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Trình duyệt không hỗ trợ Camera (cần mở qua localhost hoặc HTTPS).');
        setHasLiveWebcam(false);
        return;
      }

      setCameraError(null);
      try {
        const detected = await detectPreferredBrowserCamera(room.id);
        if (!active) return;

        setCameraDevices(detected.devices);
        const targetDeviceId =
          selectedDeviceId ||
          detected.deviceId ||
          localCamera?.device_id ||
          '';

        if (!selectedDeviceId && targetDeviceId) {
          setSelectedDeviceId(targetDeviceId);
        }

        const selectedMeta = detected.devices.find((d) => d.deviceId === targetDeviceId);
        const isEosWebcamUtility = /eos\s*webcam/i.test(selectedMeta?.label || '');

        if (targetDeviceId) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: isEosWebcamUtility
                ? {
                    // Native resolution for Canon EOS Webcam Utility avoids CPU upscaling latency
                    deviceId: { exact: targetDeviceId },
                    width: { ideal: 1024 },
                    height: { ideal: 576 },
                    frameRate: { ideal: 30 },
                  }
                : {
                    deviceId: { exact: targetDeviceId },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 },
                    frameRate: { ideal: 30 },
                  },
              audio: false,
            });
          } catch {
            // Retry exact selected camera without forcing resolution (important for Canon UVC)
            stream = await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: targetDeviceId } },
              audio: false,
            });
          }
        } else {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
          const trackLabel = stream.getVideoTracks()[0]?.label || detected.label || '';
          setActiveCameraLabel(trackLabel);
          setHasLiveWebcam(true);
          setCameraError(null);

          // Sync the actual active camera back to the server so Admin shows exact status
          const isCanon = /canon|eos\s*webcam|eos\s*r/i.test(trackLabel);
          fetch(resolveServerUrl(serverUrl, `/api/booth/${room.id}/camera-status`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              camera_status: isCanon ? 'connected' : 'fallback_webcam',
              camera_model: /canon\s*digital\s*camera|r50/i.test(trackLabel)
                ? `Canon EOS R50 (${trackLabel})`
                : trackLabel || 'Camera',
            }),
          }).catch(() => {});
        }
      } catch (err) {
        if (!active) return;
        const e = err as { name?: string; message?: string };
        const detail = e?.name ? `${e.name}: ${e.message || ''}`.trim() : 'Không thể mở camera';
        setCameraError(detail);
        setHasLiveWebcam(false);
      }
    }

    startCamera();
    return () => {
      active = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [localCamera?.device_id, room.id, selectedDeviceId, serverUrl, cameraRetryTick]);

  const captureNow = useCallback(async () => {
    if (capturingRef.current) return;
    capturingRef.current = true;
    setCapturing(true);
    try {
      setFlash(true);
      setTimeout(() => setFlash(false), 200);

      // 1. Priority: Local Canon EOS R50 USB-C Bridge running on this Room PC
      const canonBlob = await captureFromLocalCanonBridge(hasLocalAgent);
      if (canonBlob) {
        const form = new FormData();
        form.append('order_id', order.id);
        form.append('file', canonBlob, `canon-r50-${Date.now()}.jpg`);
        await fetch(resolveServerUrl(serverUrl, '/api/photos/upload'), {
          method: 'POST',
          body: form,
        });
        onPhotoUploaded();
        return;
      }

      // 2. Fallback: Capture real frame from local Live View Webcam / HDMI Capture Card
      const video = videoRef.current;
      if (hasLiveWebcam && video && video.videoWidth > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d')!;
        if (mirrored) {
          ctx.translate(canvas.width, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.92)
        );
        if (blob) {
          const form = new FormData();
          form.append('order_id', order.id);
          form.append('file', blob, `shot-${Date.now()}.jpg`);
          await fetch(resolveServerUrl(serverUrl, '/api/photos/upload'), {
            method: 'POST',
            body: form,
          });
          onPhotoUploaded();
          return;
        }
      }

      // 3. Test fallback: Studio simulated capture on Counter Server
      await fetch(resolveServerUrl(serverUrl, '/api/photos/simulate-capture'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: order.id }),
      });
      onPhotoUploaded();
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  }, [hasLocalAgent, hasLiveWebcam, mirrored, onPhotoUploaded, order.id, serverUrl]);

  // Wireless Remote / HID keyboard listener (Space, Enter, VolumeUp, VolumeDown, PageDown)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.code === 'Space' ||
        e.key === 'Enter' ||
        e.key === 'AudioVolumeUp' ||
        e.key === 'AudioVolumeDown' ||
        e.key === 'PageDown'
      ) {
        e.preventDefault();
        captureNow();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [captureNow]);

  // Remaining session timer
  const remSec = order.ends_at
    ? Math.max(0, Math.floor((Date.parse(order.ends_at) - nowMs) / 1000))
    : 0;
  const remLabel = `${String(Math.floor(remSec / 60)).padStart(2, '0')}:${String(remSec % 60).padStart(2, '0')}`;

  // Automatically open Post-Shoot QR Popup when shooting timer expires
  useEffect(() => {
    if (!order.ends_at) return;
    if (remSec <= 0 && autoEndedOrderRef.current !== order.id) {
      autoEndedOrderRef.current = order.id;
      onFinishShooting();
    }
  }, [order.ends_at, order.id, remSec, onFinishShooting]);

  const defaultRoomCameraName = room.id === 'room_2' ? 'Canon EOS R50' : 'Canon EOS R';
  const cameraBadge =
    localCamera?.mode === 'canon_r50_dcc'
      ? `${localCamera.camera_model || defaultRoomCameraName} (USB-C)`
      : /canon\s*digital\s*camera|eos\s*r50|r50/i.test(activeCameraLabel)
        ? 'Canon EOS R50 (USB UVC)'
        : /eos\s*webcam|canon/i.test(activeCameraLabel)
          ? `${defaultRoomCameraName} (${activeCameraLabel})`
          : localCamera?.mode === 'canon_webcam_utility'
            ? localCamera.camera_model
            : hasLiveWebcam
              ? activeCameraLabel || 'Webcam / Capture Card'
              : 'Chế độ Test (Fallback)';

  return (
    <div className="h-screen w-screen flex flex-col bg-[#F5F5F7]">
      {flash && <div className="fixed inset-0 bg-white z-50 pointer-events-none" />}

      {/* Top Status Bar */}
      <header className="h-16 bg-white border-b-2 border-[#18181B] px-5 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#FF5A79] text-white border-2 border-[#18181B] flex items-center justify-center">
            <Camera className="w-5 h-5" />
          </div>
          <div className="leading-tight">
            <div className="font-black text-base tracking-tight">SELFBOOTH</div>
            <div className="text-[10px] font-extrabold text-[#FF5A79] tracking-widest">STUDIO</div>
          </div>
        </div>

        <div className="flex items-center gap-3 px-4 py-1.5 rounded-full bg-[#FFFDF9] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] text-sm font-bold">
          <span className="inline-flex items-center gap-1.5">
            <Building2 className="w-4 h-4" /> {room.name}
          </span>
          <span className="text-zinc-300">•</span>
          <span className="inline-flex items-center gap-1.5 text-rose-600 font-black">
            <Clock className="w-4 h-4" /> Còn lại {remLabel}
          </span>
          <span className="text-zinc-300">•</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            {cameraBadge}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-3 py-1.5 rounded-full bg-[#FFF8E7] border border-[#18181B] text-xs font-bold">
            {order.package_name_snapshot} ({order.duration_minutes}p)
          </span>
          <span className="px-3 py-1.5 rounded-full bg-white border border-[#18181B] text-xs font-bold">
            {order.order_code}
          </span>
          <button
            type="button"
            onClick={onOpenStaff}
            className="px-3 py-1.5 rounded-full bg-white border-2 border-[#18181B] text-xs font-black cursor-pointer hover:bg-[#FFE066]"
          >
            Nhân viên (ESC)
          </button>
        </div>
      </header>

      {/* Main Split Stage: Live View Left + Dark Gallery & Shutter Sidebar Right */}
      <div className="flex-1 flex min-h-0">
        {/* Left Live View Stage */}
        <div className="flex-1 p-5 flex items-center justify-center relative min-w-0">
          <div className="relative w-full h-full rounded-3xl overflow-hidden bg-[#18181B] border-2 border-[#18181B] shadow-lg flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover ${mirrored ? '-scale-x-100' : ''} ${
                hasLiveWebcam ? 'block' : 'hidden'
              }`}
            />

            {!hasLiveWebcam && (
              <div className="text-center text-white/90 space-y-3 p-8">
                <div className="w-20 h-20 mx-auto rounded-full bg-white/10 border-2 border-white/30 flex items-center justify-center">
                  <Camera className="w-10 h-10 text-[#FFE066]" />
                </div>
                <div className="text-xl font-black">
                  Live View — {room.name} ({cameraBadge})
                </div>
                <p className="text-sm text-white/70 max-w-md mx-auto">
                  {cameraError
                    ? `Lỗi mở camera: ${cameraError}`
                    : localCamera?.mode === 'canon_r50_dcc'
                      ? 'Canon EOS R50 USB-C đã sẵn sàng! Nhấn phím Space / Remote cầm tay hoặc bấm nút CHỤP NGAY để chụp ảnh gốc.'
                      : 'Chưa nhận được luồng hình Live View từ máy ảnh. Hãy kiểm tra nguồn camera ở góc dưới trái hoặc bấm thử lại.'}
                </p>
                <button
                  type="button"
                  onClick={() => setCameraRetryTick((n) => n + 1)}
                  className="px-4 py-2 rounded-xl bg-[#FFE066] text-[#18181B] font-black text-xs cursor-pointer hover:bg-[#FFD43B]"
                >
                  Thử mở lại Camera
                </button>
              </div>
            )}

            {/* Viewfinder Corner Brackets */}
            <div className="pointer-events-none absolute inset-6">
              <div className="w-10 h-10 border-t-4 border-l-4 border-white/75 rounded-tl-xl absolute top-0 left-0" />
              <div className="w-10 h-10 border-t-4 border-r-4 border-white/75 rounded-tr-xl absolute top-0 right-0" />
              <div className="w-10 h-10 border-b-4 border-l-4 border-white/75 rounded-bl-xl absolute bottom-0 left-0" />
              <div className="w-10 h-10 border-b-4 border-r-4 border-white/75 rounded-br-xl absolute bottom-0 right-0" />
            </div>

            <div className="pointer-events-none absolute top-7 inset-x-0 text-center">
              <span className="px-4 py-1.5 rounded-full bg-black/45 backdrop-blur-sm text-white font-bold text-base">
                Nhìn vào ống kính
              </span>
            </div>

            {/* Mirror Toggle & Camera Selector */}
            <div className="absolute bottom-5 left-5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMirrored((m) => !m)}
                title="Lật gương Live View"
                className="px-3 py-1.5 rounded-xl bg-black/55 text-white border border-white/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:bg-black/80"
              >
                <FlipHorizontal className="w-4 h-4" />
                {mirrored ? 'Gương: Bật' : 'Gương: Tắt'}
              </button>

              {cameraDevices.length > 1 && (
                <select
                  aria-label="Chọn nguồn máy ảnh"
                  value={selectedDeviceId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedDeviceId(nextId);
                    saveCameraDeviceId(room.id, nextId);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-black/65 text-white border border-white/30 text-xs font-bold cursor-pointer hover:bg-black/85 max-w-[220px] truncate"
                >
                  {cameraDevices.map((dev) => (
                    <option key={dev.deviceId} value={dev.deviceId} className="bg-[#18181B] text-white">
                      {dev.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        {/* Right Dark Sidebar */}
        <aside className="w-[340px] xl:w-[370px] bg-[#14161F] text-white p-5 flex flex-col gap-4 shrink-0 border-l-2 border-[#18181B]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-black text-sm tracking-wide uppercase">
              ẢNH ĐÃ CHỤP ({photos.length}/{order.max_shots})
            </h2>
          </div>

          {/* Captured Thumbnails Grid */}
          <div className="flex-1 overflow-y-auto grid grid-cols-2 gap-2.5 content-start pr-1">
            {photos.length === 0 ? (
              <div className="col-span-2 border-2 border-dashed border-white/20 rounded-2xl p-8 text-center text-xs text-white/50 font-semibold">
                Nhấn <strong>CHỤP NGAY</strong> hoặc phím <strong>Space</strong> trên remote cầm tay để chụp tấm đầu tiên!
              </div>
            ) : (
              photos.map((p, idx) => (
                <div
                  key={p.id}
                  className="relative aspect-[4/3] rounded-xl overflow-hidden border border-white/20 bg-white/5"
                >
                  <img
                    src={resolveServerUrl(serverUrl, p.thumb_url || p.file_url)}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-black">
                    {String(photos.length - idx).padStart(2, '0')}
                  </span>
                </div>
              ))
            )}
          </div>

          {/* Giant Pink/Red Shutter Button (Space / Bluetooth-USB Remote) */}
          <button
            type="button"
            disabled={capturing || finishing}
            onClick={captureNow}
            className="w-full rounded-2xl bg-[#FF4D6D] hover:bg-[#FF3358] active:scale-[0.98] transition-all py-3.5 px-4 text-center cursor-pointer disabled:opacity-60 shadow-lg"
          >
            <div className="text-xl font-black flex items-center justify-center gap-2">
              <Camera className="w-6 h-6" />
              <span>CHỤP NGAY</span>
            </div>
            <div className="text-xs font-semibold text-white/90 mt-0.5">
              Bấm hoặc nhấn phím Space / Remote cầm tay
            </div>
          </button>

          {/* Finish Shooting -> Lock Photos & Open Large QR Popup */}
          <button
            type="button"
            disabled={capturing || finishing}
            onClick={onFinishShooting}
            className="w-full rounded-2xl bg-[#FFE066] hover:bg-[#FFD43B] text-[#18181B] border-2 border-[#18181B] active:scale-[0.98] transition-all py-3 px-4 text-center cursor-pointer disabled:opacity-60"
          >
            <div className="text-sm font-black flex items-center justify-center gap-1.5">
              <QrCode className="w-4 h-4" />
              <span>{finishing ? 'ĐANG TẠO MÃ QR...' : 'KẾT THÚC & LẤY QR CHỈNH ẢNH'}</span>
            </div>
            <div className="text-[11px] font-bold text-zinc-700 mt-0.5">
              Chốt ảnh &amp; hiện mã QR lớn để tự chỉnh trên điện thoại
            </div>
          </button>
        </aside>
      </div>
    </div>
  );
}
