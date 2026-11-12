# PRD — Student Center

Cập nhật: 2026-11-10. Đây là yêu cầu sản phẩm; trạng thái triển khai nằm trong PROGRESS.md.

## Mục tiêu
Quản lý trung tâm giảng dạy đa môn, đa cơ sở. Một học sinh có nhiều ghi danh và nhiều người giám hộ. API độc lập phục vụ Admin Web và app mobile tương lai cho giáo viên, trợ giảng, phụ huynh, học sinh.

## Người dùng và quyền
| Vai trò | Phạm vi và trách nhiệm |
| --- | --- |
| Admin | Toàn hệ thống, danh mục, tài khoản, phân quyền và vận hành |
| Manager | Cơ sở được giao; lớp, phòng, ghi danh, duyệt yêu cầu, học phí |
| Teacher | Lớp được giao; điểm danh, giao bài, kiểm tra, chấm và công bố. Giữ chính sách truy cập hồ sơ học sinh hiện hữu |
| Assistant | Lớp được giao; điểm danh, theo dõi bài; chấm khi được cấp canGrade |
| Parent | Con đã xác nhận liên kết; tra cứu, xin nghỉ, bảo lưu/thôi học, chọn học bù |
| Student | Hồ sơ và lịch sử của mình; bài tập, trắc nghiệm, học bù, học phí |
Backend quyết định quyền thao tác và phạm vi bản ghi. Không xem ẩn nút là biện pháp bảo vệ dữ liệu.

## Luồng nghiệp vụ và tiêu chí nghiệm thu
1. Quản lý hồ sơ, tài khoản, cơ sở, phòng, môn, khóa, lớp, ghi danh, buổi học. Kiểm tra sức chứa và trùng lịch; giữ dữ liệu đã phát sinh lịch sử.
2. Giáo viên/trợ giảng mở buổi, ghi nội dung và đủ danh sách, chốt điểm danh. Gia đình chỉ xem kết quả của mình sau chốt. Sửa sau chốt cần quyền, lý do và nhật ký.
3. Phụ huynh xin nghỉ buổi; người có quyền duyệt/từ chối. Duyệt phép chưa có nghĩa học sinh thực tế vắng.
4. Học bù liên kết buổi vắng có phép đã chốt với buổi có sẵn của lớp khác; kiểm tra nội dung, chỗ và lịch. Chỉ hoàn tất khi buổi nhận chốt có mặt/đi muộn. Không học bù 1:1 hoặc xác nhận bằng xem video. MVP hiện giới hạn cùng cơ sở, khóa và tên chủ đề chính xác không phân biệt hoa thường; tương đương nội dung/cross-branch là mở rộng.
5. Bảo lưu/thôi học theo từng ghi danh và ngày hiệu lực; duyệt theo cơ sở, có phương án phí và quay lại. Bảo lưu giữ chỗ và phục hồi quyền đúng ngày; thôi học giải phóng chỗ. Giữ lịch sử; tiền điều chỉnh qua sổ phí riêng.
6. Bài tập: nháp → công bố → học sinh lưu nháp/nộp nội dung, ảnh/PDF → chấm nháp/công bố. Giữ phiên bản, phân biệt muộn/nộp lại; tệp riêng tư.
7. Chỉ kiểm tra trắc nghiệm một/nhiều đáp án. Máy chủ quản lý lượt, thời gian, đề cố định, đáp án đã lưu, tự kết thúc và chính sách công bố. Không lộ đáp án đúng trước thời điểm cho phép.
8. Học phí: khoản phải thu, điều chỉnh, thu một phần, hoàn tiền, công nợ. Gửi lại một giao dịch không tạo thu trùng. MVP ghi nhận thu/hoàn do người có quyền xác nhận, chưa tự chuyển tiền.
9. Hộp thư web lưu bền, đúng người nhận và trạng thái đọc. Mục tiêu tiếp theo: push app và Zalo sau khi có cấu hình, tài khoản và điều kiện gửi phù hợp.

## Phạm vi chưa hoàn thành
Lịch sinh phí tự chạy nền; thanh toán/đối soát trực tuyến; Zalo/push; app mobile; báo cáo vận hành mở rộng; kiểm chứng triển khai production. Không cam kết các mục này đã có qua màn hình/demo.

## Nguồn và kiểm soát thay đổi
Đặc tả chi tiết: docs/center-system-spec.vi.md trong repo student_center_admin. Các đoạn mô tả phiên bản cũ không dùng làm bằng chứng đã triển khai. Mọi thay đổi phạm vi phải cập nhật PRD, TASKS, PROGRESS và hợp đồng API liên quan ở cả hai repo. Không ghi mật khẩu hoặc dữ liệu thật vào tài liệu.

## Quyết định QUIZ-01 — 2026-11-10
Ngân hàng câu hỏi dùng chung theo môn: Admin quản lý tất cả; giáo viên có lớp active được phân công ở môn đó được đọc/dùng, và sửa/archive câu do mình tạo. Các vai trò khác không có quyền xem ngân hàng kể cả trợ giảng được chấm. Gồm môn, cấp độ dạng văn bản, chủ đề, độ khó, câu/đáp án và điểm. Xóa nghiệp vụ là archive có lý do, không xóa lịch sử. Câu được sao chép khi lưu đề; sửa bản sao chỉ ảnh hưởng đề nháp đó. Chưa hỗ trợ ảnh/công thức rich text, import hàng loạt hay tự sinh đề ngẫu nhiên từ ngân hàng.

