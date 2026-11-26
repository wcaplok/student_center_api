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
| REL-01 | Một phần / API + Admin | PostgreSQL/lifecycle và tài liệu đã push trước; QUIZ-01/FEE-01/BUILD-01 còn local. Review, commit/push khi được yêu cầu và smoke môi trường triển khai |
| QUIZ-01 | Đã làm / API + Admin | Ngân hàng câu hỏi: CRUD, môn/chủ đề/độ khó, scope, chọn vào đề; sửa câu gốc không thay đề/lượt đã công bố |
| FEE-01 | Đã làm MVP / API + Admin | Thống nhất chu kỳ, đơn giá, miễn giảm và bảo lưu; sinh phí có preview, xác nhận, chống tạo trùng và lịch sử điều chỉnh |
| NOTIFY-01 | Đã làm lõi/web; provider chờ / API + Admin | Cấu hình người nhận/kênh; retry/dedupe và nhật ký gửi; Zalo/push cần thông tin tích hợp, nội dung/mẫu và điều kiện gửi trước kiểm chứng thật |
| MOBILE-01 | Chưa làm / mobile + API | Chọn stack, tạo client riêng cho teacher/assistant/parent/student; đăng nhập, scope, lịch, điểm danh, bài tập/thi và thông báo; không fork nghiệp vụ server |
| PAY-01 | Chưa làm / API + Admin | Chọn nhà cung cấp; xác minh callback, idempotency, đối soát, hoàn tiền và sandbox end-to-end; không tin ảnh chuyển khoản là đã thanh toán |
| REPORT-01 | Đã làm MVP / API + Admin | Chốt chỉ số và scope báo cáo chuyên cần/kết quả/công nợ; đối chiếu báo cáo với ledger và lịch sử |
| OPS-01 | Chưa làm / cả hai | HTTPS, config/secrets, backup + restore thực nghiệm, log/giám sát, kiểm thử tải và checklist phát hành |

## Quy trình đóng task
1. Ghi phạm vi, quyền và điều kiện nghiệm thu trước khi sửa.
2. API giữ dữ liệu/quyền/giao dịch; Admin gọi hợp đồng và xử lý trạng thái thực tế.
3. Kiểm chứng trường hợp thường, sai quyền, lỗi mạng/cạnh tranh có liên quan.
4. Ghi file thay đổi, lệnh/kết quả, hạn chế và bước tiếp theo vào PROGRESS; chỉ tick khi có bằng chứng. Nếu bị chặn, ghi điều kiện cần thay vì tick hoàn thành.

## QUIZ-01 — Kết quả 2026-11-10
- [x] CRUD theo lưu trữ mềm: tạo/đọc/sửa/archive với revision và lịch sử. Môn/cấp độ/chủ đề/độ khó, câu một/nhiều đáp án.
- [x] Admin toàn bộ; giáo viên dùng chung trong môn có lớp đang được giao, chỉ sửa câu của mình; các vai trò khác không truy cập đáp án ngân hàng.
- [x] Chọn câu đúng môn vào đề; backend kiểm tra quyền, revision và trạng thái trước sao chép. Đề/lượt cũ không đổi khi sửa/archive câu gốc.
- [x] Test backend và HTTP persistence; kiểm tra web tạo/sửa/archive/chọn và lưu đề bằng dữ liệu riêng. Xem PROGRESS cho giới hạn kiểm chứng.

## FEE-01 — Kết quả 2026-11-10
- [x] Biểu phí fixed_period/per_session theo lớp, sửa có revision/history, archive giữ lịch sử.
- [x] Preview có tiêu chí tham gia, buổi tính phí và các hàng bỏ qua; miễn giảm VND và lý do; xác nhận bắt buộc tính lại khi thay đổi.
- [x] Confirm nguyên tử, retry ổn định, chống kỳ giao nhau kể cả đổi plan hoặc void; miễn toàn bộ giữ coverage.
- [x] Scope Admin/manager, gia đình chỉ đọc khoản phí của mình; thông báo đúng đối tượng.
- [x] Kiểm thử đơn vị/HTTP cạnh tranh/restart/rollback và kiểm tra web bằng dữ liệu giả; chi tiết trong PROGRESS.
- [ ] FEE-02: Sau khi trung tâm chốt nhu cầu, thiết kế lịch sinh phí nền, prorate theo ngày/chính sách khác và thay đổi lịch sau tạo phí; không tự bật trong MVP.

