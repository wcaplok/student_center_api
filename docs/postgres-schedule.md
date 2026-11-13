# Schedule and catalog row storage — version 6

## Implemented scope

subjects, courses, rooms and class_sessions now store the existing center subjects/courses/rooms/sessions arrays as individual PostgreSQL rows. class_sessions names calendar teaching sessions and is distinct from auth_sessions. Existing IDs, complete profile JSONB, gapped ordering ranks, active/archive state, time strings and custom/history fields are retained.

Generated reference columns and deferred foreign keys connect courses to subjects, rooms to branches, classes to courses, and class sessions to classes/rooms. Reference indexes are added. Class is required for a teaching session; legacy absent optional references remain nullable, but provided references must resolve. Normal API validation still requires the appropriate full fields for new records. Starts/ends are projected as original text, preserving legacy representations; no SQL timestamp conversion, range/exclusion constraint or timezone reinterpretation is introduced here.

All seven center catalog/scheduling collections are now row-backed. Attendance, leave/makeup, finance, study content, notifications and audit data remain in the remaining center snapshot. Profile attributes still use JSONB. Backend authorization, capacity, teacher/room/student schedule conflicts and history protection remain in existing business modules, using reconstructed state under the same global lock. SQL center list filtering/pagination and reduced transaction locking remain future work; extraction alone is not a performance/scaling claim.

## Migration and storage compatibility

Storage v1-v5 upgrades transactionally to v6. The v5 exporter/reader path reconstructs its original three row collections while retaining the four schedule/catalog arrays still in its snapshot. Migration loads that complete center state, creates the new tables and projection column, copies records, validates references, replaces packed-array guards and updates the version. Row IDs, profiles and ordering positions in the existing collections are retained. Adding a generated column may legitimately rewrite PostgreSQL tuple versions during DDL; tuple xmin stability across migration is not promised.

During migration, copied-row deferred foreign keys are checked inside the transaction before further ALTER TABLE operations. The class/course constraint is then installed and validated against already populated course rows. This avoids pending-trigger errors without disabling integrity checks or committing a partial migration. Normal application transactions retain the foreign keys' initially-deferred behavior.

Missing versus empty collection properties remain distinct. Extraction markers cover all seven arrays. Changed-row persistence and reconstruction use the same resource/table mapping, including sessions -> class_sessions. An occupied destination, duplicate IDs, malformed collections or dangling provided references abort migration and roll back source/DDL changes together. Existing v6 startup reads the expected tables rather than silently recreating missing schedule data.

## Backup and recovery

Stop all older API instances, take a compatible logical backup, rehearse restore separately, upgrade and compare portable state before restarting traffic. Older releases reject v6; do not mix adapter versions. The exporter supports v1-v6 and reconstructs authoritative rows in one repeatable-read transaction. app_state alone is not a complete backup. SQLite restore/import format is unchanged; restore revokes authentication sessions, while in-place migration preserves them.

No automatic down migration is provided. Keep the pre-upgrade backup and prior release; rollback restores into a separate target suitable for the previous release after stopping the API and assessing newer writes. Do not overwrite newer data or run old code against v6. Private data, receipts, credentials and backups stay outside Git.

## Verification — 2026-11-13

- Full isolated PostgreSQL 18 regression after migration fixes: 90/90 passed. After the final concurrent schedule case was added, targeted PostgreSQL suite: 32/32 passed (including nested cases). Default SQLite regression: 58 passed with PostgreSQL-only cases skipped.
- The dedicated v5 -> v6 fixture includes all seven collections, existing class/course links, archived lesson correction history and attendance snapshot data. It validates legacy v5 export, full reconstruction, preserved existing row profiles/ranks, packed markers, cross-domain rollback for missing room/course, repeatable-read export during a concurrent lesson/attendance change, and reopen persistence.
- Legacy duplicate subject IDs and missing subject/course/branch/room/class references abort migration without changing source data or leaving a partially created class_sessions table.
- Two APIs concurrently schedule the same room/teacher: exactly one request succeeds, one returns 409 and both instances/SQL contain one lesson. The last-seat enrollment race and existing attendance, makeup, scheduling, billing, learning, reporting and six-role HTTP acceptance remain passing.
- No new browser UI or mobile flow was added; public HTTP shapes and the existing English interface remain unchanged.

## Actual local upgrade

The local API was stopped and its v5 portable state privately backed up before schema development. After QA passed, that backup was imported into a separate password-protected local preview database, compared in full, exported and restored to SQLite with only restore-session revocation allowed. The preview target was removed afterward.

The actual local database was then upgraded from v5 to v6. Reconstructed state and a fresh logical export matched the saved source completely. The API was restarted, and health, existing administrator authentication, reads/counts for all seven center resources, logout and subsequent denial passed without resetting a password. The original backup and post-upgrade export remain private. The unrelated PostgreSQL service and external/production servers were not changed.

Next: scoped SQL center queries and relational attendance/workflow data before broader transaction-boundary redesign. Production/sustained-load acceptance remains pending.
