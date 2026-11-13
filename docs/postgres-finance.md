# Tuition ledger row storage — version 8

## What moved

Five existing center arrays are now authoritative PostgreSQL row tables:

| Portable collection | Table |
| --- | --- |
| charges | tuition_charges |
| payments | tuition_payments |
| refunds | tuition_refunds |
| chargeAdjustments | tuition_adjustments |
| financeAudit | tuition_audit |

Each keeps its original primary ID, full profile JSONB and gapped ordering rank. Generated columns expose charge class/student links, payment charge links, refund payment links, adjustment/audit charge links and whole-VND monetary values. Deferred foreign keys preserve atomic cross-domain commits and reject dangling references. Amounts are integer VND 1..1,000,000,000; adjustment deltas are nonzero signed integers within the existing bound. Historical actor IDs remain profile data rather than foreign keys to deletable accounts.

Payment/refund (recordedBy, requestId) keys are unique independently per transaction kind. Non-empty bank-transfer references are globally unique among payments, matching current backend rules. Missing legacy idempotency fields remain NULL instead of invented keys; canonical API writes still require them. The application still validates replay payloads and returns the existing result for identical retries, or 409 for conflicting reuse.

This stage changes persistence, not financial policy. The unchanged handleFinance implementation remains the source for totals, paid/refunded/net amounts, balances, overdue state, permissions and void rules. There is no alternate SQL balance formula, currency conversion, repricing or automatic correction of old transactions. Cross-row payment/refund bounds remain backend checks serialized by the global app_state lock; individual SQL row checks do not replace them. Finance reads still hydrate rows into the existing model. Profiles/audit snapshots remain JSONB, and billing plans/runs/waivers remain in the snapshot with their existing charge-ID references.

## Migration and recovery

Storage v1-v7 upgrades transactionally to v8. The five new targets must be empty before copying. Copies preserve IDs/order/history, then packed markers and the version are updated in the same transaction. Missing versus empty collection semantics remain intact. Duplicate IDs/request keys/bank references, malformed or out-of-range VND values and dangling required links abort without silently rounding, merging or deleting source records. Existing v8 startup verifies its finance stores rather than initializing empty replacements.

Stop older API instances first, take a compatible logical backup, rehearse recovery into a separate target, upgrade and compare full portable state before reopening traffic. Older code rejects v8; mixed versions are unsupported. Export supports v1-v8 and reconstructs finance and other authoritative rows under repeatable-read; app_state alone is incomplete. SQLite restore/import format is unchanged; restore revokes sessions while in-place migration preserves them. No automatic down migration is provided: rollback uses the prior release and pre-upgrade backup in a separate target after assessing newer writes.

No online payment provider, bank transfer, automatic refund execution or new notification transport is introduced. These endpoints retain their existing manual recording/confirmation behavior and in-app notification transaction semantics.

## Verification — 2026-11-13

- Full isolated PostgreSQL 18 regression: 108/108 passed, including nested failures. Default SQLite: 58 passed / 26 PostgreSQL-only skipped (84 total); nested cases account for the difference.
- Dedicated v7 -> v8 fixture preserves charge/billing metadata, deleted-actor history, receipts, refunds, discounts and audit snapshots. It checks packed markers, cross-account/ledger/snapshot rollback on an invalid payment, rejection of fractional VND, repeatable-read backup during a refund/audit update and persistence after reopen.
- Duplicate IDs, zero amounts, missing student/payment links, duplicate actor/request keys and duplicate bank-transfer references abort legacy migration and leave the original snapshot unchanged without a partial charge table.
- Two APIs submit identical payment requests: both return success with one persisted payment. Identical refund retries also create one refund. Different concurrent payments that would exceed balance yield one success/one 409; concurrent excessive refunds also yield one success/one 409. Final received/refunded/net/balance values reconcile through the existing ledger function, with exactly two payments and two refunds in SQL.
- Existing six-role financial scope, scheduled billing/coverage/idempotency, void history, reports, notifications and all non-finance business suites remain passing. No new UI contract or layout was added.

## Actual local upgrade

The local API was stopped and its v7 state privately backed up before schema edits. After QA passed, the saved data was imported into a separate password-protected preview database, compared in full, exported and restored to SQLite with only session revocation allowed. That preview was removed.

The actual local database was upgraded to v8. Reconstructed state and a fresh export matched the saved source completely. After restart, health, administrator authentication, the tuition list and finance report passed; the live tuition-list result matched the pre-upgrade state evaluated by the same handleFinance function. Logout and subsequent denial passed. No financial test transaction was created in the live database and no password was reset. Private backups are retained; local API/PostgreSQL remain running. No unrelated service or external/production deployment changed.

Next: scoped SQL ledger/report reads and relational billing-plan/run metadata or learning records; global-lock redesign and sustained/production acceptance remain separate work.

Follow-up: storage v9 extracts billing plans/runs; see [billing storage](postgres-billing.md). Scoped SQL finance/report reads remain pending.
