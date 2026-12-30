# Kiến trúc Hệ thống & Database Schema — Selfbooth Studio (2 Phòng Canon R50)

## 1. Cấu trúc Thư mục Monorepo

```text
d:\phần mềm selfbooth\
├── package.json                       # npm workspaces root (dev, build, test)
├── docs/
│   └── ARCHITECTURE.md                # Tài liệu kiến trúc & Database Schema (Phases 1-4)
├── packages/
│   └── shared/                        # Types & hằng số dùng chung giữa Backend, Admin, Customer, Booth
│       ├── package.json
│       └── src/
│           ├── types.ts
│           └── constants.ts
├── apps/
│   ├── backend/                       # Express + Socket.IO + node:sqlite (WAL) + PNG Alpha Detector
│   │   ├── data/                      # selfbooth.db + uploads/ (frames, photos, renders)
│   │   └── src/
│   │       ├── server.ts              # HTTP + Socket.IO Server
│   │       ├── app.ts                 # Express App factory
│   │       ├── db/
│   │       │   ├── connection.ts      # SQLite WAL + Foreign Keys
│   │       │   ├── schema.sql         # Toàn bộ schema 13 bảng cho 4 Phase
│   │       │   └── seed.ts            # Dữ liệu mẫu (2 phòng, gói, voucher, khung PNG thật, đơn mẫu)
│   │       ├── services/
│   │       │   ├── pin.service.ts           # Sinh mã PIN 6 số chống trùng & cô lập phòng
│   │       │   ├── pricing.service.ts       # Tính giá gói, phụ thu người, phụ thu in, voucher
│   │       │   ├── frame-detector.service.ts# Quét kênh Alpha PNG (Connected Components) -> tọa độ ô ảnh
│   │       │   └── realtime.service.ts      # Socket.IO rooms: admin, queue, room:<id>, order:<id>
│   │       ├── routes/
│   │       │   ├── studio.routes.ts
│   │       │   ├── rooms.routes.ts
│   │       │   ├── packages.routes.ts
│   │       │   ├── vouchers.routes.ts
│   │       │   ├── frames.routes.ts
│   │       │   ├── orders.routes.ts
│   │       │   └── print-jobs.routes.ts
│   │       └── tests/
│   │           └── api.test.ts
│   ├── admin-web/                     # Phase 1: Admin Dashboard (React + Vite + Tailwind CSS)
│   │   └── src/
│   │       ├── components/            # TopBar, KanbanBoard, PosOrderModal, ThermalReceiptModal,
│   │       │                          # RoomsManager, PackagesManager, VouchersManager,
│   │       │                          # FramesManager (Canvas Slot Editor), PrintQueueDrawer, SettingsView
│   │       └── lib/                   # api.ts, socket.ts, format.ts
│   ├── customer-web/                  # Phase 2: Mobile-first Customer Web App (Đặt lịch, Queue, Remote, Ghép khung)
│   └── booth-desktop/                 # Phase 3: Electron Kiosk App + Canon EOS R50 Bridge
```

## 2. Thiết kế Database Schema (SQLite WAL — sẵn sàng nâng cấp PostgreSQL)

Hệ thống thiết kế sẵn **12 bảng cốt lõi** phủ toàn bộ 4 giai đoạn để không phải đập đi xây lại khi chuyển sang Phase 2, 3, 4:

| Bảng | Mục đích | Phase chính |
|---|---|---|
| `studios` | Cấu hình Studio (tên, địa chỉ, SĐT, giờ mở cửa, VietQR, hạn lưu album `N` ngày, Google Drive folder gốc, Staff PIN) | Phase 1–4 |
| `users` | Tài khoản Chủ studio (`owner`) & Nhân viên (`staff`) theo Gmail | Phase 1, 4 |
| `rooms` | Quản lý 2 phòng chụp (`Phòng 1`, `Phòng 2`), mã ghép nối thiết bị `XXXX-XXXX`, trạng thái Online/Offline, trạng thái phiên chụp (`idle` / `shooting` / `selecting`), thiết bị Canon R50 | Phase 1–3 |
| `packages` | Gói chụp hỗ trợ 2 chế độ `time` (phút) & `count` (số ảnh), số ảnh chọn, số tờ in, định mức người, phụ thu người thêm, giá in thêm, trạng thái `active`/`hidden` | Phase 1–2 |
| `vouchers` | Mã giảm giá `%` hoặc `fixed` VND, giới hạn lượt dùng, ngày bắt đầu/hết hạn, đơn tối thiểu | Phase 1–2 |
| `voucher_usages` | Lịch sử áp dụng voucher gắn với từng `order_id` và số tiền đã giảm | Phase 1–2 |
| `frames` | Khung in PNG (`4x6`, `2x6`, `a4_sheet`), kích thước pixel, danh sách ô ảnh JSON `slots_json` tự quét từ kênh Alpha & tinh chỉnh thủ công | Phase 1–3 |
| `orders` | Đơn hàng + Hàng chờ: `order_code`, `pin_code` (6 số duy nhất đang hoạt động), `session_token` (cô lập WebSocket), `queue_number`, `queue_priority`, `room_id`, `status` (`waiting` → `shooting` → `waiting_print` → `printed`), thanh toán, tiến độ đồng bộ Drive | Phase 1–4 |
| `photos` | Ảnh chụp từ Canon R50 / Webcam gắn theo `order_id`, đường dẫn file gốc/thumbnail, trạng thái yêu thích, trạng thái đồng bộ Google Drive | Phase 2–4 |
| `print_jobs` | Hàng đợi in trung tâm (Central Printing Queue) gom từ Phòng 1 & Phòng 2, số bản in, file render 300 DPI, trạng thái (`queued` → `rendering` → `printing` → `printed`) | Phase 1–3 |
| `events` | Chế độ Photobooth Sự kiện (Event Mode): tên sự kiện, khung cố định, chữ in lên khung, giới hạn lượt in, thư mục Drive riêng | Phase 4 |
| `camera_logs` | Nhật ký kết nối Canon EOS R50 / Watchdog theo từng phòng để tra cứu & xuất log | Phase 3 |

## 3. Cô lập Realtime WebSockets (Socket.IO Namespaces/Rooms)

- `admin`: Nhận tất cả sự kiện `order:created`, `order:updated`, `room:updated`, `print_job:updated`, `queue:updated`.
- `queue`: Khách hàng theo dõi thời gian chờ & trạng thái 2 phòng (Phase 2).
- `room:<room_id>`: Kiosk phòng nào chỉ nghe lệnh chụp `shutter:trigger` kèm `session_token` khớp đúng phiên đang mở tại phòng đó — tuyệt đối không kích nhầm giữa Phòng 1 và Phòng 2.
- `order:<order_id>`: Album realtime & trạng thái in cho điện thoại khách (Phase 2).
