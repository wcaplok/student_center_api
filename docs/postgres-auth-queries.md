# Indexed authentication on read routes

## Implemented scope

GET /api/auth/me and GET /api/students (including /me and individual profile GETs) now use an exact hashed-session-key lookup joined to its account. The PostgreSQL session key and account ID primary keys support this query. At most one session/account is hydrated instead of all identity rows. These paths also skip full student hydration; student list/detail SQL queries retain their established backend scopes.

The router chooses identityReadsOnly from method/path and hashes the bearer token with the shared session-key helper. It never accepts a client-supplied user ID, scope, raw SQL condition or mode flag. The adapter gets the exact hashed key as a SQL parameter; malformed or missing tokens become a null key and produce no identity rows. Raw bearer tokens are not sent to the database or included in telemetry. The existing authorize function still checks expiry, active account status and current permissions and returns the same public payloads/errors.

The query reads current committed account/session rows on every request; no authorization cache is introduced. Disabled accounts, changed roles/scopes, password changes and logout remain visible across instances. The global app_state row lock remains, so the read is serialized with existing mutation transactions. This stage reduces hydration/query volume; it does not remove the global lock or claim multi-host scaling.

## Writes and compatibility

Login, logout, password/avatar/account mutations and other workflows retain the full-state transaction path. They still atomically write accounts, sessions, students and remaining state using the v4 adapter. Login username lookup and global identity list reads are not optimized in this stage. Read mode rejects db.save(); accessing db.state.students in that mode also fails instead of accidentally loading the whole table. Only the explicitly selected read routes may use a single-identity state because their handlers do not need unrelated accounts or sessions.

SQLite keeps the existing array-based authorization path; the shared bearer-key parser preserves its behavior. No schema migration, password change, session reissue, database reset or .env update is required. Storage remains v4. Backup/restore and previous-release compatibility follow the existing v4 guides. The local development API reloads the code while retaining the migrated PostgreSQL database.

## Evidence — 2026-11-12

- Full isolated PostgreSQL 18 suite: 75/75 passed, including six-role HTTP acceptance, password/scope/role revocation, cross-instance logout, migration and recovery.
- Dedicated fixture contains 104 accounts and 104 sessions. Instrumentation verifies at most one identity/session is visible in selected transactions and full student hydration is disabled. Cases include valid admin/student reads, unauthorized profile access, missing/malformed/unknown/expired tokens, disabled account, forged user query, public payload privacy and a blocked attempt to save in read mode.
- A second database instance changes the account role, disables it, then removes its session. Requests immediately observe those changes, while another account's session remains valid.
- Default SQLite run: 58 passed / 14 PostgreSQL-only skipped (72 total); the full PostgreSQL total includes three nested migration cases that do not run in the skipped suite.
- The already migrated local API passed health, anonymous denial, existing administrator login, SQL student count, current-account read and logout followed by denial. The smoke did not reset any account password or run a test suite against the user's live database.

Next: extend narrowly scoped repositories to other read workflows, normalize remaining center entities, and establish explicit transaction boundaries before changing global locking. Production deployment and sustained multi-host workload acceptance remain pending.

Mixed-load sample after this change: two API instances, 2000 initial synthetic students, 500 requests / 20 workers, 0 unexpected failures, 100 acknowledged creates preserved after reopening storage and duplicate race 1 success / 9 conflicts. Measured 5.210 seconds, 95.97 requests/sec; p50 198.64 ms, p95 250.46 ms, p99 326.79 ms. This mixed workload has only a few synthetic login accounts and is not an authentication-scaling benchmark. The previous v4 sample was 87.99 requests/sec / p95 307.55 ms; short local samples are not controlled benchmarks or a production SLA. The test-owned cluster was stopped and removed; the user's separate local PostgreSQL and API remain running.

Follow-up (2026-11-15): identity/student reads also skip full center reconstruction; manager/assistant scope uses minimal metadata. See [identity/student context](postgres-identity-student-hydration.md).
