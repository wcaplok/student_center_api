# Scoped homework and learning-report reads

The PostgreSQL adapter now uses guarded scoped reads for:

- GET `/api/v1/assignments`
- GET `/api/v1/assignments/:id/submission`
- GET `/api/v1/assignments/:id/submissions`
- GET `/api/v1/reports/learning`

The router derives the read mode from trusted method/path. The adapter loads the exact hashed-session/current-account identity, SQL-scoped classes and historical enrollment metadata, relevant assignments/submissions, student names and report branches. Staff submission rows are restricted to authorized classes; family rows to linked students. Final publication, enrollment lifecycle, grading permission and response shaping remain in `handleHomework` and `handleReports`.

A specific assignment lookup preserves existing missing/published/outside-scope response behavior: assignment existence and submission ownership are separate checks. A published assignment may have a retained family submission even without current class membership; its submission-list behavior stays unchanged, while assignment-list/report access still follows the existing class policy. Empty classes remain available for report-filter validation. Paused/withdrawn/history eligibility continues to use the existing JavaScript lifecycle helpers, rather than a second SQL interpretation.

Submission views load file metadata with base64 excluded. The report projects submission timing and published grading metadata, skipping draft content, submitted answer text, attachments and grade history. Quiz metadata excludes questions; attempt metadata excludes shuffled questions and answers. Existing report code still decides which scores are released, validates dates/filters and calculates summaries. Assignment-list history checks use ownership metadata only. No new answer-key, private-draft or unreleased-result field is exposed.

The read path skips full application snapshot, student, workflow, finance, billing, homework, bank and quiz hydration. Saves are rejected. Existing mutations and private file-download endpoints keep their original full-state authorized path; file-download optimization is deferred so it can be verified separately against draft/submitted file ownership. Quiz GETs retain their existing expiry behavior and are not switched to read-only mode. Public API/UI contracts are unchanged.

Storage remains v11; no schema/config migration or data rewrite is required. The global transaction lock remains, and large authorized class/submission sets are still loaded. This is not a production throughput claim. Further scoped private-file/question-bank reads and lock/production acceptance work remain pending.

Verification: full PostgreSQL 137/137; SQLite 58 pass / 35 PG-only skip. New 181 HTTP result comparisons cover six roles and anonymous access, draft/published/missing/outside assignments, own/submission-list behavior, assistant grading, paused history, empty classes, invalid date/filter scopes, published-grade corrections and unreleased quiz results. Instrumentation verifies exact identity, scoped family submissions, absent unrelated domains, no file bytes in submission views, no question/answer text in report state and rejection of writes. Existing financial, billing, scheduling and quiz concurrency suites pass. Live health/login/bank/quiz/homework/learning/finance/logout passed; local API/PostgreSQL remain running without live test submissions or grade writes.

Follow-up: scoped private-file download and bank reads are implemented; see [private study reads](postgres-private-study-queries.md).
