# Homework row storage - version 10

Three portable collections now have authoritative PostgreSQL row tables:

| Collection | Table |
| --- | --- |
| assignments | study_assignments |
| submissions | study_submissions |
| submissionFiles | study_submission_files |

Rows retain original IDs, full JSONB profiles and gapped ordering ranks. Assignment/class, submission/assignment/student and file/submission links have deferred foreign keys and indexes. Assignment/student pairs are unique. Historical creator/grader identifiers remain data, so deleted accounts do not invalidate history. Nullable ownership links preserve old metadata-only records without inventing references; canonical API writes still require class/student/submission ownership. Existing links must resolve.

Draft answers, submitted versions, request IDs, grades, published grades and correction history remain intact inside each submission profile. Attached image/PDF bytes remain base64 inside private file profiles; this is not object storage or per-version SQL normalization. The adapter rejects duplicate version IDs/request keys within a submission and missing/cross-owner draft/version file references on writes. Uploaded-file validation, grading permissions, deadlines, resubmission rules, publication privacy and download authorization remain in the existing business handlers. No public attachment URLs are introduced.

Startup upgrades v1-v9 to v10 atomically. Targets must be empty; migration failure preserves the source snapshot and rolls back created tables. Packed markers prevent two authoritative copies. Current portable export supports v1-v10 and reconstructs the three collections under repeatable-read. app_state alone is not a complete backup. Stop old API instances, take a compatible private backup, rehearse restore separately and compare full reconstructed state before reopening traffic. Mixed releases are unsupported. Rollback uses the previous release and pre-upgrade backup in a separate target after assessing newer writes; there is no automatic down migration.

Normal mutations retain the global app_state lock and changed-row persistence. Finance and center scoped read modes continue skipping unrelated homework hydration. Homework endpoints still hydrate the existing model and retain their English API/UI contracts. Quiz/question-bank/attempt storage and scoped SQL homework reads are future work.

Verification: PostgreSQL 127/127; SQLite 58 pass / 31 PostgreSQL-only skip. The v9 fixture checks exact private draft, uploaded bytes, version order, draft/published grades, deleted-grader history, packed markers, cross-domain rollback, repeatable-read backup during correction and reopen. Invalid class/assignment/student links, missing/cross-owner files, duplicate assignment/student roots, duplicate IDs and repeated submission request keys abort legacy migration without partial tables. Existing HTTP privacy/deadline/resubmission/grade publication, finance parity and transaction race suites pass. Metadata-only recovery remains supported.

Actual local database upgraded v9 -> v10 after a private backup, separate preview/export/restore rehearsal and complete state/export comparison. Live health/login, homework and learning-report reads, ledger/report reads and logout were checked without creating live submissions or grades. Private backups retained; API/PostgreSQL remain running.

Follow-up: quiz/question-bank/attempt row storage v11 is implemented; scoped SQL learning reads remain next. See [quiz storage](postgres-quizzes.md).
