# PROGRESS — Trạng thái dự án

Cập nhật tài liệu: 2026-11-10. Repo: student_center_api. Đây là snapshot kiểm soát, không phải xác nhận hệ thống đã sẵn sàng production.

## Đã triển khai trong mã
Tách API/Admin; tài khoản/hồ sơ/quyền; danh mục/lớp/lịch/ghi danh; điểm danh; nghỉ buổi/học bù; hộp thư web; bài tập và trắc nghiệm; sổ học phí thủ công. PostgreSQL adapter, bảo lưu/thôi học và tài liệu đã viết; nằm trong đợt commit/push được người dùng yêu cầu ngày 2026-11-10.

## Bằng chứng đã ghi nhận từ đợt trước
- API SQLite: 32 test pass, 4 test riêng PostgreSQL skip.
- PostgreSQL: 36 test pass trên PostgreSQL 18 tạm, schema/database test tách biệt. Cluster kiểm thử đã dừng và dọn. Không phải server ngoài của người dùng.
- Admin: typecheck và production build pass; git diff --check pass ở hai repo.
Các kết quả trên là kiểm chứng đợt code trước, không phải test vừa chạy lại trong lần chỉ viết tài liệu này. Không dùng chúng để khẳng định môi trường triển khai thật đã ổn.

## Git và phát hành
Commit đã push gần nhất được ghi nhận: API d7258c6; Admin 16cdabd. Đây là mốc trước đợt phát hành mã PostgreSQL/lifecycle và tài liệu ngày 2026-11-10; dùng git log và origin/main để xác nhận commit mới nhất sau push. Kiểm tra git status/log/remote trước phát hành vì mốc này sẽ cũ sau commit tiếp theo. Không đưa file .env hoặc database vào commit.

## Đang chờ / giới hạn
- Chưa có host/credentials server PostgreSQL ngoài; tên dự kiến student_center. Không xác nhận database thật đã tạo hay dữ liệu thật đã migrate. Có DATABASE_URL mới chọn PostgreSQL; kiểm tra cấu hình tại máy chạy để biết engine thực tế.
- PostgreSQL hiện là một snapshot JSONB có khóa toàn bộ, chưa schema quan hệ chuẩn hóa. Tệp bài làm trong snapshot, chưa object storage.
- Thu/hoàn và phí hiện ghi nhận thủ công; phương án phí khi bảo lưu không tự tạo bút toán.
- Chưa có ngân hàng câu hỏi dùng chung, sinh phí tự động, thanh toán/đối soát trực tuyến, Zalo/push hay app mobile.
- Chưa có bằng chứng kiểm thử tải, restore production, nghiệm thu toàn bộ vai trò trên server thật. Không ghi nhận lỗi runtime mới trong đợt tài liệu; điều đó không có nghĩa không còn lỗi.

## Thay đổi trong đợt tài liệu
Tạo PRD, ARCHITECTURE, DESIGN, RULES, TASKS, PROGRESS ở cả hai repo. Đối chiếu README, package scripts, cấu hình theme và source hiện có; sửa mô tả storage lỗi thời trong đặc tả. Kiểm tra đầy đủ file, placeholder, diff và liên kết tương đối. Không sửa nghiệp vụ, không tạo database và không gửi thông báo. Sau đó người dùng yêu cầu commit/push cả hai repo lên GitHub.

## Bước tiếp theo
DB-01 khi đã có cấu hình server an toàn; nếu chưa có, có thể triển khai QUIZ-01 độc lập. Theo TASKS để đóng từng tiêu chí. Sau mỗi đợt phải thay thông tin kiểm chứng, trạng thái Git, lỗi và việc tiếp theo bằng kết quả thật.

## Kiểm chứng trước push — 2026-11-10
API npm test: 32 pass, 4 PostgreSQL-only skip; không chạy lại PostgreSQL ngoài trong đợt push. Admin typecheck/build được kiểm tra trong đợt push. Remote main của cả hai repo khớp HEAD trước khi commit; không cần force-push. Không stage .env, dữ liệu hoặc node_modules. Chi tiết commit phát hành xem git log.
