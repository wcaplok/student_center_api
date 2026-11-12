# QA-01 — HTTP acceptance baseline

Date: 2026-11-12. Uses synthetic data and isolated databases; this is not production approval.

## Reproducible evidence

- npm test: 55 pass +4 PostgreSQL-only skip (59 total).
- npm run test:postgres: 59/59 pass on temporary PostgreSQL 18.
- Admin: npm run typecheck and npm run build pass (20.16 seconds).
- The new acceptance scenario is in tests/api.test.mjs and runs under both database fixtures.

## Six-role scenario

Two branches/classes, three students, attendance finalized, fee creation, payment, discount, refund, private homework submission, draft/published grading, reports, restart and parent-access revocation.

| Actor | Attendance entries | Debt (synthetic VND) | Delivery history |
| --- | --- | --- | --- |
| Admin | 3 | 460 | All |
| Assigned manager | 2 | 160 | Assigned branch |
| Assigned teacher | 2 | Denied | Own deliveries |
| Assigned assistant | 2 | Denied | Own deliveries |
| Linked parent | 1 | 60 | Own deliveries |
| Student | 1 | 60 | Own deliveries |

All actors see null for the draft homework grade, then published score 9. Reports contain neither submitted text nor draft feedback. Cross-class report IDs are rejected for non-Admin actors. After removing the parent link, the old session returns 401; a new session sees no child attendance/inbox and cannot mark an old notification ID read.

Existing suite also verifies avatar ownership, account/session revocation, scheduling conflicts, makeup eligibility, preservation/withdrawal boundaries, immutable quizzes, score release policy, billing overlap/idempotency, notification retry/audit and transaction rollback.

## Defect corrected

Reports previously shared one error state between options loading and data loading, so one request could clear the other error; Refresh only retried report data. Options now have a separate error, retry on Refresh and respect abort/unmount before state updates. No business or database contract changed.

## Still required

- Browser acceptance on each role/device, including injected network failures for report selectors; not performed in this batch.
- Backup/restore on the deployment environment; actual external PostgreSQL migration; HTTPS/config/monitoring and load testing.
- Bundle-size warning remains in BUILD-02.
- Zalo/push and real online payment remain unconnected; passing API tests is not evidence of provider delivery.
- Do not use synthetic amounts or this matrix as a production financial reconciliation.

## QA-02 follow-up
Browser smoke checks for six roles, mobile-width reports and report-options failure/recovery were completed on 2026-11-12. Evidence is documented in the Admin repository at docs/acceptance-browser.md. This completes that narrow browser baseline, not all browser/device or production checks listed above.
