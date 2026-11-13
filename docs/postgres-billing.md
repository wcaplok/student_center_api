# Billing row storage - version 9

Billing plans and generation runs now use `tuition_billing_plans` and `tuition_billing_runs`. Full profiles preserve plan history, run fingerprints, item snapshots and waivers. Ordered `tuition_run_charges` rows preserve each run's charge IDs and prevent a charge belonging to multiple runs. Generated charge/run and plan/class references use deferred foreign keys. Actor/request keys are unique; historical deleted actors remain valid. Legacy runs may omit class/plan metadata; canonical API validation remains unchanged.

Startup migrates storage v1-v8 to v9 transactionally. New targets must be empty. Pending foreign-key checks are flushed before schema changes. Packed snapshot guards prevent duplicate authoritative data. Export supports v1-v9 and reconstructs all extracted collections under repeatable-read. Back up with the current exporter, stop old API instances, rehearse restore and compare the complete state before reopening traffic. Mixed storage versions are unsupported; rollback requires a separate target and a pre-upgrade backup, with newer writes assessed first.

This stage preserves billing coverage, preview fingerprints, idempotency, waiver and void behavior, ledger arithmetic and backend role authorization. Finance/report reads still hydrate the existing model; scoped SQL finance reads remain next. The global transaction lock remains. No new payment provider or notification transport is connected.

Verification: isolated PostgreSQL 116/116 passed; SQLite 58 passed / 28 PostgreSQL-only skipped. Added v8 migration, exact history/order/link fidelity, invalid-link/rate rollback, concurrent repeatable-read export and reopen checks. Invalid legacy class/plan/charge references, duplicate IDs/request keys and rates abort without modifying source. Existing billing coverage and financial race suites pass.

Actual local database upgraded v8 -> v9 after private backup, separate preview/export/restore rehearsal and full state comparison. Live health, login, ledger, finance report, billing-plan reads and logout passed. No live financial transaction or password reset was performed. Private backups retained; API and PostgreSQL running.

Follow-up: scoped SQL finance reads are implemented; see [finance reads](postgres-finance-queries.md).
