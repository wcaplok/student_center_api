# student_center_api

Node.js 22.13+; no external runtime packages. Run independently:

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

SQLite stores application state and session token hashes in data/database.sqlite. An existing database.json beside the SQLite file is imported once, when the database is initialized. Set LEGACY_DATA_FILE to import from another location. An existing DATA_FILE ending in .json is treated as the import path and SQLite uses the same basename with .sqlite. The source JSON is retained. Development seeds admin, teacher, and student with password 123456 only when there is no prior data. Fresh production databases require ADMIN_PASSWORD and create only Admin. Run one API process per database file. This version stores the existing data model in a transactionally updated snapshot.


Use `GET /api/v1/sessions/{id}/attendance` to read attendance. Admin and assigned teachers can save a draft with `PUT` and finalize with `POST /api/v1/sessions/{id}/attendance/finalize`. Writes send the current version, lesson content and complete roster. After finalization, Admin can correct the record with a reason, and the original values are retained in the audit trail. Students receive only their own finalized entry.

## Leave, makeup and in-app notifications

Parents submit a single-session leave request using POST /api/v1/leave-requests with studentId, sessionId and reason. Assigned teachers, managers and Admin approve or reject via POST /api/v1/leave-requests/{id}/decision. The requesting parent can withdraw a pending request. Approved leave is shown to attendance staff and does not automatically mark a student absent.

GET /api/v1/makeup-absences lists a student or linked parent's finalized excused absences. GET /api/v1/makeup-options?studentId=...&sourceSessionId=... lists upcoming sessions in another class at the same branch, on the same course and exact lesson topic (case-insensitive). POST /api/v1/makeup-bookings reserves a seat with studentId, sourceSessionId and targetSessionId. POST /api/v1/makeup-bookings/{id}/cancel releases it before the session starts. A missed makeup uses that absence's allowance; cancelling a future booking allows choosing again.

Booked students appear on the target attendance roster. Finalized present or late attendance completes the booking. Corrections recalculate its status. Archiving a session cancels pending bookings. Rescheduling sessions with makeup history is blocked to preserve the link. One API process must serve the SQLite file.

GET /api/v1/notifications lists the signed-in account's persisted inbox. POST /api/v1/notifications/{id}/read marks a message read. Zalo, push, preservation requests and permanent withdrawal are pending work.

## Homework and multiple-choice quizzes

Assignments use GET/POST /api/v1/assignments, PUT/DELETE /api/v1/assignments/{id} for drafts, and POST /api/v1/assignments/{id}/publish. Published content is retained as a fixed version.

Students save drafts through PUT /api/v1/assignments/{id}/submission with revision, content and files. File entries contain an existing owned id or name, mime and base64. JPG, PNG and PDF are supported, with up to five files, 2 MB each and 8 MB total. POST the same route with /submit, revision and a stable requestId to submit. Submitted versions retain their own files and results.

GET /api/v1/assignments/{id}/submissions returns authorized submitted work. Files are retrieved through authenticated GET /api/v1/submission-files/{id}. Student drafts are private. POST /api/v1/submissions/{id}/grade takes versionId, gradeRevision, score, feedback and publish. Assistants require canGrade=true and an assigned class. Existing published results remain visible while a correction is still a draft.

Quizzes use GET/POST /api/v1/quizzes, GET/PUT/DELETE /api/v1/quizzes/{id} for author review and draft maintenance, and POST /api/v1/quizzes/{id}/publish. Questions are authored directly in each draft. Published versions are immutable. Students start or resume with POST /api/v1/quizzes/{id}/attempts. GET of that route lists authorized attempts.

GET /api/v1/attempts/{id} retrieves an authorized attempt. PUT /api/v1/attempts/{id}/answers takes revision, questionId and optionIds. POST /api/v1/attempts/{id}/submit is idempotent. Server time limits each attempt to the earlier of duration expiry and quiz closing. Expiry is checked on reads/writes and by a background timer. Scores and correct choices follow the release policy. Multiple-choice questions require exactly the correct set for full points. Best score is used across attempts.

## Tuition ledger

GET/POST /api/v1/charges lists scoped records or creates a charge for an enrolled student. GET /api/v1/charges/{id} includes payments, refunds and adjustments. Admin and assigned branch managers can record confirmed cash or bank-transfer payments using POST /api/v1/payments. Send chargeId, amount, method, reference and a stable requestId. Whole VND amounts are supported.

POST /api/v1/payments/{id}/refunds records a refund with amount, reason and a stable requestId. It records a refund performed outside this app. PUT /api/v1/charges/{id} changes description and dueDate. POST /api/v1/charges/{id}/adjustments takes a signed delta and reason. POST /api/v1/charges/{id}/void requires a reason and zero net payments. Charge mutations require the current revision. Payments and refunds retain their history. Parents and students can read only their own linked charges. Charges are created manually in this version; automatic billing, a payment gateway and bank reconciliation are pending.
