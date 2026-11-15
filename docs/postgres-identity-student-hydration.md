# Minimal identity and student read context

GET `/api/auth/me`, `/api/students`, `/api/students/me` and `/api/students/:id` now skip the full center snapshot and all extracted center-domain readers. These routes already used SQL session/student queries; the remaining unnecessary center reconstruction and pre-mutation clones have now been removed from their read transactions.

The adapter uses one `scopedRead` decision for minimal root metadata, indexed current-session identity, student hydration guards and skipped domain readers. GET auth/me needs only its current account/session and an empty class/enrollment context. Student reads for Admin/Teacher/Parent/Student need no center data. Manager/assistant student reads load only authorized class id/branchId plus enrollment classId/studentId/active fields. No schedules, lifecycle history, notes, attendance, tuition, assignments, quiz answers or notification rows are loaded for these routes.

Existing `studentAccess`, `studentListScope`, authorization and SQL student readers remain authoritative. Legacy Admin/Teacher record policy and parent/student confirmed links are unchanged. Managers use assigned branches; assistants use assigned class IDs. Enrollment active/history interpretation follows the existing profile policy, which differs from time-specific study participation; no pause/withdrawal semantics were silently changed. Empty or revoked scope remains denied/empty exactly as before, and identity/session changes are read fresh.

Only trusted read flags activate this context. Saves remain forbidden. Login/logout, account/avatar saves, student mutations and unrelated routes retain their original full transaction. Public response shapes and English UI are unchanged. Storage stays v12 without schema/config migration or data rewrite. The global app_state lock remains, as do full report-options reads and background expiry hydration; this stage does not claim production acceptance.

Verification: full isolated PostgreSQL 158/158; SQLite 60 pass / 45 PostgreSQL-only skip. Added 108 SQL/SQLite HTTP comparisons across six roles, auth/me/profile/list/filter/page/own/missing/forged-ID cases, active/inactive/historical enrollment, archived class, changed branch/class/family/student mapping and current-role/account/session revocation. Instrumentation verifies exact identity, guarded student hydration, only minimal class/enrollment keys and no unrelated center collections. Read-only save guards and all existing business/privacy/concurrency suites pass. Live health/login/auth-me/student-list/detail/related reads/logout passed without creating live student or financial test records.

The read-load script now asserts zero notification-delivery hydration for the own-student endpoint; its historical baseline artifact remains unchanged. A new post-change artifact records the same synthetic mix and limits. Local measurements are observational and share the previous harness's one-process/two-API, warm-cache, fixed-order, background-timer and global-lock limitations.

## Rehearsal after change - 2026-11-15

Same default fixture/mix as the prior audit: 1,000 synthetic students, 10 classes, 5,000 deliveries and 280 requests per phase. Post-change aggregate output: [artifact](benchmarks/scoped-reads-2026-11-15-student-context.json). Previous baseline remains in [the original artifact](benchmarks/scoped-reads-2026-11-15.json).

| Measurement | Prior sequential | New sequential | Prior 10 workers | New 10 workers |
| --- | ---: | ---: | ---: | ---: |
| Own-profile HTTP p95 | 127.19 ms | 16.50 ms | 384.91 ms | 318.49 ms |
| Mixed HTTP p95 | 129.63 ms | 131.76 ms | 376.39 ms | 318.49 ms |
| Mixed requests/sec | 29.74 | 43.02 | 37.68 | 53.23 |
| Own-profile delivery rows hydrated | 5000 | 0 | 5000 | 0 |

All 560 post-change timed requests passed expected status/payload checks. State fingerprints matched before/after load and after reopen, and the disposable cluster was stopped/removed. Page hydration remained capped at 20; report-options still hydrated 5,000 deliveries. An actual root-row lock waiter was still observed. Overall sequential tail latency did not improve in this sample; the mixed workload retains the slow full-options route and shared lock. Percentiles are short local samples from separate runs, not a statistically controlled speedup or production SLA. No locking policy changed.

Next: minimal report-options context, followed by renewed mixed-load/snapshot-consistency work before considering lock changes.

Follow-up: minimal report-options reads are implemented; see [report-options context](postgres-report-options.md).