## STRUCTURE-01 — Hoàn thành 2026-11-12
- [x] Gom src/modules, infrastructure/database, shared, config và scripts theo trách nhiệm.
- [x] Tách auth/accounts/students khỏi app; tách notifications và các helper chung, giữ hợp đồng/quyền.
- [x] Cập nhật imports và scripts; yarn dev/npm run dev giữ tên, .env/data không di chuyển.
- [x] SQLite 44 pass +4 PG-only skip; PostgreSQL QA 48/48 pass; db:create, db:import và test:postgres qua scripts mới đạt.
- [x] Test entrypoint từ cwd khác xác nhận vị trí DATA_FILE và health; syntax/local imports 43 file đạt. Không có thay đổi sản phẩm FE trong đợt này.

## NOTIFY-01 — Hoàn thành lõi/web 2026-11-12
- [x] Catalog sự kiện và keys chống trùng từ toàn bộ producer hiện có.
- [x] Cấu hình trung tâm/cơ sở theo scope, revision và audit; preferences cá nhân.
- [x] Inbox lọc theo loại/chưa đọc, mark one/all; giữ số chưa đọc trên tab.
- [x] Delivery history theo scope, bộ lọc và phân trang; phân biệt delivered/suppressed/blocked.
- [x] Re-check có lý do, phiên bản, requestId, cap 10, không nhân đôi inbox hoặc vượt scope mới.
- [x] SQLite 51 pass +4 PG-only skip; PostgreSQL QA đủ 55/55 pass; HTTP retry đồng thời/restart và UI policy/history/retry đạt.
- [ ] NOTIFY-02: Provider Zalo/push thật, liên kết người nhận, mẫu/nội dung, secret management, worker/backoff và kết quả gửi thực tế. Chờ thông tin tích hợp của trung tâm; chưa tuyên bố đã hoàn thành.
- [ ] NOTIFY-03: Khôi phục kế thừa sau branch override, retention audit/log, và realtime inbox nếu cần; hiện có override đầy đủ, lưu lịch sử và reload thủ công.

## REPORT-01 — Hoàn thành MVP 2026-11-12
- [x] Báo cáo chuyên cần đã chốt, học tập theo điểm đã công bố và công nợ đối chiếu ledger.
- [x] Bộ lọc scope/cơ sở/lớp/học sinh/ngày, giữ đúng quyền sáu vai trò; tài chính chặn teacher/assistant.
- [x] Kiểm thử ngày trung tâm, draft/answer leakage, điều chỉnh/thu/hoàn/void và HTTP scope; xem PROGRESS cho kết quả cuối.
- [ ] REPORT-02: Bài chưa nộp, tổng kết best quiz, export có quyền, so sánh kỳ và tối ưu dữ liệu lớn khi có yêu cầu cụ thể.

## QA-01 — HTTP acceptance 2026-11-12
- [x] Luồng xuyên module theo 6 vai trò: attendance, payment/adjust/refund, homework grading, reports, notifications, restart và thu hồi quyền parent.
- [x] PostgreSQL thử riêng 59/59 pass; SQLite 55 pass +4 skip; frontend typecheck/build đạt.
- [x] Sửa lỗi Reports che lỗi tải options và Refresh không tải lại options.
- [x] QA-02: Đã kiểm tra browser sáu vai trò cho menu/reports, inbox read-state; viewport 390×844 và lỗi options 503/phục hồi. Phạm vi và giới hạn trong tài liệu QA-02.
- [ ] OPS-01: Backup/restore, tải, HTTPS và nghiệm thu trên môi trường triển khai thật vẫn chưa có bằng chứng.

## QA-02 — Browser acceptance 2026-11-12
- [x] Sáu vai trò đăng nhập/đăng xuất trên UI, kiểm tra Reports theo scope và tài chính theo quyền.
- [x] Parent mark-all-read không đổi badge của Student; Teacher truy cập trực tiếp finance bị chặn.
- [x] Reports 390×844 không tràn ngang document; thử 503 options và Refresh phục hồi.
- [ ] QA-03: Browser toàn bộ CRUD, upload/camera, quiz mất mạng, nhiều thiết bị và kiểm thử tải; không gộp với smoke QA-02.

## OPS-BACKUP-01 — MVP 2026-11-12
- [x] Backup CLI and restore to a new SQLite file, no overwrite, validate snapshot, revoke sessions.
- [x] Synthetic SQLite round-trip and overwrite rejection verified; temporary files removed.
- [ ] PostgreSQL export/restore rehearsal, encrypted backup storage, retention/scheduling and deployment recovery drill remain pending.

## OPS-BACKUP-02 — 2026-11-12
- Completed: automated SQLite and isolated PostgreSQL backup/restore regression tests, full synthetic payload comparison, source preservation, session removal and overwrite rejection.
- Verification: PostgreSQL 61/61 passed; SQLite 56 passed / 5 PostgreSQL-only skipped. Temporary PostgreSQL 18 cluster stopped and removed; no user .env or live database changed.
- Next: production configuration and recovery acceptance on the intended external server once connection details exist; backup encryption/retention, monitoring and load testing remain pending.

