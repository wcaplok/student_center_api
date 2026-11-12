# Reports API

GET /api/v1/reports/options returns scoped class/branch/student selectors and canFinance. GET /attendance, /learning, /finance use the same /api/v1/reports prefix and optional branchId, classId, studentId, from, to (YYYY-MM-DD). Filters outside the current scope return 404; invalid dates/order return 400. Financial reports reject teachers/assistants. Authentication is mandatory; methods other than GET are rejected.

Attendance dates refer to session starts in Asia/Bangkok; finalized entries only, including makeup roster entries. Rate counts present+late over all returned entries including excused absences. Learning dates refer to submission time; homework uses the latest submitted version, not private drafts. Published correction snapshots remain visible while newer corrections are drafts. Quiz results respect release policy even for staff reports; no answers or questions are returned. Counts do not imply a homework completion rate or best-score average.

Finance dates select charges by due date. Totals are current balances for that cohort, using the same adjustments/payments/refunds calculation as the ledger; voided charges remain listed but are excluded from totals. This is not period cash-flow accounting. Report reads do not write to storage. Client tables currently paginate the scoped payload; server aggregation/export and missing-work analysis are deferred.
