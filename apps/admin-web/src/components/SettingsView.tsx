import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  ExternalLink,
  FolderOpen,
  Globe,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  Unlink,
  Unlock,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  DriveStatusResponse,
  ServerNetworkInfo,
  StaffUser,
  Studio,
} from '@selfbooth/shared';
import { api } from '../lib/api';
import { AlbumThemeSettingsCard } from './AlbumThemeSettingsCard';
import { PrinterSettingsCard } from './PrinterSettingsCard';

interface SettingsViewProps {
  studio: Studio | null;
  network: ServerNetworkInfo | null;
  staff: StaffUser[];
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

type SettingsSectionKey = 'studio' | 'album' | 'staff' | 'telegram' | 'drive' | 'system';

const SETTINGS_PILLS: Array<{
  key: SettingsSectionKey;
  title: string;
  pastelBg: string;
  dotColor: string;
  subtitle: string;
}> = [
  {
    key: 'studio',
    title: 'Studio & Máy in',
    pastelBg: '#FFE066',
    dotColor: '#CA8A04',
    subtitle: 'Thông tin hóa đơn, cấu hình VietQR & kết nối máy in tự động',
  },
  {
    key: 'album',
    title: 'Giao diện Album',
    pastelBg: '#FED7AA',
    dotColor: '#EA580C',
    subtitle: 'Chủ đề lễ hội, ảnh bìa, nhạc nền .mp3 & nút tương tác trang /m/s/:sessionToken',
  },
  {
    key: 'staff',
    title: 'Nhân viên & PIN',
    pastelBg: '#D8B4FE',
    dotColor: '#9333EA',
    subtitle: 'Mật khẩu Chủ Studio (/admin), tài khoản & mã PIN đăng nhập /staff',
  },
  {
    key: 'telegram',
    title: 'Telegram & Thông báo',
    pastelBg: '#93C5FD',
    dotColor: '#2563EB',
    subtitle: 'Gửi báo cáo chốt ca & đối soát két tự động về Telegram Chủ Studio',
  },
  {
    key: 'drive',
    title: 'Google Drive',
    pastelBg: '#A7F3D0',
    dotColor: '#059669',
    subtitle: 'Tự động sao lưu ảnh gốc theo ngày & mã đơn lên Google Drive',
  },
  {
    key: 'system',
    title: 'Hệ thống & Reset',
    pastelBg: '#FBCFE8',
    dotColor: '#DB2777',
    subtitle: 'Địa chỉ mạng LAN / QR khách & dọn dữ liệu test trước khi khai trương',
  },
];

export function SettingsView({ studio, network, staff, onRefresh, onNotify }: SettingsViewProps) {
  const [activeSection, setActiveSection] = useState<SettingsSectionKey>('studio');
  const [form, setForm] = useState<Partial<Studio>>({});
  const [saving, setSaving] = useState(false);

  // Telegram settings state
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [savingTelegram, setSavingTelegram] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);

