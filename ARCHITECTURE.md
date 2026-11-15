# ARCHITECTURE — Student Center

Cập nhật: 2026-11-12. Repo hiện tại: student_center_api.

## Ranh giới hệ thống
- student_center_api: Node.js >=22.13 ESM, native HTTP, pg 8.23.1; xử lý xác thực, quyền, nghiệp vụ và lưu trữ.
- student_center_admin: React 18 + TypeScript + Ant Design 5 + Vite 5; runtime/build độc lập. App mobile tương lai là client API riêng, chưa có repo được triển khai trong phạm vi kiểm tra này.
- Web → services HTTP → API auth/policy → module nghiệp vụ → transaction storage → commit → response {code,data,message} → cập nhật màn hình. Token Bearer dùng cho endpoint bảo vệ; không đưa token vào URL tải file.

## Bản đồ API

| Thư mục / file | Trách nhiệm |
| --- | --- |
| `src/server.mjs`, `src/config/paths.mjs` | Khởi động và cố định gốc dữ liệu ở repo |
| `src/app.mjs` | HTTP composition, CORS, body limit, transaction/response và quiz expiry |
| `src/modules/auth/` | Đăng nhập, phiên, đổi mật khẩu, hàm băm |
| `src/modules/access/` | Sáu vai trò, quyền thao tác và scope bản ghi |
| `src/modules/accounts/` | Tài khoản, roles/routes, phân công và avatar |
| `src/modules/students/` | Hồ sơ, validation, tra cứu và overview |
| `src/modules/center/`, `src/modules/attendance/` | Danh mục, lớp/lịch và điểm danh |
| `src/modules/enrollments/` | Hiệu lực ghi danh và yêu cầu bảo lưu/thôi học |
| `src/modules/learning/` | Nghỉ buổi, học bù, roster và đối chiếu kết quả |
| `src/modules/study/` | Bài tập, đề/lượt thi, ngân hàng và quyền học tập |
| `src/modules/finance/` | Ledger, thu/hoàn/điều chỉnh và sinh phí |
| `src/modules/notifications/` | Hộp thư và tạo thông báo cho gia đình |
| `src/infrastructure/database/` | SQLite/PostgreSQL, initial state, snapshot reader |
| `src/shared/` | HTTP result/errors/body, validation và state helper |
| `scripts/` | CLI database create/import và test PostgreSQL |
| `tests/`, `tests/fixtures/` | Kiểm thử nghiệp vụ, HTTP, storage và fixture |

