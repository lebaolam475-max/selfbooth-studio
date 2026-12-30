import type { CameraStatus } from '@selfbooth/shared';
import { resolveServerUrl, type RoomClientConfig } from './config';

export interface LocalCameraStatus {
  connected: boolean;
  camera_status: CameraStatus;
  mode: 'canon_r50_dcc' | 'canon_webcam_utility' | 'fallback_webcam' | 'disconnected';
  camera_model: string;
  device_id?: string;
  message: string;
  source: 'local_agent' | 'browser_webcam' | 'server_bridge';
}

export interface DetectedBrowserCamera {
  hasAny: boolean;
  isCanon: boolean;
  deviceId?: string;
  label: string;
  devices: Array<{ deviceId: string; label: string }>;
}

const CANON_R50_REGEX = /canon\s*digital\s*camera|eos\s*r50|r50/i;
const CANON_EOS_R_REGEX = /eos\s*webcam|canon\s*eos\s*r(?!50)/i;
const CANON_ANY_REGEX = /canon\s*digital\s*camera|eos\s*webcam|canon|eos\s*r/i;

export function getSavedCameraDeviceId(roomId: string): string {
  try {
    return window.localStorage.getItem(`selfbooth_camera_device_${roomId}`) || '';
  } catch {
    return '';
  }
}

export function saveCameraDeviceId(roomId: string, deviceId: string): void {
  try {
    if (deviceId) {
      window.localStorage.setItem(`selfbooth_camera_device_${roomId}`, deviceId);
    } else {
      window.localStorage.removeItem(`selfbooth_camera_device_${roomId}`);
    }
  } catch {
    // ignore storage error
  }
}

/**
 * Inspects browser videoinput devices, prioritizing the right Canon camera per room:
 * - room_2: prioritizes Canon EOS R50 (UVC), then EOS Webcam Utility / Canon
 * - room_1: prioritizes EOS Webcam Utility / Canon EOS R (avoiding stealing R50 UVC)
 */
export async function detectPreferredBrowserCamera(roomId = 'room_1'): Promise<DetectedBrowserCamera> {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return { hasAny: false, isCanon: false, label: '', devices: [] };
    }

    let rawDevices = await navigator.mediaDevices.enumerateDevices();
    let videoInputs = rawDevices.filter((d) => d.kind === 'videoinput');

    // If browser hides labels before permission is granted, briefly request video access once
    if (
      videoInputs.length > 0 &&
      videoInputs.every((d) => !d.label) &&
      navigator.mediaDevices.getUserMedia
    ) {
      try {
        const tempStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        tempStream.getTracks().forEach((t) => t.stop());
        rawDevices = await navigator.mediaDevices.enumerateDevices();
        videoInputs = rawDevices.filter((d) => d.kind === 'videoinput');
      } catch {
        // Permission denied or camera busy — continue with unlabeled list
      }
    }

    const devices = videoInputs.map((d, idx) => ({
      deviceId: d.deviceId,
      label: d.label || `Camera ${idx + 1}`,
    }));

    if (devices.length === 0) {
      return { hasAny: false, isCanon: false, label: '', devices: [] };
    }

    // Check if staff manually pinned a camera for this room
    const savedId = getSavedCameraDeviceId(roomId);
    const savedCam = savedId ? devices.find((d) => d.deviceId === savedId) : undefined;
    if (savedCam) {
      return {
        hasAny: true,
        isCanon: CANON_ANY_REGEX.test(savedCam.label),
        deviceId: savedCam.deviceId,
        label: savedCam.label,
        devices,
      };
    }

    // Room-specific Canon priority
    let canonCam: { deviceId: string; label: string } | undefined;
    if (roomId === 'room_2') {
      canonCam =
        devices.find((d) => CANON_R50_REGEX.test(d.label)) ||
        devices.find((d) => CANON_ANY_REGEX.test(d.label));
    } else {
      canonCam =
        devices.find((d) => CANON_EOS_R_REGEX.test(d.label)) ||
        devices.find((d) => CANON_ANY_REGEX.test(d.label));
    }

    if (canonCam) {
      return {
        hasAny: true,
        isCanon: true,
        deviceId: canonCam.deviceId,
        label: canonCam.label,
        devices,
      };
    }

    return {
      hasAny: true,
      isCanon: false,
      deviceId: devices[0].deviceId,
      label: devices[0].label,
      devices,
    };
  } catch {
    return { hasAny: false, isCanon: false, label: '', devices: [] };
  }
}