  // Staff state
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPinInput, setStaffPinInput] = useState('');
  const [editingPinId, setEditingPinId] = useState<string | null>(null);
  const [editingPinValue, setEditingPinValue] = useState('');
  const [staffBusyId, setStaffBusyId] = useState<string | null>(null);

  // Owner password change state
  const [curOwnerPass, setCurOwnerPass] = useState('');
  const [newOwnerPass, setNewOwnerPass] = useState('');
  const [confirmOwnerPass, setConfirmOwnerPass] = useState('');
  const [changingPass, setChangingPass] = useState(false);

  // Reset test data state
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetConfirmInput, setResetConfirmInput] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Google Drive Sync state
  const [driveStatus, setDriveStatus] = useState<DriveStatusResponse | null>(null);
  const [driveTab, setDriveTab] = useState<'local_folder' | 'google_oauth'>('local_folder');
  const [localFolderPath, setLocalFolderPath] = useState('');
  const [localDriveEmail, setLocalDriveEmail] = useState('');
  const [oauthClientId, setOauthClientId] = useState('');
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [oauthRootFolderName, setOauthRootFolderName] = useState('Selfbooth Studio');
  const [oauthRootFolderId, setOauthRootFolderId] = useState('');
  const [driveBusy, setDriveBusy] = useState(false);
  const [syncingDrive, setSyncingDrive] = useState(false);

  const loadDriveStatus = useCallback(async () => {
    try {
      const res = await api.getDriveStatus();
      const d = res.drive;
      setDriveStatus(d);
      if (d.mode === 'google_oauth') {
        setDriveTab('google_oauth');
      } else if (d.mode === 'local_folder') {
        setDriveTab('local_folder');
      }
      setLocalFolderPath(d.local_folder ?? d.detected_local_folders[0]?.path ?? '');
      setLocalDriveEmail(d.mode === 'local_folder' ? (d.email ?? '') : '');
      setOauthClientId(d.oauth_client_id ?? '');
      setOauthRootFolderName(d.root_folder_name || 'Selfbooth Studio');
      setOauthRootFolderId(d.root_folder_id ?? '');
    } catch {
      // ignore initial load error if backend restarting
    }
  }, []);

  useEffect(() => {
    if (studio) {
      setForm({
        name: studio.name,
        brand_short: studio.brand_short,
        address: studio.address,
        phone: studio.phone,
        open_hours: studio.open_hours,
        album_expiry_days: studio.album_expiry_days,
        staff_pin: studio.staff_pin,
        bank_code: studio.bank_code,
        bank_account_no: studio.bank_account_no,
        bank_account_name: studio.bank_account_name,
        qr_expiry_minutes: studio.qr_expiry_minutes ?? 15,
        edit_session_minutes: studio.edit_session_minutes ?? 60,
      });
      setTelegramChatId(studio.telegram_chat_id ?? '');
    }
  }, [studio]);

  useEffect(() => {
    loadDriveStatus();
  }, [loadDriveStatus]);

  // Listen for OAuth popup completion
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.data && typeof e.data === 'object' && e.data.type === 'selfbooth:drive-connected') {
        onNotify(`Đã kết nối Google Drive thành công (${e.data.email || 'tài khoản của bạn'})!`);
        loadDriveStatus();
        onRefresh();
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loadDriveStatus, onNotify, onRefresh]);

  async function handleSaveStudio(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateStudio(form);
      onNotify('Đã lưu cấu hình Studio thành công!');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu cấu hình');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveTelegram(e: React.FormEvent) {
    e.preventDefault();
    setSavingTelegram(true);
    try {
      const payload: Partial<Studio> = {
        telegram_chat_id: telegramChatId.trim(),
      };
      if (telegramBotToken.trim()) {
        payload.telegram_bot_token = telegramBotToken.trim();
      }
      await api.updateStudio(payload);
      setTelegramBotToken('');
      onNotify('Đã lưu cấu hình Telegram báo cáo chốt ca!');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu cấu hình Telegram');
    } finally {
      setSavingTelegram(false);
    }
  }

  async function handleTestTelegram() {
    setTestingTelegram(true);
    try {
      const res = await api.testTelegramNotification({
        telegram_bot_token: telegramBotToken.trim() || undefined,
        telegram_chat_id: telegramChatId.trim() || undefined,
      });
      onNotify(res.message || 'Đã gửi tin nhắn thử tới Telegram!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gửi thử Telegram thất bại');
    } finally {
      setTestingTelegram(false);
    }
  }

  async function handleConnectLocalDrive(e: React.FormEvent) {
    e.preventDefault();
    setDriveBusy(true);
    try {
      const res = await api.configureLocalDrive({
        folder_path: localFolderPath,
        email: localDriveEmail.trim() || null,
      });
      setDriveStatus(res.drive);
      onNotify(`Đã bật đồng bộ thư mục Google Drive: ${res.drive.local_folder}`);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể cấu hình thư mục Google Drive');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleSaveOAuthConfig(e: React.FormEvent) {
    e.preventDefault();
    setDriveBusy(true);
    try {
      const res = await api.saveDriveOAuthConfig({
        client_id: oauthClientId,
        client_secret: oauthClientSecret || undefined,
        root_folder_name: oauthRootFolderName,
        root_folder_id: oauthRootFolderId,
      });
      setDriveStatus(res.drive);
      setOauthClientSecret('');
      onNotify('Đã lưu cấu hình Google OAuth. Bấm "Đăng nhập Google Drive" để liên kết tài khoản.');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu cấu hình OAuth');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleStartGoogleOAuth() {
    setDriveBusy(true);
    try {
      if (oauthClientId.trim() || oauthClientSecret.trim()) {
        const res = await api.saveDriveOAuthConfig({
          client_id: oauthClientId,
          client_secret: oauthClientSecret || undefined,
          root_folder_name: oauthRootFolderName,
          root_folder_id: oauthRootFolderId,
        });
        setDriveStatus(res.drive);
        setOauthClientSecret('');
      }
      window.open(
        '/api/studio/drive/oauth/start',
        'selfbooth_google_drive_oauth',
        'width=540,height=680,menubar=no,toolbar=no,status=no'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể mở trang đăng nhập Google');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleSyncDriveNow() {
    setSyncingDrive(true);
    try {
      const res = await api.syncDriveNow();
      setDriveStatus(res.drive);
      if (res.result.attempted === 0) {
        onNotify('Tất cả ảnh hiện đã được đồng bộ lên Google Drive.');
      } else if (res.result.failed > 0) {
        onNotify(
          `Đồng bộ xong ${res.result.synced}/${res.result.attempted} ảnh (${res.result.failed} lỗi).`
        );
      } else {
        onNotify(`Đã đồng bộ thành công ${res.result.synced} ảnh lên Google Drive!`);
      }
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi đồng bộ Google Drive');
    } finally {
      setSyncingDrive(false);
    }
  }

  async function handleOpenLocalDriveFolder() {
    try {
      await api.openLocalDriveFolder();
      onNotify('Đã mở thư mục đồng bộ Google Drive trên máy.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể mở thư mục');
    }
  }

  async function handleDisconnectDrive() {
    setDriveBusy(true);
    try {
      const res = await api.disconnectDrive();
      setDriveStatus(res.drive);
      setLocalDriveEmail('');
      onNotify('Đã ngắt kết nối Google Drive.');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể ngắt kết nối Google Drive');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleAddStaff(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.addStaff({
        name: staffName.trim(),
        email: staffEmail.trim() || undefined,
        pin: staffPinInput.trim() || undefined,
        role: 'staff',
      });
      setStaffName('');
      setStaffEmail('');
      setStaffPinInput('');
      onNotify('Đã tạo tài khoản nhân viên mới cho màn hình /staff!');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể thêm nhân viên');
    }
  }

  async function handleToggleStaffLock(u: StaffUser) {
    setStaffBusyId(u.id);
    try {
      const nextActive = !u.is_active;
      await api.updateStaff(u.id, { is_active: nextActive });
      onNotify(
        nextActive
          ? `Đã mở khóa tài khoản nhân viên ${u.name}`
          : `Đã khóa tài khoản nhân viên ${u.name} (phiên /staff bị thu hồi ngay)`
      );
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái nhân viên');
    } finally {
      setStaffBusyId(null);
    }
  }

  async function handleSaveStaffPin(u: StaffUser) {
    const cleanPin = editingPinValue.trim();
    if (!/^\d{4,8}$/.test(cleanPin)) {
      onNotify('Mã PIN nhân viên phải gồm 4–8 chữ số.');
      return;
    }
    setStaffBusyId(u.id);
    try {
      await api.updateStaff(u.id, { pin: cleanPin });
      setEditingPinId(null);
      setEditingPinValue('');
      onNotify(`Đã cập nhật mã PIN đăng nhập /staff cho ${u.name}`);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể đổi mã PIN nhân viên');
    } finally {
      setStaffBusyId(null);
    }
  }

  async function handleRemoveStaff(u: StaffUser) {
    try {
      await api.deleteStaff(u.id);
      onNotify(`Đã gỡ tài khoản nhân viên ${u.name}`);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi gỡ nhân viên');
    }
  }

  async function handleChangeOwnerPassword(e: React.FormEvent) {
    e.preventDefault();
    if (newOwnerPass.length < 6) {
      onNotify('Mật khẩu Chủ studio mới phải có ít nhất 6 ký tự.');
      return;
    }
    if (newOwnerPass !== confirmOwnerPass) {
      onNotify('Xác nhận mật khẩu mới không khớp.');
      return;
    }
    setChangingPass(true);
    try {
      await api.changeOwnerPassword({
        current_password: curOwnerPass,
        new_password: newOwnerPass,
      });
      setCurOwnerPass('');
      setNewOwnerPass('');
      setConfirmOwnerPass('');
      onNotify('✅ Đã đổi Mật khẩu Chủ studio thành công!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể đổi mật khẩu Chủ studio');
    } finally {
      setChangingPass(false);
    }
  }

  async function handleResetOrdersSubmit(e: React.FormEvent) {
    e.preventDefault();
    const val = resetConfirmInput.trim();
    if (!val) {
      setResetError('Vui lòng gõ chữ XOA hoặc nhập Mã PIN Nhân viên/Admin.');
      return;
    }
    setResetting(true);
    setResetError(null);
    try {
      const res = await api.resetOrders(
        val.toUpperCase() === 'XOA' ? { confirm_text: val } : { staff_pin: val }
      );
      setResetModalOpen(false);
      setResetConfirmInput('');
      onNotify(
        `🧹 Đã dọn sạch ${res.summary.deleted_orders} đơn hàng, ${res.summary.deleted_print_jobs} lệnh in & dữ liệu test! Bảng điều phối đã về 0 đơn · 0 đ.`
      );
      onRefresh();
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Không thể xóa dữ liệu test');
    } finally {
      setResetting(false);
    }
  }

  const isDriveConnected = Boolean(driveStatus?.connected ?? studio?.drive_connected);
  const driveMode = driveStatus?.mode ?? studio?.drive_mode ?? 'disabled';
  const isVietQrReady = Boolean(form.bank_code && form.bank_account_no && form.bank_account_name);
  const isTelegramConfigured = Boolean(
    studio?.telegram_bot_token_configured && (studio?.telegram_chat_id || telegramChatId.trim())
  );

  const activePillMeta =
    SETTINGS_PILLS.find((p) => p.key === activeSection) ?? SETTINGS_PILLS[0];

  function getPillBadge(key: SettingsSectionKey): string {
    if (key === 'studio') return isVietQrReady ? 'Sẵn sàng' : 'Chưa STK';
    if (key === 'album') return 'Lễ hội';
    if (key === 'staff') return `${staff.length} TK`;
    if (key === 'telegram') return isTelegramConfigured ? 'Đã bật' : 'Chưa bật';
    if (key === 'drive') return isDriveConnected ? 'Đã kết nối' : 'Chưa bật';
    return 'LAN / Reset';
  }

  return (
    <div className="space-y-4">
      {/* Row 1: Header & Primary Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        <div>
          <h1 className="text-xl lg:text-2xl font-black tracking-tight uppercase">
            CÀI ĐẶT HỆ THỐNG &amp; PHÂN QUYỀN
          </h1>
          <p className="text-sm text-zinc-600 font-medium mt-0.5">
            VietQR:{' '}
            <strong className={isVietQrReady ? 'text-emerald-700' : 'text-rose-700'}>
              {isVietQrReady ? `${form.bank_code} · ${form.bank_account_no}` : 'Chưa cấu hình'}
            </strong>{' '}
            · Nhân sự: <strong className="text-[#18181B]">{staff.length} tài khoản</strong> ·
            Google Drive:{' '}
            <strong className={isDriveConnected ? 'text-emerald-700' : 'text-zinc-600'}>
              {isDriveConnected ? 'Đã kết nối' : 'Chưa kết nối'}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              onRefresh();
              loadDriveStatus();
            }}
            className="neo-btn bg-white px-3.5 py-2 text-sm flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {/* Row 2: 6 Full-Width Section Pills */}
      <div
        role="tablist"
        aria-label="Mục cài đặt hệ thống"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5"
      >
        {SETTINGS_PILLS.map((pill) => {
          const isSelected = activeSection === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveSection(pill.key)}
              style={isSelected ? { backgroundColor: pill.pastelBg } : undefined}
              className={`relative px-4 py-3 rounded-xl border-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${
                isSelected
                  ? 'border-[#18181B] shadow-[3px_3px_0_#18181B] -translate-y-0.5'
                  : 'bg-white border-[#18181B] shadow-[2px_2px_0_#18181B] hover:bg-zinc-50 hover:-translate-y-0.5'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="inline-flex rounded-full h-3 w-3 border border-[#18181B] shrink-0"
                  style={{ backgroundColor: pill.dotColor }}
                />
                <span className="font-black text-sm lg:text-[15px] text-[#18181B] truncate">
                  {pill.title}
                </span>
              </div>

              <span
                className={`px-2 py-0.5 rounded-lg text-xs font-black border-[1.5px] border-[#18181B] shrink-0 whitespace-nowrap ${
                  isSelected ? 'bg-white text-[#18181B]' : 'bg-[#FFFDF9] text-[#18181B]'
                }`}
              >
                {getPillBadge(pill.key)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Row 3: Active Section Indicator Bar */}
      <div className="neo-card-sm bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#18181B]">
          <span
            className="w-3 h-3 rounded-full border border-[#18181B] shrink-0"
            style={{ backgroundColor: activePillMeta.pastelBg }}
          />
          <span>
            Đang mở: <strong>{activePillMeta.title}</strong>
          </span>
        </div>
        <span className="text-xs font-semibold text-zinc-600">{activePillMeta.subtitle}</span>
      </div>

      {/* SECTION: CUSTOMER ALBUM THEME & MUSIC */}
      {activeSection === 'album' && (
        <AlbumThemeSettingsCard
          studio={studio}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}

      {/* SECTION 1: STUDIO, VIETQR & PRINTERS */}
      {activeSection === 'studio' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
          {/* Left: Printer Connection & Auto-Print */}
          <PrinterSettingsCard onNotify={onNotify} onSaved={onRefresh} />

          {/* Right: Studio Info & VietQR */}
          <form
            onSubmit={handleSaveStudio}
            className="neo-card-sm bg-white overflow-hidden"
          >
            <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FFE066]" />
            <div className="p-5 space-y-4">
              <h2 className="font-black text-base uppercase border-b-2 border-[#18181B] pb-2">
                Thông tin Studio &amp; Thanh toán VietQR
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black uppercase mb-1">
                    Tên đầy đủ (Hóa đơn)
                  </label>
                  <input
                    value={form.name ?? ''}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase mb-1">
                    Tên thương hiệu ngắn
                  </label>
                  <input
                    value={form.brand_short ?? ''}
                    onChange={(e) => setForm({ ...form, brand_short: e.target.value })}
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-black uppercase mb-1">Địa chỉ Studio</label>
                <input
                  value={form.address ?? ''}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="neo-input w-full px-3 py-2 text-sm font-semibold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-black uppercase mb-1">Hotline</label>
                  <input
                    value={form.phone ?? ''}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase mb-1">Giờ mở cửa</label>
                  <input
                    value={form.open_hours ?? ''}
                    onChange={(e) => setForm({ ...form, open_hours: e.target.value })}
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase mb-1">
                    Hạn lưu Album (ngày)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={form.album_expiry_days ?? 7}
                    onChange={(e) =>
                      setForm({ ...form, album_expiry_days: Number(e.target.value) })
                    }
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-zinc-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black uppercase text-sky-900">
                    Tài khoản Ngân hàng nhận thanh toán VietQR
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md border border-[#18181B] text-[10px] font-black whitespace-nowrap ${
                      isVietQrReady ? 'bg-[#A7F3D0]' : 'bg-[#FF9AA2]'
                    }`}
                  >
                    {isVietQrReady ? 'Sẵn sàng tạo VietQR' : 'Chưa cấu hình STK'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-black uppercase mb-1">
                      Ngân hàng (VietQR)
                    </label>
                    <input
                      value={form.bank_code ?? ''}
                      onChange={(e) => setForm({ ...form, bank_code: e.target.value.toUpperCase() })}
                      placeholder="VD: MB, VCB, TCB"
                      className="neo-input w-full px-3 py-2 text-sm font-bold uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-black uppercase mb-1">Số tài khoản</label>
                    <input
                      value={form.bank_account_no ?? ''}
                      onChange={(e) => setForm({ ...form, bank_account_no: e.target.value })}
                      placeholder="Nhập STK ngân hàng"
                      className="neo-input w-full px-3 py-2 text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-black uppercase mb-1">Chủ tài khoản</label>
                    <input
                      value={form.bank_account_name ?? ''}
                      onChange={(e) =>
                        setForm({ ...form, bank_account_name: e.target.value.toUpperCase() })
                      }
                      placeholder="TÊN CHỦ TK KHÔNG DẤU"
                      className="neo-input w-full px-3 py-2 text-sm font-bold uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-black uppercase mb-1">
                      Hạn mã QR (phút)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={form.qr_expiry_minutes ?? 15}
                      onChange={(e) =>
                        setForm({ ...form, qr_expiry_minutes: Number(e.target.value) })
                      }
                      className="neo-input w-full px-3 py-2 text-sm font-bold"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-zinc-200">
                <div>
                  <label className="block text-xs font-black uppercase mb-1">
                    Mã PIN Nhân viên Kiosk (4–8 số)
                  </label>
                  <input
                    value={form.staff_pin ?? ''}
                    onChange={(e) => setForm({ ...form, staff_pin: e.target.value })}
                    className="neo-input w-full px-3 py-2 text-sm font-black tracking-widest"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase mb-1">
                    Hiệu lực QR chỉnh ảnh (phút)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={form.edit_session_minutes ?? 60}
                    onChange={(e) =>
                      setForm({ ...form, edit_session_minutes: Number(e.target.value) })
                    }
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="neo-btn bg-[#A7F3D0] px-5 py-2.5 text-sm flex items-center gap-2 whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'Đang lưu...' : 'Lưu cài đặt Studio'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SECTION 2: STAFF & PIN */}
      {activeSection === 'staff' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left: Staff Accounts List */}
          <section className="xl:col-span-7 neo-card-sm bg-white overflow-hidden">
            <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#D8B4FE]" />
            <div className="p-5 space-y-4">
              <h2 className="font-black text-base uppercase border-b-2 border-[#18181B] pb-2 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <span>Danh sách tài khoản &amp; PIN đăng nhập /staff ({staff.length})</span>
              </h2>

              <div className="space-y-2.5">
                {staff.map((u) => {
                  const isEditingPin = editingPinId === u.id;
                  const isLocked = !u.is_active;
                  return (
                    <div
                      key={u.id}
                      className={`neo-card-sm px-3.5 py-2.5 space-y-2 ${
                        isLocked ? 'bg-zinc-100 opacity-80' : 'bg-[#FFFDF9]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-black text-sm truncate flex items-center gap-1.5">
                            <span>{u.name}</span>
                            {isLocked && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-200 border border-[#18181B] text-[10px] font-black text-rose-900 whitespace-nowrap">
                                ĐÃ KHÓA
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-semibold text-zinc-600 truncate">
                            {u.role === 'owner'
                              ? u.email
                              : u.has_pin
                                ? '✓ Đã đặt mã PIN riêng cho /staff'
                                : 'Chưa có PIN riêng (dùng PIN chung quầy)'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-md border border-[#18181B] text-[10px] font-black whitespace-nowrap ${
                              u.role === 'owner' ? 'bg-[#FFE066]' : 'bg-[#A5D8FF]'
                            }`}
                          >
                            {u.role === 'owner' ? 'Chủ Studio' : 'Nhân viên'}
                          </span>
                          {u.role !== 'owner' && (
                            <>
                              <button
                                type="button"
                                disabled={staffBusyId === u.id}
                                onClick={() => {
                                  setEditingPinId(isEditingPin ? null : u.id);
                                  setEditingPinValue('');
                                }}
                                title="Đổi mã PIN đăng nhập /staff"
                                className="px-2 py-1 rounded-lg bg-[#FFE066] border border-[#18181B] text-[10px] font-black cursor-pointer whitespace-nowrap"
                              >
                                Đổi PIN
                              </button>
                              <button
                                type="button"
                                disabled={staffBusyId === u.id}
                                onClick={() => handleToggleStaffLock(u)}
                                title={isLocked ? 'Mở khóa tài khoản' : 'Khóa tài khoản'}
                                className={`p-1.5 rounded-lg border border-[#18181B] cursor-pointer ${
                                  isLocked ? 'bg-[#A7F3D0]' : 'bg-white hover:bg-[#FFE4EC]'
                                }`}
                              >
                                {isLocked ? (
                                  <Unlock className="w-3.5 h-3.5 text-emerald-800" />
                                ) : (
                                  <Lock className="w-3.5 h-3.5 text-zinc-700" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={staffBusyId === u.id}
                                onClick={() => handleRemoveStaff(u)}
                                title="Xóa tài khoản nhân viên"
                                className="p-1 text-zinc-500 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {isEditingPin && u.role !== 'owner' && (
                        <div className="flex items-center gap-2 pt-1 border-t border-zinc-200">
                          <input
                            type="password"
                            inputMode="numeric"
                            value={editingPinValue}
                            onChange={(e) =>
                              setEditingPinValue(e.target.value.replace(/\D/g, '').slice(0, 8))
                            }
                            placeholder="PIN mới (4–8 số)"
                            className="neo-input flex-1 px-2.5 py-1 text-xs font-black tracking-widest"
                          />
                          <button
                            type="button"
                            disabled={staffBusyId === u.id}
                            onClick={() => handleSaveStaffPin(u)}
                            className="neo-btn bg-[#A7F3D0] px-3 py-1 text-xs whitespace-nowrap"
                          >
                            Lưu PIN
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Right: Add Staff + Change Owner Password */}
          <div className="xl:col-span-5 space-y-4">
            <form
              onSubmit={handleAddStaff}
              className="neo-card-sm bg-white overflow-hidden"
            >
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FFE066]" />
              <div className="p-5 space-y-3">
                <div className="font-black text-base uppercase border-b-2 border-[#18181B] pb-2 flex items-center gap-2">
                  <UserPlus className="w-4 h-4" />
                  <span>Tạo nhân viên quầy mới (/staff)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    required
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    placeholder="Họ tên nhân viên (VD: Thu Hà)"
                    className="neo-input px-3 py-2 text-xs font-bold"
                  />
                  <input
                    required
                    type="password"
                    inputMode="numeric"
                    value={staffPinInput}
                    onChange={(e) =>
                      setStaffPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))
                    }
                    placeholder="Mã PIN /staff (4–8 số)"
                    className="neo-input px-3 py-2 text-xs font-black tracking-widest"
                  />
                </div>
                <input
                  type="email"
                  value={staffEmail}
                  onChange={(e) => setStaffEmail(e.target.value)}
                  placeholder="Email (tùy chọn)"
                  className="neo-input w-full px-3 py-2 text-xs font-bold"
                />
                <button
                  type="submit"
                  className="neo-btn w-full bg-[#FFE066] py-2.5 text-xs flex items-center justify-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Tạo nhân viên &amp; Cấp PIN đăng nhập /staff</span>
                </button>
              </div>
            </form>

            <form
              onSubmit={handleChangeOwnerPassword}
              className="neo-card-sm bg-white overflow-hidden"
            >
              <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#A7F3D0]" />
              <div className="p-5 space-y-3">
                <div className="font-black text-base uppercase border-b-2 border-[#18181B] pb-2 flex items-center gap-2">
                  <Lock className="w-4 h-4" />
                  <span>Đổi mật khẩu Chủ Studio (/admin)</span>
                </div>
                <input
                  type="password"
                  required
                  value={curOwnerPass}
                  onChange={(e) => setCurOwnerPass(e.target.value)}
                  placeholder="Mật khẩu Chủ hiện tại"
                  className="neo-input w-full px-3 py-2 text-xs font-bold bg-white"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newOwnerPass}
                    onChange={(e) => setNewOwnerPass(e.target.value)}
                    placeholder="Mật khẩu mới (>= 6 ký tự)"
                    className="neo-input px-3 py-2 text-xs font-bold bg-white"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmOwnerPass}
                    onChange={(e) => setConfirmOwnerPass(e.target.value)}
                    placeholder="Nhập lại mật khẩu mới"
                    className="neo-input px-3 py-2 text-xs font-bold bg-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={changingPass}
                  className="neo-btn w-full bg-[#A7F3D0] py-2.5 text-xs flex items-center justify-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{changingPass ? 'Đang cập nhật...' : 'Cập nhật mật khẩu Chủ'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SECTION 3: TELEGRAM & NOTIFICATIONS */}
      {activeSection === 'telegram' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          <form
            onSubmit={handleSaveTelegram}
            className="xl:col-span-7 neo-card-sm bg-white overflow-hidden"
          >
            <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#93C5FD]" />
            <div className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b-2 border-[#18181B] pb-2">
                <h2 className="font-black text-base uppercase flex items-center gap-2">
                  <Send className="w-4 h-4 text-sky-700" />
                  <span>Thông báo chốt ca tự động qua Telegram</span>
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full border border-[#18181B] text-[11px] font-black whitespace-nowrap ${
                    isTelegramConfigured ? 'bg-[#A7F3D0]' : 'bg-zinc-200'
                  }`}
                >
                  {isTelegramConfigured ? 'Đã kết nối' : 'Chưa cấu hình'}
                </span>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-black uppercase mb-1">
                    Telegram Bot Token
                  </label>
                  <input
                    type="password"
                    value={telegramBotToken}
                    onChange={(e) => setTelegramBotToken(e.target.value)}
                    placeholder={
                      studio?.telegram_bot_token_configured
                        ? 'Đã lưu Bot Token (để trống nếu giữ nguyên)'
                        : 'VD: 123456789:ABCdefGHIjklMNOpqrsTUVwxyz'
                    }
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="block text-xs font-black uppercase mb-1">
                    Telegram Chat ID (Cá nhân hoặc Nhóm Quản trị)
                  </label>
                  <input
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    placeholder="VD: -1001234567890 hoặc 987654321"
                    className="neo-input w-full px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={savingTelegram}
                  className="neo-btn bg-[#A7F3D0] px-5 py-2.5 text-sm flex items-center gap-2 whitespace-nowrap"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingTelegram ? 'Đang lưu...' : 'Lưu cấu hình Telegram'}</span>
                </button>

                <button
                  type="button"
                  disabled={testingTelegram}
                  onClick={handleTestTelegram}
                  className="neo-btn bg-[#FFE066] px-4 py-2.5 text-sm flex items-center gap-2 whitespace-nowrap"
                >
                  <Send className="w-4 h-4" />
                  <span>{testingTelegram ? 'Đang gửi thử...' : 'Gửi tin nhắn thử'}</span>
                </button>
              </div>
            </div>
          </form>

          <section className="xl:col-span-5 neo-card-sm bg-white overflow-hidden">
            <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FFE066]" />
            <div className="p-5 space-y-3 text-xs font-semibold text-zinc-700 leading-relaxed">
              <h3 className="font-black text-base uppercase text-[#18181B] border-b-2 border-[#18181B] pb-2">
                Cách lấy Bot Token &amp; Chat ID trong 1 phút
              </h3>
              <ol className="list-decimal pl-5 space-y-2">
                <li>
                  Mở Telegram, tìm <strong>@BotFather</strong> → gõ <code>/newbot</code> để tạo bot
                  và sao chép <strong>Bot Token</strong>.
                </li>
                <li>
                  Nhắn tin bất kỳ (hoặc bấm <strong>Start</strong>) cho bot vừa tạo, hoặc thêm bot
                  vào nhóm quản trị Studio.
                </li>
                <li>
                  Tìm <strong>@userinfobot</strong> (hoặc <strong>@RawDataBot</strong>) để lấy{' '}
                  <strong>Chat ID</strong>, dán vào ô bên cạnh rồi bấm <strong>Gửi tin nhắn thử</strong>.
                </li>
              </ol>
              <div className="rounded-xl bg-[#FFF8E7] border border-[#18181B] p-3 text-zinc-800">
                Mỗi khi nhân viên bấm <strong>CHỐT CA</strong> trên màn hình <code>/staff</code>, hệ
                thống tự động gửi tổng doanh thu ca, tiền mặt, VietQR, chênh lệch két và ghi chú bàn
                giao về Telegram của bạn.
              </div>
            </div>
          </section>
        </div>
      )}

      {/* SECTION 4: GOOGLE DRIVE */}
      {activeSection === 'drive' && (
        <section className="neo-card-sm bg-white overflow-hidden">
          <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#A7F3D0]" />
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap border-b-2 border-[#18181B] pb-3">
              <div className="font-black text-base uppercase flex items-center gap-2">
                {isDriveConnected ? (
                  <Cloud className="w-5 h-5 text-emerald-700" />
                ) : (
                  <CloudOff className="w-5 h-5 text-zinc-600" />
                )}
                <span>Google Drive Sync — Sao lưu ảnh gốc tự động</span>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full border-2 border-[#18181B] text-xs font-black flex items-center gap-1 whitespace-nowrap ${
                  isDriveConnected ? 'bg-[#A7F3D0] text-[#18181B]' : 'bg-zinc-200 text-zinc-700'
                }`}
              >
                {isDriveConnected ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Đã kết nối
                  </>
                ) : (
                  'Chưa kết nối'
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              {/* Left: Connection Status Summary */}
              <div className="xl:col-span-5 space-y-3">
                {isDriveConnected ? (
                  <div className="neo-card-sm bg-[#E6FBF0] p-4 space-y-3 text-xs">
                    <div className="space-y-1">
                      <div className="text-[10px] font-black uppercase text-emerald-800">
                        {driveMode === 'google_oauth'
                          ? 'Google Drive API (OAuth trực tiếp)'
                          : 'Google Drive Desktop (Thư mục đồng bộ trên máy)'}
                      </div>
                      {driveStatus?.email && (
                        <div className="font-black text-sm text-[#18181B] break-all">
                          {driveStatus.email}
                        </div>
                      )}
                      {driveMode === 'local_folder' && driveStatus?.local_folder && (
                        <code className="block text-[11px] font-bold text-zinc-700 break-all">
                          {driveStatus.local_folder}
                        </code>
                      )}
                      {driveMode === 'google_oauth' && (
                        <div className="text-[11px] font-semibold text-zinc-700">
                          Thư mục gốc:{' '}
                          <strong>{driveStatus?.root_folder_name || 'Selfbooth Studio'}</strong>
                        </div>
                      )}
                    </div>

                    {driveStatus && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-zinc-700 pt-2 border-t border-emerald-300">
                        <span>Đã đồng bộ: {driveStatus.stats.synced}</span>
                        <span>·</span>
                        <span>Chờ: {driveStatus.stats.pending}</span>
                        {driveStatus.stats.failed > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-rose-600">Lỗi: {driveStatus.stats.failed}</span>
                          </>
                        )}
                        {driveStatus.last_sync_at && (
                          <>
                            <span>·</span>
                            <span>Lần cuối: {driveStatus.last_sync_at}</span>
                          </>
                        )}
                      </div>
                    )}

                    {driveStatus?.last_error && (
                      <div className="rounded-lg bg-rose-50 border border-rose-300 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span className="break-all">{driveStatus.last_error}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={syncingDrive}
                        onClick={handleSyncDriveNow}
                        className="neo-btn bg-[#FFE066] px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${syncingDrive ? 'animate-spin' : ''}`}
                        />
                        <span>{syncingDrive ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}</span>
                      </button>

                      {driveMode === 'local_folder' && (
                        <button
                          type="button"
                          onClick={handleOpenLocalDriveFolder}
                          className="neo-btn bg-white px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>Mở thư mục</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={driveBusy}
                        onClick={handleDisconnectDrive}
                        className="neo-btn bg-[#FFE4E6] text-rose-800 px-3 py-1.5 text-xs flex items-center gap-1.5 ml-auto whitespace-nowrap"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                        <span>Ngắt kết nối</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="neo-card-sm bg-[#FFFDF9] p-4 text-xs font-semibold text-zinc-700 leading-relaxed space-y-2">
                    <p>
                      Chưa liên kết Google Drive của bạn. Ảnh chụp hiện chỉ lưu cục bộ trên máy
                      quầy.
                    </p>
                    <p>
                      Chọn một trong hai phương thức bên cạnh (<strong>Drive Desktop</strong> hoặc{' '}
                      <strong>Google OAuth API</strong>) để tự động sao lưu ảnh gốc theo Mã đơn lên
                      Google Drive của bạn.
                    </p>
                  </div>
                )}
              </div>

              {/* Right: Mode Switcher & Configuration Forms */}
              <div className="xl:col-span-7 space-y-3.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDriveTab('local_folder')}
                    className={`px-3 py-2.5 rounded-xl border-2 border-[#18181B] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      driveTab === 'local_folder'
                        ? 'bg-[#FFE066] shadow-[2px_2px_0_#18181B]'
                        : 'bg-white text-zinc-600 hover:bg-zinc-50'
                    }`}
                  >
                    <HardDrive className="w-4 h-4" />
                    <span>Drive Desktop (Khuyên dùng)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDriveTab('google_oauth')}
                    className={`px-3 py-2.5 rounded-xl border-2 border-[#18181B] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      driveTab === 'google_oauth'
                        ? 'bg-[#A5D8FF] shadow-[2px_2px_0_#18181B]'
                        : 'bg-white text-zinc-600 hover:bg-zinc-50'
                    }`}
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>Google OAuth API</span>
                  </button>
                </div>

                {driveTab === 'local_folder' && (
                  <form onSubmit={handleConnectLocalDrive} className="space-y-3 pt-1">
                    <p className="text-xs font-semibold text-zinc-600 leading-relaxed">
                      Cài app <em>Google Drive for Desktop</em> trên máy quầy rồi chọn thư mục trong
                      ổ Google Drive (VD <code>G:\My Drive\Selfbooth Studio</code>). Hệ thống sẽ tự
                      tạo thư mục theo ngày &amp; mã đơn để Drive tự đẩy lên mây.
                    </p>

                    {driveStatus && driveStatus.detected_local_folders.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-black uppercase text-zinc-500">
                          Đã phát hiện ổ Google Drive trên máy này:
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {driveStatus.detected_local_folders.map((c) => (
                            <button
                              key={c.path}
                              type="button"
                              onClick={() => setLocalFolderPath(c.path)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-[#18181B] text-xs font-bold hover:bg-[#FFE066] cursor-pointer"
                            >
                              {c.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-black uppercase mb-1">
                        Đường dẫn thư mục Google Drive trên máy
                      </label>
                      <input
                        required
                        value={localFolderPath}
                        onChange={(e) => setLocalFolderPath(e.target.value)}
                        placeholder="VD: G:\My Drive\Selfbooth Studio"
                        className="neo-input w-full px-3 py-2 text-xs font-bold bg-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-black uppercase mb-1">
                        Gmail Drive của bạn (ghi chú hiển thị, tùy chọn)
                      </label>
                      <input
                        type="email"
                        value={localDriveEmail}
                        onChange={(e) => setLocalDriveEmail(e.target.value)}
                        placeholder="emailcuaban@gmail.com"
                        className="neo-input w-full px-3 py-2 text-xs font-bold bg-white"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={driveBusy}
                      className="neo-btn w-full bg-[#A7F3D0] py-2.5 text-xs flex items-center justify-center gap-1.5"
                    >
                      <Cloud className="w-4 h-4" />
                      <span>
                        {driveBusy ? 'Đang kiểm tra...' : 'Kiểm tra & Kích hoạt đồng bộ Drive'}
                      </span>
                    </button>
                  </form>
                )}

                {driveTab === 'google_oauth' && (
                  <form onSubmit={handleSaveOAuthConfig} className="space-y-3 pt-1">
                    <p className="text-xs font-semibold text-zinc-600 leading-relaxed">
                      Tạo OAuth Client (Web application) trong Google Cloud Console, bật{' '}
                      <strong>Google Drive API</strong> và thêm Redirect URI dưới đây:
                    </p>

                    {driveStatus?.oauth_callback_url && (
                      <div className="neo-card-sm bg-[#FFFDF9] p-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[10px] font-black uppercase text-zinc-500">
                            Authorized Redirect URI
                          </div>
                          <code className="text-xs font-bold break-all">
                            {driveStatus.oauth_callback_url}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(driveStatus.oauth_callback_url);
                            onNotify('Đã sao chép Redirect URI!');
                          }}
                          className="neo-btn bg-[#FFE066] px-2.5 py-1 text-xs flex items-center gap-1 shrink-0"
                        >
                          <Copy className="w-3 h-3" /> Copy
                        </button>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-black uppercase mb-1">
                        Google OAuth Client ID
                      </label>
                      <input
                        value={oauthClientId}
                        onChange={(e) => setOauthClientId(e.target.value)}
                        placeholder="xxxx.apps.googleusercontent.com"
                        className="neo-input w-full px-3 py-2 text-xs font-bold bg-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-black uppercase mb-1">
                        Google OAuth Client Secret
                      </label>
                      <input
                        type="password"
                        value={oauthClientSecret}
                        onChange={(e) => setOauthClientSecret(e.target.value)}
                        placeholder={
                          driveStatus?.has_client_secret
                            ? 'Đã lưu Client Secret (để trống nếu giữ nguyên)'
                            : 'GOCSPX-...'
                        }
                        className="neo-input w-full px-3 py-2 text-xs font-bold bg-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-xs font-black uppercase mb-1">
                          Tên thư mục gốc
                        </label>
                        <input
                          value={oauthRootFolderName}
                          onChange={(e) => setOauthRootFolderName(e.target.value)}
                          placeholder="Selfbooth Studio"
                          className="neo-input w-full px-3 py-2 text-xs font-bold bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-black uppercase mb-1">
                          Folder ID (tùy chọn)
                        </label>
                        <input
                          value={oauthRootFolderId}
                          onChange={(e) => setOauthRootFolderId(e.target.value)}
                          placeholder="Để trống = tự tạo mới"
                          className="neo-input w-full px-3 py-2 text-xs font-bold bg-white"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={driveBusy}
                        className="neo-btn bg-white px-4 py-2 text-xs flex items-center gap-1.5"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>Lưu cấu hình</span>
                      </button>
                      <button
                        type="button"
                        disabled={driveBusy}
                        onClick={handleStartGoogleOAuth}
                        className="neo-btn flex-1 bg-[#A5D8FF] px-4 py-2 text-xs flex items-center justify-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Đăng nhập Google Drive của tôi</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* SECTION 5: SYSTEM & RESET */}
      {activeSection === 'system' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Network LAN / Tunnel Info */}
          <section className="xl:col-span-7 neo-card-sm bg-white overflow-hidden">
            <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#93C5FD]" />
            <div className="p-5 space-y-3.5">
              <div className="font-black text-base uppercase border-b-2 border-[#18181B] pb-2 flex items-center gap-2">
                <Globe className="w-5 h-5 text-sky-800" />
                <span>Chế độ Máy chủ (Quầy) · Mạng LAN &amp; QR</span>
              </div>

              {network ? (
                <div className="space-y-2.5 text-xs font-semibold text-zinc-800">
                  <div className="neo-card-sm bg-[#FFFDF9] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-black uppercase text-zinc-500">
                        SERVER_URL cho Máy Phòng 1 &amp; Phòng 2
                      </div>
                      <code className="font-black text-xs break-all">{network.server_lan_url}</code>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(network.server_lan_url);
                        onNotify(`Đã sao chép SERVER_URL: ${network.server_lan_url}`);
                      }}
                      className="neo-btn bg-[#FFE066] px-2.5 py-1 text-xs flex items-center gap-1 shrink-0"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>

                  <div className="neo-card-sm bg-[#FFFDF9] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-black uppercase text-zinc-500">
                        Màn hình Nhân viên quầy (/staff)
                      </div>
                      <code className="font-black text-xs break-all">
                        {network.staff_url || `${network.server_lan_url}/staff`}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const url = network.staff_url || `${network.server_lan_url}/staff`;
                        navigator.clipboard?.writeText(url);
                        onNotify(`Đã sao chép URL Nhân viên: ${url}`);
                      }}
                      className="neo-btn bg-[#FFE4EC] px-2.5 py-1 text-xs flex items-center gap-1 shrink-0"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>

                  <div className="neo-card-sm bg-[#FFFDF9] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-black uppercase text-zinc-500">
                        URL tạo mã QR Khách (
                        {network.public_base_url_source === 'env'
                          ? 'từ PUBLIC_BASE_URL'
                          : 'tự động IP LAN'}
                        )
                      </div>
                      <code className="font-black text-xs break-all">
                        {network.public_base_url}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(network.public_base_url);
                        onNotify(`Đã sao chép URL gốc QR: ${network.public_base_url}`);
                      }}
                      className="neo-btn bg-[#A7F3D0] px-2.5 py-1 text-xs flex items-center gap-1 shrink-0"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>

                  <p className="text-xs text-zinc-600 leading-relaxed pt-1">
                    Backend đang lắng nghe trên <code>{network.host}:{network.port}</code> (cho phép
                    CORS mạng LAN &amp; Tunnel). Để dùng domain Tunnel (Cloudflare / ngrok), đặt{' '}
                    <code>PUBLIC_BASE_URL=https://...</code> trong file <code>.env</code> của máy
                    quầy.
                  </p>
                </div>
              ) : (
                <div className="text-xs font-semibold text-zinc-500 py-6 text-center">
                  Không có thông tin mạng máy chủ.
                </div>
              )}
            </div>
          </section>

          {/* Reset Test Orders Danger Card */}
          <section className="xl:col-span-5 neo-card-sm bg-white overflow-hidden">
            <div className="h-2 w-full border-b-[1.5px] border-[#18181B] bg-[#FF9AA2]" />
            <div className="p-5 space-y-3.5">
              <div className="font-black text-base uppercase border-b-2 border-[#18181B] pb-2 flex items-center gap-2 text-rose-900">
                <AlertTriangle className="w-5 h-5 text-rose-700" />
                <span>Dọn dữ liệu test trước khi khai trương</span>
              </div>
              <p className="text-xs font-semibold text-zinc-700 leading-relaxed">
                Xóa toàn bộ đơn hàng, lệnh in, ảnh chụp/render tạm và nhật ký test để đưa bảng điều
                phối về <strong>0 đơn · 0 đ</strong>.
              </p>
              <div className="rounded-xl bg-[#E6FBF0] border border-[#18181B] p-3 text-xs font-semibold text-emerald-950">
                ✓ <strong>Giữ nguyên:</strong> Phòng 1 &amp; 2, Gói chụp, Khung in, Thông tin
                Studio, Tài khoản, Drive và LUT màu.
              </div>
              <button
                type="button"
                onClick={() => {
                  setResetConfirmInput('');
                  setResetError(null);
                  setResetModalOpen(true);
                }}
                className="neo-btn w-full bg-[#FF9AA2] py-2.5 text-sm flex items-center justify-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Xóa dữ liệu test (Reset đơn)</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Confirmation Modal for Reset Test Data */}
      {resetModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !resetting && setResetModalOpen(false)}
        >
          <div
            className="neo-card bg-[#FFFDF9] w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#FF9AA2] border-b-2 border-[#18181B] px-5 py-3.5 flex items-center justify-between">
              <div className="font-black text-base uppercase flex items-center gap-2">
                <AlertTriangle className="w-5 h-5" />
                <span>Xác nhận xóa dữ liệu test</span>
              </div>
              <button
                type="button"
                onClick={() => !resetting && setResetModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-white border-2 border-[#18181B] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleResetOrdersSubmit} className="p-5 space-y-4">
              <div className="text-xs font-semibold text-zinc-700 space-y-2 leading-relaxed">
                <p>
                  Thao tác này sẽ <strong>xóa vĩnh viễn</strong> toàn bộ đơn hàng, lịch sử doanh
                  thu test, lệnh in, ảnh chụp/render tạm và đưa Phòng 1 &amp; Phòng 2 về trạng thái{' '}
                  <strong>Trống</strong>.
                </p>
                <p className="bg-[#E6FBF0] border border-[#18181B] rounded-lg p-2.5 text-emerald-950">
                  ✓ <strong>Giữ nguyên:</strong> Phòng 1 &amp; 2, Gói chụp, Khung in, Voucher (reset
                  lượt dùng về 0), Cài đặt Studio/VietQR, Tài khoản, Drive &amp; LUT.
                </p>
              </div>

              <div>
                <label className="block text-xs font-black uppercase mb-1.5">
                  Gõ chữ <span className="text-rose-700">XOA</span> hoặc nhập Mã PIN Nhân viên/Admin
                </label>
                <input
                  type="text"
                  autoFocus
                  value={resetConfirmInput}
                  onChange={(e) => setResetConfirmInput(e.target.value)}
                  placeholder="Gõ XOA hoặc nhập mã PIN..."
                  className="neo-input w-full px-3 py-2 text-sm font-black"
                />
              </div>

              {resetError && (
                <div className="p-2.5 rounded-lg bg-rose-100 border-2 border-rose-600 text-rose-800 text-xs font-bold">
                  {resetError}
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => setResetModalOpen(false)}
                  className="neo-btn flex-1 bg-white py-2.5 text-xs"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  disabled={resetting}
                  className="neo-btn flex-1 bg-[#FF9AA2] py-2.5 text-xs"
                >
                  {resetting ? 'Đang dọn dữ liệu...' : 'Xác nhận Reset đơn'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
