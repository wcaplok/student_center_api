# Scoped SQL read-load rehearsal

Run from the API root:

    npm run test:load:reads

This script never loads `.env`, accepts no database URL/HTTP target and never connects to the configured application database. It creates its own temporary PostgreSQL cluster, ephemeral loopback port and two local API instances, using synthetic records only. PostgreSQL executables default to `C:/Program Files/PostgreSQL/18/bin`; `PG_QA_BIN` may select another installation. Trust authentication is limited to the disposable loopback cluster; use a trusted local QA machine.

## Configuration

| Variable | Default | Allowed |
| --- | ---: | --- |
| PG_READ_STUDENTS | 1000 | 200..5000 |
| PG_READ_DELIVERIES | 5000 | 100..20000 |
| PG_READ_REQUESTS | 280 per phase | 28..2800 |
| PG_READ_CONCURRENCY | 10 | 2..40 |

The benchmark always runs one sequential phase followed by a phase at the chosen concurrency. Both share the same initialized dataset and warmed API instances. Students are divided among ten classes. Records include attendance history, assignments/submissions, completed quiz snapshots, tuition/payment rows, notification events/inbox/deliveries and enrollment requests.

Fourteen request types cover own profile, classes, scoped finance/homework/attendance/learning reports, makeup options, first/deep/filtered delivery pages, enrollment requests, denied question-bank access and a full-state reports/options reference route. Each response is validated for expected status and business content. Expected 403 responses count as successful checks; unexpected statuses or invalid payloads fail the run. No timed workload performs a business mutation.

## What is measured

JSON output contains total and per-endpoint p50/p95/p99, requests/sec, SQL query timing categories, pre-handler time, maximum hydrated delivery rows and sampled peak heap (20 ms sampling). SQL instrumentation records only durations/categories, never query parameters, tokens, messages or identities. Pre-handler time combines pool/lock wait, SQL reads and hydration/cloning; it is not a pure lock metric. Root-lock query timing also includes normal query/transport overhead. SQL/pre-handler counts may include background maintenance calls and therefore exceed the HTTP request count.

The current probe holds the writer row lock and checks that an authenticated scoped read completes. Earlier artifacts used a probe that observed a reader waiting on the root row. Full portable-state fingerprints must match before/after timed phases and after closing/reopening storage. The workload includes report options and delivery pages, which perform different work.

Both API instances, fixture, HTTP clients and instrumentation run in one Node process. Heap figures include the fixture and clients and are not per-server production memory. Background maintenance timers remain enabled. The phases are short local samples with warm caches, fixed request mix and sequential-then-concurrent ordering; they do not establish sustained throughput, statistical confidence, cold-start behavior, multi-process scale, network performance or a production SLA. Each default endpoint has only 20 samples per phase, so high percentiles are descriptive samples.

## Cleanup and recovery

The generated directory is resolved and checked to be beneath the OS temporary directory, with the cluster inside that exact owned directory. Cleanup closes API connections and database pools, stops that cluster, checks that `postmaster.pid` is absent, then removes only the owned temporary directory. If stopping fails, the directory is retained instead of deleted. No existing service, configured database or user data is overwritten.

The JSON result is written before final cleanup; consider a run successful only when the process exits zero and prints the cleanup-completed line. Outputs contain synthetic aggregate metrics and can be retained as QA artifacts. No production deployment or automatic lock-policy change is performed.

## Measured rehearsal - 2026-11-15

Final default dataset: 1,000 synthetic students, 10 classes and 5,000 notification deliveries. Each phase sent 280 HTTP requests with validated responses and zero unexpected failures. Raw aggregate output: [QA artifact](benchmarks/scoped-reads-2026-11-15.json).

| Concurrent workers | Requests/sec | HTTP p95 | HTTP p99 | Root-lock query p95 | Pre-handler p95 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 29.74 | 129.63 ms | 147.61 ms | 0.70 ms | 110.89 ms |
| 10 | 37.68 | 376.39 ms | 449.74 ms | 340.16 ms | 363.37 ms |

These percentile distributions are distinct; do not subtract or add them to infer a precise percentage of request time. The separate root-row probe observed an actual lock waiter. This supports prioritizing the global read lock, alongside hydration cost, rather than treating the result as a pure SQL-query benchmark. The delivery-page SQL category p95 was 10.47 / 13.21 ms for sequential/concurrent phases, while HTTP latency also includes queuing, other queries and shaping.

### Confirmed remaining hydration

- Delivery history hydrated at most 20 delivery profiles per page, with filtered totals retained.
- `/api/students/me` still hydrated all 5,000 delivery profiles internally. Inspection confirms that student/identity read flags skip full student/account reads but do not skip center-domain reconstruction/cloning. `/api/auth/me` shares this center-hydration path, although it was not a timed endpoint in this sample.
- `/api/v1/reports/options` also hydrated all 5,000 delivery profiles despite needing only selection metadata. Its sequential p95 was 146.19 ms; the own-profile endpoint was 127.19 ms. They perform different work, so these are diagnostic observations, not a matched optimization speedup.
- At 10 workers, own-profile p95 was 384.91 ms and report-options p95 was 277.28 ms. Both are affected by the shared queue and request mix.

Priority: remove unnecessary center hydration from identity/student reads while preserving manager/assistant record scopes; then provide a minimal reports/options read model. Revisit read locking only with snapshot-consistency and concurrent-write tests. No locking or runtime behavior was changed in this stage.

### Validation and scope

Three disposable cluster runs completed: a 200-student/500-delivery smoke profile, an initial default rehearsal and the final default rehearsal with explicit student-context hydration counters. All 1,176 timed requests passed their expected status/payload checks; all runs preserved persistent state, passed reopen verification and stopped/deleted their owned QA cluster. No temporary read-load clusters remained after cleanup. Final local API liveness returned 200.

`npm test`: 60 passed / 44 PostgreSQL-only skipped. The previous stage's full PostgreSQL result remains 157/157; that suite was not rerun here because runtime/storage code was unchanged. New verification consists of the isolated end-to-end read-load runs, payload assertions, root-lock observation and state/restart invariants.

The global lock and full-hydration bottlenecks remain unresolved. This is a local rehearsal, not production acceptance. A forced process kill may bypass cleanup; stop the exact retained disposable cluster before removing its directory. Never target the configured application's PostgreSQL directory for QA cleanup.

Follow-up (2026-11-15): identity/student center hydration is now removed and the current harness asserts zero own-profile delivery hydration. The historical baseline above remains unchanged. See [post-change measurements](postgres-identity-student-hydration.md).

Follow-up: report-options is now optimized; its historical benchmark label remains for comparison, and the harness asserts zero report-options delivery hydration. See [report-options context](postgres-report-options.md).

## Scoped read transaction isolation

PostgreSQL scoped reads open a read-only repeatable-read transaction. Each response uses a single committed snapshot, including when a writer commits between its queries. A request that overlaps a permission change can see the permissions at its snapshot boundary. A request started after the change commits observes the new permissions. Writes continue to serialize on the app_state row.

Run the PostgreSQL regression suite and `npm run test:load:reads` on QA. The load probe holds the writer row lock and requires an authenticated GET to complete before releasing it. The regression test also commits a concurrent profile update between reads and checks that a subsequent transaction sees the update.
