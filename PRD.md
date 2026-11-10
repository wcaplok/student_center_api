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
Ngân hàng câu hỏi dùng chung; sinh học phí tự động; thanh toán/đối soát trực tuyến; Zalo/push; app mobile; báo cáo vận hành mở rộng; kiểm chứng triển khai production. Không cam kết các mục này đã có qua màn hình/demo.

## Nguồn và kiểm soát thay đổi
Đặc tả chi tiết: docs/center-system-spec.vi.md trong repo student_center_admin. Các đoạn mô tả phiên bản cũ không dùng làm bằng chứng đã triển khai. Mọi thay đổi phạm vi phải cập nhật PRD, TASKS, PROGRESS và hợp đồng API liên quan ở cả hai repo. Không ghi mật khẩu hoặc dữ liệu thật vào tài liệu.
