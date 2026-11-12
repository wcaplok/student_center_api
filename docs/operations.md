# Operations probes and local load smoke

GET /api/health/live returns 200 when the HTTP process can answer, without acquiring a database transaction. GET /api/health retains its existing response on success and returns sanitized 503 on storage failure. PostgreSQL readiness exercises its normal transaction/read path; SQLite readiness reads the persisted application row rather than cached state. These probes expose no database URL, user details or schema. They are availability signals, not integrity checks. Existing PostgreSQL connection/statement timeouts apply; configure probe timeouts accordingly. OPTIONS preflight no longer needs a database transaction; the same origin allowlist remains enforced.

Every response has a server-generated X-Request-Id (client values are ignored). Allowed browser origins can read this header. Set REQUEST_LOG=1 when starting the API to emit one JSON metadata record per finished response: event, requestId, status, durationMs. Logging is off by default. Request telemetry excludes URLs/query strings, IP addresses, identities, authorization headers and request/response bodies. Aborted connections that never finish are not counted. Existing startup/error logs remain separate. Collection, rotation, dashboards and alerts must be configured in the deployment environment; none are provisioned automatically.

## Local read-load smoke

    npm run test:load

Optional PowerShell tuning:

    $env:LOAD_REQUESTS='1000'
    $env:LOAD_CONCURRENCY='20'
    npm run test:load
    Remove-Item Env:LOAD_REQUESTS, Env:LOAD_CONCURRENCY

The script creates a temporary SQLite database, starts a local ephemeral-port API with synthetic demo accounts, logs in once, warms up, then alternates authenticated GET /api/auth/me and GET /api/students. It never reads .env or uses DATABASE_URL, external HTTP targets or live data. Each measured request has a 10-second timeout; failures yield nonzero exit status. Request/worker limits are 10000/100. Cleanup closes the server/database and removes test-owned temporary files.

2026-11-12 evidence: 500 requests, concurrency 20, 0 failures, 0.319 seconds, 1566.36 requests/sec, p50 11.1 ms, p95 23.58 ms, p99 33.17 ms. This is a short same-process SQLite read smoke with 8 students, excluding login/warmup. It does not measure PostgreSQL throughput, concurrent writes/uploads/quizzes, realistic data volume, network latency or sustained capacity. No performance SLA is inferred and no timing threshold is enforced.

Regression evidence: isolated PostgreSQL 18 run 62/62 passed. After adding a SQLite closed-handle check, default suite 58 passed / 5 PostgreSQL-only skipped (63 total). Probes are tested for failure/recovery, origin denial, log redaction and request ID uniqueness. The PostgreSQL QA service was stopped and its test cluster removed. Next: representative PostgreSQL workloads, production monitoring/alert delivery and deployment HTTPS acceptance.

For an isolated PostgreSQL mixed-read/write baseline, see [PostgreSQL load rehearsal](postgres-load.md).
