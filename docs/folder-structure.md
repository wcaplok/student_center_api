# Cấu trúc thư mục API

Cập nhật: 2026-11-12. Đọc cùng ARCHITECTURE.md và RULES.md.

```text
student_center_api/
├── src/
│   ├── server.mjs                 # Entry point, lifecycle process
│   ├── app.mjs                    # HTTP composition và transaction
│   ├── config/paths.mjs           # projectRoot
│   ├── infrastructure/database/
│   │   ├── sqlite.mjs
│   │   ├── postgres.mjs
│   │   ├── initial-state.mjs
│   │   └── snapshot.mjs
│   ├── modules/
│   │   ├── auth/                  # auth.mjs, password.mjs
│   │   ├── access/                # policy.mjs
│   │   ├── accounts/              # accounts.mjs, avatar.mjs
│   │   ├── students/              # students.mjs, validation.mjs
│   │   ├── center/                # center.mjs
│   │   ├── attendance/            # attendance.mjs
│   │   ├── enrollments/           # policy.mjs, requests.mjs
│   │   ├── learning/              # workflow.mjs
│   │   ├── study/                 # policy, homework, quizzes, question-bank
│   │   ├── finance/               # ledger.mjs, billing.mjs
│   │   └── notifications/         # notifications.mjs, service.mjs
│   └── shared/                    # http, input, validation, state
├── scripts/                       # create-postgres-database, import-snapshot, test-postgres
├── tests/                         # *.test.mjs và fixtures/
├── docs/
├── data/                          # Runtime, không đưa lên Git
├── .test-data/                    # Test tạm, không đưa lên Git
├── .env                           # Cấu hình riêng, không đưa lên Git
├── .env.example
├── package.json / package-lock.json
└── PRD / ARCHITECTURE / DESIGN / RULES / TASKS / PROGRESS.md
```

## Quy tắc đặt code

- Mỗi domain sở hữu handler/quy tắc; tách validator/service khi có trách nhiệm thực tế, không tạo tầng trống.
- Shared không import nghiệp vụ. Authorization chung ở access; hiệu lực tham gia ở enrollments; quyền giao bài/thi ở study.
- Adapter đọc/ghi và quản lý transaction, không quyết định quyền nghiệp vụ. Initial state dùng password helper thuần, không phụ thuộc auth handler.
- app ghép module và gửi kết quả sau commit; apiResult chỉ tạo đối tượng buffer, không trực tiếp gửi HTTP.
- Runtime src không import CLI scripts; server và CLI dùng snapshot reader chung.
- Validation input legacy và validation nghiệp vụ giữ các default/quy tắc hiện hữu khác nhau; không gộp chỉ vì tên gần giống.

## Lệnh chạy và đường dẫn

Chạy ở gốc repo: `npm run dev` hoặc `yarn dev`; `npm start`, `npm test`, `npm run db:create`, `npm run db:import -- ./data/database.sqlite`, `npm run test:postgres` giữ nguyên tên.

Chạy trực tiếp Node dùng `node src/server.mjs`. Source import cũ ở root phải cập nhật sang đường dẫn mới; không có wrapper root. Package là private; HTTP contracts không đổi.

.env/data/.test-data vẫn ở repo root, không có migration dữ liệu trong đợt này. DATA_FILE/LEGACY_DATA_FILE/SQLITE_IMPORT_FILE tương đối resolve theo projectRoot. Đối số CLI import giữ hành vi theo cwd; dùng đường dẫn tuyệt đối nếu gọi nơi khác. Node --env-file trong npm scripts được dùng từ repo root.

## Kiểm chứng

Test entrypoint chạy từ cwd khác để bắt lỗi tạo database nhầm trong src. Suite HTTP/PostgreSQL bảo vệ quyền và giao dịch. Kết quả từng đợt ở PROGRESS.md.
