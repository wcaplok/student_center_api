# PROGRESS — Trạng thái dự án

Cập nhật tài liệu: 2026-11-10. Repo: student_center_api. Đây là snapshot kiểm soát, không phải xác nhận hệ thống đã sẵn sàng production.

## Đã triển khai trong mã
Tách API/Admin; tài khoản/hồ sơ/quyền; danh mục/lớp/lịch/ghi danh; điểm danh; nghỉ buổi/học bù; hộp thư web; bài tập và trắc nghiệm; sổ học phí và sinh khoản phải thu hàng loạt theo biểu phí. PostgreSQL adapter, bảo lưu/thôi học và tài liệu đã viết; nằm trong đợt commit/push được người dùng yêu cầu ngày 2026-11-10.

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
- Thu/hoàn do người có quyền xác nhận; khoản phải thu có thể tạo tay hoặc sinh hàng loạt sau preview; phương án phí khi bảo lưu không tự tạo bút toán.
- Chưa có lịch sinh phí tự chạy nền, thanh toán/đối soát trực tuyến, Zalo/push hay app mobile.
- Chưa có bằng chứng kiểm thử tải, restore production, nghiệm thu toàn bộ vai trò trên server thật. Không ghi nhận lỗi runtime mới trong đợt tài liệu; điều đó không có nghĩa không còn lỗi.

## Thay đổi trong đợt tài liệu
Tạo PRD, ARCHITECTURE, DESIGN, RULES, TASKS, PROGRESS ở cả hai repo. Đối chiếu README, package scripts, cấu hình theme và source hiện có; sửa mô tả storage lỗi thời trong đặc tả. Kiểm tra đầy đủ file, placeholder, diff và liên kết tương đối. Không sửa nghiệp vụ, không tạo database và không gửi thông báo. Sau đó người dùng yêu cầu commit/push cả hai repo lên GitHub.

## Bước tiếp theo
DB-01 khi đã có cấu hình server an toàn; nếu chưa có, có thể triển khai QUIZ-01 độc lập. Theo TASKS để đóng từng tiêu chí. Sau mỗi đợt phải thay thông tin kiểm chứng, trạng thái Git, lỗi và việc tiếp theo bằng kết quả thật.

## Kiểm chứng trước push — 2026-11-10
API npm test: 32 pass, 4 PostgreSQL-only skip; không chạy lại PostgreSQL ngoài trong đợt push. Admin typecheck/build được kiểm tra trong đợt push. Remote main của cả hai repo khớp HEAD trước khi commit; không cần force-push. Không stage .env, dữ liệu hoặc node_modules. Chi tiết commit phát hành xem git log.

## QUIZ-01 — 2026-11-10
Đã bổ sung ngân hàng dùng chung, scope môn theo phân công, quyền tác giả, validation một/nhiều đáp án, revision/history/archive có lý do. Tích hợp vào Assignments & quizzes → Question bank và Create/Edit quiz → Choose from question bank; không thêm demo route. Đề và lượt thi giữ snapshot độc lập.
Kiểm chứng API npm test: 36 pass, 4 PostgreSQL-only skip (40 tổng); gồm HTTP auth/filter, dùng câu vào đề, archive và persistence sau restart. Không chạy lại PostgreSQL trong đợt này; chưa có server ngoài. UI QA bằng SQLite và API/web riêng: tạo, sửa, archive, xem archived, chọn vào đề và lưu tăng số câu thành công. Thời gian đề QA chuẩn bị qua API vì trình điều khiển browser không nhập được datetime-local; không kết luận đã kiểm chứng UI nhập ngày từ đầu. Dữ liệu test riêng được dọn sau QA. Typecheck/build được ghi kết quả cuối đợt bên dưới. Chưa commit/push thay đổi QUIZ-01.
Bước tiếp: FEE-01 thống nhất chính sách và sinh phí tự động có preview/xác nhận/chống trùng; DB-01 vẫn chờ cấu hình server.

Kết quả cuối QUIZ-01: Admin npm run typecheck đạt; npm run build đạt (21.23 giây), chỉ còn cảnh báo bundle >500 kB đã ghi ở BUILD-02. git diff --check đạt cả hai repo. API/web QA đã dừng; file question-bank-ui.sqlite và sidecar được dọn đúng đường dẫn. Không thay database thật hoặc cấu hình server ngoài.

