# student_center_api

Node.js 22.13+ and PostgreSQL support through pg. Install dependencies with npm ci, then run independently:

```sh
npm run dev
# or
npm start
npm test
```

Copy `.env.example` to `.env` to configure port, data file, and allowed frontend origins. The default is `127.0.0.1:3000`. The admin web is a separate Git repository, student_center_admin. Start it independently.

All responses use `{ code, data, message }`. Except for health and sign-in, endpoints require `Authorization: Bearer <token>`.

| Method | Endpoint | Access |
| --- | --- | --- |
| GET | /api/health | Public |
| POST | /api/auth/login | Public; username, password, remember |
| GET | /api/auth/me | Signed in |
| PUT | /api/auth/avatar | Signed in; avatar of the current session's account only |
| POST | /api/auth/logout | Signed in |
| POST | /api/auth/change-password | Signed in; oldPassword, newPassword |
| GET | /api/overview | Admin, Teacher |
| GET | /api/students | Admin, Teacher; search, status, major, current, pageSize |
| POST | /api/students | Admin |
| GET | /api/students/me | Student: own linked profile |
| GET | /api/students/:id | Admin, Teacher; Student only if the ID is their own |
| PUT | /api/students/:id | Admin, Teacher; complete editable student fields |
| DELETE | /api/students/:id | Admin |
| GET | /api/student-options | Admin; student choices for account linking |
| GET, POST | /api/users | Admin |
| PUT, DELETE | /api/users/:id | Admin |
| GET | /api/roles | Admin; predefined role definitions |
| GET | /api/roles/routes | Signed in; routes derived from current identity |

Roles are `admin`, `teacher`, `student`, `manager`, `assistant`, and `parent`. Admin assigns `branchIds` to managers, `classIds` to assistants, and confirmed `studentIds` to parents through account create/update. Access changes revoke sessions and are recorded in the access audit. New roles have no scoped records until assigned. Account status is `active` or `inactive`. Student status is `active`, `graduated`, or `suspended`.

The Learning center uses `/api/v1/{resource}` for branches, rooms, subjects, courses, classes, enrollments, and sessions. Admin can list, create, update, and archive records (DELETE). Teachers can read classes assigned to them and their sessions and enrollments. Managers can manage rooms, classes, enrollments and sessions in assigned branches. Assistants can read assigned classes and record attendance. Parents can read linked children, their classes and their finalized attendance. GET /api/center-options provides minimal assignment options to Admin and managers. Managers can enroll students already in their branches; Admin performs first enrollment or cross-branch admission. Students can read their own enrollments and the classes and sessions they currently attend. Session dates use ISO 8601 timestamps with a timezone.

Editable student fields: studentCode, fullName, email, phone, dateOfBirth (YYYY-MM-DD), gender, major, className, enrollmentYear, status, address, notes.

Account input: username, email, password (required on creation; at least eight characters), role, status, studentId (required for Student accounts). Blank password on update keeps the existing password. Teachers and students cannot assign themselves roles. Access-changing account edits revoke existing sessions.

Account create/update also accepts `avatar`: a square JPEG data URL up to 512×512 pixels and 128 KB, or an empty string to clear it. Omit the field to keep the existing image. `/api/auth/avatar` accepts `{ avatar }`; account IDs and roles supplied in this body cannot change the authenticated identity. The frontend accepts source JPG/PNG files up to 2 MB, applies crop/zoom/rotation, then submits a 256×256 JPEG. Images are stored with account data and returned by the account/session endpoints. Avatar changes do not revoke sessions or change academic-record permissions.

PostgreSQL is selected when DATABASE_URL is configured. Existing DATA_FILE configurations continue to use SQLite until that setting is provided. PostgreSQL stores the current model in a JSONB app_state row. Each request reads and locks its own snapshot, and mutations commit before a success response is sent. This preserves existing business rules and prevents lost writes across API instances. The snapshot lock serializes requests; normalized relational tables and finer-grained locking remain future work.


Use `GET /api/v1/sessions/{id}/attendance` to read attendance. Admin and assigned teachers can save a draft with `PUT` and finalize with `POST /api/v1/sessions/{id}/attendance/finalize`. Writes send the current version, lesson content and complete roster. After finalization, Admin can correct the record with a reason, and the original values are retained in the audit trail. Students receive only their own finalized entry.

## Leave, makeup and in-app notifications

Parents submit a single-session leave request using POST /api/v1/leave-requests with studentId, sessionId and reason. Assigned teachers, managers and Admin approve or reject via POST /api/v1/leave-requests/{id}/decision. The requesting parent can withdraw a pending request. Approved leave is shown to attendance staff and does not automatically mark a student absent.