## OPS-MONITOR-01 — 2026-11-12
- [x] Independent liveness, database readiness with sanitized 503, generated request IDs and optional metadata-only JSON request logging.
- [x] Isolated local SQLite authenticated read-load script: 500 requests / 20 workers / 0 errors, p95 23.58 ms; synthetic 8-student fixture only, not production capacity.
- [x] Regression: PostgreSQL 62/62 passed; final SQLite suite 58 passed / 5 skipped, including closed-storage readiness. Details: API docs/operations.md.
- [ ] Deployment dashboards/alerts/HTTPS and representative PostgreSQL sustained mixed-load tests remain pending; this stage adds backend operations tooling, not mobile UI.

## OPS-LOAD-PG-01 — 2026-11-12
- [x] Added npm run test:load:postgres: always creates/stops/removes its own local temporary PostgreSQL cluster; never accepts a live connection URL or HTTP target.
- [x] Two API instances, 2000 students, 500 mixed requests / 20 workers: 0 unexpected errors, 100 acknowledged creates preserved after reopening storage; duplicate race 1 success / 9 conflicts.
- [x] 72.10 requests/sec, p95 372.12 ms in this single local sample. Scope/denied-write assertions retain existing Admin/Teacher/Student policy. Default regression: 58 pass / 5 PostgreSQL-only skipped.
- [ ] Next: plan normalized PostgreSQL persistence around the current single-snapshot lock, add workflow-specific concurrent fee/attendance/quiz workloads; sustained load and production monitoring remain pending. Evidence/limits: API docs/postgres-load.md.

## PG-NORMALIZE-01 — 2026-11-12
- [x] First relational step: per-student PostgreSQL rows, unique code/lower-email keys, preserved profile fields/order, transactional legacy migration with storage_version=2; other domains remain snapshot-backed.
- [x] Adapter compatibility retains API and six-role backend policy. Changed-row writes and gapped ranks avoid rewriting unrelated profiles on normal prepend/insertion. Global app_state lock and full student hydration remain.
- [x] Export reconstructs v1/v2 logical snapshots; v2 backup uses repeatable-read across tables. Migration/constraint failures roll back atomically; no production migration performed.
- [x] PostgreSQL full suite 67/67; final targeted migration/storage suite 8/8. Load: 2000 students, 500 requests / 20 workers, 0 unexpected failures; 100 creates preserved; duplicate race 1 success / 9 conflicts. Local p95 582.33 ms / 47.91 req/sec; no speedup over earlier snapshot baseline claimed.
- [ ] Next: scoped SQL repositories/pagination and normalize accounts/sessions before changing global transaction locking. Other workflow tables/foreign keys, production upgrade rehearsal and sustained workloads remain pending. Upgrade/rollback and evidence: API docs/postgres-students.md.

## PG-QUERY-01 — 2026-11-12
- [x] SQL student list filtering/count/pagination and primary-key profile reads; guarded read mode skips full student hydration. Scope/count/options follow backend policy for all six roles; legacy Teacher profile access retained.
- [x] Parameterized literal search preserves Vietnamese case matching; transactional search metadata backfill and storage v3 guard support upgrades from v1/v2. Portable backup/restore remains compatible.
- [x] Full PostgreSQL 69/69; final targeted storage/query suite 10/10. Parity case compares 96 HTTP responses with SQLite, checks no hydration and blocks writes in query mode.
- [x] Isolated mixed load: 2000 students / 500 requests / 20 workers, 0 unexpected failures, 100 creates preserved; race 1 success / 9 conflicts. Local p95 262.65 ms, 107.67 req/sec; no production SLA inferred.
- [ ] Next: accounts/sessions normalization and scoped repositories for other workflows before redesigning global transaction locking. Production migration, sustained workload and external integrations remain pending. Guide: API docs/postgres-student-queries.md.

## PG-IDENTITY-01 — 2026-11-12
- [x] accounts/auth_sessions row storage with case-insensitive username uniqueness, hashed session key, typed expiry and deferred account foreign key; original profiles/links/order retained.
- [x] Transactional v1/v2/v3 -> v4 migration and v1-v4 portable backup reconstruction. Duplicate/malformed/orphan identities abort migration without partial source changes. Valid migrated sessions remain valid; restore still revokes sessions.
- [x] PostgreSQL 74/74 including nested invalid-identity cases, six-role acceptance, migrated-token cross-instance password/logout revocation and backup/restore. SQLite default 58 passed / 13 PostgreSQL-only skipped.
- [x] Mixed load 2000 students / 500 requests / 20 workers: 0 unexpected failures, all 100 creates retained, race 1 success / 9 conflicts; local p95 307.55 ms / 87.99 req/sec, no performance improvement or production SLA claimed.
- [ ] Next: indexed session/account lookup on appropriate read paths to avoid hydrating all identities; then further domain repositories and transaction-boundary redesign. Global lock and center snapshot remain. Production migration/acceptance pending. Guide: API docs/postgres-identity.md.

