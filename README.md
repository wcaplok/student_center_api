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

Quizzes use GET/POST /api/v1/quizzes, GET/PUT/DELETE /api/v1/quizzes/{id} for author review and draft maintenance, and POST /api/v1/quizzes/{id}/publish. Questions are authored directly in each draft. Published versions are immutable. Students start or resume with POST /api/v1/quizzes/{id}/attempts. GET of that route lists authorized attempts.

GET /api/v1/attempts/{id} retrieves an authorized attempt. PUT /api/v1/attempts/{id}/answers takes revision, questionId and optionIds. POST /api/v1/attempts/{id}/submit is idempotent. Server time limits each attempt to the earlier of duration expiry and quiz closing. Expiry is checked on reads/writes and by a background timer. Scores and correct choices follow the release policy. Multiple-choice questions require exactly the correct set for full points. Best score is used across attempts.

## Tuition ledger

GET/POST /api/v1/charges lists scoped records or creates a charge for an enrolled student. GET /api/v1/charges/{id} includes payments, refunds and adjustments. Admin and assigned branch managers can record confirmed cash or bank-transfer payments using POST /api/v1/payments. Send chargeId, amount, method, reference and a stable requestId. Whole VND amounts are supported.

POST /api/v1/payments/{id}/refunds records a refund with amount, reason and a stable requestId. It records a refund performed outside this app. PUT /api/v1/charges/{id} changes description and dueDate. POST /api/v1/charges/{id}/adjustments takes a signed delta and reason. POST /api/v1/charges/{id}/void requires a reason and zero net payments. Charge mutations require the current revision. Payments and refunds retain their history. Parents and students can read only their own linked charges. Charges are created manually in this version; automatic billing, a payment gateway and bank reconciliation are pending.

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
