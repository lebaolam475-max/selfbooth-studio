# Desktop Booth Kiosk App — Canon EOS R50 (Phase 3)

Phân hệ này sẽ được triển khai ở **Phase 3** (Electron + React + Node.js):
- Auto-check 4 điều kiện khi khởi động (Thiết bị đã duyệt, Google Drive, Canon EOS R50, PIN nhân viên)
- Màn hình Kiosk toàn màn hình nhập mã PIN 6 số & cô lập 2 phòng
- Bridge điều khiển Canon EOS R50 qua USB-C (digiCamControl / EDSDK / gPhoto2) + Fallback Webcam/Capture Card
- Chụp qua cảm ứng, Remote cầm tay HID (Space/Enter/Volume) và WebSocket điện thoại khách
- Camera Log, Watchdog Reconnect và Staff Override PIN
