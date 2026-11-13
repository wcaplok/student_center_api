# PostgreSQL identity row storage — version 4

## What moved

accounts now stores one account per row: ID primary key, original list position, unique JavaScript-lowercased username_key, and the full profile JSONB. Existing password hashes, role/status, avatar draft-save behavior, child/student/branch/class links and unknown legacy fields are preserved. Missing legacy usernames retain a NULL key; existing application validation remains responsible for normal account input.

auth_sessions stores each hashed authentication key as primary key, user_id foreign key to accounts, BIGINT expiry in milliseconds, list position and the original session profile. Checks keep typed fields consistent with profile values. The foreign key is deferred until commit, so account/session changes can be applied in one transaction while orphan sessions are still rejected before HTTP success. User and expiry indexes are present. Session keys are existing hashes, not the bearer tokens sent to clients. Migration does not rehash credentials, extend expiries, issue tokens or silently purge sessions.

This is incremental normalization. Profile attributes and permission arrays remain JSONB, while identity rows have separate keys, constraints and indexes. No student/branch/class foreign keys are added here. Remaining center workflows and audit data stay in app_state. The adapter reconstructs users/sessions for current authorized modules on each transaction; it still hydrates all identity rows and retains the global app_state lock. Direct indexed authentication and reduced locking are follow-up work, not implemented in this stage.

## Migration and compatibility

The new release accepts storage v1/v2/v3 and migrates to v4 in one startup transaction under the initialization advisory lock. It creates empty identity tables, copies users and sessions in order, clears payload.users/payload.sessions, and updates the extraction/version guard. Student rows and SQL search metadata remain intact. New databases and portable imports follow the same path. Restarting v4 never recopies the empty arrays; missing identity tables in an existing v4 database cause startup failure rather than creating empty account tables.

Stop all older API instances first, back up with a compatible exporter, verify restore into a separate target, then start the new release and validate access before admitting traffic. Older adapters reject v4. Do not perform a mixed-version rollout. No production or external-server migration was performed during this development stage.

Duplicate account IDs, case-insensitive usernames, session keys, malformed session identity/expiry or orphan sessions abort migration. An already occupied identity target also aborts. DDL, student changes, identity copies and version/payload changes roll back together; the source snapshot is retained on failure. Investigate inconsistent source data rather than silently deleting accounts/sessions or history. Valid existing sessions, including their original expiries, survive migration. Expired sessions remain expired; normal login cleanup behavior is unchanged.

No automatic down migration is supplied. Roll back using the prior release and a verified pre-upgrade backup restored into a separate target. Do not run old code against a v4 database. Recovery restore intentionally clears sessions and requires new sign-in; this differs from an in-place migration, which preserves valid sessions.

## Runtime and backup

The adapter compares prior/current identity arrays and writes only changed/reordered rows, deleting removed rows. Account updates, session revocation, student changes and remaining snapshot updates commit atomically. Existing account disable/delete/scope/role/password workflows still revoke sessions through the backend. Username uniqueness and the session foreign key provide database checks in addition to application authorization. The Admin/Teacher/Student policy and all six role scopes are unchanged. SQLite's portable format and HTTP/FE contracts are unchanged.

The backup exporter supports storage v1/v2/v3/v4 and reconstructs students, users and sessions from their authoritative tables in one repeatable-read transaction. A raw app_state export is incomplete and must not be used as a logical backup. Derived search keys/order columns remain implementation details; the portable format still contains the original arrays. Recovery to SQLite and import into an empty PostgreSQL database remain supported, with restore session revocation.

## Evidence — 2026-11-12

- Full isolated PostgreSQL 18 suite: 74/74 passed, including nested invalid-identity migration cases. Existing six-role HTTP acceptance, SQL/SQLite parity, avatar persistence, password/scope/role revocation and cross-instance session tests pass.
- Dedicated v3 -> v4 case compares the full portable payload, checks stored hashed sessions, rejects username collision and account deletion with a retained session, and confirms rollback of student/center changes. A migrated admin token authenticates on both APIs; password change revokes it across instances without revoking another user's token; logout then revokes that other token across instances.
- Legacy duplicate usernames, duplicate session keys and orphan sessions abort migration and leave the original source intact with no partially created identity tables.
- PostgreSQL backup -> SQLite restore -> separate PostgreSQL import preserves the synthetic payload with sessions removed only by restore. Recovery fixtures now use structurally valid session user/key/expiry fields so the foreign key is exercised.
- Default SQLite suite: 58 passed / 13 PostgreSQL-only tests skipped. PostgreSQL executes three extra nested cases, explaining its larger total.

All test-owned clusters are stopped and removed after verification; no .env or live database is selected. Production recovery acceptance, sustained workloads and operational alert delivery remain pending.

Mixed-load rehearsal: two local API instances, 2000 initial students, 500 requests / 20 workers, 0 unexpected failures, 100 acknowledged creates preserved after reopening storage, duplicate race 1 success / 9 conflicts. Measured 5.682 seconds, 87.99 requests/sec; p50 219.08 ms, p95 307.55 ms, p99 350.86 ms. This is a small same-process sample, not a production SLA or an authentication-capacity benchmark. It is slower than the preceding v3 sample; no speedup is claimed from extraction alone. All identity rows are still loaded on each transaction, which remains a target for indexed authentication work.

Read-route optimization follow-up: [indexed authentication](postgres-auth-queries.md). Other workflows still hydrate identity rows as described above.

Current local storage is v5 after [center extraction](postgres-center.md); identity rows and authentication behavior remain compatible.
