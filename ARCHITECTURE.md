# ARCHITECTURE — Student Center

Cập nhật: 2026-11-10. Repo hiện tại: student_center_api.

## Ranh giới hệ thống
- student_center_api: Node.js >=22.13 ESM, native HTTP, pg 8.23.1; xử lý xác thực, quyền, nghiệp vụ và lưu trữ.
- student_center_admin: React 18 + TypeScript + Ant Design 5 + Vite 5; runtime/build độc lập. App mobile tương lai là client API riêng, chưa có repo được triển khai trong phạm vi kiểm tra này.
- Web → services HTTP → API auth/policy → module nghiệp vụ → transaction storage → commit → response {code,data,message} → cập nhật màn hình. Token Bearer dùng cho endpoint bảo vệ; không đưa token vào URL tải file.

## Bản đồ API
| File | Trách nhiệm |
| --- | --- |
| server.mjs, app.mjs | Khởi động, cấu hình, HTTP/router, auth, điều phối giao dịch |
| policy.mjs | Quyền và scope dữ liệu |
| center.mjs, attendance.mjs | Danh mục/lịch/ghi danh, điểm danh |
| learning-workflow.mjs | Xin nghỉ buổi, học bù, hộp thư |
| enrollment-policy.mjs, enrollment-requests.mjs | Ngày hiệu lực, bảo lưu/thôi học và phê duyệt |
| homework.mjs, quizzes.mjs, study-common.mjs | Bài tập, tệp riêng tư, lượt thi, chấm và công bố |
| finance.mjs | Khoản phải thu, thu/hoàn và điều chỉnh |
| database.mjs, postgres-database.mjs | Adapter SQLite và PostgreSQL |
| import-snapshot.mjs, create-postgres-database.mjs | Import có kiểm soát và tạo database |
| tests/ | API/nghiệp vụ và kiểm thử storage |
Đường dẫn API: /api/auth/*, /api/students, /api/users và /api/v1/* theo README API.

## Bản đồ FE
src/academic chứa màn nghiệp vụ; components con cho điểm danh, yêu cầu ghi danh, nộp bài và thi. src/services chứa HTTP contracts; src/router/index.tsx là route table; src/layout là điều hướng; src/store và src/config quản lý cấu hình/theme. Giữ source demo để tham khảo, không tự mở demo thành tính năng vận hành.

## Lưu trữ hiện tại và giới hạn
Có DATABASE_URL → PostgreSQL; không có → SQLite tương thích DATA_FILE. Không khẳng định server PostgreSQL ngoài đã kết nối: chưa có thông tin server/credentials được xác nhận.

PostgreSQL hiện lưu toàn bộ mô hình trong một app_state JSONB cùng revision, chưa chuẩn hóa bảng quan hệ. Mỗi request dùng cùng pooled client cho BEGIN, SELECT FOR UPDATE, UPDATE, COMMIT; khóa snapshot tuần tự hóa request và tránh lost update giữa instance. Thành công HTTP chờ commit. Đây là giới hạn throughput cần đo trước khi mở rộng.

SQLite chỉ một process API phục vụ file. Dữ liệu và phiên lưu bền theo adapter; không còn mô tả JSON thuần/in-memory của bản đầu. Tệp bài nộp hiện nằm trong snapshot và tải qua API có quyền; object storage/private signed URL là hướng mở rộng, chưa triển khai.

## Chạy và kiểm chứng
API: npm ci; cấu hình .env từ .env.example; npm run dev (hoặc yarn dev). Web: npm ci; npm run dev độc lập. Proxy mặc định /api → 127.0.0.1:3000; API_PROXY_TARGET đổi đích dev, VITE_API_URL cho origin API tuyệt đối và phải khớp CORS. Production web xuất dist và dùng hash routing.

Database đề xuất: student_center. db:create cần quyền trên server; db:import chỉ dùng target trống và giữ source. Backup và thử restore trước migration thật. Không ghi URL thật vào tài liệu.

## Quyết định còn mở
Chuẩn hóa PostgreSQL và di chuyển tệp ra storage; giới hạn tải/backup/restore theo dữ liệu thật; nhà cung cấp thanh toán; Zalo/push; công nghệ mobile. Chưa chọn thì ghi rõ chưa quyết định, không tự coi kiến trúc đề xuất đã hoạt động.