GET /api/v1/makeup-absences lists a student or linked parent's finalized excused absences. GET /api/v1/makeup-options?studentId=...&sourceSessionId=... lists upcoming sessions in another class at the same branch, on the same course and exact lesson topic (case-insensitive). POST /api/v1/makeup-bookings reserves a seat with studentId, sourceSessionId and targetSessionId. POST /api/v1/makeup-bookings/{id}/cancel releases it before the session starts. A missed makeup uses that absence's allowance; cancelling a future booking allows choosing again.

Booked students appear on the target attendance roster. Finalized present or late attendance completes the booking. Corrections recalculate its status. Archiving a session cancels pending bookings. Rescheduling sessions with makeup history is blocked to preserve the link. One API process must serve the SQLite file.

GET /api/v1/notifications lists the signed-in account's persisted inbox. POST /api/v1/notifications/{id}/read marks a message read. Zalo and push are pending work. Enrollment preservation and withdrawal are implemented as described below.

## Homework and multiple-choice quizzes

Assignments use GET/POST /api/v1/assignments, PUT/DELETE /api/v1/assignments/{id} for drafts, and POST /api/v1/assignments/{id}/publish. Published content is retained as a fixed version.

Students save drafts through PUT /api/v1/assignments/{id}/submission with revision, content and files. File entries contain an existing owned id or name, mime and base64. JPG, PNG and PDF are supported, with up to five files, 2 MB each and 8 MB total. POST the same route with /submit, revision and a stable requestId to submit. Submitted versions retain their own files and results.

GET /api/v1/assignments/{id}/submissions returns authorized submitted work. Files are retrieved through authenticated GET /api/v1/submission-files/{id}. Student drafts are private. POST /api/v1/submissions/{id}/grade takes versionId, gradeRevision, score, feedback and publish. Assistants require canGrade=true and an assigned class. Existing published results remain visible while a correction is still a draft.

Quizzes use GET/POST /api/v1/quizzes, GET/PUT/DELETE /api/v1/quizzes/{id} for author review and draft maintenance, and POST /api/v1/quizzes/{id}/publish. Questions can be authored directly or selected from the subject-scoped question bank. Published versions are immutable. Students start or resume with POST /api/v1/quizzes/{id}/attempts. GET of that route lists authorized attempts.

GET /api/v1/attempts/{id} retrieves an authorized attempt. PUT /api/v1/attempts/{id}/answers takes revision, questionId and optionIds. POST /api/v1/attempts/{id}/submit is idempotent. Server time limits each attempt to the earlier of duration expiry and quiz closing. Expiry is checked on reads/writes and by a background timer. Scores and correct choices follow the release policy. Multiple-choice questions require exactly the correct set for full points. Best score is used across attempts.

## Tuition ledger

GET/POST /api/v1/charges lists scoped records or creates a charge for an enrolled student. GET /api/v1/charges/{id} includes payments, refunds and adjustments. Admin and assigned branch managers can record confirmed cash or bank-transfer payments using POST /api/v1/payments. Send chargeId, amount, method, reference and a stable requestId. Whole VND amounts are supported.

POST /api/v1/payments/{id}/refunds records a refund with amount, reason and a stable requestId. It records a refund performed outside this app. PUT /api/v1/charges/{id} changes description and dueDate. POST /api/v1/charges/{id}/adjustments takes a signed delta and reason. POST /api/v1/charges/{id}/void requires a reason and zero net payments. Charge mutations require the current revision. Payments and refunds retain their history. Parents and students can read only their own linked charges. Charges can be entered manually or generated from billing plans with preview and explicit confirmation. Unattended scheduled billing, a payment gateway and bank reconciliation are pending.

## PostgreSQL setup and SQLite migration