## LOCAL-PG-CUTOVER-01 — 2026-11-12
- User explicitly selected a separate PostgreSQL instance on this machine, superseding the earlier external-server choice.
- Provisioned loopback-only PostgreSQL 18 on port 55432 and student_center database with a non-superuser application role; generated credentials/config/data stay private and ignored.
- Stopped the old SQLite API, took a new backup, verified restore, imported into the empty target and compared the full portable payload before switching .env. Original SQLite and previous .env retained privately.
- Added local start/stop/status and ensure before npm/yarn dev/start. No Windows service or login task; normal API startup starts the private cluster when selected. Existing port-5432 service is unchanged.
- This is an actual authorized local data migration, not a QA-only rehearsal or production/external-server deployment. Operational guide: API docs/local-postgres.md. Final runtime verification is recorded in PROGRESS.

## PG-AUTH-QUERY-01 — 2026-11-12
- [x] Exact hashed-session-key/account SQL lookup for GET auth/me and student list/profile reads; at most one identity hydrated, with unchanged expiry/status/scope enforcement. No auth cache or client-controlled scope.
- [x] Shared session-key parser, read-only save guard and disabled student hydration; login/mutations/other workflows retain full-state transactions. Storage v4 and local PostgreSQL configuration unchanged.
- [x] PostgreSQL 75/75; SQLite 58 pass / 14 PostgreSQL-only skip. Dedicated 104-account/session fixture covers invalid/expired/disabled/revoked tokens, cross-instance role/status updates and public response privacy. Local migrated API smoke passed without password resets.
- [ ] Next: further scoped read repositories and center-entity normalization before changing global transaction locking. Sustained/production acceptance remains pending. Guide: API docs/postgres-auth-queries.md.

## PG-CENTER-01 — 2026-11-13
- [x] Separate branches/classes/enrollments row tables with preserved profiles/order/history, generated references/indexes and deferred branch/teacher/class/student foreign keys. Shared gapped ordering avoids rewriting unrelated rows on insertion.
- [x] Transactional v1-v4 -> v5 extraction, preserved absent/empty collection semantics, changed-row persistence and v1-v5 repeatable-read backup reconstruction. Remaining center domains and global lock unchanged; backend six-role policy retained.
- [x] Full PostgreSQL 81/81; final targeted PostgreSQL 23/23 including two-API last-seat race (one success / one 409). Default SQLite 58 passed. Migration fidelity, invalid references/duplicates, cross-domain rollback, restart and concurrent backup tested.
- [x] Actual local DB upgraded to v5 after private backup/preview/restore rehearsal; full state and export matched source. Live health, login, center/student reads and logout passed; no password reset. Private backups retained; API and local PostgreSQL running.
- [ ] Next: rooms/subjects/courses/class sessions normalization and scoped SQL center reads. Global-lock redesign and sustained/production acceptance remain pending. Guide: API docs/postgres-center.md.

## PG-SCHEDULE-01 — 2026-11-13
- [x] subjects/courses/rooms/class_sessions row storage with preserved profiles/order/history/time strings; added course/subject, room/branch, class/course and lesson/class/room references/indexes. Calendar sessions stay separate from authentication sessions.
- [x] Transactional v1-v5 -> v6 migration, legacy v5 reconstruction, seven-collection packed guards and v1-v6 repeatable-read exports. Deferred references are checked before migration ALTER operations; invalid links/duplicates roll back. Global lock and backend authorization/capacity/schedule rules retained.
- [x] Full PostgreSQL 90/90; final targeted PostgreSQL 32/32 including two-API room/teacher race (one success / one 409). SQLite regression 58 passed. History, old storage export, cross-domain rollback, concurrent backup and reopen verified.
- [x] Actual local DB upgraded v5 -> v6 after private backup/preview/restore rehearsal; full state/export matched source. Live health, login, all seven center reads/counts and logout passed. No password reset; API/local PostgreSQL running, private backups retained.
- [ ] Next: scoped SQL center reads and attendance/workflow normalization. Global-lock redesign and sustained/production acceptance remain pending. Guide: API docs/postgres-schedule.md.

