# Notification delivery — MVP

Updated: 2026-11-12. This describes actual behavior, including unconnected channels.

## API (authenticated)

| Method | Route | Access |
| --- | --- | --- |
| GET | /api/v1/notifications | Own visible inbox, existing array contract |
| POST | /api/v1/notifications/{id}/read | Own visible record |
| POST | /api/v1/notifications/read-all | Own visible records only |
| GET | /api/v1/notifications/options | Event/channel catalog, capabilities and permitted policy scopes |
| GET, PUT | /api/v1/notifications/preferences | Current account only; PUT revision + complete events map |
| GET, PUT | /api/v1/notifications/settings | Center: Admin; branchId: Admin/assigned manager |
| GET | /api/v1/notifications/deliveries | Admin all; manager assigned branches; others own authorized deliveries |
| POST | /api/v1/notifications/deliveries/{id}/retry | Admin/assigned manager; revision, requestId, reason |

Settings GET takes optional branchId query; PUT takes branchId (or null), revision, baseRevision for an inherited branch, events and reason. A branch save creates a full override. No reset-to-inherit action exists in this MVP. Preferences accept revision/events, and never let a client target another account.

events is a complete map with keys attendance, leave, makeup, enrollment, homework, quiz, finance, general. Each has boolean in_app/zalo/push fields. Defaults: center in_app=true, zalo/push=false; personal preferences allow policy-enabled channels by default.

Delivery filters: status, channel, type, current, pageSize (maximum 100). Retries are idempotent per actor/requestId, require the latest delivery revision, and allow at most 10 total attempts. Delivered entries cannot be re-sent. Retry rechecks current policy, preferences, account status and record scope.

## State and guarantees

- Delivered: persisted once in the in-app inbox; does not mean read.
- Suppressed: disabled by effective center/branch policy or personal preference.
- Blocked: recipient access/status changed or an enabled external channel is not connected. No external message was sent.
- Event key + type + student deduplicates source operations. Different source revisions/transitions use different keys.
- Event, delivery and inbox mutations commit with the business mutation or roll back together.
- Settings changes affect future events/manual retry, not historical inbox entries automatically.
- New inbox/history records check current child/class scope. Pre-feature inbox rows lack source metadata and retain recipient ownership checks; no history is fabricated for them.
- Log retention and automatic backoff/worker are not implemented. Inbox refresh is manual, not WebSocket push.

## External channels

Zalo and push have capabilities not_configured. Toggles express requested routing, but no provider HTTP call, token registration, contact mapping, template approval or callback processing exists yet. Do not advertise these channels as operational. No live messages were sent during development. Provider integration is NOTIFY-02.

## Modules

service.mjs defines catalog, event creation, policy lookup, scope, dedupe and attempt delivery. notifications.mjs exposes HTTP handlers. Producers pass explicit type/classId/sourceId/key; category is not inferred from English text. Client: src/academic/components/NotificationCenter.tsx and src/services/notifications.ts in the Admin repository.
