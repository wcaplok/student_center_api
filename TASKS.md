# TASKS — Backlog và nghiệm thu

Cập nhật: 2026-11-10. Repo: student_center_api. [x] = đã có mã và kiểm chứng trong đợt trước, không có nghĩa đã triển khai production. Trạng thái môi trường/xác minh mới nhất ở PROGRESS.md.

## Baseline đã thực hiện
- [x] BASE-01: API/FE tách repo; auth, hồ sơ, tài khoản và scope sáu vai trò.
- [x] BASE-02: Danh mục, lớp, ghi danh, lịch và kiểm tra xung đột; điểm danh nháp/chốt/sửa có lý do.
- [x] BASE-03: Xin nghỉ buổi, học bù lớp khác, hộp thư trong web.
- [x] BASE-04: Bài tập, ảnh/PDF riêng tư, phiên bản nộp, chấm/công bố; thi trắc nghiệm với giờ máy chủ.
- [x] BASE-05: Sổ học phí thủ công, thu/hoàn/điều chỉnh với scope và chống ghi trùng.
- [x] BASE-06: Adapter PostgreSQL và import SQLite; bảo lưu/thôi học theo ngày hiệu lực.

## Thứ tự tiếp theo
| ID | Trạng thái / chủ trì | Kết quả nghiệm thu cần có |
| --- | --- | --- |
| DB-01 | Chờ cấu hình / API + chủ server | Cung cấp DATABASE_URL qua .env, tạo student_center thật, backup source; kiểm tra target trống, import, đăng nhập và so khớp số liệu. Không công bố đã migrate khi thiếu bằng chứng |
| REL-01 | Chưa làm / API + Admin | Review diff PostgreSQL/lifecycle, chạy checks phù hợp, ghi kết quả; commit/push khi được yêu cầu; smoke trên môi trường triển khai |
| QUIZ-01 | Chưa làm / API + Admin | Ngân hàng câu hỏi: CRUD, môn/chủ đề/độ khó, scope, chọn vào đề; sửa câu gốc không thay đề/lượt đã công bố |
| FEE-01 | Chưa làm / API + Admin | Thống nhất chu kỳ, đơn giá, miễn giảm và bảo lưu; sinh phí có preview, xác nhận, chống tạo trùng và lịch sử điều chỉnh |
| NOTIFY-01 | Chưa làm / API + Admin | Cấu hình người nhận/kênh; retry/dedupe và nhật ký gửi; Zalo/push cần thông tin tích hợp, nội dung/mẫu và điều kiện gửi trước kiểm chứng thật |
| MOBILE-01 | Chưa làm / mobile + API | Chọn stack, tạo client riêng cho teacher/assistant/parent/student; đăng nhập, scope, lịch, điểm danh, bài tập/thi và thông báo; không fork nghiệp vụ server |
| PAY-01 | Chưa làm / API + Admin | Chọn nhà cung cấp; xác minh callback, idempotency, đối soát, hoàn tiền và sandbox end-to-end; không tin ảnh chuyển khoản là đã thanh toán |
| REPORT-01 | Chưa làm / API + Admin | Chốt chỉ số và scope báo cáo chuyên cần/kết quả/công nợ; đối chiếu báo cáo với ledger và lịch sử |
| OPS-01 | Chưa làm / cả hai | HTTPS, config/secrets, backup + restore thực nghiệm, log/giám sát, kiểm thử tải và checklist phát hành |

## Quy trình đóng task
1. Ghi phạm vi, quyền và điều kiện nghiệm thu trước khi sửa.
2. API giữ dữ liệu/quyền/giao dịch; Admin gọi hợp đồng và xử lý trạng thái thực tế.
3. Kiểm chứng trường hợp thường, sai quyền, lỗi mạng/cạnh tranh có liên quan.
4. Ghi file thay đổi, lệnh/kết quả, hạn chế và bước tiếp theo vào PROGRESS; chỉ tick khi có bằng chứng. Nếu bị chặn, ghi điều kiện cần thay vì tick hoàn thành.