The application database name is student_center. On the selected PostgreSQL server, create it using your provider dashboard or an account allowed to create databases. Configure the API's local .env with the connection string supplied by that server. URL-encode special characters in credentials and retain any SSL parameters required by the provider.

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/student_center
```

From the API repository:

```powershell
npm ci
npm run db:create
npm run db:import -- ./data/database.sqlite
yarn dev
```

db:create connects to the server's postgres maintenance database, creates the application database if missing, and requires CREATE DATABASE permission. Use the provider dashboard instead when that permission is unavailable. The import must run before first startup on an empty target. It copies the existing records, files and hashed sessions, keeps the SQLite source intact and refuses to overwrite existing application data.

Alternatively, set SQLITE_IMPORT_FILE=./data/database.sqlite before the first API startup. The file is read only when PostgreSQL has no application data. A fresh database without an import source uses the existing development or production initialization policy. Production initialization requires NODE_ENV=production and ADMIN_PASSWORD.

A configured PostgreSQL connection failure is surfaced as an error; it does not switch storage engines. Without DATABASE_URL, legacy SQLite configuration remains available. Frontend and mobile clients use the same HTTP contracts.

Transactions use a dedicated pooled client throughout BEGIN, SELECT FOR UPDATE, UPDATE and COMMIT. The app buffers its success response until commit completes. Large request bodies are read before acquiring the database lock. Driver references: [transactions](https://node-postgres.com/features/transactions) and [connection strings](https://node-postgres.com/features/connecting).

## PostgreSQL verification

Use a dedicated test database. Set TEST_DATABASE_URL in a local .env.test file, then run:

```powershell
npm run test:postgres
```

HTTP tests run against PostgreSQL in isolated temporary schemas and remove those schemas afterward. Additional tests cover rollback, concurrent writes from two API instances, shared login/logout sessions, SQLite import and refusal to overwrite data. npm test retains SQLite-backed compatibility tests and skips PostgreSQL-only cases when TEST_DATABASE_URL is absent.

## Enrollment preservation and withdrawal

Parents submit POST /api/v1/enrollment-requests with studentId, enrollmentIds (1–20), type (pause or withdraw), effectiveDate, reason, and resumeDate for a study break. Multiple class selections create separate requests so each branch manager can decide within their own scope. GET lists only a manager's assigned branches or a family's linked students.

POST /api/v1/enrollment-requests/{id}/decision accepts status approved or rejected. Approval requires a feePlan and, for pause requests, a returnPlan. Managers can adjust effectiveDate and resumeDate before approving; original requested dates are retained. Rejection requires a reason. The requesting parent can POST /api/v1/enrollment-requests/{id}/withdraw while pending.

Dates use Asia/Bangkok, effective from the start of the selected day. The return date is the first day back. Study breaks retain a class seat; withdrawals free the seat from the effective date. Enrollment history is retained and GET /api/v1/enrollments exposes the derived status active, paused, withdrawn or archived. New enrollments carry joinedAt; legacy records retain their prior date behavior.

Participation checks apply to session visibility, attendance drafts, homework submission, quiz access and makeup selection. Existing finalized attendance, submission versions and financial records remain stored. Active quiz attempts are ended using saved answers when enrollment becomes inactive. Affected pending makeup bookings and session leave requests are cancelled on approval. Returning access follows the approved dates without a scheduled status rewrite.

Fee arrangements are recorded as part of the approval. Actual tuition adjustments and refunds must be recorded separately through Tuition & payments under the center's policy. An enrollment request does not alter the tuition ledger automatically.

## Project control documents

[PRD](PRD.md) · [Architecture](ARCHITECTURE.md) · [Design](DESIGN.md) · [Rules](RULES.md) · [Tasks](TASKS.md) · [Progress](PROGRESS.md). Requirements and implementation status are tracked separately; update the affected documents after each work batch.

## Shared question bank

Admin and assigned teachers use GET/POST /api/v1/question-bank, GET /options, GET/PUT /{id}, and POST /{id}/archive. Question fields: subjectId, level, topic, difficulty (easy/medium/hard), prompt, options (2–8 strings), multiple, correctIndexes, points. Updates and archival require revision; archive also requires reason. Teachers share read/use access within subjects of their active assigned classes and edit only their own questions; Admin can manage all. Family, managers and assistants cannot access bank keys.

GET filters: subjectId, classId, level, topic, difficulty, search, includeArchived=true. A class filter checks assignment and matches the class course subject. Quiz questions can be references {bankQuestionId,bankRevision}; saving validates subject/scope/version/active status and copies fixed content with fresh answer IDs. Changes to a bank question never rewrite existing quiz or attempt snapshots. Archived questions cannot be selected again.

## Billing plans and batch generation

Admin and assigned branch managers use GET/POST /api/v1/billing-plans, GET/PUT /{id}, and POST /{id}/archive. Plan input: classId, name, mode (fixed_period/per_session), rate (whole VND). Update/archive require revision; archive requires reason. Prior plan versions and existing charges are retained.

POST /api/v1/billing/preview takes planId, periodStart, periodEnd (inclusive YYYY-MM-DD, up to 366 days), dueDate and optional discounts [{studentId,amount,reason}] (up to 100). It does not write. Fixed fees use participation at the end of the first day without proration. Per-session fees count active scheduled sessions while enrollment is eligible; pauses/withdrawal/admission use Asia/Bangkok. Regular absence does not automatically reduce charges; makeup pupils are not billed in the receiving class.

POST /api/v1/billing/confirm takes the same values plus fingerprint, reviewed:true and a stable requestId. The server recalculates, refuses stale previews, and commits all generated charges, waiver coverage, run history and notifications together. Repeat the exact request after a timeout; it returns the original run. Overlapping generated or waived periods are skipped across plans and even after voiding. Adjust corrections through the ledger rather than regenerating. GET /api/v1/billing/runs lists scoped history. Families use the existing charges endpoints to see their own generated charges. Full waivers are recorded in the billing run and notified to families.

Manual charges have no reliable coverage interval: preview flags active manual charges due within the period, but staff must inspect the ledger for other overlaps too. This is operator-confirmed batch generation, not a cron job or payment transfer. See PRD.md for policies and PROGRESS.md for validation evidence.

## Source layout

Runtime code is in `src/`; business handlers are grouped under `src/modules/`, storage under `src/infrastructure/database/`, and common HTTP/state/validation helpers under `src/shared/`. Operational CLIs live in `scripts/`. See [the folder guide](docs/folder-structure.md) for the full tree and ownership rules.

Run from the repository root as before: `npm run dev` / `yarn dev`, `npm start`, `npm test`, `npm run db:create`, `npm run db:import -- ./data/database.sqlite`, `npm run test:postgres`. Direct startup uses `node src/server.mjs`. The root `.env` and data paths remain in place; this source refactor requires no data migration.

## Notification policies and delivery history

The inbox now supports personal preferences, center/branch delivery policies, categorized events, deduplication and scoped delivery audit with manual re-check. See [notification behavior and API](docs/notifications.md). Zalo/push remain not_configured: enabling routing records blocked attempts and never claims an external send. Existing notification array/read endpoints are preserved.

## Reports

Scoped read-only attendance, published learning results and current tuition debt reports are available under /api/v1/reports. See [definitions and API](docs/reports.md) for date semantics, roles and limits.

## Acceptance evidence

See [the HTTP acceptance matrix](docs/acceptance.md) for six-role coverage, reproducible checks and production/browser checks still outstanding.

## Backup and recovery

Use db:backup/db:restore with private paths outside the repository. See [backup/restore operations and validation limits](docs/backup-restore.md). Restore never overwrites an existing target and revokes old sessions.

Operations probes, request logging and local load smoke: [guide](docs/operations.md).

PostgreSQL storage v2 migration and compatibility: [student normalization guide](docs/postgres-students.md).

SQL student pagination, scope and storage v3 upgrade: [guide](docs/postgres-student-queries.md).

Account/session table migration and storage v4 recovery: [identity guide](docs/postgres-identity.md).

Local PostgreSQL start/stop, auto-start with dev, and cutover recovery: [guide](docs/local-postgres.md).

Indexed session/account lookups for current-account and student GET routes: [guide](docs/postgres-auth-queries.md).

Center branches/classes/enrollments storage and v5 migration: [guide](docs/postgres-center.md).

Subjects/courses/rooms/class sessions and storage v6 upgrade: [guide](docs/postgres-schedule.md).

Scoped center SQL reads and attendance/leave/makeup storage v7: [guide](docs/postgres-workflows.md).

Tuition charges/payments/refunds/adjustments/audit and storage v8: [guide](docs/postgres-finance.md).

Billing storage v9 and migration/recovery: [guide](docs/postgres-billing.md).

Scoped finance read implementation and limits: [guide](docs/postgres-finance-queries.md).

Homework storage v10 and migration/recovery: [guide](docs/postgres-homework.md).

Quiz storage v11 and migration/recovery: [guide](docs/postgres-quizzes.md).

Scoped homework/learning read implementation and limits: [guide](docs/postgres-learning-queries.md).

Private-file and question-bank SQL scopes: [guide](docs/postgres-private-study-queries.md).

Notification/enrollment-request storage v12 and recovery: [guide](docs/postgres-operations.md).

Notification/enrollment-request SQL scopes and limits: [guide](docs/postgres-operations-queries.md).

Attendance/leave/makeup SQL scopes and limits: [guide](docs/postgres-workflow-queries.md).

Makeup-option and attendance-report SQL reads: [guide](docs/postgres-workflow-planning.md).

Delivery-history SQL filtering/count/pagination: [guide](docs/postgres-delivery-pagination.md).

Scoped read-load rehearsal: npm run test:load:reads. Configuration, measured bottlenecks and limits: [guide](docs/postgres-read-load.md).

Minimal account/student read context and measured follow-up: [guide](docs/postgres-identity-student-hydration.md).

Minimal report-options context and measured follow-up: [guide](docs/postgres-report-options.md).