## PG-WORKFLOW-QUERY-01 — 2026-11-13
- [x] Scoped SQL list/detail reads for all seven center resources, retaining exact backend role policy and shared lifecycle timing for family session eligibility. Read mode skips full center/student hydration and rejects writes; responses/UI unchanged.
- [x] attendance_records/leave_requests/makeup_bookings row storage with preserved roster/audit/reasons/history, generated references/indexes and deferred session/student FKs. Transactional v1-v6 -> v7 migration and v1-v7 repeatable-read export; actor-history IDs remain intact.
- [x] PostgreSQL 99/99; SQLite 58 pass / 23 PG-only skip. Added 174-result six-role SQL/SQLite parity (pause/withdrawal/history/makeup-only), workflow migration/rollback/reopen and concurrent backup checks. Existing business and scheduling race suites pass.
- [x] Actual local DB upgraded v6 -> v7 after private backup/preview/restore rehearsal; full state/export matched source. Live health, login, all center and leave/makeup reads, persistent logout passed; no password reset. API/PG running, private backups retained.
- [ ] Next: tuition ledger/payment normalization and additional scoped workflow reads. Attendance entries/audits and enrollment-change requests still embedded/snapshot-backed; global-lock redesign and production acceptance pending. Guide: API docs/postgres-workflows.md.

## PG-FINANCE-01 — 2026-11-13
- [x] charges/payments/refunds/chargeAdjustments/financeAudit row storage with preserved IDs/order/profile/history, typed whole-VND values, deferred class/student/charge/payment references and actor/request + bank-reference uniqueness.
- [x] Transactional v1-v7 -> v8 migration, packed guards and v1-v8 repeatable-read exports. Existing ledger calculation, permissions, coverage/void rules and global transaction lock unchanged; no payment provider or real transfer/refund execution added.
- [x] PostgreSQL 108/108; SQLite 58 pass / 26 PG-only skip. Legacy failure/rollback, deleted-actor history, concurrent backup and reopen tested. Two-API receipt/refund retries dedupe; overpayment/over-refund races produce one success / one 409 with reconciled ledger totals.
- [x] Actual local DB upgraded v7 -> v8 after private backup/preview/restore rehearsal; full state/export matched source. Live health/login/ledger/report/logout passed; tuition view matched source through the same ledger function. No live financial test transaction or password reset; API/PG running.
- [ ] Next: scoped SQL finance/report reads and billing metadata or learning-record normalization. Global-lock redesign and sustained/production acceptance pending. Guide: API docs/postgres-finance.md.

## PG-BILLING-01 - 2026-11-13
- [x] Billing plans/runs and ordered run-charge links stored in relational tables; full history, waivers, IDs and ordering preserved. Deferred references and actor/request uniqueness added without changing business rules.
- [x] Transactional v1-v8 -> v9 migration and v1-v9 repeatable-read export. PostgreSQL 116/116; SQLite 58 pass / 28 PG-only skip. Migration failure rollback, history, concurrent backup and reopen verified.
- [x] Actual local v8 -> v9 upgrade after private backup/preview/restore and complete state/export comparison. Live health/login/ledger/report/plans/logout passed. API/PG running; no live financial test transaction or password reset.
- [ ] Next: scoped SQL finance/report reads, then remaining learning records. Finance reads still hydrate the existing model; global-lock redesign and production acceptance pending. Guide: API docs/postgres-billing.md.

## PG-FINANCE-QUERY-01 - 2026-11-13
- [x] Scoped SQL charge list/detail and finance-report reads; exact-session identity, minimal authorized metadata and charge-linked receipts/refunds/adjustments. Unrelated domains are not hydrated; read-mode saves rejected.
- [x] Existing ledger/report calculations, role checks, date/filter errors and family history behavior retained. Storage v9 unchanged; no data migration or UI change.
- [x] PostgreSQL 117/117; SQLite 58 pass / 29 PG-only skip. New 134-response six-role/anonymous SQL-vs-SQLite parity covers detail/filter denials, empty classes, history, voids and financial totals. Live health/login/ledger/report/plans/logout passed.
- [ ] Next: normalize remaining learning records and add scoped learning reads. Global transaction lock, large authorized finance-set hydration and production acceptance remain pending. Guide: API docs/postgres-finance-queries.md.

