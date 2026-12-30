# Hướng dẫn Triển khai Mô hình 3 Máy (1 Máy Chủ Quầy + 2 Máy Phòng)

Selfbooth Studio được cấu hình theo mô hình tách biệt hoàn toàn:
- **1 Máy Chủ (Quầy lễ tân)**: Chạy Backend (`0.0.0.0:4000`), SQLite Database, Trang Admin & Hàng đợi in trung tâm, đồng thời phục vụ Web Khách hàng (`/m`) cho mã QR.
- **2 Máy Phòng (Phòng 1 & Phòng 2)**: Chỉ chạy **Room Client** (Kiosk toàn màn hình + cầu nối máy ảnh Canon EOS R50 cục bộ / Fallback Webcam), **không** chạy Backend hay Database riêng, tự kết nối lại WebSocket nếu mạng LAN chập chờn.

---

## Phần 1: Cài đặt trên Máy Chủ (Quầy lễ tân)

1. **Tạo file `.env` (tùy chọn)** tại thư mục gốc dự án bằng cách copy từ `.env.example`:
   ```env
   PORT=4000
   HOST=0.0.0.0
   # Nếu dùng Cloudflare Tunnel / ngrok để khách quét QR bằng 4G/5G:
   # PUBLIC_BASE_URL=https://booth.tenmiencuaban.com
   # Nếu để trống, hệ thống TỰ ĐỘNG lấy IPv4 LAN của máy quầy (VD: http://192.168.1.50:4000)
   PUBLIC_BASE_URL=
   CORS_ALLOWED_ORIGINS=*
   ```
2. **Mở cổng Firewall cho mạng LAN** (chạy 1 lần với quyền Administrator):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\open-server-firewall.ps1
   ```
3. **Khởi chạy Máy Chủ & Admin**:
   - Bấm đúp `An_Selfbooth.vbs` (khởi chạy Backend ẩn và mở Admin trên trình duyệt). Để dừng Server, chạy `Tat_Selfbooth.bat`.
   - Vào tab **Cài đặt** trên Admin Dashboard để xem chính xác:
     - `SERVER_URL` (VD: `http://192.168.1.50:4000`) dùng để cấu hình cho Máy Phòng 1 & Phòng 2.
     - `URL tạo mã QR Khách` (`PUBLIC_BASE_URL` hoặc IP LAN tự động).

---

## Phần 2: Đóng gói & Copy sang Máy Phòng 1 và Phòng 2

1. **Trên Máy Chủ**, chạy lệnh đóng gói Room Client (gọn nhẹ ~1MB, **không cần `node_modules`**):
   ```powershell
   npm run package:room-client
   ```
   Lệnh này tạo thư mục sẵn sàng sử dụng tại:
   ```text
   dist-room-client\Selfbooth-Room-Client\
   ```
2. **Copy thư mục `Selfbooth-Room-Client`** (qua USB hoặc mạng LAN) sang **Máy Phòng 1** và **Máy Phòng 2** (chỉ cần máy phòng đã cài sẵn Node.js và Chrome/Edge).
3. **Cấu hình `SERVER_URL` và `ROOM_ID`** theo 1 trong 2 cách:
   - **Cách A — Chỉnh file `.env`** trong thư mục `Selfbooth-Room-Client`:
     - Máy Phòng 1:
       ```env
       SERVER_URL=http://192.168.1.50:4000
       ROOM_ID=room_1
       DEVICE_NAME=BOOTH-PC-01
       CANON_BRIDGE_URL=http://127.0.0.1:5513
       CAPTURE_DIR=
       CLIENT_PORT=4175
       KIOSK_FULLSCREEN=true
       ```
     - Máy Phòng 2: đổi `ROOM_ID=room_2` và `DEVICE_NAME=BOOTH-PC-02`.
   - **Cách B — Nhập trực tiếp trên màn hình Kiosk**:
     - Nếu chưa cấu hình hoặc đổi IP máy quầy, màn hình **Cài đặt Máy Phòng** sẽ tự hiện (hoặc bấm `ESC` → nhập PIN nhân viên mặc định `123456` → bấm **Cài đặt SERVER_URL & Phòng**), có nút **Kiểm tra** kết nối và tự lưu lại vào file `.env`.
4. **Chạy Kiosk toàn màn hình trên từng phòng**:
   - Máy Phòng 1: bấm đúp `1. Mo Kiosk - Phong 1.bat` (hoặc chạy `Tao-Shortcut-Desktop.ps1` để đưa icon ra Desktop).
   - Máy Phòng 2: bấm đúp `2. Mo Kiosk - Phong 2.bat` (hoặc chạy `.\Tao-Shortcut-Desktop.ps1 -RoomId room_2`).

---

## Phần 3: Kết nối Máy ảnh cục bộ & Khắc phục nhanh

- **Canon EOS R50 qua USB-C**: Cắm trực tiếp vào Máy Phòng tương ứng, mở **digiCamControl** và bật WebServer (mặc định `http://127.0.0.1:5513`). Nếu muốn lấy ảnh JPEG độ phân giải gốc trực tiếp từ thư mục lưu của digiCamControl, điền đường dẫn thư mục vào `CAPTURE_DIR=` trong `.env` của máy phòng.
- **Chế độ test không có Canon R50**: Room Client tự động nhận **Webcam / HDMI Capture Card** cục bộ trên máy phòng, hoặc tự chuyển sang ảnh mô phỏng để kiểm thử luồng chụp & in ngay lập tức.
- **Mạng LAN chập chờn**: Kiosk tự động hiển thị cảnh báo mất mạng ở cạnh trên màn hình và **tự động kết nối lại WebSocket** vô hạn, đồng thời đồng bộ lại phiên chụp ngay khi có mạng trở lại.
- **Dùng Cloudflare Tunnel (cho khách dùng 4G/5G quét QR)**:
  1. Trên Máy Chủ, chạy `cloudflared tunnel --url http://localhost:4000`.
  2. Dán domain `https://xxxx.trycloudflare.com` vào `PUBLIC_BASE_URL=` trong file `.env` của Máy Chủ và khởi động lại Server.
  3. Toàn bộ mã QR trên màn hình Phòng 1, Phòng 2 và Hóa đơn nhiệt sẽ tự động dùng domain Tunnel này (CORS đã mở sẵn cho các domain Tunnel phổ biến).
