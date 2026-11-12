# DESIGN — Giao diện và tương tác

Cập nhật: 2026-11-10. Chủ sở hữu triển khai: student_center_admin. API cung cấp dữ liệu/quyền/trạng thái, không định nghĩa CSS.

## Nguyên tắc
Giữ giao diện tiếng Anh và thiết kế template hiện hữu trừ khi người dùng yêu cầu đổi. Tái sử dụng thành phần vào nghiệp vụ thật; tham khảo docs/reuse-audit.md trước khi thay/hủy tính năng template.

## Nguồn thiết kế thực tế
- React 18, Ant Design 5; cấu hình tại src/config/GlobalConfig.ts, src/store/ConfigStore.ts và styles hiện có trong repo Admin.
- Màu chính mặc định #1677ff, bo góc token mặc định 6px. Giữ font và theme đang có; không tự đưa font/design system khác.
- Layout và menu tại src/layout; màn nghiệp vụ tại src/academic. MIX layout đặt nhóm chính bên trái và mục con trên thanh ngang. Giữ responsive drawer và tùy chọn theme.

## Thành phần và trạng thái
- Dùng Table, Form, Modal/Drawer, Tabs, Tag, Alert và các thành phần dùng chung. Danh sách có loading, empty, lỗi/thử lại; không dùng số liệu mock làm kết quả vận hành.
- Nút theo quyền để hỗ trợ người dùng; backend vẫn phải từ chối thao tác trái quyền.
- Hiển thị lỗi validation tại trường phù hợp; xung đột version yêu cầu tải dữ liệu mới. Không báo thành công khi chưa được API xác nhận.
- Phân biệt nháp/công bố/chốt; hành động làm thay đổi lịch sử hoặc tiền cần lý do theo nghiệp vụ. Nhãn trạng thái có chữ, không chỉ dùng màu.
- Avatar: chọn/cắt/zoom/xoay chỉ là nháp cho tới Save. Bài tập: xem trước, sắp xếp ảnh và lưu nháp; chỉ Submit mới tạo lần nộp chính thức.
- Kiểm tra: thời gian dựa máy chủ, trạng thái lưu đáp án rõ ràng, cho tiếp tục lượt còn hạn; không làm lộ kết quả chưa công bố.
- Học phí hiển thị VND, số phải thu/đã thu/ròng/còn thiếu và lịch sử; không gắn nút ghi nhận với lời hứa đã chuyển tiền.

## Checklist UI trước nghiệm thu
Kiểm tra màn nhỏ, bàn phím, nhãn trường, bảng trống, mạng lỗi, submit lặp, phiên hết hạn, tài khoản khác quyền và link trực tiếp. Thay đổi ảnh phải kiểm tra hủy/đóng mà chưa Save. Mobile app chưa có bộ giao diện được triển khai.

## FEE-01
Finance giữ sổ phí gốc, thêm modal Billing plans & generation với các tab biểu phí, sinh khoản phải thu và lịch sử. Preview hiển thị chính sách, đơn giá, eligibility/số buổi, miễn giảm, lý do và tổng. Sửa miễn giảm làm vô hiệu Confirm cho tới Recalculate preview và rà soát lại. Hiển thị tách charge/waiver, lỗi stale preview cần xem lại; không báo đã thanh toán khi chỉ tạo khoản phải thu.

## Trung tâm thông báo — 2026-11-12
Giữ tab Notifications hiện có trong Leave & makeup; tái sử dụng Ant Design Table/Tabs/Checkbox/Modal. Inbox giữ message và mark read, thêm loại/chưa đọc/mark all; badge luôn phản ánh dữ liệu đã tải. Preferences và policy hiển thị cảnh báo rõ Zalo/push chưa kết nối. Policy có reason bắt buộc và history. Log có trạng thái bằng chữ, lý do, scope và bộ lọc; Re-check thông báo kết quả thực tế, không dùng toast thành công cho blocked/suppressed. Delivered nghĩa là lưu inbox, không phải đọc hoặc đã gửi Zalo. Giữ theme và tiếng Anh hiện hữu.

## Reports
Tái sử dụng bảng và Statistic cùng theme hiện hữu; form Apply/Clear và giải thích chỉ số ngay trên dữ liệu. Tài chính chỉ hiện tab khi API cho phép, backend vẫn chặn vai trò không phù hợp. Điểm chưa công bố có nhãn Awaiting publication; chỉ số không có mẫu số hiển thị dấu gạch. Empty/loading/error thể hiện rõ, không giữ bảng cũ khi truy vấn mới lỗi.
