# PostgreSQL SQL student reads — storage v3

## Behavior

GET /api/students now filters, counts and paginates in PostgreSQL. GET /api/students/me and GET /api/students/:id use the student primary-key lookup. Results retain the existing profile shape, list order, current/pageSize/total/majors fields and authorization policy. SQLite retains its in-memory list implementation with the same query normalization.

The HTTP router enables the adapter's studentReadsOnly option only for these GET paths. That mode loads authentication/authorization metadata from app_state but does not hydrate student profiles. Accessing db.state.students or calling db.save() fails in that mode, preventing accidental fallback to a full table load or writes. Other endpoints, mutations, exports and background jobs keep the existing full-state path. The app_state FOR UPDATE lock still serializes requests; this stage does not remove global locking.

studentListScope computes authorized IDs from the signed-in user and current branch/class/enrollment/child assignments. Admin and Teacher retain their legacy global student-profile scope. Manager and Assistant see students with active enrollments in their assigned classes/branches; Parent sees confirmed linked children. Student collection access remains forbidden; Student uses /me or the linked profile ID. Profile lookup checks authorization before fetching the row. Client role/branch/student ID filters do not determine scope. The same scope applies to list data, total counts and major options. Major options remain based on visible students before search/status/major filters, preserving the existing UI contract.

SQL values use parameters. Search is a literal case-insensitive substring across student code/name/email/class, matching the prior JavaScript includes behavior: % and _ are literal characters, not SQL wildcards. search_values stores the JavaScript-lowercased fields and is maintained in the same transaction as profile writes, so Vietnamese case matching is independent of database locale. This derived metadata is not included in portable backups. Pagination uses bounded integer current/pageSize (page size at most 100); non-finite/huge current values are clamped to a safe finite bound rather than generating invalid SQL offsets. The shared normalization also applies to SQLite.

One SQL statement returns the filtered count, page and scoped major options. PostgreSQL may still scan/materialize visible rows for counting, substring search and distinct options; only page profiles and scalar aggregates are sent back to Node. A position/id index supports stable ordering and the primary key supports detail lookups. No trigram/full-text extension or cross-domain SQL joins are introduced. Major options are sorted in JavaScript to retain its string ordering.

## Upgrade and recovery

Stop every older API instance, take and validate a backup, then start the new release. Storage v1 extraction and storage v2 both migrate transactionally to storage_version=3. Existing student rows receive search_values backfill; subsequent writes maintain it. The version and extraction guard are updated only within the same migration transaction. Older adapters reject v3 instead of silently writing profiles with stale search metadata. Do not run mixed adapter releases.

The portable backup exporter supports storage v1/v2/v3 and still uses a repeatable-read reconstruction for relational layouts. Restore/import rebuilds derived metadata. No automatic down migration is supplied; rollback uses the previous release plus a verified pre-upgrade backup in a separate target. See postgres-students.md and backup-restore.md. No live database or external PostgreSQL server was migrated during development.

## Evidence — 2026-11-12

- Full isolated PostgreSQL 18 regression: 69/69 passed, including backup/restore and six-role business acceptance.
- Final targeted PostgreSQL suite after centralizing list scope: 10/10 passed. The parity case compares 96 SQL HTTP results against SQLite across six roles for Unicode, literal symbols, malicious-looking search text, empty/out-of-range pages, numeric extremes, forged scope parameters and profile access. Instrumentation verifies student hydration is disabled on the SQL path and writes are rejected there.
- Existing v2 layout without search_values upgrades to v3, retains the portable payload and supports Vietnamese search after backfill.
- Mixed load: two API instances, 2000 initial students, 500 requests / 20 workers, 0 unexpected failures, 100 acknowledged creates preserved after reopening storage; duplicate race 1 success / 9 conflicts. 4.644 seconds, 107.67 requests/sec; p50 180.29 ms, p95 262.65 ms, p99 301.01 ms.
- Previous local storage-v2 sample was 47.91 requests/sec / p95 582.33 ms. These short samples are not a controlled database benchmark or a production SLA. They include expected denied writes and exclude startup/login/verification. There is no representative sustained, multi-host or upload/quiz/payment workload yet.

Next: normalize accounts/sessions, introduce more scoped repositories, then redesign transaction boundaries before reducing the global lock. UI/mobile and external notification/payment integrations are unchanged.

Current storage version is v4 after [identity extraction](postgres-identity.md). SQL student read behavior described above is retained.