HTTP contracts giữ nguyên: /api/auth/*, /api/students, /api/users, /api/v1/*. Không thêm lớp controller/service/repository trống.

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

## Ngân hàng câu hỏi
center.questionBank trong snapshot hiện hữu; không cần migration schema riêng. src/modules/study/question-bank.mjs là nguồn validation chung cho câu tự nhập và câu trong ngân hàng. API /api/v1/question-bank (GET/POST), /options (GET), /:id (GET/PUT), /:id/archive (POST). Các filter: classId, subjectId, level, topic, difficulty, search, includeArchived. PUT/archive cần revision. Quiz nhận {bankQuestionId,bankRevision}, kiểm tra scope/môn/trạng thái rồi tạo ID đáp án và bản sao. Bản sao đã lưu được sửa như câu tự nhập trong đề nháp; không tự đồng bộ lại ngân hàng. FE QuestionFields tái sử dụng form; QuestionBank phục vụ quản lý và chọn câu trong StudyEditor. Danh sách hiện tải toàn bộ trong scope rồi phân trang/lọc phía client; cần đo trước mở rộng dữ liệu lớn.

## FEE-01 — Cấu trúc sinh phí
center.billingPlans lưu biểu phí và history/revision, center.billingRuns lưu snapshot lần sinh gồm kỳ, chính sách, đơn giá, danh sách tạo/bỏ qua/miễn, dấu vết session/enrollment, discounts, actor và requestDigest. charges.billing giữ nguồn tính phí và phiên bản; src/modules/finance/ledger.mjs tiếp tục là nơi thu/hoàn/điều chỉnh. Không thay schema adapter JSONB/SQLite.
Preview tính hoàn toàn tại server và băm snapshot SHA-256. Confirm kiểm tra quyền hiện tại rồi xử lý idempotency theo actor+requestId, so fingerprint, tính lại và lưu charges + run + notifications trong cùng giao dịch đã có. Coverage dựa run/charge, không chỉ planId hoặc requestId, nhằm chống trùng giữa hai người/cách tính. PostgreSQL SELECT FOR UPDATE bảo vệ đồng thời; SQLite chỉ một API process.
FE services/billing.ts khai báo hợp đồng; components/Billing.tsx quản lý biểu phí, preview, discounts và lịch sử trong modal của Finance.tsx. Ngày/đơn giá/miễn giảm không do client quyết định kết quả cuối.

## STRUCTURE-01 — 2026-11-12
Source API gom theo domain và hạ tầng. Shared state/validation và notifications service không còn thuộc workflow nghỉ/học bù; tài chính không import study-policy chỉ để tìm lớp/chủ hồ sơ. Password và initial-state tách khỏi SQLite để PostgreSQL không phụ thuộc adapter SQLite khi khởi tạo. Snapshot reader là module runtime, import là CLI riêng. Auth/CRUD, payload, status/error và scope giữ nguyên. config/paths.mjs cố định DATA_FILE/LEGACY_DATA_FILE/SQLITE_IMPORT_FILE tương đối ở repo root; .env/data không di chuyển. Đối số đường dẫn CLI import vẫn theo cwd. Tên lệnh npm/yarn không đổi, chỉ đổi entrypoint nội bộ.

## NOTIFY-01 — 2026-11-12
modules/notifications/service.mjs sở hữu catalog, policy hiệu lực, tập người nhận, dedupe event, visibility và attemptDelivery. notifications.mjs xử lý hộp thư, preferences, center/branch policy, audit và delivery history/retry. Mọi producer truyền type/classId/sourceId/key cụ thể; không suy loại sự kiện bằng nội dung tiếng Anh.
Snapshot có notificationEvents, notificationDeliveries, notificationPolicies, notificationPreferences, notificationPolicyAudit; notifications là inbox thực tế. Event/delivery/inbox được ghi cùng transaction với thay đổi nghiệp vụ. PostgreSQL khóa snapshot hiện hữu cũng bảo vệ retry/dedupe đồng thời. Một event type+key+student không tạo lại recipient/channel. Chỉ in_app có transport lưu inbox; capabilities zalo/push=not_configured.
Log API phân trang tối đa 100 hàng; manager chỉ xem cơ sở hiện được giao, user khác chỉ xem delivery của chính mình còn quyền nguồn. Log/audit giữ nguyên, chưa có retention/archival job. Inbox hiện reload theo thao tác người dùng, chưa có realtime socket/push. FE NotificationCenter tái sử dụng tab Notifications trong LearningRequests; không thêm route demo.

## REPORT-01 — 2026-11-12
src/modules/reports/reports.mjs cung cấp GET /api/v1/reports/{options,attendance,learning,finance}. Quyền bản ghi nằm tại backend; finance gọi lại handleFinance GET charges để dùng cùng cách tính ledger. Report read được ghép trong transaction snapshot hiện hữu, không có ghi dữ liệu hoặc migration. FE Reports.tsx gọi HTTP, form Apply/Clear filters và các bảng/Statistic dùng Ant Design. Route /reports được trả qua dynamicRoutesList cho sáu vai trò; tài chính vẫn từ chối teacher/assistant. Dữ liệu MVP tải theo scope để phân trang client; cần đánh giá server paging/aggregation khi dữ liệu tăng.

## PG-NORMALIZE-01 — student storage v2 (2026-11-12)
Supersedes the all-in-one PostgreSQL storage description above: students now has one row per profile, primary ID, ordering rank and generated unique student code/lower-email keys. Profile attributes remain JSONB as an incremental compatibility step. app_state.storage_version=2 and empty payload.students identify extraction; users/sessions/center stay in the snapshot. The adapter rebuilds db.state for existing authorized modules and atomically commits changed student rows with remaining state. Gapped ordering avoids rewriting unrelated profiles on prepend. Global app_state locking remains; no SQL scope/paging repository or cross-domain foreign keys yet. SQLite and HTTP/FE contracts unchanged.
Migration is transactional at startup; stop all older API instances first, backup and rehearse. Failed duplicates roll back rather than silently deduplicate. Export now reconstructs portable snapshots with repeatable-read across tables; raw app_state export is incomplete. No production migration or mixed-version rollout was performed. See API docs/postgres-students.md for upgrade/rollback and remaining work.

## PG-QUERY-01 — student SQL reads / storage v3 (2026-11-12)
Supersedes v2's full student hydration for GET /api/students and single-profile GETs: PostgreSQL now queries a scoped page/count/major options or one primary key. Auth metadata still comes from app_state under its existing global lock. Trusted route selection activates a guarded studentReadsOnly adapter mode; other routes/mutations retain full-state compatibility. studentListScope is the shared access-policy calculation; client filters never grant scope. SQLite and HTTP/FE contracts remain compatible, with bounded pagination parameters.
Transactional startup migration/backfill adds search_values and storage_version=3. JavaScript-derived lowercase fields preserve literal Unicode search semantics; profile writes update them atomically. Exports reconstruct v1/v2/v3 portable snapshots without derived metadata. Stop older API instances before upgrade; mixed releases are unsupported and old adapters reject v3. SQL queries can still scan visible data for count/search/options; no global-lock removal or full relational normalization is claimed. Evidence/upgrade: API docs/postgres-student-queries.md.

## PG-IDENTITY-01 — accounts/auth_sessions / storage v4 (2026-11-12)
Supersedes v3 identity storage: accounts and auth_sessions are now authoritative row stores. Accounts have primary ID and unique JavaScript-lowercased username key; sessions have primary hashed key, user foreign key and typed millisecond expiry with profile consistency checks. Profiles/permission arrays remain JSONB for compatibility. app_state now has empty users/sessions/students arrays; other domains/audit stay in its payload. Changed identity rows and remaining state commit together; session FK is deferred to commit. Backend policy and credential/revocation behavior are retained.
Migration from v1/v2/v3 is transactional; occupied targets, duplicates and invalid/orphan sessions abort without partially converting data. Stop older API instances and rehearse backup/restore before upgrading; no production migration performed. Exports reconstruct all three row domains under repeatable-read and support v1-v4. The adapter still hydrates identity rows and retains global locking: indexed auth lookup and lock redesign are pending. See API docs/postgres-identity.md.

## Local runtime cutover — 2026-11-12
The user selected a private PostgreSQL 18 instance on this machine instead of the previously unconfigured external server. The local API now selects PostgreSQL via its private .env, with a separate loopback port 55432 and database student_center. Persistent cluster/config/credential files are outside Git. The original SQLite source is retained for assessed rollback. dev/start invoke a guarded ensure helper; no Windows service is assumed. This supersedes earlier statements that only QA PostgreSQL had been migrated. Production/external-server deployment remains unverified. See API docs/local-postgres.md.

## PG-AUTH-QUERY-01 — read-route authentication (2026-11-12)
GET auth/me and student list/profile GETs now use a parameterized session-key/account join, hydrating at most the matching identity. The router computes the hashed bearer key and read mode from trusted method/path; authorize still checks expiry/status/current role and scopes. No user ID or scope comes from the client. Read mode rejects saves and full student hydration. Other routes, login and mutations retain the complete state transaction, and global app_state locking remains. No schema/config migration is required (storage v4 unchanged). SQLite behavior and public HTTP contracts are retained. Evidence/limits: API docs/postgres-auth-queries.md.

## PG-CENTER-01 — storage v5 (2026-11-13)
branches/classes/enrollments now live in per-record PostgreSQL tables with primary IDs, gapped rank and full profile JSONB. Generated reference columns and deferred FKs link classes to branches/accounts and enrollments to classes/students. Snapshot markers preserve collection presence; adapter hydration retains current modules, authorization and HTTP shapes. Other center domains remain snapshot-backed; global locking and in-memory center filtering remain. v1-v4 migration and packed-state updates are atomic; export supports v1-v5 reconstruction under repeatable-read. Invalid references/duplicates abort without source loss. The user's local database was backed up, rehearsed in a private preview and actually upgraded to v5, then verified/restarted. Older code cannot be mixed with v5. See API docs/postgres-center.md for evidence, backup/rollback and remaining normalization.

## PG-SCHEDULE-01 — storage v6 (2026-11-13)
The four remaining center catalog/scheduling arrays now use subjects/courses/rooms/class_sessions row tables, preserving profile JSONB and gapped ordering. Generated references/indexes add subject/course/branch/class/room links; class/course FK is validated after data copy and pending FK events are checked before migration ALTER operations. The shared mapping distinguishes calendar sessions from auth_sessions. v1-v5 upgrade and v1-v6 export preserve all seven collection markers and legacy v5 layout. Auth/HTTP/six-role policies, capacity/schedule validation and global locking remain. Attendance, finance/study/notifications/workflow arrays remain in the center snapshot. The user's local DB was privately backed up/rehearsed, actually upgraded to v6, compared in full and restarted/verified. See API docs/postgres-schedule.md.

## PG-WORKFLOW-QUERY-01 — storage v7 / center reads (2026-11-13)
Seven center GET list/detail routes use SQL scopes selected from the authenticated account. Family session candidates are checked by the existing enrollment lifecycle helper plus finalized-attendance/makeup grants. A guarded read mode selects minimal locked metadata/exact identity and skips full student/center hydration; no client role/scope or response-shape changes. attendance_records (session key), leave_requests and makeup_bookings now store per-record profiles/ranks with deferred session/student FKs. Roster/audit/actor history remains embedded; other workflow/finance/learning arrays remain snapshot-backed. v1-v6 migration, packed guards and v1-v7 repeatable-read export are atomic; global locking remains. Local DB was privately backed up/rehearsed, actually upgraded to v7 and verified/restarted. See API docs/postgres-workflows.md.

## PG-FINANCE-01 — storage v8 (2026-11-13)
Five ledger collections now use tuition_charges/payments/refunds/adjustments/audit tables with profile JSONB, ordering ranks, typed bounded integer VND and deferred business-record references. Actor/request idempotency keys and non-empty bank-transfer references are unique; historical actor IDs are retained without account FKs. handleFinance remains the sole balance/total policy, and billing plans/runs/waivers remain snapshot-backed. v1-v7 migration and v1-v8 repeatable-read export are atomic; finance/full-state reads and global locking remain. No UI/payment-provider policy change. The local DB was privately backed up/rehearsed, actually upgraded to v8, compared in full, restarted and checked without adding live financial transactions. See API docs/postgres-finance.md.

Storage v9: billing plans/runs and ordered run-charge links are authoritative PostgreSQL rows; portable export reconstructs them. Existing ledger/coverage policy and global transaction lock retained. See API docs/postgres-billing.md.

Scoped SQL finance reads (2026-11-13): charge list/detail and finance report load exact identity and authorized finance records with relevant metadata, skipping unrelated state. Existing ledger/report handlers retain all money/filter semantics. Storage v9 and global lock unchanged. See API docs/postgres-finance-queries.md.

Storage v10 (2026-11-13): assignments/submissions/submissionFiles are authoritative PostgreSQL rows with deferred ownership references and preserved full profiles/order. Submission versions, draft/published grades and base64 attachments remain embedded in their record profiles. Current export reconstructs v1-v10; scoped center/finance reads skip homework. Existing backend privacy/role rules and global lock retained. See API docs/postgres-homework.md.

Storage v11 (2026-11-13): questionBank/quizzes/quizAttempts use authoritative PostgreSQL rows with deferred subject/class/quiz/student links and one-open-attempt uniqueness. Full question/option/answer snapshots and bank history remain embedded unchanged; historical bank-source/actor IDs are not live FKs. Export supports v1-v11; existing scoring/privacy/release policy and global lock retained. See API docs/postgres-quizzes.md.

Scoped learning reads (2026-11-13): assignment lists, own/submission lists and learning reports select scoped PostgreSQL records plus current identity, lifecycle and name metadata. File metadata excludes bytes; report projections exclude answer text and quiz questions. Existing handlers retain publication/grading/release/filter semantics. Storage v11 and global lock unchanged; private file download and quiz expiry paths retain existing behavior. See API docs/postgres-learning-queries.md.

Scoped private study reads (2026-11-13): private file GET reads metadata then requested bytes after shared canReadSubmissionFile policy; bank GET list/detail/options select teaching-subject scope and exclude history. Inactive/expired identities load no learning data. Existing HTTP policy/filter semantics and storage v11 retained; global lock unchanged. See API docs/postgres-private-study-queries.md.

Storage v12 (2026-11-13): notification events/preferences/policies/audit/inbox/deliveries and enrollment-change requests are authoritative rows. Preferences use userId and policies scope/branch keys without changing portable profiles. Deferred event/inbox/request references and dedupe keys preserve transactional business effects; historical actors/recipients retained. Export reconstructs v1-v12; scoped readers skip these domains. Global lock and unconnected Zalo/push unchanged. See API docs/postgres-operations.md.

Scoped operations reads (2026-11-13): notification inbox/options/preferences/settings/deliveries and enrollment-request GETs select authorized SQL records with exact identity and minimal related metadata/name profiles. Existing handlers retain inheritance, recipient/class scope, filtering, ordering and pagination. Storage v12 and mutation/global-lock behavior retained; large scoped sets and SQL pagination remain future work. See API docs/postgres-operations-queries.md.

Scoped workflow reads (2026-11-13): attendance GET, leave/makeup booking lists and makeup absences select related SQL records and minimal names; family attendance excludes audit/sibling entries/unpublished draft content. Existing roster/lifecycle/history and source/target access helpers remain authoritative. Storage v12 and global lock unchanged; makeup options, attendance reports and all mutations retain their original transaction. See API docs/postgres-workflow-queries.md.

Scoped workflow planning/report reads (2026-11-13): makeup options select source/candidate/regular/reserved schedule context and deidentified other-student capacity rows; existing helper retains all eligibility/timetable policy. Attendance reports select authorized finalized records and minimal entries/names without notes/audit/content. Existing center-date/report calculations, booking revalidation, storage v12 and global lock retained. See API docs/postgres-workflow-planning.md.

SQL delivery pagination (2026-11-15): trusted delivery GET mode counts authorized filtered IDs and selects one descending page in the same statement, hydrating only page profiles/names. Shared legacy pagination normalization and final handler visibility/view shaping retained. Storage v12, mutation paths and global lock unchanged; count/sort/OFFSET and production limits documented in API docs/postgres-delivery-pagination.md.

Scoped-read load audit (2026-11-15): isolated synthetic rehearsal confirms page-only delivery hydration, but student/identity reads and report-options still reconstruct full center domains. Global root-row read contention was observed directly. Runtime/storage v12 unchanged; prioritize minimal identity/student/report-option read models before revisiting locking. Local aggregate metrics and methodological limits: API docs/postgres-read-load.md.

Minimal identity/student context (2026-11-15): auth-me/student GET flags now select minimal root/exact identity and skip all full center-domain readers. Managers/assistants reconstruct only class id/branchId and enrollment classId/studentId/active, retaining existing backend scope/history policy. Read guards, storage v12, mutations and global lock retained. Post-change load confirms zero delivery hydration for own-profile reads; report-options remains full-state. See API docs/postgres-identity-student-hydration.md.

Minimal report-options context (2026-11-15): report-options GET selects authorized class/membership/branch/student-name metadata and retains original handler scope/history/order/capability behavior. No attendance/finance/study/notification hydration; load asserts zero options-delivery rows. Storage v12, mutations and global lock unchanged. Evidence/limits: API docs/postgres-report-options.md.
