import { useState } from 'react';
import { ArrowLeft, Check, Printer, Sparkles } from 'lucide-react';
import type { Frame, Order, Photo } from '@selfbooth/shared';
import { resolveServerUrl } from '../lib/config';

interface EditPrintScreenProps {
  order: Order;
  photos: Photo[];
  frames: Frame[];
  serverUrl: string;
  onBackToShoot: () => void;
  onFinished: () => void;
}

const PRESETS = [
  { id: 'natural', label: 'Tự nhiên', filter: '' },
  { id: 'korea', label: 'Hàn Quốc sáng mịn', filter: 'brightness(1.08) contrast(0.98) saturate(1.06)' },
  { id: 'warm', label: 'Film ấm', filter: 'sepia(0.22) contrast(1.05) brightness(1.02)' },
  { id: 'bw', label: 'Đen trắng Classic', filter: 'grayscale(1) contrast(1.14)' },
];

export function EditPrintScreen({
  order,
  photos,
  frames,
  serverUrl,
  onBackToShoot,
  onFinished,
}: EditPrintScreenProps) {
  const [selectedFrameId, setSelectedFrameId] = useState(frames[0]?.id ?? '');
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>(
    photos.slice(0, 4).map((p) => p.id)
  );
  const [presetId, setPresetId] = useState('korea');
  const [brightness, setBrightness] = useState(105);
  const [skinSmooth, setSkinSmooth] = useState(25);
  const [copies, setCopies] = useState(Math.max(1, order.included_prints || 2));
  const [submitting, setSubmitting] = useState(false);

  const selectedFrame = frames.find((f) => f.id === selectedFrameId) ?? frames[0];
  const presetFilter = PRESETS.find((p) => p.id === presetId)?.filter ?? '';
  const combinedCssFilter = `${presetFilter} brightness(${brightness}%) ${
    skinSmooth > 0 ? `contrast(${Math.max(90, 100 - skinSmooth * 0.12)}%)` : ''
  }`.trim();

  function togglePhoto(id: string) {
    setSelectedPhotoIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleSendToCentralPrinter() {
    if (!selectedFrame) return;
    setSubmitting(true);
    try {
      await fetch(resolveServerUrl(serverUrl, `/api/customer/orders/${order.id}/submit-print`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_token: order.session_token,
          frame_id: selectedFrame.id,
          copies,
          layout_payload: { presetId, brightness, skinSmooth, selectedPhotoIds },
        }),
      });
      onFinished();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="h-screen w-screen bg-[#FFFDF9] flex flex-col">
      <header className="h-16 bg-[#FFE066] border-b-2 border-[#18181B] px-6 flex items-center justify-between">
        <button
          type="button"
          onClick={onBackToShoot}
          className="kiosk-key bg-white px-4 py-2 text-sm flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" /> Quay lại chụp thêm
        </button>
        <h1 className="text-xl font-black uppercase flex items-center gap-2">
          <Sparkles className="w-5 h-5" /> CHỌN ẢNH · LÀM ĐẸP &amp; GỬI IN TẠI CHỖ
        </h1>
        <div className="text-sm font-black">{order.order_code}</div>
      </header>

      <div className="flex-1 grid grid-cols-12 gap-5 p-6 min-h-0">
        {/* Left: Photo Selection */}
        <section className="col-span-5 kiosk-card bg-white p-4 flex flex-col min-h-0">
          <h2 className="font-black text-sm uppercase mb-3">
            1. Chọn ảnh yêu thích ({selectedPhotoIds.length} ảnh đã chọn)
          </h2>
          <div className="flex-1 overflow-y-auto grid grid-cols-3 gap-2.5 content-start">
            {photos.map((p) => {
              const picked = selectedPhotoIds.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => togglePhoto(p.id)}
                  className={`relative aspect-[4/5] rounded-xl overflow-hidden border-2 cursor-pointer ${
                    picked ? 'border-[#FF4D6D] ring-2 ring-[#FF9AA2]' : 'border-[#18181B]'
                  }`}
                >
                  <img
                    src={resolveServerUrl(serverUrl, p.thumb_url || p.file_url)}
                    alt=""
                    style={{ filter: combinedCssFilter }}
                    className="w-full h-full object-cover"
                  />
                  {picked && (
                    <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-[#FF4D6D] text-white border border-[#18181B] flex items-center justify-center">
                      <Check className="w-3.5 h-3.5" strokeWidth={3} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Middle: Beauty & Filter Presets */}
        <section className="col-span-3 kiosk-card bg-white p-4 space-y-4">
          <h2 className="font-black text-sm uppercase">2. Bộ lọc màu &amp; Làm đẹp</h2>
          <div className="space-y-2">
            {PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => setPresetId(pr.id)}
                className={`kiosk-key w-full py-2.5 px-3 text-left text-xs ${
                  presetId === pr.id ? 'bg-[#D8B4FE]' : 'bg-white'
                }`}
              >
                {pr.label}
              </button>
            ))}
          </div>

          <div className="space-y-3 pt-2 border-t-2 border-zinc-200">
            <div>
              <div className="flex justify-between text-xs font-black mb-1">
                <span>Độ sáng</span>
                <span>{brightness}%</span>
              </div>
              <input
                type="range"
                min={85}
                max={130}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="w-full accent-[#18181B]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs font-black mb-1">
                <span>Làm mịn da (Ảnh nhóm)</span>
                <span>{skinSmooth}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={80}
                value={skinSmooth}
                onChange={(e) => setSkinSmooth(Number(e.target.value))}
                className="w-full accent-[#18181B]"
              />
            </div>
          </div>
        </section>

        {/* Right: Frame & Send to Central Print Queue */}
        <section className="col-span-4 kiosk-card bg-white p-4 flex flex-col justify-between gap-4">
          <div className="space-y-3 overflow-y-auto">
            <h2 className="font-black text-sm uppercase">3. Chọn khung &amp; Số lượng in</h2>
            <div className="grid grid-cols-2 gap-2.5">
              {frames.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSelectedFrameId(f.id)}
                  className={`kiosk-key p-2.5 text-left ${
                    selectedFrame?.id === f.id ? 'bg-[#A5D8FF]' : 'bg-[#FFFDF9]'
                  }`}
                >
                  <div className="h-24 flex items-center justify-center bg-white rounded-lg border border-zinc-200">
                    <img
                      src={resolveServerUrl(serverUrl, f.image_url)}
                      alt={f.name}
                      className="max-h-full object-contain"
                    />
                  </div>
                  <div className="font-black text-xs mt-1.5 truncate">{f.name}</div>
                  <div className="text-[10px] font-bold text-zinc-600 uppercase">
                    {f.paper_format} · {f.slots.length} ô
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between bg-[#FFF8E7] border-2 border-[#18181B] rounded-xl px-4 py-2.5">
              <span className="text-xs font-black">Số tờ in (Gói: {order.included_prints} tờ)</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setCopies((c) => Math.max(1, c - 1))}
                  className="kiosk-key bg-white w-8 h-8"
                >
                  -
                </button>
                <span className="font-black text-lg">{copies}</span>
                <button
                  type="button"
                  onClick={() => setCopies((c) => Math.min(20, c + 1))}
                  className="kiosk-key bg-white w-8 h-8"
                >
                  +
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={submitting || !selectedFrame}
              onClick={handleSendToCentralPrinter}
              className="kiosk-key w-full bg-[#A7F3D0] py-4 text-base flex items-center justify-center gap-2"
            >
              <Printer className="w-5 h-5" />
              <span>{submitting ? 'ĐANG GỬI VỀ QUẦY IN...' : 'GỬI IN VỀ QUẦY TRUNG TÂM'}</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
