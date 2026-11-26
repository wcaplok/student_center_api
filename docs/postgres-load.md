# Isolated PostgreSQL mixed-load rehearsal

Run from API root:

    npm run test:load:postgres

Requires installed PostgreSQL executables. Windows defaults to C:/Program Files/PostgreSQL/18/bin. Set PG_QA_BIN for another installation. Run under a normal non-root account where PostgreSQL initdb is permitted.

Optional tuning (PowerShell):

    $env:PG_LOAD_STUDENTS='2000'
    $env:PG_LOAD_REQUESTS='500'
    $env:PG_LOAD_CONCURRENCY='20'
    npm run test:load:postgres
    Remove-Item Env:PG_LOAD_STUDENTS, Env:PG_LOAD_REQUESTS, Env:PG_LOAD_CONCURRENCY

Student/request/worker limits are 8..10000, 10..10000 and 1..100. This tool ignores DATABASE_URL and does not load .env. It initializes a NEW cluster in an OS temporary directory, chooses a local free port, binds PostgreSQL and two HTTP API instances to loopback, and uses only synthetic accounts. The temporary cluster uses trust authentication: run only on a trusted local QA machine, never expose it to a network. Port reservation is released before startup; a collision makes startup fail rather than select an existing server.

The measured mix is 20% admin profile creation, 40% admin paginated profile reads, 20% student own-profile reads and 20% writes denied to teacher/student. Expected 403s count as successful authorization checks. Each HTTP call has a 30-second timeout. Login, cluster/API initialization, collision race and persistence checks are outside the measured interval. Percentiles include the expected-denial requests; these are not isolated write or read percentiles.

Assertions verify each result's status and relevant payload, student identity despite a forged query parameter, denial of access to another student's profile, 10 concurrent duplicate business keys yielding exactly one creation and nine conflicts, and all acknowledged creates surviving storage close/reopen. Both APIs use separate connection pools against one database. They run in the same Node process; this does not model multiple hosts or process restarts. Persistence verification closes both API instances and database handles, then opens a fresh database handle.

The cluster is stopped before deleting the exact test-owned temporary directory. If stop fails, cleanup throws and retains the directory instead of deleting an active database. An interrupted OS process can leave resources behind; inspect its test-owned cluster before manual cleanup. No live cluster, .env or user data is selected. Errors produce nonzero exit status. No throughput SLA is enforced.

## Scope and interpretation

This workload covers student-profile operations and Admin/Teacher/Student policy. It does not cover concurrent fee receipts, attendance, homework files, quiz attempts, all six roles, realistic attachment volume, production network latency or long-duration stability. Existing business regression tests cover those workflows separately.

At the OPS-LOAD-PG-01 baseline the PostgreSQL adapter persisted the application as one JSONB snapshot, read it with SELECT ... FOR UPDATE per request and rewrote the snapshot on mutation. Student rows have since been extracted in storage v2 (see postgres-students.md), while the global request lock remains. Consequently concurrent reads/writes serialize on one row and larger datasets increase payload processing. This is an implementation limitation observed in src/infrastructure/database/postgres.mjs, not a claim that switching to PostgreSQL alone provides horizontal scaling. Use this rehearsal as a baseline before targeted persistence changes. Further relational normalization and representative workflow-specific workloads remain future work.

## Verified result — 2026-11-12

PostgreSQL 18, 2000 initial synthetic profiles, two API instances, 500 measured requests, 20 concurrent workers: 0 unexpected failures, 100 acknowledged unique creations, 72.10 requests/sec over 6.935 seconds. Aggregate p50 267.75 ms, p95 372.12 ms, p99 402.20 ms. The separate duplicate-key race produced 1 success and 9 conflicts. Reopening storage preserved every acknowledged creation, the original profiles and the single race winner: 2101 total profiles, no duplicate student codes. The temporary cluster was stopped and removed after completion.

The initial harness run expected student access to the admin list and failed 100 scope assertions; this was a test assumption error. The final harness uses the established /api/students/me endpoint, verifies the linked identity despite a forged query, and separately checks a different student's profile is forbidden. Product authorization was unchanged.

Default business regression suite: 58 passed, 5 PostgreSQL-only skipped (63 total). This stage changes QA tooling/docs only; it does not change runtime persistence or UI. Timing is one local sample and includes expected 403 responses, not a production capacity guarantee or a sustained-load measurement. Prior SQLite read-only numbers use a different workload and dataset and should not be compared as a database benchmark.

SQL student-query follow-up and new load sample: [storage v3 query guide](postgres-student-queries.md).

## PG-MIXED-RECHECK-01 - 2026-11-26
- [x] Reran existing isolated PostgreSQL mixed-load harness on current code: 2000 synthetic students, 500 requests, 20 workers across two API instances; 0 failures, 100 acknowledged creates preserved after reopen.
- [x] Duplicate student-key race: 1 success / 9 conflicts. Measured 79.62 req/sec, p95 349.86 ms, p99 633.86 ms. New disposable loopback cluster only; configured database untouched. Artifact: API docs/benchmarks/mixed-2026-11-26.json.
- [ ] This verifies student read/write behavior only. Cross-domain snapshot consistency during concurrent finance/attendance/identity changes still requires a dedicated rehearsal before changing locks. Runtime/storage v12 unchanged; no production acceptance claim.
