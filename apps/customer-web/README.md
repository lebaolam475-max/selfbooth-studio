# Customer Mobile Web App (Phase 2)

Phân hệ này sẽ được triển khai ở **Phase 2**, kết nối trực tiếp với `@selfbooth/backend` và `@selfbooth/shared`:
- Chọn phòng & xem hàng chờ Realtime (Phòng 1 / Phòng 2)
- Chọn gói chụp, áp Voucher, thanh toán VietQR tự động
- Màn hình theo dõi lượt chờ & nhận mã PIN 6 số
- Remote bấm chụp qua WebSocket cô lập theo `room_id` + `session_token`
- Album ảnh tức thì, ghép ảnh vào khung PNG và gửi lệnh về Hàng đợi in trung tâm