## FEE-01 — Chính sách MVP đã triển khai 2026-11-10
Biểu phí theo lớp có tên, cách tính, đơn giá VND và revision; Admin/manager đúng cơ sở được quản lý. Chọn kỳ từ ngày đến ngày (bao gồm hai đầu), hạn nộp; mặc định web gợi ý tháng hiện tại để người dùng kiểm tra lại. Mỗi kỳ tối đa 366 ngày.
- Fixed period: tính một mức cho học sinh tham gia vào cuối ngày đầu kỳ theo Asia/Bangkok. Không tự prorate; vào học giữa kỳ hoặc thay đổi sau mốc này xử lý bằng khoản thu/bút toán riêng.
- Per session: đơn giá nhân số buổi active được xếp lịch trong kỳ mà ghi danh cho phép tham gia đúng giờ bắt đầu. Không tính lúc bảo lưu/sau thôi học; ngày quay lại được tham gia. Vắng buổi thông thường chưa tự giảm phí. Không thu thêm học sinh học bù ở lớp nhận. Ghi danh archive không được tự tái dựng để truy thu lịch sử.
- Có miễn giảm theo học sinh, tối đa số phí gốc, phải có lý do. Miễn toàn bộ tạo ghi nhận waiver trong lần sinh phí, không tạo khoản nợ 0; gia đình được thông báo.
- Preview chỉ đọc; chỉnh giảm phí phải tính lại. Confirm yêu cầu đã rà soát và fingerprint còn khớp. Đổi dữ liệu nguồn có ảnh hưởng kết quả phải xem lại; gửi lại requestId trả về cùng lần sinh.
- Một học sinh/lớp đã sinh hoặc miễn trong kỳ giao nhau sẽ không sinh lại dù đổi biểu phí/cách tính hoặc void khoản phí. Điều chỉnh theo sổ phí riêng.
- Khoản thủ công chưa có metadata kỳ nên không thể tự suy ra trùng; UI chỉ cảnh báo các khoản thủ công có hạn trong kỳ. Người xác nhận phải kiểm tra sổ phí cả khi không có cảnh báo.
Sinh phí hiện do người có quyền chủ động Preview → Confirm, chưa có cron tự chạy, thanh toán online hoặc tự quyết định hoàn tiền khi lịch/ghi danh thay đổi.

## NOTIFY-01 — Cấu hình và lịch sử thông báo — 2026-11-12
Có 8 nhóm sự kiện: attendance, leave, makeup, enrollment, homework, quiz, finance, general. Admin cấu hình mặc định trung tâm; Admin/manager cấu hình cơ sở trong scope. Cơ sở chưa có override kế thừa trung tâm; lưu cấu hình tạo override đầy đủ, các thay đổi mặc định sau đó không ghi đè override. Tài khoản chỉ sửa tuỳ chọn của chính mình, theo từng nhóm/kênh. Lưu cấu hình dùng revision, có lý do và audit; cấu hình không tự gửi lại toàn bộ lịch sử.
Sự kiện có khóa nguồn ổn định để chống trùng. Mỗi người nhận/kênh có kết quả delivered (đã lưu hộp thư trong ứng dụng), suppressed (bị tắt theo policy/preference) hoặc blocked (mất quyền/tài khoản không hoạt động/kênh chưa kết nối). Delivered không đồng nghĩa đã đọc. Chỉ Admin/manager đúng scope được re-check các bản chưa delivered; có lý do, revision, requestId và tối đa 10 lần thử tính cả lần đầu. Gửi lại cùng requestId không tạo lần gửi mới.
Zalo/push hiện chỉ là cấu hình định tuyến mong muốn. Chưa có adapter, liên kết tài khoản hoặc xác nhận kết quả từ nhà cung cấp; khi bật chúng vẫn blocked và không có HTTP gửi ngoài. Chưa có worker retry/backoff tự động. Inbox/log mới kiểm tra lại liên kết con/phân công hiện tại khi đọc hoặc thử lại. Inbox cũ không có metadata nguồn giữ quyền theo recipientId, không tự đoán nguồn để migrate.

## REPORT-01 — 2026-11-12
Reports có bộ lọc cơ sở/lớp/học sinh và ngày bắt đầu/kết thúc bao gồm hai đầu theo Asia/Bangkok. Admin toàn bộ; manager theo cơ sở; teacher/assistant theo lớp được giao; parent/student chỉ dữ liệu của mình/con liên kết. Teacher/assistant không có báo cáo tài chính.
Chuyên cần chỉ dùng attendance finalized, lọc ngày buổi học. Tỷ lệ = present + late / mọi entry đã chốt, kể cả excused và roster học bù; không tự ghi đè buổi vắng gốc. Học tập liệt kê phiên bản nộp homework mới nhất và các lượt quiz hoàn tất, lọc thời điểm nộp; mọi vai trò chỉ thấy grade đã công bố và quiz score đã release. Không có đáp án, draft hoặc lịch sử chấm kín trong payload.
Công nợ chọn khoản phí theo dueDate, dùng số dư ledger hiện tại sau adjustments/payment/refund, bỏ void khỏi tổng. Đây không phải báo cáo dòng tiền theo ngày giao dịch. MVP chưa thống kê bài chưa nộp, xuất CSV/XLSX, so sánh kỳ hoặc lấy điểm cao nhất quiz thành bảng tổng kết. Không sửa dữ liệu gốc khi xem báo cáo.