/**
 * Probes the Room PC's local Canon USB-C bridge (via Room Client local agent)
 * or Canon EOS Webcam Utility / Canon UVC / local browser Webcam, then pushes the real status up to the Counter Server.
 */
export async function probeAndSyncLocalCamera(
  config: RoomClientConfig,
  hasLocalAgent: boolean
): Promise<LocalCameraStatus> {
  const defaultModel = config.roomId === 'room_2' ? 'Canon EOS R50' : 'Canon EOS R';
  let result: LocalCameraStatus | null = null;

  if (hasLocalAgent) {
    try {
      const res = await fetch('/local/camera/probe', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        const isCanon = Boolean(data.connected && data.mode === 'canon_r50_dcc');
        if (isCanon) {
          result = {
            connected: true,
            camera_status: 'connected',
            mode: 'canon_r50_dcc',
            camera_model: data.camera_model || defaultModel,
            message:
              data.message || `Connected to ${defaultModel} (USB-C Bridge cục bộ tại máy phòng)`,
            source: 'local_agent',
          };
        }
      }
    } catch {
      // Fall through to browser Canon detection
    }
  }

  if (!result) {
    const detected = await detectPreferredBrowserCamera(config.roomId);
    if (detected.isCanon) {
      const detectedModel = CANON_R50_REGEX.test(detected.label)
        ? 'Canon EOS R50'
        : defaultModel;
      const modelDisplay = detected.label.toLowerCase().includes(detectedModel.toLowerCase())
        ? detected.label
        : `${detectedModel} (${detected.label})`;
      result = {
        connected: true,
        camera_status: 'connected',
        mode: 'canon_webcam_utility',
        camera_model: modelDisplay,
        device_id: detected.deviceId,
        message: `Đã kết nối máy ảnh ${modelDisplay}.`,
        source: 'browser_webcam',
      };
    } else if (detected.hasAny) {
      result = {
        connected: false,
        camera_status: 'fallback_webcam',
        mode: 'fallback_webcam',
        camera_model: detected.label || 'Webcam / HDMI Capture Card',
        device_id: detected.deviceId,
        message: `Đang dùng camera dự phòng (${detected.label || 'Webcam / Capture Card'}).`,
        source: 'browser_webcam',
      };
    } else {
      result = {
        connected: false,
        camera_status: 'fallback_webcam',
        mode: 'fallback_webcam',
        camera_model: 'Fallback Test Camera',
        message: 'Chưa phát hiện máy ảnh USB hay Webcam — sẵn sàng chế độ test.',
        source: 'browser_webcam',
      };
    }
  }

  // Sync local camera status up to the Counter Server so Admin sees real Room 1 / Room 2 status
  try {
    await fetch(resolveServerUrl(config.serverUrl, `/api/booth/${config.roomId}/camera-status`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        camera_status: result.camera_status,
        camera_model: result.camera_model,
        device_name: config.deviceName,
        message: `[Room Client] ${result.message}`,
      }),
    });
  } catch {
    // Non-fatal if LAN is temporarily down
  }

  return result;
}

/**
 * Triggers a shutter capture on the Room PC's local Canon EOS R50 USB-C bridge.
 * Returns a JPEG/PNG Blob if captured from Canon R50, or null to let caller fallback to Webcam/Simulation.
 */
export async function captureFromLocalCanonBridge(hasLocalAgent: boolean): Promise<Blob | null> {
  if (!hasLocalAgent) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch('/local/camera/capture', {
      method: 'POST',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (ct.startsWith('image/')) {
      return await res.blob();
    }
    return null;
  } catch {
    return null;
  }
}
