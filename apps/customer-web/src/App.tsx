import { useEffect } from 'react';
import { MobileSessionApp } from './components/mobile/MobileSessionApp';

function extractSessionTokenFromUrl(): string | null {
  const pathMatch = window.location.pathname.match(/^(?:\/m)?\/s\/([^/?#]+)/);
  if (pathMatch?.[1]) {
    try {
      return decodeURIComponent(pathMatch[1]).trim() || null;
    } catch {
      return pathMatch[1].trim() || null;
    }
  }
  const params = new URLSearchParams(window.location.search);
  const queryToken = params.get('token')?.trim();
  return queryToken || null;
}

export default function App() {
  // BẮT BUỘC giữ nguyên 100% luồng khách quét QR phòng chụp /m/s/:sessionToken
  const sessionToken = extractSessionTokenFromUrl();
  if (sessionToken) {
    return <MobileSessionApp sessionToken={sessionToken} />;
  }
  return <RedirectToStaff />;
}

function RedirectToStaff() {
  useEffect(() => {
    window.location.replace('/staff');
  }, []);

  return (
    <div className="min-h-dvh flex items-center justify-center bg-[#FFFDF9] p-4">
      <div className="neo-card bg-[#FFE066] px-6 py-4 text-sm font-black text-[#18181B] text-center space-y-2">
        <div>Đang chuyển sang màn hình Quầy nhân viên (/staff)...</div>
        <a href="/staff" className="underline text-xs font-bold block">
          Bấm vào đây nếu không tự chuyển trang
        </a>
      </div>
    </div>
  );
}
