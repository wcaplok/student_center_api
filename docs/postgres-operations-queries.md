# Scoped notification and enrollment-request reads

Guarded PostgreSQL read paths now cover GET `/api/v1/notifications`, `/notifications/options`, `/notifications/preferences`, `/notifications/settings`, `/notifications/deliveries` and `/api/v1/enrollment-requests` (all notification paths use `/api/v1`). The router derives selection from trusted method/path; current account/session identity supplies scope. Inactive/expired identity loads no scoped data. Storage remains v12; no schema/config migration or data rewrite is required.

## Authorization and reconstruction

Inbox queries select only the current recipient's rows. Legacy inbox rows without an event retain their existing behavior; event-backed rows require current event access. Delivery queries select Admin's managed events, managers' permitted event-branch/class records, or the current recipient's authorized deliveries. A manager's event-management access requires both event branch and linked class scope, while own-recipient access follows the original recipient policy. Family access follows confirmed student links even for retained history outside a current class. Event and class metadata are loaded only for the selected rows.

Delivery views load relevant student names and minimal recipient account profiles containing only id/username; account credentials and unrelated profiles are excluded. The current authenticated account stays authoritative. Deleted recipient/student names retain existing ID fallbacks. Preferences select only the current user. Options use authorized branches. Settings select authorized center/branch policy, inherited center defaults and matching audit history, preserving existing permission errors and last-20 ordering.

Enrollment-request reads use the actual enrollment's class for manager scope and class names, rather than trusting the request's duplicated classId. Family requests follow linked students; retained legacy requests preserve their name fallback and permission flags. Relevant enrollment/class/student metadata is reconstructed for the existing handler.

Existing `handleNotifications` and `handleEnrollmentRequests` remain responsible for response shaping, capability/edit flags, filter semantics, ordering, pagination and inheritance. SQL selects authorized records first; delivery status/channel/type filtering and pagination still execute in the existing handler over that authorized set. No total/page contract changes. Large authorized sets and policy audit histories are still loaded; SQL pagination/limits are future work.

The adapter skips full application snapshot, identity, student, center, finance, study, workflow and operations hydration, reconstructing just the selected domain's context. Read-mode saves are rejected. Read marks, preferences/policy mutations, delivery retries, request submission/approval/withdrawal and notification producer transactions retain the original full-state path. Zalo/push remain unconnected. The global transaction lock remains; this stage does not establish production throughput.

## Verification

Full isolated PostgreSQL 151/151; SQLite 58 pass / 40 PostgreSQL-only skip. New 159 SQL/SQLite HTTP comparisons cover six roles and anonymous access, legacy inbox rows, cross-class family history, event/class branch mismatches, deleted recipients, blocked/suppressed channels, valid/invalid/extreme pagination, ignored forged role/recipient filters, branch inheritance, last-20 audit history, inactive/empty/outside branches and enrollment-class mismatch/name fallback. Reassignment, revoked parent/manager scope, disabled account and expired-session responses also match. Instrumentation verifies absence of unrelated study/finance data, recipient scoping, minimal account-name profiles and write rejection. Existing financial, enrollment approval, retry and quiz concurrency suites pass.

Live health/login, notification inbox/options/preferences/settings/deliveries, enrollment-request, study/learning/finance reads and logout passed; local API/PostgreSQL remain running at v12. No live read marks, approval, retry, financial transaction or external message was created. Next: scoped attendance/leave/makeup reads, then remaining pagination/transaction/production acceptance work.

Follow-up: scoped attendance/leave/makeup history reads are implemented; see [workflow reads](postgres-workflow-queries.md).

Follow-up (2026-11-15): delivery filters/count/pagination now execute in SQL with page-only hydration; see [delivery pagination](postgres-delivery-pagination.md).
