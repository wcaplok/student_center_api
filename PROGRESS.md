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

## NOTIFY-01 — 2026-11-12
Đã bổ sung cấu hình trung tâm/cơ sở, preferences cá nhân, catalog, keys chống trùng, event/delivery audit, bộ lọc inbox/log và re-check thủ công an toàn. Gắn các producer điểm danh, nghỉ buổi, học bù, bảo lưu/thôi học, bài tập/quiz và tài chính vào metadata nguồn. Giao diện tại Leave & makeup → Notifications với Inbox, My preferences, Delivery history và policy theo quyền. Dữ liệu thông báo mới được kiểm tra lại liên kết con/phân công khi đọc.
Kiểm chứng backend: npm test 51 pass +4 PG-only skip (55 tổng). PostgreSQL 18 QA riêng đủ 55/55 pass; có HTTP suppression không hủy khoản phí, policy/preference persistence sau restart, retry đồng thời không nhân đôi inbox, quyền/thu hồi scope, cap số lần thử và rollback. UI QA riêng: tắt inbox/bật định tuyến Zalo cho finance → tạo charge giả → thấy in_app suppressed, Zalo blocked; bật lại inbox → re-check có lý do → delivered vào inbox, Zalo vẫn chưa gửi. Build/typecheck cuối được ghi bên dưới.
Không gửi ra Zalo/push; capabilities vẫn not_configured. Chưa có worker retry/backoff hoặc realtime inbox. Cấu hình ngoài cần provider và liên kết người nhận. Không thay .env/dữ liệu thật; code đợt này chưa commit/push. Bước có thể làm độc lập tiếp theo: REPORT-01 (chuyên cần/kết quả/công nợ); NOTIFY-02 chờ cấu hình tích hợp thật, DB-01 chờ server ngoài.

Kết quả cuối NOTIFY-01: PostgreSQL 55/55 pass; SQLite 51 pass +4 PG-only skip. Admin typecheck đạt, build production đạt (21.00 giây); còn cảnh báo bundle >500 kB đã ghi ở BUILD-02. API/web QA đã dừng; SQLite giả và PostgreSQL cluster tạm đã dọn đúng đường dẫn. Không gửi tin ngoài, không đổi dữ liệu thật/.env và chưa commit/push.

## REPORT-01 — 2026-11-12
Đã thêm module reports và màn Reports cho sáu vai trò, với các báo cáo attendance/learning/finance có bộ lọc. Finance dùng lại ledger; homework chỉ latest submitted version và grade published; quiz chỉ lượt hoàn tất và điểm đã release. Không thêm ghi dữ liệu, không đổi schema/database. Đã kiểm chứng bằng unit + HTTP scope và đối chiếu số dư; chưa kiểm tra thao tác trình duyệt trong đợt này. Kết quả npm test: 54 pass +4 PostgreSQL-only skip (58 tổng). Đây là kết quả SQLite của đợt reports; kết quả PostgreSQL 55/55 ở đợt thông báo là lịch sử, không đại diện cho 3 test mới. Typecheck/build cuối ghi dưới đây. Chưa commit/push cả NOTIFY-01 và REPORT-01. Các mở rộng và giới hạn nằm ở PRD/TASKS.

Kết quả cuối REPORT-01: Admin typecheck và build production đạt (20.91 giây). Còn cảnh báo chunk >500 kB từ trước. git diff --check đạt. Không chạy lại PostgreSQL hoặc thao tác browser trong đợt báo cáo; không có dịch vụ/database QA mới cần dọn. Chưa commit/push.

## Cập nhật GitHub NOTIFY-01 / REPORT-01 — 2026-11-12
Người dùng yêu cầu push hai repo. Remote main khớp HEAD trước commit. Kiểm chứng mới nhất: API SQLite 54 pass +4 PG-only skip (58 tổng); PostgreSQL QA 55/55 ở đợt thông báo, không bao gồm 3 test report mới. Admin typecheck và production build đã đạt sau thay đổi report cuối. Không lặp test khi không có thay đổi code mới. Đã kiểm tra file loại trừ và staged diff; không đưa .env/database/dữ liệu QA vào Git. Xem git log/origin/main cho commit phát hành; các ghi chú chưa push ở mục trước là lịch sử.

## QA-01 — 2026-11-12
Đã bổ sung acceptance test HTTP 6 vai trò xuyên attendance/finance/homework/reports/notifications, qua restart và thu hồi liên kết parent. Kết quả PostgreSQL 18 QA 59/59 pass; SQLite 55 pass +4 PostgreSQL-only skip. Luồng xác minh số dư tổng 460, branch 160, family 60 (VND giả), draft grade null rồi published 9, dữ liệu chéo lớp bị chặn và token cũ bị thu hồi.
Đã sửa Reports.tsx: lỗi options độc lập với lỗi dữ liệu; Refresh tải lại options; callback không cập nhật state sau abort. Admin typecheck/build đạt (20.16 giây); cảnh báo bundle lớn còn trong BUILD-02. Không thực hiện browser acceptance trong đợt này. Ma trận và giới hạn ở docs/acceptance.md của API. Chưa phải nghiệm thu production: DB server ngoài, restore/tải/HTTPS và provider thật vẫn còn. Chưa commit/push đợt QA-01.

