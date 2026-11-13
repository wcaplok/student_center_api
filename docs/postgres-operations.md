# Notification and enrollment-request rows - storage v12

Seven existing collections now use authoritative PostgreSQL tables:

| Portable collection | Table | Record key |
| --- | --- | --- |
| notificationEvents | notification_events | id |
| notificationPreferences | notification_preferences | userId |
| notificationPolicies | notification_policies | scope + branchId |
| notificationPolicyAudit | notification_policy_audit | id |
| notifications | notification_inbox | id |
| notificationDeliveries | notification_deliveries | id |
| enrollmentRequests | enrollment_change_requests | id |

Full JSONB profiles and gapped ordering preserve notification messages, read state, policies/preferences, before/after audit, delivery status/reasons/retry attempts, decision reasons and requested/approved enrollment dates and fee/return plans. Preferences and policies keep their original shape without adding synthetic IDs to portable/API data; policy SQL keys encode the scope/branch pair as JSON. Read reconstruction checks stored keys against profiles. Missing and empty collections retain their distinct snapshot semantics.

Event type/key/student triples, event/recipient inbox pairs and event/recipient/channel delivery triples are unique. Deferred foreign keys connect inbox/delivery to events, delivery to inbox, branch policies/audit to branches and enrollment requests to enrollment/class/student rows. Nullable links preserve legacy metadata-only profiles. Notification recipient, actor, source and student IDs remain historical data rather than account/profile foreign keys, preserving history when an account/profile is removed. Enrollment lifecycle arrays and per-delivery retry histories remain embedded in their respective record profiles.

The current handlers still decide recipients, scope, suppression, retry payload/revision/idempotency, read state and enrollment conflicts/approval effects. Notification creation remains in the same transaction as the triggering attendance, financial, study or enrollment mutation. Approval side effects on lifecycle, leave/makeup and notifications commit or roll back together. No different tuition calculation or automatic financial adjustment is introduced. Zalo/push remain unconnected: this migration does not send messages or mark them delivered.

Storage v1-v11 upgrades transactionally to v12 after verifying empty targets; packed markers prevent duplicate authoritative state. Invalid references or duplicate keys abort without changing the source or leaving partial tables. Portable export supports v1-v12 and reconstructs all extracted collections under repeatable-read. app_state alone is incomplete. Stop older APIs, create a private compatible backup, rehearse restore into a separate target and compare full state before reopening traffic. Mixed releases are unsupported; rollback uses the prior release/pre-upgrade backup in a separate target after assessing newer writes. No automatic down migration is provided.

Scoped center/finance/learning readers continue skipping these collections. Notification/request endpoints still hydrate the existing full model. The global transaction lock remains; row storage alone is not a production throughput claim. Scoped notification/request reads and production/locking acceptance remain next.

Verification: PostgreSQL 150/150; SQLite 58 pass / 39 PG-only skip. A v11 fixture preserves deleted-actor/recipient history, ID-less preferences/policies, read state, retry attempts, approved enrollment/lifecycle and fee notes; verifies packed markers, cross-domain rollback, repeatable-read export during updates and reopen. Missing delivery event/inbox and request enrollment/student references, duplicate event/delivery/inbox keys and duplicate preference/policy keys abort migration atomically. Two APIs create one conflicting request, approve idempotently once and preserve a single lifecycle entry/two transition events; identical manual delivery retries add one attempt without delivering through an unconnected channel. Existing privacy, policy, financial, study and race suites pass.

Actual local v11 -> v12 upgrade followed a private backup, separate preview/export/SQLite-restore rehearsal and exact full-state/export comparison. Restored sessions were revoked as designed. Live health/login, notifications/options/preferences/settings/deliveries, enrollment-request, study/finance reads and logout passed. No live approval, delivery retry, financial record or external message was created. Private backups retained; local API/PostgreSQL running.

Follow-up: scoped notification/enrollment-request GET reads are implemented; see [operations reads](postgres-operations-queries.md).