## PG-HOMEWORK-01 - 2026-11-13
- [x] assignments/submissions/submissionFiles moved into authoritative row tables with original profiles/order/private bytes, deferred links, assignment/student uniqueness and submission file-ownership checks. Versions, published/draft grades and correction history preserved inside profiles.
- [x] Transactional v1-v9 -> v10 migration and v1-v10 repeatable-read export. PostgreSQL 127/127; SQLite 58 pass / 31 PG-only skip. Invalid references/duplicates rollback, legacy metadata recovery, cross-domain rollback, concurrent backup and reopen verified.
- [x] Actual local v9 -> v10 after private backup/preview/export/restore and complete state comparison. Live health/login/homework/learning/finance reads/logout passed. No live submission/grade or password reset; API/PG running.
- [ ] Next: quiz/question-bank/attempt row storage, then scoped homework reads. Files remain private base64 profiles, versions embedded; global lock and production acceptance remain pending. Guide: API docs/postgres-homework.md.

## PG-QUIZ-01 - 2026-11-13
- [x] questionBank/quizzes/quizAttempts moved to authoritative PostgreSQL rows with preserved bank history, immutable question/option/answer snapshots, scores, deadlines, IDs and order. Deferred ownership references and one-open-attempt uniqueness added.
- [x] Transactional v1-v10 -> v11 migration and v1-v11 repeatable-read export. PostgreSQL 136/136; SQLite 58 pass / 34 PG-only skip. Migration rollback, snapshot independence, concurrent backup/reopen and two-API resume/answer conflict/idempotent submission/attempt limit verified.
- [x] Actual local v10 -> v11 after private backup/preview/export/restore and exact state comparison. Live health/login/bank/quiz/homework/learning/finance/logout passed; API/PG running. No live attempt, grade, financial transaction or password reset.
- [ ] Next: scoped SQL homework/learning reads. Question/answer snapshots remain embedded; notifications/enrollment-change records, global-lock redesign and production acceptance remain pending. Guide: API docs/postgres-quizzes.md.

## PG-LEARNING-QUERY-01 - 2026-11-13
- [x] Scoped SQL assignment list, own submission, submission list and learning-report reads with exact identity and relevant class/enrollment/student metadata. Submission views exclude file bytes; report state excludes answer text, attachments, grade history and quiz questions/answers.
- [x] Existing backend lifecycle, publication, grading/release, date/filter and error behavior retained. Guarded read mode rejects saves; storage v11 unchanged and no UI/config/data migration.
- [x] PostgreSQL 137/137; SQLite 58 pass / 35 PG-only skip. New 181-response six-role/anonymous SQL-vs-SQLite parity covers paused history, drafts, retained submissions, empty/outside filters and unpublished quiz scores. Live health/login/study/learning/finance/logout passed.
- [ ] Next: scoped private-file download and question-bank reads. Those endpoints retain their original authorized path; quiz GET expiry, global-lock redesign, remaining notification/enrollment normalization and production acceptance remain pending. Guide: API docs/postgres-learning-queries.md.

## PG-PRIVATE-STUDY-QUERY-01 - 2026-11-13
- [x] Scoped private-file GET loads one file's metadata/references first, then bytes only after shared ownership authorization. Question-bank list/detail/options use exact identity and teaching-subject scope; history/unrelated study data skipped.
- [x] Existing draft/submitted attachment policy, bank filters/archive/options/edit scope and HTTP errors retained. Expired/disabled identity excluded before learning hydration; read-mode saves rejected. Storage v11 and UI unchanged.
- [x] PostgreSQL 138/138; SQLite 58 pass / 36 PG-only skip. New 205-response six-role/anonymous SQL-vs-SQLite parity covers draft/submitted/orphan/outside files, stopped class/course/subject, filters and immediate reassignment/parent-link/account/session revocation. Live health/login/bank/options/study/learning/finance/logout and missing-file 404 passed.
- [ ] Next: relational notification and enrollment-change records. Global lock, embedded private file bytes, quiz GET expiry/read design and production acceptance remain pending. Guide: API docs/postgres-private-study-queries.md.

## PG-OPERATIONS-01 - 2026-11-13
- [x] Seven notification/event/inbox/delivery/preference/policy/audit and enrollment-request collections moved into authoritative PostgreSQL rows, preserving full history/order and original ID-less preference/policy shapes. Deferred links and event/inbox/delivery dedupe keys added; historical actor/recipient IDs retained.
- [x] Transactional v1-v11 -> v12 migration and v1-v12 repeatable-read export. PostgreSQL 150/150; SQLite 58 pass / 39 PG-only skip. Invalid-reference/duplicate rollback, deleted-actor history, cross-domain rollback, concurrent backup/reopen and two-API approval/retry races verified.
- [x] Actual local v11 -> v12 after private backup/preview/export/restore and exact state comparison. Live health/login/notification options/preferences/settings/deliveries/enrollment/study/finance/logout passed; API/PG running. No live approval/retry, financial transaction or external message.
- [ ] Next: scoped notification and enrollment-request reads. Global lock, embedded lifecycle/retry histories and production acceptance remain pending. Zalo/push still unconnected. Guide: API docs/postgres-operations.md.

