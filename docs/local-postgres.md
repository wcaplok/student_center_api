# Local PostgreSQL operation

This workspace can use a private PostgreSQL 18 cluster on 127.0.0.1:55432, database student_center. It is separate from the existing PostgreSQL service on port 5432. The application role owns its database for migrations but has no superuser/role-creation/database-creation privileges. Password authentication uses SCRAM; the cluster listens only on loopback.

The local cluster resides under %LOCALAPPDATA%/StudentCenter/PostgreSQL18/data. Its parent has restricted Windows access for the current user and SYSTEM. Private owner/application connection files and migration receipts are stored beside the cluster, outside Git. The API reads DATABASE_URL from its ignored .env. Never commit these files or logs.

## Start and stop

    yarn dev

or:

    npm run dev

Both dev and start now run scripts/local-postgres.mjs ensure before launching the API. If data/local-postgres.json exists and DATABASE_URL selects that local cluster, ensure starts it when stopped and otherwise leaves it running. Repositories without the ignored local configuration continue to work as before; external DATABASE_URL values do not start the local cluster. The helper validates the expected private data-directory path, PostgreSQL executable and port before invoking pg_ctl. It does not initialize databases, change passwords, import data or modify .env.

Manual controls (npm or yarn):

    npm run db:local:status
    npm run db:local:start
    npm run db:local:stop

Stop the API before manually stopping PostgreSQL. The database persists when the API exits. No Windows service or login/startup task was installed; after reboot, running dev/start launches PostgreSQL when needed. Do not delete the private cluster or reset it as though it were a disposable QA database. Standard API startup remains on port 3000 unless .env changes it.

## Migration and recovery

The authorized local cutover stopped the previous SQLite API, created and verified a fresh source snapshot and restore, imported into an empty PostgreSQL database using the restricted application role, compared the complete portable payload, then changed DATABASE_URL. PostgreSQL restart and export are checked against the saved source. Original SQLite data and old environment configuration are retained; no SQL import overwrites the live target.

Private cutover backups reside outside the repositories in the user's Documents/StudentCenterBackups directory. The private migration receipt records exact paths/counts. Keep these backups private; the CLI does not provide encryption or retention scheduling. To roll back, stop the API, restore the prior .env from the private cutover backup and select the unchanged SQLite source; assess any writes made since cutover before switching. Do not blindly overwrite newer PostgreSQL data with the old SQLite file.

The local migration is distinct from a production deployment or an external PostgreSQL server. Storage version is v4; accounts/sessions/student rows and the remaining center snapshot follow the existing storage guides. Further normalization and indexed authentication remain separate tasks.

## Local verification — 2026-11-12

The authorized local cutover completed against the selected private PostgreSQL database (not only a QA database). The full portable state matched the stopped SQLite source before changing .env. Stop/ensure/start succeeded; after database restart, both state reconstruction and a new PostgreSQL logical export matched the saved source. The API was restarted on its configured port with PostgreSQL selected. Liveness/readiness, existing administrator sign-in, profile/student list reads, persisted PostgreSQL session creation and logout deletion passed. No account password was reset for verification. SQLite and pre-cutover configuration remain privately available.

Default business regression after adding the local helper passed; the cutover itself used the existing storage-v4 adapter already covered by PostgreSQL regression. No test suite was pointed at the migrated user database. The API and private cluster remain running for the user. Credentials/private configuration/backups and local record counts are excluded from the repository.

The local database was subsequently upgraded to v5 after backup and a private recovery rehearsal. See [center storage](postgres-center.md). Earlier v4 cutover evidence above records the previous stage.

The local database was subsequently upgraded to v6 after private backup/restore rehearsal and verification. See [schedule storage](postgres-schedule.md).

Current local storage is v7 after private backup/restore rehearsal and verified workflow extraction. See [workflow/query guide](postgres-workflows.md).

Current local storage is v8 after private backup/restore rehearsal and verified ledger extraction. See [finance storage](postgres-finance.md).

Latest verified local storage: v9 (billing plans/runs), after private backup, preview/restore and full state/export comparison.

Latest verified local storage: v10 (homework rows), upgraded after private backup, preview/restore and full state/export comparison.

Latest verified local storage: v11 (question bank, quizzes and attempts), after private backup, preview/restore and full state/export comparison.

Latest verified local storage: v12 (notification/enrollment-request rows), after private backup, preview/restore and full state/export comparison.
