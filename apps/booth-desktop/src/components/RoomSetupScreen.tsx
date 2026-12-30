import { useState } from 'react';
import { CheckCircle2, Monitor, RefreshCw, Save, Server, Wifi, AlertTriangle } from 'lucide-react';
import {
  normalizeServerUrl,
  type RoomClientConfig,
  type RoomId,
} from '../lib/config';

interface RoomSetupScreenProps {
  initialConfig: RoomClientConfig;
  hasLocalAgent: boolean;
  connectionError?: string | null;
  onSave: (config: RoomClientConfig) => Promise<void>;
  onCancel?: () => void;
}

export function RoomSetupScreen({
  initialConfig,
  hasLocalAgent,
  connectionError,
  onSave,
  onCancel,
}: RoomSetupScreenProps) {
  const [serverUrl, setServerUrl] = useState(initialConfig.serverUrl || 'http://192.168.1.50:4000');
  const [roomId, setRoomId] = useState<RoomId>(initialConfig.roomId);
  const [canonBridgeUrl, setCanonBridgeUrl] = useState(
    initialConfig.canonBridgeUrl || 'http://127.0.0.1:5513'
  );
  const [deviceName, setDeviceName] = useState(
    initialConfig.deviceName || `BOOTH-PC-${initialConfig.roomId === 'room_2' ? '02' : '01'}`
  );
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    publicUrl?: string;
  } | null>(null);

  async function handleTestConnection() {
    const cleanUrl = normalizeServerUrl(serverUrl);
    if (!cleanUrl) {
      setTestResult({ ok: false, message: 'Vui lòng nhập địa chỉ SERVER_URL của máy chủ (Quầy).' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${cleanUrl}/api/health`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) {
        setTestResult({ ok: false, message: `Máy chủ phản hồi mã lỗi HTTP ${res.status}.` });
        return;
      }
      const data = await res.json();
      if (data?.service !== 'selfbooth-backend') {
        setTestResult({
          ok: false,
          message: 'Địa chỉ này không phải là Selfbooth Studio Server.',
        });
        return;
      }
      setTestResult({
        ok: true,
        message: `Kết nối thành công tới Máy chủ Selfbooth!`,
        publicUrl: data.network?.public_base_url,
      });
    } catch {
      setTestResult({
        ok: false,
        message:
          'Không kết nối được tới Máy chủ. Kiểm tra IP LAN, cổng (mặc định 4000) và Windows Firewall trên máy Quầy.',
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanUrl = normalizeServerUrl(serverUrl);
    if (!cleanUrl) {
      setTestResult({ ok: false, message: 'Vui lòng nhập SERVER_URL hợp lệ.' });
      return;
    }
    setSaving(true);
    try {
      await onSave({
        serverUrl: cleanUrl,
        roomId,
        canonBridgeUrl: normalizeServerUrl(canonBridgeUrl) || 'http://127.0.0.1:5513',
        deviceName: deviceName.trim() || `BOOTH-PC-${roomId === 'room_2' ? '02' : '01'}`,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="h-screen w-screen bg-[#FFFDF9] flex items-center justify-center p-6 overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="kiosk-card bg-white w-full max-w-xl p-7 space-y-5 my-auto"
      >
        <div className="text-center space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFE066] border-2 border-[#18181B] text-xs font-black uppercase">
            <Monitor className="w-3.5 h-3.5" />
            <span>CÀI ĐẶT MÁY PHÒNG (ROOM CLIENT)</span>
          </div>
          <h1 className="text-2xl font-black tracking-tight">Kết nối tới Máy chủ Quầy Lễ Tân</h1>
          <p className="text-xs font-semibold text-zinc-600">
            Máy phòng chỉ chạy giao diện Kiosk &amp; cầu nối máy ảnh Canon EOS R50 cục bộ (không chạy
            backend/database riêng).
          </p>
        </div>

        {connectionError && (
          <div className="rounded-xl bg-rose-100 border-2 border-rose-600 p-3 text-xs font-bold text-rose-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{connectionError}</span>
          </div>
        )}

        <div className="space-y-4">
          {/* SERVER_URL */}
          <div>
            <label className="block text-xs font-black uppercase mb-1.5 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5" />
              <span>Địa chỉ Máy chủ (SERVER_URL)</span>
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="http://192.168.1.50:4000"
                className="flex-1 px-3.5 py-2.5 rounded-xl border-2 border-[#18181B] bg-[#FFFDF9] font-bold text-sm"
              />
              <button
                type="button"
                disabled={testing}
                onClick={handleTestConnection}
                className="kiosk-key bg-[#A5D8FF] px-3.5 py-2 text-xs flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
                <span>Kiểm tra</span>
              </button>
            </div>
            <p className="text-[11px] font-semibold text-zinc-500 mt-1">
              Xem địa chỉ IP LAN ở mục <strong>Cài đặt</strong> trên máy chủ Quầy (VD:{' '}
              <code>http://192.168.1.50:4000</code> hoặc domain Tunnel).
            </p>
          </div>

          {testResult && (
            <div
              className={`rounded-xl border-2 border-[#18181B] p-3 text-xs font-bold flex items-start gap-2 ${
                testResult.ok ? 'bg-[#E6FBF0] text-emerald-900' : 'bg-[#FFE4EC] text-rose-900'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
              )}
              <div>
                <div>{testResult.message}</div>
                {testResult.publicUrl && (
                  <div className="text-[11px] font-semibold mt-0.5">
                    URL mã QR khách hàng: <code>{testResult.publicUrl}</code>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ROOM_ID */}
          <div>
            <label className="block text-xs font-black uppercase mb-1.5">
              Chọn Phòng chụp cho máy này (ROOM_ID)
            </label>
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  { id: 'room_1', label: 'PHÒNG 1', sub: 'room_1 · Canon EOS R50 #1', color: 'bg-[#FFE066]' },
                  { id: 'room_2', label: 'PHÒNG 2', sub: 'room_2 · Canon EOS R50 #2', color: 'bg-[#A5D8FF]' },
                ] as const
              ).map((item) => {
                const active = roomId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setRoomId(item.id);
                      if (/^BOOTH-PC-0[12]$/.test(deviceName)) {
                        setDeviceName(item.id === 'room_2' ? 'BOOTH-PC-02' : 'BOOTH-PC-01');
                      }
                    }}
                    className={`kiosk-key p-3.5 text-left ${
                      active ? `${item.color} ring-2 ring-[#18181B]` : 'bg-white'
                    }`}
                  >
                    <div className="font-black text-base">{item.label}</div>
                    <div className="text-[11px] font-bold text-zinc-700 mt-0.5">{item.sub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Local Canon EOS R50 Bridge + Device Name */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-black uppercase mb-1">
                Tên máy Kiosk hiển thị
              </label>
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="BOOTH-PC-01"
                className="w-full px-3 py-2 rounded-xl border-2 border-[#18181B] bg-[#FFFDF9] font-bold text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-black uppercase mb-1">
                Canon USB-C Bridge cục bộ
              </label>
              <input
                type="text"
                value={canonBridgeUrl}
                onChange={(e) => setCanonBridgeUrl(e.target.value)}
                placeholder="http://127.0.0.1:5513"
                className="w-full px-3 py-2 rounded-xl border-2 border-[#18181B] bg-[#FFFDF9] font-bold text-xs"
              />
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-[#FFF8E7] border border-[#18181B] px-3.5 py-2 text-[11px] font-semibold text-zinc-700 flex items-center gap-2">
          <Wifi className="w-4 h-4 shrink-0 text-amber-700" />
          <span>
            {hasLocalAgent
              ? 'Chế độ Room Client độc lập: cấu hình sẽ tự động lưu vào file .env trên máy phòng.'
              : 'Đang chạy trên trình duyệt: cấu hình sẽ lưu vào bộ nhớ cục bộ của máy phòng.'}
          </span>
        </div>

        <div className="flex gap-2.5 pt-1">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="kiosk-key bg-white px-4 py-3 text-sm"
            >
              Quay lại
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="kiosk-key flex-1 bg-[#A7F3D0] py-3.5 px-5 text-sm flex items-center justify-center gap-2"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'ĐANG LƯU CẤU HÌNH...' : 'LƯU CẤU HÌNH & VÀO KIOSK'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
