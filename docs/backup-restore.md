# Backup / restore MVP

Run from API root. Create a private directory outside the repository first.

    npm run db:backup -- C:/private-backups/center.backup.json
    npm run db:restore -- C:/private-backups/center.backup.json C:/private-backups/restored.sqlite

Backup reads DATA_FILE (SQLite default data/database.sqlite) or PostgreSQL using DATABASE_URL. PostgreSQL export reconstructs app_state plus relational students/accounts/authentication sessions and all seven center catalog/scheduling collections plus attendance/leave/makeup and tuition ledger records in a repeatable-read transaction (storage v1-v8 are supported). This is a logical application snapshot, not a PostgreSQL physical/PITR backup. The output must not exist; restore also requires a new target and never replaces an existing database. Restore validates the snapshot and clears login sessions. A failed restore may leave a partial new target; inspect it and use another new path for retry.

Backups contain private student/account data and password hashes. Restrict filesystem access, encrypt/archive securely and keep them outside Git. The CLI does not encrypt backups, schedule retention or upload files. backups/ and *.backup.json are ignored as additional protection, not a substitute for choosing a private destination.

Recovery rehearsal: restore to a new SQLite path, validate counts/permissions/business records, then stop the API before switching DATA_FILE to the recovered copy. For PostgreSQL, import the recovered SQLite into a separate empty database with the existing db:import command, validate it, and only then switch deployment configuration. Never import over live data. Keep the original database and configuration for rollback. No production switch was performed.

Evidence: temporary SQLite round-trip preserved the seeded admin and revoked restored sessions; a second restore into the same target was rejected. Temporary files were removed. The initial batch covered SQLite; the subsequent PostgreSQL rehearsal is recorded below. Production backup/restore, encryption, retention, health monitoring and load testing remain open.

## OPS-BACKUP-02 — PostgreSQL recovery rehearsal (2026-11-12)
Automated regression coverage is in tests/backup.test.mjs. The SQLite test runs with npm test. The PostgreSQL recovery test requires explicit RECOVERY_TEST_DATABASE_URL pointing to a disposable QA server whose role can CREATE DATABASE. It creates two randomly named databases, exports public.app_state from the source, restores a new SQLite file, imports into the second empty PostgreSQL database, compares the complete synthetic payload, verifies sessions are cleared, rejects a second import and confirms the source is unchanged. Test-owned databases and temporary files are removed afterward.

Example (PowerShell, disposable server only):

    $env:RECOVERY_TEST_DATABASE_URL='postgresql://QA_USER@127.0.0.1:QA_PORT/postgres'
    node --test tests/backup.test.mjs
    Remove-Item Env:RECOVERY_TEST_DATABASE_URL

Verified on an isolated local PostgreSQL 18 cluster: 61/61 tests passed with TEST_DATABASE_URL and RECOVERY_TEST_DATABASE_URL set. Default SQLite run: 56 passed, 5 PostgreSQL tests skipped. Recovery fixtures cover account hashes, student records, synthetic billing/submission payload and session removal; they are not a production-data restore or a full post-restore UI acceptance run. The QA cluster was stopped and removed. External-server credentials are still unavailable. Production rehearsal, encryption/retention, monitoring and load testing remain open.

Current exporter supports storage v1-v9, including relational billing plans/runs and ordered run-charge links. See [billing storage](postgres-billing.md).

Current exporter supports storage v1-v10 and reconstructs relational assignments, submissions and private submission files. app_state alone is incomplete. See [homework storage](postgres-homework.md).

Current exporter supports storage v1-v11, reconstructing relational question-bank, quiz and attempt profiles. app_state alone is incomplete. See [quiz storage](postgres-quizzes.md).

Current exporter supports storage v1-v12, reconstructing notification events/preferences/policies/audit/inbox/deliveries and enrollment-change requests. app_state alone is incomplete. See [operations storage](postgres-operations.md).
