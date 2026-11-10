# RULES — Quy tắc phát triển

Cập nhật: 2026-11-10. Đọc cùng AGENTS.md của repo nếu có; file này không thay thế AGENTS.md hoặc chỉ dẫn trực tiếp của người dùng.

## Bắt buộc
1. Giữ API và FE trong hai repo, hai runtime riêng. Mọi client dùng hợp đồng API chung; không sao chép nghiệp vụ/phân quyền vào client làm nguồn quyết định.
2. Giữ chính sách Admin / Teacher / Student hiện hữu; bổ sung scope manager/assistant/parent ở backend. Kiểm tra cả ID bản ghi, liên kết con, cơ sở/lớp và quyền tải tệp. Không tin role hoặc ownerId do client tự gửi.
3. Trước khi bỏ/ẩn/thay tính năng template: đọc mã và consumers, đối chiếu docs/reuse-audit.md trong Admin. Ưu tiên tái sử dụng vào luồng thật; ghi lý do và yêu cầu còn lại nếu hoãn.
4. Giữ thiết kế và tiếng Anh hiện hữu. Avatar chỉ thay đổi sau Save; bản nháp bài/điểm không tự công bố.
5. Không xóa lịch sử điểm danh, bài nộp, kết quả hoặc thu/hoàn để sửa trạng thái. Dùng quy trình nghiệp vụ, lý do và audit tương ứng.
6. Kiểm tra version cho cập nhật cạnh tranh; giữ tính idempotent của nộp bài, nộp kiểm tra, thanh toán/hoàn tiền. Thành công HTTP chỉ được trả sau commit; không bắt lỗi PostgreSQL rồi âm thầm chuyển SQLite.
7. Không ghi secrets, .env, URL chứa mật khẩu, database thật, token hoặc bài làm thật vào Git/log/tài liệu. .env.example chỉ dùng placeholder. Không chạy import đè dữ liệu hay test với database production.
8. Không force-push, đổi lịch sử, triển khai hoặc gửi tin cho người khác ngoài phạm vi đã được người dùng cho phép. Không ghi một tính năng là hoàn thành chỉ vì có menu hoặc bản mock.

## Kiểm chứng theo thay đổi
- API: npm test; khi thay storage/giao dịch chạy npm run test:postgres với database test riêng. Kiểm tra phủ định vượt quyền và xung đột/idempotency có liên quan.
- FE: npm run typecheck và npm run build; thay tương tác cần kiểm tra luồng thực tế phù hợp. Script npm test của FE hiện chạy Vite test mode, không phải bộ unit test.
- Chỉ sửa docs: kiểm tra đường dẫn, thông tin và git diff --check; không cần chạy lại toàn bộ test nghiệp vụ.

## Cập nhật hồ sơ công việc
Trước việc mới: đọc PRD → ARCHITECTURE → RULES → TASKS → PROGRESS, cùng DESIGN nếu đổi UI. Sau việc: cập nhật checkbox bằng chứng, ngày kiểm tra, giới hạn, lỗi và bước tiếp theo. Giữ phân biệt đã code / đã kiểm thử / đã triển khai. Đồng bộ mô tả chung giữa hai repo trong cùng đợt thay đổi; không sửa trạng thái kiểm thử nếu chưa chạy.