## PG-OPERATIONS-QUERY-01 - 2026-11-13
- [x] Scoped SQL notification inbox/options/preferences/settings/deliveries and enrollment-request GET reads. Exact identity, authorized records and minimal related class/enrollment/student/recipient names replace full hydration; read-mode saves rejected.
- [x] Existing recipient/manager/family policy, enrollment-class scope, inherited settings/audit ordering and delivery filter/page contract retained. Storage v12 unchanged; mutations and Zalo/push connectivity unchanged.
- [x] PostgreSQL 151/151; SQLite 58 pass / 40 PG-only skip. New 159-response SQL-vs-SQLite parity covers six roles, legacy/history, branch/class mismatches, paging/filter edge cases and immediate scope/account/session revocation. Live health/login/notifications/enrollment/study/finance/logout passed.
- [ ] Next: scoped attendance/leave/makeup reads. Large authorized delivery sets still use handler filtering/pagination; global lock, SQL pagination and production acceptance remain pending. Guide: API docs/postgres-operations-queries.md.

## PG-WORKFLOW-QUERY-01B - 2026-11-13
- [x] Scoped SQL attendance GET, leave/booking lists and makeup-absence reads with exact identity, related session/class/lifecycle context and minimal student names. Family attendance excludes sibling entries, audit and unpublished draft content; read-mode saves rejected.
- [x] Existing attendanceRoster/lifecycle helpers, finalized history, target/source staff visibility, enrichments and errors retained. Storage v12 unchanged; all mutations, makeup options and attendance reports keep their original path.
- [x] PostgreSQL 152/152; SQLite 58 pass / 41 PG-only skip. New 109-response six-role/anonymous SQL-vs-SQLite parity covers draft/final privacy, paused/withdrawn history, makeup-only access, cancelled/completed bookings, forged parameters and immediate scope/account/session revocation. Live health/login/workflow/related reads/logout passed.
- [ ] Next: scoped makeup-option and attendance-report reads. Capacity/topic/course/branch/timetable policy unchanged; global lock, pagination and production acceptance remain pending. Guide: API docs/postgres-workflow-queries.md.

## PG-WORKFLOW-PLANNING-01 - 2026-11-13
- [x] Scoped SQL makeup-option GET loads source/family context, relevant candidate/regular/reserved schedules and anonymous capacity rows; existing handler retains topic/course/branch/seat/lifecycle/conflict checks. No other student identities or attendance notes/audit loaded for planning.
- [x] Attendance reports select authorized finalized records with minimal entry/name metadata and existing center-date/filter/summary semantics. Read-mode saves rejected; storage v12 and mutations unchanged.
- [x] PostgreSQL 154/154; SQLite 58 pass / 43 PG-only skip. New 67 makeup SQL-vs-SQLite comparisons cover 28 parent/student planning scenarios; 124 report comparisons plus explicit local-date/rate/makeup assertion verify privacy, history and revoked scopes. Live health/login/report/makeup denial/related reads/logout passed.
- [ ] Next: SQL delivery-history pagination. Global lock, large relevant sets and load/transaction/production acceptance remain pending. Booking POST still revalidates availability; no 1:1/video makeup. Guide: API docs/postgres-workflow-planning.md.

## PG-DELIVERY-PAGE-01 - 2026-11-15
- [x] Delivery GET authorization + status/channel/type filters, filtered count and descending page selection now execute in one PostgreSQL statement. Only requested-page profiles and related name metadata hydrate; handler avoids double paging and retains view/visibility checks.
- [x] Shared pagination normalization preserves the original Number/floor/default/clamp and Infinity behavior; oversized offsets safely return empty pages with the correct total. Storage v12, UI and all mutations unchanged.
- [x] PostgreSQL 157/157; SQLite 60 pass / 44 PG-only skip. New 180-response six-role SQL/SQLite parity on 240 synthetic deliveries plus numeric/slice compatibility tests verify order, totals, edge values, filters and bounded hydration. Existing 159 scoped-operations/revocation comparisons remain passing.
- [x] Local PostgreSQL/API restarted using existing configuration; live health/login/SQL delivery pages/related reads/logout passed. No live delivery/retry/approval/financial test record or external message.
- [ ] Next: scoped-read load testing and remaining full-hydration/locking review. SQL count/sort/OFFSET costs, global lock and production acceptance remain pending. Guide: API docs/postgres-delivery-pagination.md.

