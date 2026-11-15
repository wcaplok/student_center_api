# Minimal report-options read context

GET `/api/v1/reports/options` now selects authorized classes and only the enrollment/class/branch/student metadata required by the existing report handler. It skips attendance, learning, finance, notification and request hydration. Class scope reuses the existing SQL center selector; response shaping and final authorization remain in `handleReports`.

Historical enrollments and archived classes remain eligible according to the original report policy. Families retain all confirmed linked student choices, including a student without any enrollment. Staff choices derive from membership in authorized classes, independent of enrollment active status. Empty authorized classes remain in class choices, while branch choices still require an authorized class. Class/branch/student order, missing/null field behavior and canFinance remain unchanged. Forged role/branch/student query parameters do not grant access.

Current-account/session identity and read-only save guards remain in place. Storage stays v12 with no schema/config migration. Mutations, UI and the global root-row lock are unchanged. Full account/admin option routes and background expiry scans remain separate work; this does not establish production acceptance.

Verification: full PostgreSQL 159/159, plus final targeted six-role parity after projection refinement; SQLite 60 pass / 46 PostgreSQL-only skip. New scoped parity checks cover all roles, historical/archived/empty classes, linked students without classes, forged filters, reassignment/revocation and expiry. Instrumentation verifies only classes/enrollments/branches plus minimal student-name profiles, exact identity and save rejection. Live report-options and related auth/student/report reads passed.

The load harness retains the historical `full-options-baseline` endpoint label for comparisons, but now asserts zero report-options delivery hydration. It separately records any full background-maintenance hydration. Previous benchmark artifacts remain unchanged.

## Load follow-up - 2026-11-15

Same synthetic fixture and 14-route mix: 1,000 students, 10 classes, 5,000 deliveries, 280 requests per phase. [Post-change artifact](benchmarks/scoped-reads-2026-11-15-report-options.json); [prior artifact](benchmarks/scoped-reads-2026-11-15-student-context.json).

| Measurement | Prior sequential | New sequential | Prior 10 workers | New 10 workers |
| --- | ---: | ---: | ---: | ---: |
| Report-options p95 | 147.77 ms | 35.66 ms | 309.26 ms | 136.13 ms |
| Mixed HTTP p95 | 131.76 ms | 28.95 ms | 318.49 ms | 144.43 ms |
| Mixed requests/sec | 43.02 | 67.09 | 53.23 | 112.10 |
| Report-options delivery hydration | 5000 | 0 | 5000 | 0 |

All 560 timed requests passed their expected responses. Own-profile delivery hydration remained zero and delivery pages at most 20. Persistent fingerprints, reopen verification and disposable-cluster cleanup passed. The root-row wait probe still observed contention. These are short local samples from separate runs, not a statistically controlled speedup or production SLA. Next: mixed read/write and snapshot-consistency rehearsal before changing read locks.
