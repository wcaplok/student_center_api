# PostgreSQL student storage v2 — first normalization step

## Storage and compatibility

The PostgreSQL adapter now stores one student per row in students, with an ID primary key, BIGINT ordering rank, JSONB profile, and generated/indexed student_code and email_lower columns. Unique student codes and case-insensitive email keys are enforced by PostgreSQL. Absent legacy code/email values remain NULL; all existing profile properties, including unknown legacy fields, are preserved. This is partial normalization: profile attributes remain JSONB and cross-domain foreign keys are not introduced yet.

app_state.storage_version=2 marks this layout. Its payload.students array is empty; students is the authoritative store. Other domains (users, sessions, center workflows, finance and learning) remain in the snapshot. The adapter reassembles the existing db.state contract for modules, so HTTP payloads, authorization, SQLite format and FE behavior stay compatible. All requests still acquire the app_state row lock. This change does not remove global serialization or introduce SQL-based pagination/filtering.

Student writes compare prior/current rows, delete removed IDs and upsert only changed profiles/ranks. Gapped BIGINT ranks preserve order without rewriting existing rows on ordinary prepends/inserts. Explicit reorder or exhausted rank gaps rebalance within the same transaction. A non-student mutation leaves student row versions untouched. Student rows and remaining snapshot commit or roll back together; HTTP success still follows commit.

## Upgrade procedure

1. Stop ALL older API instances and writers. Mixed old/new adapter versions are unsupported: an old reader would see an empty students array. The extraction check blocks writes that try to put students back in the snapshot, but cannot make old readers compatible.
2. Take a logical backup using the current db:backup tool and verify recovery into a separate target. The updated exporter can read both storage v1 and v2; do not use an older exporter after migration.
3. Start the new API against the intended database. Initialization holds an advisory lock and performs migration in one transaction. It creates the student table, copies profiles/order, clears only payload.students, sets storage_version=2 and installs an extraction constraint. Existing revision, users, sessions, links and other payload properties are preserved. A new database or SQLite import follows the same path. A second startup sees version 2 and never recopies the empty array.
4. Validate counts, scopes, representative business operations and a new backup/restore before admitting traffic. No deployment or production migration was performed in this development stage.

Duplicate IDs/codes/emails, invalid IDs, an occupied migration target or an unknown storage version abort startup. Transactional DDL/data changes roll back; the legacy source remains unchanged on failed migration. Investigate the source conflict; do not delete the live source or silently deduplicate history.

There is no automatic down migration. For rollback, keep the original database and deploy the prior release with a verified pre-upgrade backup in a separate empty target. Do not run an old API against storage v2. Restore removes sessions by design and requires sign-in again. Never overwrite the live database during a drill.

## Backup consistency

A raw SELECT payload FROM app_state no longer contains students. The exporter reconstructs a portable logical snapshot from both tables inside BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY. Both parts therefore belong to one committed version, even if another API commits between SELECTs. The output format stays compatible with SQLite restore/import. The backup integration test exports PostgreSQL, restores SQLite, imports into a separate PostgreSQL database and compares the entire payload, allowing only session revocation.

## Follow-up work

Move accounts/sessions and domain entities into explicit relational tables, then introduce repositories and SQL filtering/pagination with backend scope checks. Remove the global state lock only after replacing cross-domain transaction assumptions and testing billing/attendance/quiz concurrency. Existing modules must not bypass authorization to query the student table directly. Private file storage remains a separate task.

## Verification — 2026-11-12

- PostgreSQL 18 full suite: 67/67 passed. An additional targeted 8/8 run verified legacy v1 export before migration as well as v2 reconstruction. Tests cover migration fidelity/order/unknown properties, persisted edits/deletion/restart, rollback for duplicate legacy keys and runtime email conflicts, cross-table rollback, unchanged row versions for non-student writes and ordinary prepend/insertion, and repeatable-read export while another transaction commits.
- Recovery integration passes PostgreSQL export -> new SQLite restore -> separate empty PostgreSQL import, preserving the full synthetic payload and revoking restored sessions. Existing six-role HTTP acceptance and finance/learning/report/notification workflows also pass with the new adapter.
- Final mixed-load rehearsal: 2000 initial students, two API instances, 500 requests / 20 workers, 0 unexpected failures, 100 acknowledged creations preserved after reopening storage; duplicate race 1 success / 9 conflicts. 10.436 seconds, 47.91 requests/sec, p50 392.84 ms, p95 582.33 ms, p99 723.55 ms.
- These are local samples with some overlapping QA activity, not a controlled benchmark. The final result is slower than the earlier all-snapshot sample; no performance gain over storage v1 is claimed. This stage establishes row storage/constraints/migration correctness. Full-list hydration and the global lock still cost time and must be removed through scoped repositories in later work. The first per-row draft also rewrote ordering on each prepend; gapped ranks and a row-version regression check address that extra write amplification.
- All migrations and load runs used test-owned clusters only. No user .env, external server or production database was changed. Temporary QA clusters were stopped and removed.

Final default SQLite run: 58 passed / 9 PostgreSQL-only skipped (67 total).

Current follow-up: storage v3 adds SQL student queries and derived search metadata. See [SQL query guide](postgres-student-queries.md); the v2 descriptions above record the previous stage.

Current storage version v4 also extracts accounts and authentication sessions: [identity guide](postgres-identity.md).
