# Scoped center SQL reads and workflow row storage — version 7

## Center reads

GET /api/v1/{branches,rooms,subjects,courses,classes,enrollments,sessions}, including individual IDs, now uses dedicated SQL queries scoped by the signed-in account. Existing array/detail response shapes, order, enrollment-status projection and English interface remain unchanged; pagination parameters are not newly introduced. SQLite continues using the existing handlers.

The trusted router selects center read mode only for those GET paths. The adapter fetches a minimal locked state/version and exact session identity; it does not hydrate all students, center collections or the remaining center snapshot. Access to db.state.center/students and db.save() is rejected in that mode. Unrelated handlers and mutations retain complete transaction state. SQL values are parameterized; resource names are internal whitelist mappings, not client-controlled SQL. Query parameters such as role, branchId or studentId never grant scope.

Admin can read all center resources. Manager retains assigned branches/rooms/classes and globally visible subjects/courses. Teacher and Assistant retain assigned classes and related records. Family class visibility includes the same historical membership behavior as before. Enrollment lists are scoped to linked children or authorized classes and still compute lifecycle status through the existing JavaScript policy.

Family session SQL selects candidates with membership or historical attendance/makeup access. It returns only that family's matching enrollment context and an internal history-access flag. The existing enrollmentActiveOn function applies joinedAt/pause/withdrawal timing before any session is returned. Finalized own attendance or a non-cancelled makeup booking preserves historical access, including makeup-only target sessions. Internal flags/context are never included in HTTP responses. This keeps Asia/Bangkok lifecycle rules in one implementation instead of duplicating them in SQL.

## Workflow rows

attendance_records, leave_requests and makeup_bookings are now authoritative tables. Attendance is keyed by sessionId because the current domain record has no separate required ID. Its roster entries, correction audit and version remain in the full profile JSONB. Leave/bookings keep their original IDs, student/session references, reasons, status and history; all three use gapped ordering.

Deferred foreign keys link attendance to its teaching session; leave to student/session; and makeup to student/source/target sessions. Makeup source and target must differ. Existing backend rules still require the appropriate different class, branch/course/topic equivalence, seat availability and finalized attendance transition; no 1:1 or video-completion path is added. Actor IDs in historical audit fields are preserved as JSON rather than made foreign keys to deletable accounts.

This is partial normalization: individual attendance entries/audit events remain embedded, and enrollmentRequests (pause/withdrawal applications), finance, learning, notifications and other arrays remain in the snapshot. Capacity, correction reasons, release rules and all six role policies remain backend responsibilities. All row writes and notification/snapshot changes commit together. The global app_state lock is retained; no throughput or horizontal-scaling claim is made.

## Migration and recovery

Storage v1-v6 upgrades transactionally to v7. New workflow tables must be empty before copying the saved arrays; packed markers preserve absent versus empty collection properties. Duplicate attendance session keys/record IDs, malformed collections, missing student/session links or identical makeup source/target abort migration without partially converting the source. Valid history, including old actor IDs, is retained. Existing v7 startup verifies the workflow stores instead of creating empty replacements.

Stop older API instances, take a compatible logical backup, rehearse recovery into a separate target, upgrade and compare full portable state before reopening traffic. Old releases reject v7; mixed-version operation is unsupported. The exporter supports v1-v7 and reconstructs all row domains under repeatable-read. app_state alone is incomplete. SQLite restore/import format remains compatible; restore revokes sessions, while in-place migration preserves them.

There is no automatic down migration. Rollback uses the previous release and pre-upgrade backup in a separate target after stopping the API and assessing newer writes. Do not overwrite newer data or run old code against v7. Credentials, backups and migration receipts stay private and outside Git.

## Verification — 2026-11-13

- Full isolated PostgreSQL 18 suite: 99/99 passed, including nested migration failure cases and existing attendance/leave/makeup, billing, learning, notification, six-role acceptance and scheduling races. Default SQLite: 58 passed / 23 PostgreSQL-only skipped (81 total); nested PostgreSQL cases explain its larger total.
- Center parity compares 174 SQL HTTP responses against SQLite across six roles for every list/detail resource, missing IDs and forged scope parameters. Family lesson results cover paused/withdrawn periods, finalized history, makeup-only access and a private unrelated lesson. Instrumentation proves full center/student hydration is disabled, identity hydration is bounded and read mode cannot save.
- Dedicated v6 -> v7 extraction verifies full history/profile equality and packed markers; invalid makeup links and duplicate attendance keys roll back across account/workflow/snapshot changes. Repeatable-read export remains coherent while attendance version, booking status and snapshot data change together; reopening preserves the result.
- Legacy missing attendance/leave/booking references, duplicate attendance keys and same-session makeup fail migration while the original source remains intact with no partial attendance table.

## Actual local upgrade

The local API was stopped and a private v6 backup taken before schema edits. The saved data was imported into a separate password-protected preview database, compared completely, exported and restored to SQLite with only restore-session revocation allowed. The preview was removed. The real local database was upgraded to v7; reconstructed state and a new logical export matched the original in full. The API was restarted and passed health, login, all seven scoped center list/count reads, leave/makeup list reads and logout followed by denial, without password resets. Private backups are retained and local services remain running. No unrelated service or external/production deployment changed.

Next: relational tuition ledger/payment records and further scoped workflow reads; roster-entry normalization and global-lock redesign remain separate work.

Current local storage is v8 after [ledger extraction](postgres-finance.md); the v7 evidence above records the preceding stage.
