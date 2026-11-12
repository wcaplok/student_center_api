# Backup / restore MVP

Run from API root. Create a private directory outside the repository first.

    npm run db:backup -- C:/private-backups/center.backup.json
    npm run db:restore -- C:/private-backups/center.backup.json C:/private-backups/restored.sqlite

Backup reads DATA_FILE (SQLite default data/database.sqlite) or public.app_state using DATABASE_URL. PostgreSQL export uses one SELECT for a consistent snapshot. This is a logical application snapshot, not a PostgreSQL physical/PITR backup. The output must not exist; restore also requires a new target and never replaces an existing database. Restore validates the snapshot and clears login sessions. A failed restore may leave a partial new target; inspect it and use another new path for retry.

Backups contain private student/account data and password hashes. Restrict filesystem access, encrypt/archive securely and keep them outside Git. The CLI does not encrypt backups, schedule retention or upload files. backups/ and *.backup.json are ignored as additional protection, not a substitute for choosing a private destination.

Recovery rehearsal: restore to a new SQLite path, validate counts/permissions/business records, then stop the API before switching DATA_FILE to the recovered copy. For PostgreSQL, import the recovered SQLite into a separate empty database with the existing db:import command, validate it, and only then switch deployment configuration. Never import over live data. Keep the original database and configuration for rollback. No production switch was performed.

Evidence: temporary SQLite round-trip preserved the seeded admin and revoked restored sessions; a second restore into the same target was rejected. Temporary files were removed. PostgreSQL export and end-to-end restore to a PostgreSQL server were not exercised in this batch. Production backup/restore, encryption, retention, health monitoring and load testing remain open.