## FEE-01 — 2026-11-10
Đã có src/modules/finance/billing.mjs và giao diện Tuition & payments → Billing plans & generation. Biểu phí fixed/per-session; preview theo quyền/lifecycle, miễn giảm có lý do; confirm với kiểm tra dữ liệu nguồn, requestId ổn định, chống kỳ chồng nhau; giữ audit tính toán và nguồn khoản thu. Thu/hoàn vẫn là xác nhận sổ phí, không phải chuyển tiền. Chi tiết quy tắc và giới hạn ở PRD.
Kiểm chứng bản cuối: npm test 43 pass +4 PostgreSQL-only skip; PostgreSQL 18 tạm riêng chạy đầy đủ 47 test, ghi kết quả cuối bên dưới. Có HTTP confirm đồng thời/retry sau restart, quyền gia đình, stale preview, rollback, overlap/void/waiver, ngày quay lại và thôi học. UI QA tạo biểu phí per-session, preview 2 học sinh ×2 buổi ×100.000đ; giảm 50.000đ cho một em, miễn 200.000đ cho em còn lại; tính lại và confirm tạo 1 khoản thu 150.000đ +1 waiver; sổ công nợ hiện đúng 150.000đ. Đã dùng ngày mặc định tháng hiện tại; không kết luận đã kiểm tra thao tác nhập mọi trường ngày qua browser.
Chưa kết nối PostgreSQL server ngoài, chưa có scheduler/online payment/đối soát. QUIZ-01, FEE-01 và bản sửa build hiện chưa commit/push. Không thay .env hoặc dữ liệu thật. Bước tiếp: NOTIFY-01 cấu hình thông báo và lịch sử gửi; các kênh Zalo/push thật cần thông tin tích hợp của trung tâm. DB-01 vẫn chờ cấu hình server.

Kết quả cuối FEE-01: PostgreSQL đủ 47/47 pass, không skip; SQLite 43 pass +4 PG-only skip. Admin typecheck đạt và production build đạt (21.66 giây), chỉ còn cảnh báo chunk >500 kB đã có trong BUILD-02. API/web QA đã dừng, database SQLite và cluster PostgreSQL tạm được dọn theo đúng đường dẫn. git diff --check được kiểm tra ở cả hai repo; chưa commit/push.

## STRUCTURE-01 — 2026-11-12
Đã tổ chức API theo src/modules, infrastructure/database, shared, config và scripts. Auth/tài khoản/học sinh có handler riêng; app còn 131 dòng cho HTTP/giao dịch và expiry timer. Giữ các nghiệp vụ đang có trong working tree, endpoint/payload/quyền, .env và dữ liệu thật.
Kiểm chứng mới nhất: npm test 44 pass +4 PostgreSQL-only skip (48 tổng). npm run test:postgres trên PostgreSQL 18 QA đủ 48 pass, 0 skip. db:create tạo database QA và db:import đọc SQLite QA thành công qua scripts mới. Test entrypoint chạy src/server.mjs từ cwd khác repo, health 200 và DATA_FILE đúng vị trí. Syntax/local imports 43 file đạt. Suite bao gồm auth/scope, hồ sơ/avatar, học tập, học bù, học phí và rollback. Không chạy lại FE build vì chỉ sửa backend và tài liệu.
Chưa commit/push; chưa kết nối PostgreSQL server ngoài hoặc migrate dữ liệu thật. Các kết quả ở mục lịch sử giữ để đối chiếu, mục này là kết quả mới nhất. Bước nghiệp vụ tiếp theo vẫn là NOTIFY-01; đợt này chỉ tổ chức mã, chưa triển khai Zalo/push.

Kết thúc STRUCTURE-01: git diff --check đạt cả hai repo. PostgreSQL QA đã dừng; cluster pg-layout-1112 và source layout-import.sqlite giả đã dọn theo đúng đường dẫn. Không thay dữ liệu runtime hoặc .env của người dùng. API root chỉ còn cấu hình/tài liệu và các thư mục chức năng; không còn file .mjs tại root.

## Đợt cập nhật GitHub — 2026-11-12
Người dùng yêu cầu push các thay đổi đang chờ: QUIZ-01, FEE-01, BUILD-01 và STRUCTURE-01. Remote main khớp HEAD trước commit. Kiểm chứng gần nhất: API SQLite 44 pass +4 PG-only skip; PostgreSQL tạm 48/48 pass; CLI tạo/import và test entrypoint đạt. Admin typecheck/build đã đạt ở đợt tính năng, không có thay đổi sản phẩm FE sau đó. Kiểm tra file loại trừ và diff trước stage; không đưa .env, database, node_modules hay dữ liệu QA vào Git. Commit mới nhất và trạng thái đồng bộ thực tế xem git log/origin/main; các ghi chú chưa push ở mục cũ là lịch sử trước đợt này.
