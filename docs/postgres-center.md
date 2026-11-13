# Center relational storage — version 5

## Scope

branches, classes and enrollments are now authoritative PostgreSQL row tables. Each keeps its existing ID, complete profile JSONB and a gapped BIGINT rank for original array ordering. Common ordering allocation is shared with student storage; ordinary insert/prepend operations do not rewrite unchanged profiles.

Generated/indexed columns expose class branch/teacher and enrollment class/student references. Deferred foreign keys link classes to branches/accounts and enrollments to classes/students, so cross-domain writes can commit together and invalid final relationships fail before HTTP success. Legacy class fields that were absent remain nullable; non-null references must resolve. Enrollment class/student references are required. Unknown profile properties, active/archive flags, pause/withdrawal details and history are preserved. No duplicate-active-enrollment or capacity constraint is silently added at migration: those policies remain enforced by existing authorized workflows under the global lock.

This is partial normalization. Profile attributes remain JSONB. Subjects, courses, rooms, class sessions, attendance, leave/makeup, finance, learning and notifications remain in the center snapshot. There are no relational course/session/room foreign keys yet. SQL list filtering for these three resources is also future work: the adapter reconstructs their arrays for current modules and backend scope checks. The global app_state lock remains.

## Migration and runtime

Storage v1-v4 migrates transactionally to v5 at startup under the initialization lock. After the existing student/identity migrations, empty center tables receive the original arrays; the packed snapshot retains empty-array markers only for collections that existed. Missing properties and an absent center object remain absent, avoiding additions or resurrection of deleted collections on restart. Other center values and root revision are preserved.

Duplicate IDs, malformed collections, an occupied target or dangling provided references abort migration. DDL, copies, constraints, version and snapshot changes roll back together; no silent deletion/deduplication repairs are attempted. Existing v5 startup verifies relational tables instead of recreating missing center tables. Read reconstruction rejects inconsistent markers/data. Array marker constraints prevent putting full collections back into app_state.

Students, identities, these three center tables and remaining state are committed in one transaction. Changed rows are upserted and removed records deleted; deferred references ensure the final state is valid. The normal public workflows still archive records and protect history according to their existing rules. Database foreign keys supplement authorization rather than granting access. Admin/Teacher/Student policy and the six-role branch/class/child scopes remain unchanged.

## Upgrade, backup and rollback

Stop every older API instance first. Take a compatible logical backup, verify restore in a separate target, upgrade, compare the entire portable state and validate representative operations before restarting the API. Older releases reject v5; mixed versions are unsupported. app_state alone is no longer a logical backup.

The updated exporter supports storage v1-v5 and reconstructs student, account/session and center rows inside one repeatable-read transaction. Array presence/order and snapshot history are restored to the same portable format. SQLite restore still revokes sessions; in-place migration preserves sessions. A backup spanning a concurrent center-row and snapshot write sees a single committed version.

There is no automatic down migration. Keep the pre-upgrade backup and prior release. Rollback requires stopping the API and restoring that backup into a separate empty target compatible with the prior release; assess writes made after cutover. Do not run v4 code against the upgraded database or overwrite newer user data. Private backups/receipts and credentials stay outside Git.

## Verification — 2026-11-13

- Full isolated PostgreSQL 18 regression: 81/81 passed. After adding the final-seat race, the targeted PostgreSQL suite passed 23/23 (including nested cases). Default SQLite regression: 58 passed, PostgreSQL-only tests skipped.
- Dedicated v4 -> v5 case compares complete portable state, custom fields, history and ordering; checks empty packed markers; proves cross-domain rollback for an invalid enrollment and referenced-branch deletion; verifies a prepend leaves existing row versions unchanged; and checks backup consistency during a concurrent class/audit change plus storage reopen.
- Duplicate center IDs and missing branch/teacher/student references abort legacy migration and leave the original source unchanged with no partially created class table.
- Two APIs simultaneously request the last seat: one enrollment succeeds and one returns 409; both instances and the relational table contain exactly one enrollment.
- Existing six-role HTTP acceptance, scheduling/capacity, parent requests, billing, homework/quizzes, reports, auth revocation and portable recovery remain passing. Minimal SQL parity fixtures now include stable enrollment IDs and their actual referenced branches, matching persisted center record requirements.

## Authorized local upgrade

The local API was stopped before editing schema code, and a private v4 backup was saved. The saved local state was imported into a separate password-protected preview database on the private local cluster, compared in full, exported and restored to SQLite with only sessions revoked by restore. The preview database was then removed.

After QA and rehearsal passed, the actual local database was upgraded to v5. Both reconstructed state and a fresh logical export matched the pre-upgrade backup in full. The API was restarted; health, administrator login, center/student reads and logout passed without resetting a password. PostgreSQL and API remain running. No unrelated PostgreSQL service, external server or production deployment was changed. No user record contents/counts, credentials or backup data are committed to Git.

Next: relational rooms/subjects/courses/class sessions and scoped SQL center queries, then further transaction-boundary work. Global lock removal and production/sustained-load acceptance remain pending.

Current local storage is v6 after [schedule/catalog extraction](postgres-schedule.md); the v5 evidence above records the earlier stage.

Center reads now use scoped SQL and the local database is v7: [workflow/query guide](postgres-workflows.md). Earlier hydration/storage descriptions above record the previous stages.
