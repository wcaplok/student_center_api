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

## Production authentication and proxy limits

Run the API with `NODE_ENV=production` and set `ALLOWED_ORIGINS` to exact HTTPS web origins. Use the same HTTPS site for the web and API (prefer proxying `/api` on the web origin). Production refuses to start if an active seeded username still uses the development password. Before switching a development database to production, rotate the administrator password and disable unused demo accounts through account administration.

For NGINX as the public edge, put these shared zones in the `http` context:

```nginx
limit_req_zone $binary_remote_addr zone=center_login:10m rate=4r/m;
limit_conn_zone $binary_remote_addr zone=center_clients:10m;
```

Use the following locations in the HTTPS web server. The API must stay private so clients cannot bypass the public limits. The login zone is shared by workers of this NGINX instance and covers requests regardless of which API replica serves them. For multiple independent edges, use a shared gateway limiter or enforce an equivalent shared policy at the outermost edge.

```nginx
location = /api/auth/login {
    limit_req zone=center_login burst=8 nodelay;
    limit_req_status 429;
    client_max_body_size 64k;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_pass http://127.0.0.1:3000;
}

location /api/ {
    limit_conn center_clients 8;
    limit_conn_status 429;
    client_max_body_size 12m;
    client_body_timeout 15s;
    proxy_request_buffering off;
    proxy_http_version 1.1;
    proxy_pass http://127.0.0.1:3000;
}
```

If another load balancer sits in front of NGINX, resolve the client address only from that trusted hop. Set TRUST_LOOPBACK_PROXY=1 only when the API is reachable exclusively through a trusted loopback proxy that overwrites X-Real-IP as shown. Keep the Node login limiter as a fallback. Validate the actual proxy configuration and TLS before exposing it. Admin web logins use HttpOnly, SameSite=Strict cookies with Secure in production. Native API clients still use bearer tokens. Update the API before the web build and have existing web users sign in again.