## PG-SCOPED-READ-LOAD-01 - 2026-11-15
- [x] Added npm run test:load:reads: own disposable loopback PostgreSQL cluster, synthetic ten-class dataset, two local API instances, 14 validated read/denial routes, sequential/concurrent phases, latency/SQL/hydration metrics and an observed root-row lock probe. No external URL/.env target accepted.
- [x] Final 1000-student/5000-delivery run: 280 requests each at concurrency 1/10; 0 failures; 29.74/37.68 req/sec; HTTP p95 129.63/376.39 ms. All 1176 timed requests across smoke/two default rehearsals passed; state fingerprints/reopen/cleanup verified.
- [x] Page hydration capped at 20 deliveries; own-student and full report-options reads still hydrate 5000 delivery profiles. Root-lock query p95 0.70/340.16 ms plus an observed waiter confirm queueing as a bottleneck. These local samples do not establish an SLA.
- [x] npm test 60 pass / 44 PG-only skip; no runtime/storage changes, so previous full PostgreSQL 157/157 remains the latest regression run. Local API liveness 200; real database/config untouched. Aggregate artifact: API docs/benchmarks/scoped-reads-2026-11-15.json.
- [ ] Next: remove unused center hydration from identity/student reads while retaining manager/assistant scopes, then minimal report-options reads. Global lock, mixed-write/sustained-load and production acceptance remain pending. Guide: API docs/postgres-read-load.md.

## PG-IDENTITY-STUDENT-CONTEXT-01 - 2026-11-15
- [x] Auth/me and student GET modes now skip full center payload/domain reconstruction and clones. Managers/assistants receive only scoped class/enrollment keys; other roles need no center records. Existing studentAccess/studentListScope, legacy teacher policy and active/history semantics retained.
- [x] PostgreSQL 158/158; SQLite 60 pass / 45 PG-only skip. New 108-response six-role SQL/SQLite parity verifies filters/detail/own/missing cases, historical enrollment, changed scopes/role/account/session and minimal-context/save guards. Live health/login/auth-me/student-list/detail/related reads/logout passed.
- [x] Same 1000-student/5000-delivery load: 560 timed requests, 0 failures, state/reopen/cleanup verified. Own-profile delivery hydration 5000 -> 0; sequential own-profile p95 127.19 -> 16.50 ms. New mixed p95 131.76/318.49 ms at 1/10 workers; local sample, not production acceptance.
- [x] Storage v12, UI/config and all mutation/global-lock behavior unchanged. Post-change artifact: API docs/benchmarks/scoped-reads-2026-11-15-student-context.json.
- [ ] Next: minimal report-options reads (still hydrate 5000 deliveries), then mixed-load/snapshot-consistency review before lock redesign. Guide: API docs/postgres-identity-student-hydration.md.

## PG-REPORT-OPTIONS-01 - 2026-11-15
- [x] Report-options GET now uses minimal SQL-scoped class/enrollment/branch/student-name context. Existing report handler preserves historical/archived/empty classes, confirmed linked students without enrollment, order and canFinance; read-only guards retained.
- [x] PostgreSQL 159/159 plus final targeted projection parity; SQLite 60 pass / 46 PG-only skip. New six-role checks cover forged scope hints, reassignment/revocation/expiry and absence of unrelated domains. Live report-options/auth/student/related reads passed.
- [x] Same 1000-student/5000-delivery QA: 560 timed requests, 0 failures, state/reopen/cleanup verified. Options delivery hydration 5000 -> 0; sequential options p95 147.77 -> 35.66 ms; mixed p95 28.95/144.43 ms at 1/10 workers. Local samples only, not production acceptance.
- [x] Storage v12, UI/config, mutations and root-row lock unchanged. Artifact: API docs/benchmarks/scoped-reads-2026-11-15-report-options.json.
- [ ] Next: mixed read/write and snapshot-consistency rehearsal before read-lock redesign. Other admin options/background full reads and production acceptance remain pending. Guide: API docs/postgres-report-options.md.

## PG-MIXED-RECHECK-01 - 2026-11-26
- [x] Reran existing isolated PostgreSQL mixed-load harness on current code: 2000 synthetic students, 500 requests, 20 workers across two API instances; 0 failures, 100 acknowledged creates preserved after reopen.
- [x] Duplicate student-key race: 1 success / 9 conflicts. Measured 79.62 req/sec, p95 349.86 ms, p99 633.86 ms. New disposable loopback cluster only; configured database untouched. Artifact: API docs/benchmarks/mixed-2026-11-26.json.
- [ ] This verifies student read/write behavior only. Cross-domain snapshot consistency during concurrent finance/attendance/identity changes still requires a dedicated rehearsal before changing locks. Runtime/storage v12 unchanged; no production acceptance claim.
Cross-domain snapshot regression passed. Next evaluate scoped read isolation.
- [x] Validate scoped repeatable reads with a concurrent writer on PostgreSQL QA.
