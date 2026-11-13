# Scoped makeup options and attendance reports

GET `/api/v1/makeup-options` and GET `/api/v1/reports/attendance` now use the existing guarded PostgreSQL workflow read mode. Method/path select the mode; the current authenticated account and family links supply authorization. Disabled/expired sessions load no planning data. Storage remains v12, without schema/config migration or data rewrite.

## Makeup planning

The reader loads the selected student's finalized source absence, source session/class and booking metadata. Non-family requests or ineligible source context load no candidate roster. Class candidates use the source branch/course and a different class ID, preserving absent/null JSON distinctions. The session query includes candidate lessons, the student's regular class schedules and reserved makeup targets so conflict checks cannot miss an unrelated class or branch.

Only the selected student's enrollment/lifecycle and booking references retain student ownership. Other enrollments are projected into anonymous capacity rows without IDs/student IDs, names or lifecycle request IDs. Other booked seats expose only target session/status. No student profiles, absence notes, taught content, correction audit or unrelated study/finance/notification data is loaded. Finalized candidate attendance contributes only a marker.

The existing `options` handler remains authoritative for source eligibility, exact normalized topic matching, active room/class/session checks, future timing, source participation, target non-enrollment, room/class capacity, held seats during pauses, effective withdrawals, finalized target exclusion and regular/reserved timetable overlap. Capacity data is neither a reservation nor a grant: POST booking keeps its original locked transaction and repeats eligibility checks. Makeup remains an existing session in another class, with no 1:1/video option.

## Attendance reporting

The report reader loads SQL-authorized classes, historical enrollment context and empty classes for filter validation, plus relevant session/branch/name metadata. Only finalized attendance is selected. Entry projections retain student/status/late-minutes/makeup-marker fields; notes, taught content, audit and drafts are excluded for every role. Family rows contain only linked students. Archived classes/inactive sessions and retained enrollment history preserve the original report behavior.

`handleReports` still validates class/student/branch/date filters, interprets center-local dates, shapes rows and calculates counts/rates. SQL does not introduce an alternate aggregate or timezone definition. Current student-name fallbacks and makeup flags are unchanged. No drafts or sibling notes are added to the public API.

Read mode skips full state/identity/finance/study/operations hydration and rejects saves. Public API/UI shapes and all mutation paths are unchanged. The global app_state lock remains; large relevant schedules/report sets are still loaded. Further SQL pagination and transaction/load/production acceptance work remains pending.

## Verification

Full PostgreSQL 154/154; SQLite 58 pass / 43 PG-only skip. New makeup checks comprise 67 SQL/SQLite comparisons, including six-role/anonymous/error cases and 28 lifecycle/capacity/conflict scenarios exercised for parent and student. They cover paused/withdrawn seats, null lifecycle, late joining, existing enrollment, regular/reserved/cancelled conflicts, duplicate/completed source bookings, finalized/inactive targets and topic/course/branch mismatches. Instrumentation checks that other students' capacity rows have no identity and that attendance has no notes/audit/content.

Report checks comprise 124 SQL/SQLite comparisons plus an explicit center-date/rate/makeup assertion: six roles, empty/outside/historical classes, inactive sessions, student/branch filters, invalid/ranged dates and immediate scope/account/session revocation. Instrumentation verifies finalized-only and minimal entry/name projections, family scope, absence of unrelated domains and write rejection. Existing scheduling, enrollment, notification, financial and quiz race suites pass.

Live local health/login, attendance report, makeup authorization denial, workflow/related reads and logout passed without creating a live booking, attendance or other business test record. API/PostgreSQL remain running at v12. Next: SQL delivery-history pagination, then further load/transaction/production acceptance work.
