# Scoped private-file and question-bank reads

GET `/api/v1/submission-files/:id` and GET `/api/v1/question-bank` (including `/options` and single-record detail) now use the guarded PostgreSQL learning read mode. Trusted method/path selects the mode; exact current-account/session identity supplies scope. Inactive accounts and expired sessions are excluded before loading learning data, and the existing HTTP authorization handler retains its 401 responses. Read-mode saves remain forbidden. Storage stays v11: no schema/config migration or data rewrite.

## Private attachments

The reader first selects only the requested file's metadata, its submission's owner and draft/submitted file-ID references, and minimal assignment/class context. It does not hydrate answer text, grades, unrelated attachments or quiz data. The original file-ownership rule was extracted into `canReadSubmissionFile`, shared by both the existing HTTP handler and the SQL reader. Bytes are selected in a second query only when that policy permits access. Denied requests retain 404 and never load base64 bytes.

Only the student owner can read a draft-only attachment. Submitted attachments follow the existing assigned staff or linked-family ownership policy, including retained submissions without current enrollment. A matching class alone does not grant access to draft-only bytes. Unattached and legacy files without a submission are denied. No public URL, role-policy change, new upload format or object-storage service is introduced; response fields and private base64 storage are unchanged.

## Question bank

Admin retains all-bank access. Teacher bank rows are selected by subjects of currently active assigned classes and active courses/subjects, reusing `bankSubjects`; another author's question in the same subject remains readable with existing edit restrictions. Unsupported roles hydrate no bank data and retain 403. Subject/class/course metadata preserves current options and class-filter errors, including stopped classes/courses and inactive subjects.

Detail reads select one ID; options hydrate no questions. Question rows exclude edit/archive history, which the existing response never exposes. Existing handlers still apply archive flags, topic/level/search/difficulty/subject/class filters and response shaping. This preserves JavaScript text matching and the distinction between list class filters and single-record subject access. Bank mutations, quiz snapshots, grading and quiz GET expiry keep their existing transactional paths.

The global app_state lock remains. Large authorized bank sets are still loaded, and this is not a production throughput claim. Further notification/enrollment-request row normalization and transaction/production acceptance remain pending.

## Verification

Full isolated PostgreSQL 138/138 passed; SQLite 58 passed / 36 PostgreSQL-only skipped. Added 205 SQL/SQLite HTTP comparisons across six roles and anonymous access: owner drafts, submitted/other-student/outside-class files, unattached/orphan/missing files, colleague questions, archived/inactive subject/course/class cases, options/detail/search/filter semantics, reassignment, removed parent links, disabled account and expired session. Instrumentation verifies at most one file/submission, no answer text, no unauthorized file bytes, no bank history, subject scope and write rejection. Existing business/privacy and multi-API races pass.

Live local health/login/bank/options/quiz/homework/learning/finance/logout checks passed; a missing private file returns 404. No real attachment, submission, grade or financial transaction was created. API/PostgreSQL remain running at storage v11.

Follow-up: notification/enrollment-request row storage v12 is implemented. See [operations storage](postgres-operations.md).