## Cập nhật QA-01 và quy tắc GitHub — 2026-11-12
Người dùng yêu cầu tự commit/push sau mỗi giai đoạn từ nay. Đã lưu chỉ dẫn vào RULES.md. Đợt này phát hành phần QA-01 còn chờ: acceptance HTTP 6 vai trò, sửa tải lại/error bộ lọc Reports và tài liệu. Bằng chứng trước push: PostgreSQL QA 59/59 pass, SQLite 55 pass +4 skip, Admin typecheck/build đạt; không có thay đổi nghiệp vụ mới cần chạy lại toàn bộ. Xem git log/origin/main cho commit phát hành; ghi chú chưa push ở mục trước là lịch sử.

## QA-02 — 2026-11-12
Đã smoke-test trực tiếp browser với cả sáu vai trò trên fixture hai cơ sở: Admin thấy debt 600đ/3 charges, Manager chỉ branch A 300đ/2 charges, Parent/Student 200đ/1 charge. Chuyên cần Manager/Teacher/Assistant chỉ 2 entries, Parent/Student 1 entry. Teacher thấy homework published 8/10 và bị Access denied khi mở /finance; Assistant không có tài chính. Parent đọc tất cả 5 tin làm badge về 0 nhưng Student vẫn 5 unread.
Reports viewport 390×844 có documentWidth=viewportWidth=390. Đã chèn lỗi options API 503 chỉ trong process QA: lỗi bộ lọc vẫn hiển thị cùng dữ liệu báo cáo; sau khôi phục + Refresh, lỗi biến mất và lựa chọn tài chính trở lại. Screenshot/tài liệu tại docs/acceptance-browser.md trong Admin. Không sửa mã sản phẩm, không chạy lại test/build chỉ vì tài liệu; bằng chứng tự động gần nhất QA-01 PostgreSQL 59/59, SQLite 55+4 skip và frontend typecheck/build đạt.
Chưa phải nghiệm thu production hay toàn bộ nghiệp vụ bằng browser. QA-03 và OPS-01 còn mở. Không đổi .env/data thật hoặc gửi qua provider ngoài. Theo quy tắc người dùng, đợt QA-02 sẽ tự commit/push; xem git log/origin/main cho mốc đồng bộ mới nhất.

## OPS-BACKUP-01 — 2026-11-12
Added db:backup and db:restore CLI in API, with operational guide docs/backup-restore.md. Verified SQLite synthetic round-trip, retained account count, cleared sessions and rejected existing target; test files cleaned. No real .env/data modified. PostgreSQL logical export is implemented but not exercised in this batch; this is not production recovery approval. No web code changed. Automatic stage commit/push follows the user instruction; see git log/origin/main for the latest revision.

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
- Final SQLite regression: 58 passed / 9 PostgreSQL-only skipped (67 total).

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
- Final local runtime verification: database stop/auto-start and persistent state/export comparison passed; live API health, administrator login, scoped student reads and PostgreSQL-backed logout passed. API and local cluster left running. Default regression passed; private configuration/backups excluded from Git.

## PG-AUTH-QUERY-01 — 2026-11-12
- [x] Exact hashed-session-key/account SQL lookup for GET auth/me and student list/profile reads; at most one identity hydrated, with unchanged expiry/status/scope enforcement. No auth cache or client-controlled scope.
- [x] Shared session-key parser, read-only save guard and disabled student hydration; login/mutations/other workflows retain full-state transactions. Storage v4 and local PostgreSQL configuration unchanged.
- [x] PostgreSQL 75/75; SQLite 58 pass / 14 PostgreSQL-only skip. Dedicated 104-account/session fixture covers invalid/expired/disabled/revoked tokens, cross-instance role/status updates and public response privacy. Local migrated API smoke passed without password resets.
- [ ] Next: further scoped read repositories and center-entity normalization before changing global transaction locking. Sustained/production acceptance remains pending. Guide: API docs/postgres-auth-queries.md.
- Mixed-load verification: 2000 students / 500 requests / 20 workers, 0 unexpected failures, 100 creates preserved, race 1 success / 9 conflicts; local p95 250.46 ms / 95.97 req/sec. Sample is not an auth-scaling benchmark or production SLA.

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

## Cross-domain snapshot verification
- [x] PostgreSQL QA passed a concurrent batch using two independent adapter pools. Sixteen reads verified matching revisions across accounts, tuition charges and attendance. Seven writes committed and one deferred foreign-key failure rolled back across all three domains.
- [x] The backup transaction retained its original complete snapshot across the commits. A fresh transaction read all seven committed revisions.
- Next test a scoped read using a repeatable-read snapshot without taking the root row lock.

## Scoped PostgreSQL read isolation
- [x] Scoped reads use REPEATABLE READ READ ONLY and can complete while a writer holds the app_state row lock.
- [x] PostgreSQL regression 161/161. The concurrent profile test preserves the original snapshot across commit and a fresh read sees the committed value.
- [x] Disposable load rehearsal passed 56 requests across 1 and 4 workers with zero failures. The authenticated GET completed while the writer held the lock.
- Requests overlapping permission changes use their initial snapshot. Requests started after commit see the new permissions.
