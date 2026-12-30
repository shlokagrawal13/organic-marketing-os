# Workspace Content Calendar & Approval-Readiness Summary (`CONTENT-01A`)

## Filtered scan boundaries (2026-12-27)

Each internal chunk after the first retains the full tenant, campaign, date and status constraints and adds a strict boundary on the previous final row. The next row must have an earlier update time or the same time and a smaller ID. PostgreSQL compares both values in the same descending order used by the query. ContentItem stores millisecond timestamps. The existing read-only Repeatable Read transaction keeps the order stable across the scan.

The API keeps a single boundary instead of a set of all visited IDs. This limits additional tracking memory without changing the caller's page cursor, result version or exact totals. It still evaluates every candidate in batches of up to 100. Heap usage was not measured.

The local blocked-filter median for 10,000 items was 4,061 ms versus 5,758 ms on the earlier draft-validation build. Data queries were 404 versus 403. These are separate disposable runs and show no reduction in query count. The 1,000-item case verified 904 matches across 37 pages. The 10,000-item case verified the first page, total of 9,025 matches and version. See docs/qa/calendar-seek-evidence.json for all seven cases and concurrency checks.

## Calendar draft validation (2026-12-27)

Calendar readiness and claim evaluation share a single parsed draft per scanned row. The parser strips storage fields. An invalid draft fails structural checks and supplies no claim policy. Direct claim review still throws on invalid input.

On disposable PostgreSQL 15.19, the blocked filter median fell from 538 to 225 ms at 1,000 items and from 10,797 to 5,758 ms at 10,000 items. Each measurement used one warm-up and five serial samples with a pool of four connections. The smaller fixture verified all 904 matches across 37 pages. The larger verified the first 25 rows and exact summary of 9,025 matches. The three concurrent change scenarios passed on both builds.

Run scripts/benchmark-content-calendar.mjs with each profile (1k and 10k) in an isolated build without database environment variables. See docs/qa/calendar-validation-evidence.json for all seven cases. The 10k blocked filter still issued 403 data queries in the measured run. Timings depend on machine load and fixture distribution.

## Scope

`CONTENT-01A` introduces a bounded, read-only workspace content calendar summary and approval-readiness inspection endpoint inside the existing Content module without schema changes:

- `GET /api/workspaces/:organizationId/content/calendar`

## Tenant Isolation & Access Control

- Guarded by `TenantGuard`: unauthenticated callers receive `401`, and authenticated callers without membership in `:organizationId` receive `404`.
- Accessible to all workspace roles (`OWNER`, `CREATOR`, `ANALYST`) in read-only mode (`readOnly: true`, zero `AuditLog` mutations, and write verbs against `/content/calendar` rejected).
- When `campaignId` is supplied, the API verifies that the campaign exists within `:organizationId` and returns `404` otherwise.
- Cross-tenant or nonexistent `cursor` values are scoped inside the workspace query filter and yield an empty page (`items: []`, `nextCursor: null`).

## Query Bounds & Window Rules

- Strict query parser (`contentCalendarQuerySchema` in `packages/core/content-calendar.ts`) rejects unknown keys, invalid UUIDs, invalid `status`/`platform` enums, timestamps missing timezone offsets, inverted ranges (`startDate > endDate`), ranges exceeding `93` days, and out-of-range pagination (`take < 1` or `take > 100`, default `25`).
- Default window resolution when bounds are omitted:
  - Both omitted: `[UTC start of current day, +30 days]`
  - Only `startDate` provided: `[startDate, +30 days]`
  - Only `endDate` provided: `[-30 days, endDate]`
- A workspace content item matches the window when either `plannedAt` falls within `[startDate, endDate]` or at least one tenant-scoped `PublicationSchedule.dueAt` falls within `[startDate, endDate]`.

## Approval & Publish Readiness Summary

Each calendar entry computes deterministic server-side workflow signals without mutating state:

- `structuralChecksPassed`: result of `checkContent(...)` against the item draft shape.
- `detectedClaimCount` & `claimReviewStatus` (`NO_CLAIMS`, `COMPLETE`, `REQUIRED_MISSING`, `EXPIRED_OR_INVALID`): evaluated via `currentClaimPolicy(...)` against the item's active revision and claim review window.
- `hasApprovedRenderForRevision`: whether a `SUCCEEDED` render with non-null `approvedAt` exists for the item's current `revision`.
- `hasPreparedIntent`: whether a `PREPARED` `PublicationIntent` exists for the current `revision`.
- `scheduledFor` & `scheduleStatus`: earliest active/confirmed/review-needed `PublicationSchedule` for the current content revision inside the requested window. Historical revision schedules do not confer current readiness.
- `approvalReady`, `publishReady`, and `blockingReasons`: ordered blocker list (`ARCHIVED_CONTENT`, `STRUCTURAL_CHECKS_FAILED`, `CLAIM_REVIEW_REQUIRED`, `CONTENT_NOT_APPROVED`, `NO_PREPARED_PUBLICATION_INTENT`, `NO_ACTIVE_SCHEDULE`).

## Sensitive Field & Copy Redaction

Calendar responses project explicit metadata and readiness indicators only. Raw draft text and secrets (`hook`, `body`, `cta`, `scenes`, `snapshot`, `requestKey`, `requestHash`, token ciphertexts, render output keys, and raw claim review `resolutions`) are excluded and guarded via `findForbiddenContentCalendarFields`.

## CONTENT-01B Workspace Calendar & Approval-Readiness UI

- Replaces the client-only latest-100 month grid in `apps/web/app/content-workspace.tsx` with `ContentCalendarPanel` (`apps/web/app/content-calendar-panel.tsx` and `apps/web/app/content-calendar-helpers.ts`) backed by `GET /api/workspaces/:organizationId/content/calendar`.
- Queries bounded visible month grid windows (at most 42 days, well within the API `93`-day cap) and places items across both `plannedAt` dates and active `PublicationSchedule.dueAt` (`scheduledFor`) targets while preserving existing keyboard navigation and accessibility semantics (`.calendar-day` full-year `aria-label`, today marker contrast, and `forced-colors` 2px border).
- Supports tenant-safe filtering (`status`, `platform`, `campaignId`, and `Reset filters`), cursor-based pagination (`Load more items`), explicit `AbortController` / scope-key cancellation guards so late or failed filter transitions clear stale views and reset cancelled pagination state cleanly, and inline retry controls for failed primary or cursor requests.
- Renders read-only approval and publish readiness summaries (`In window`, `Scheduled in window`, `Approval ready`, `Publish ready`) alongside item-level structural check, claim review currency, approved render revision, prepared intent, and human-readable `blockingReasons` breakdowns with direct `"Open"` navigation to the content editor.
- Keeps calendar copy fields redacted, displays explicit read-only boundaries (`dates shown here do not trigger publishing`), reflows without horizontal overflow at `320px` and `200%` zoom (`640x400`), passes `>= 4.5:1` contrast checks in light and dark themes, and records browser/unit verification in `docs/qa/content01b-evidence.json`.

### Integrated behavior in INTEGRATION-01F

The scheduled total counts distinct matching items before pagination, using only schedules for the current revision in this workspace and date window. Historical schedules can still locate an item, but never raise its current scheduled total or make it ready to publish. Publish readiness requires an empty blocker list. A missing schedule or failed structural check blocks it even when an intent exists. The calendar never starts a publication. See docs/qa/integration01f-evidence.json.

## CONTENT-01C through CONTENT-01F Multi-View Calendar, Pre-Pagination Filters & Historical Evidence

### CONTENT-01C: Daily & Weekly UTC Views and Date Selection

- Adds `Week` and `Day` views alongside the preserved `Month` grid experience in `apps/web/app/content-calendar-panel.tsx`, `apps/web/app/content-calendar-views.tsx`, `apps/web/app/content-calendar-helpers.ts`, and scoped `apps/web/app/content-calendar-panel.module.css` (without modifying global CSS or the shared app shell).
- Provides a leap-validated `Selected date` (`YYYY-MM-DD`) picker and context-sensitive Prev/Next/Today navigation synchronized cleanly with month state.
- Computes bounded 7-day (`getWeekGridWindow`) and 1-day (`getDayWindow`) UTC ISO-8601 window boundaries (`00:00:00.000Z`–`23:59:59.999Z`), sorts day/week entries chronologically, and preserves active filters and pagination across view transitions.

### CONTENT-01D: Pre-Pagination Format, Approval & Readiness Filters

- Extends `contentCalendarQuerySchema` (`packages/core/content-calendar.ts`) and `queryWorkspaceContentCalendar` (`apps/api/src/content-calendar.ts`) with strict optional query parameters:
  - `format`: `Text | Image | Carousel | Video`
  - `approval`: `APPROVED | AWAITING_APPROVAL | APPROVAL_READY | APPROVAL_BLOCKED`
  - `readiness`: `PUBLISH_READY | APPROVAL_READY | BLOCKED`
- When `approval` or `readiness` filters are supplied, evaluates all matching workspace items across bounded 100-item DB keyset chunks using the shared structural/claim-policy/readiness helper before applying cursor pagination, computing `summary.totalInWindow`, `summary.scheduledInWindowCount`, `summary.byStatus`, `summary.approvalReadyInWindowCount`, and `summary.publishReadyInWindowCount` across the entire filtered set.
- Preserves tenant isolation (`TenantGuard`, workspace-scoped campaign validation), deduplicated distinct-item counting for duplicate active schedules, and current-revision schedule rules.

### CONTENT-01E: Read-Only Platform & Campaign Views and Historical Evidence Separation

- Projects explicit current-revision schedule lists (`currentSchedules`, `currentScheduleCount`, `currentAttemptStatus`, `currentAttemptCompletedAt`) separately from prior-revision `historicalSchedules` (`evidenceScope: "HISTORICAL_REVISION"`) while excluding sensitive draft text, tokens, and provider IDs via `findForbiddenContentCalendarFields`.
- Classifies publication state strictly from persisted records via `summarizeCalendarPublicationState` so missing attempts, past due dates, or superseded historical revisions never infer `published` or `failed`.
- Adds read-only `Platform view` and `Campaign view` panels (`PlatformCalendarView`, `CampaignCalendarView`) showing scheduled UTC/local timestamps, duplicate current-revision schedules, historical-schedule context, current blockers, and editor navigation (`Open draft`) with zero publish or schedule mutations.

### CONTENT-01F: Edge-Case, Access-Loss, Isolation & Accessibility Verification

- Verifies leap dates (`2024-02-29`), non-leap Feb 28 → Mar 1 transitions, cross-year `Dec 31 -> Jan 1` UTC boundaries, duplicate active schedules on a single revision, delayed stale view-switch responses, `401`/`403`/`404` load-more access loss clearing cached snapshots fail-closed, multi-workspace switching, keyboard tab/Enter navigation, light and dark contrast (`>= 4.5:1`), `320px` and `200%` (`640x400`) zoom reflow across all five views, and `forced-colors` borders.
- Recorded in `docs/qa/content01cf-evidence.json`.

## Integration review of PR #34

Status and approval filters must both match. Choosing Draft with Approved returns zero items and zero totals. Readiness scans process 100 candidates at a time and retain one result page plus a set of seen IDs. Exact totals still require scanning the matching window.

Attempts must match the workspace, content and intent revision before their status or completion time can be shown. A schedule without its own attempt cannot borrow evidence from a different intent. Claim review rows are scoped to the workspace. These views perform no publishing or scheduling writes.

## Draft planning and review from the calendar

In the readiness table, **Plan date** opens the local date and time field on a draft for owners, admins, editors and creators. **Review revision** opens the unchecked facts and rights acknowledgement on a review item for owners, admins and editors. **Open** remains available for general inspection.

A shortcut reads the current item and checks its workspace, ID, revision and workflow state against the row. A changed entry requires a calendar refresh. Changing the view or filters cancels a pending shortcut. The existing editor handles saving, claim review, feedback and approval with the existing API permissions. The planned date does not schedule delivery. Opening a shortcut creates no publication intent.

## CONTENT-01H: Content Type View & Guarded Inline Calendar Planning Actions

- **Content type view** (`FormatCalendarView` + `groupCalendarItemsByFormat`): groups matching items in the active window across `Text`, `Image`, `Carousel`, and `Video` formats while preserving readiness summaries, current vs. historical revision separation, and active filters.
- **Guarded Editorial Planning Endpoint** (`PATCH /api/workspaces/:organizationId/content/:id/plan` via `updateContentCalendarPlan`):
  - Restricted by `TenantGuard` + `@Roles(...writerRoles)` (`OWNER`, `ADMIN`, `EDITOR`, `CREATOR`; `ANALYST` and `CLIENT` receive `403`, cross-tenant/nonexistent `:id` receive `404`).
  - Validates strict `contentCalendarPlanSchema` (`{ revision, expectedStatus?, plannedAt?, campaignId? }`), verifies workspace campaign ownership (`400`), locks the target row (`FOR UPDATE`), and rejects stale `revision`, `ARCHIVED` items, or items with an active current-revision `PublicationSchedule` (`SCHEDULED`/`CLAIMED`) with `409 ConflictException`.
  - When `plannedAt` or `campaignId` actually changes, increments `revision`, resets `REVIEW`/`APPROVED` status back to `DRAFT`, invalidates `PREPARED` `PublicationIntent`s and approved renders, records a `ContentVersion` snapshot and redacted `AuditLog` (`content.plan_updated`), and never mutates `PublicationSchedule` or triggers live publishing.
  - Keeps `GET /api/workspaces/:organizationId/content/calendar` read-only (`POST`/`PATCH`/`DELETE` on `/content/calendar` still return `404`).
- **Role-Gated Inline Calendar Planning & Review UI** (`ContentCalendarPanel`):
  - `ANALYST` and `CLIENT` retain a strictly read-only view with zero planning or approval mutation buttons (`Open` only).
  - Preserves `Plan date` and `Review revision` editor shortcuts while adding inline `Plan & review` controls: `CREATOR`+ can update `plannedAt` / `campaignId` and move structurally passing `DRAFT` items to `REVIEW`.
  - Approver roles (`OWNER`, `ADMIN`, `EDITOR`) can approve `REVIEW` items only after `approvalReady` passes and an explicit `"Facts, rights, brand fit, and claims reviewed"` acknowledgment is checked, or return `REVIEW` items to `DRAFT` with feedback (`>= 3` chars).
  - Handles `409` stale revision conflicts with reload recovery, `401`/`403`/`404` access loss fail-closed, abort/generation cancellation guards, light/dark `>= 4.5:1` contrast, `320px`/`640x400` zoom reflow, and `forced-colors` borders.

## CONTENT-01I calendar return and planning safeguards

Back to content restores the selected UTC date, view and filters within the mounted workspace and role. Calendar results reload from the first page. Rows, cursors, plan inputs, feedback and approval acknowledgements are never restored from the editor. Navigation state is held in memory and ends when the workspace view unmounts.

The drawer sends the observed workflow status with the revision. A status mismatch under the row lock returns 409 even if a review transition left the revision unchanged. An unchanged minute field retains the original seconds and milliseconds, so saving without changes cannot invalidate approval through timestamp rounding.

## CONTENT-01J pending edits

Changing the planned time or campaign blocks review transitions until saved or discarded. Typing return feedback blocks plan edits and approval. Any edit clears prior approval acknowledgement. Discard changes restores the current row and clears feedback without writing. Reopening the same row keeps pending edits.

Switching rows, leaving for the editor, changing calendar scope, closing or reloading asks before dropping pending edits. Cancel keeps inputs even after a revision conflict. The workspace and browser unload guards include pending changes. Calendar navigation waits during an active mutation. Access loss still clears protected data. Edits live only in memory. No automatic retry or publishing is added.

## CONTENT-01K uncertain plan saves

The drawer checks the returned ID, revision, workflow status, timestamp, campaign and change flags. Missing or inconsistent success responses, network failures, HTTP 408 and server errors leave the result unconfirmed. Plan writes and checks have a 20 second timeout. Pending values remain in memory and conflicting actions stay disabled.

Check saved plan reads the exact workspace item even when the proposed date or campaign moves it outside the current filters. Matching values at the expected revision refresh the calendar without another write. Only an unchanged original record allows an explicit Retry save with the original revision, status and values. A concurrent write remains subject to the server lock and revision check. A different revision or plan requires a reload. Failed checks can be repeated. Access denial or missing items clear the protected view.

This applies to inline plan saves. It does not replay workflow transitions, schedule publication, persist drafts across reloads or identify which actor wrote matching values.

## CONTENT-01L workflow checks

A 20 second timeout, network loss, HTTP 408, server error or missing positive acknowledgement locks workflow actions. Check workflow status performs a read only. It compares workspace, item, revision, date, campaign and expected status. A failed read leaves the controls locked. A different or unchanged state requires a reload before taking another action. Access loss clears the protected view.

The check confirms only the current status. It cannot identify the actor or prove delivery of feedback. Workflow requests are never replayed. Plan retries, scheduling and publication retain their existing behavior.

## CONTENT-01M calendar claim review batches

Calendar reads select current content and revision pairs for rows with detected claims. One workspace-scoped query retrieves the policy, fingerprint and evidence for those pairs per page or scan chunk. Pages without claims skip the read. The shared validation routine checks the same resolution set and time as the individual approval path. No evidence details enter the response.

A disposable database test with 101 blocked drafts observes two batches of 100 and one, with exact totals and a two-row page. The test measures application calls. Database execution plans, concurrent edits and production latency remain unmeasured.

## CONTENT-01N campaign ownership

Content lists, details and calendar queries now exclude items linked to another workspace's campaign. The same check protects counts, plan changes, edits and review transitions. Unassigned items remain eligible. No stored data was repaired or removed. The campaign foreign key checks the ID alone. The application checks the workspace before pagination, including filtered scans, and repeats the condition in the SQL scheduled count. Both unchanged and changed plan requests return 404 for inconsistent links. A regular edit retains its existing conflict response. The regression fixture reproduced three rows instead of two before the fix. No live data was inspected.

## CONTENT-01O publication history

Calendar requests fetch current publication intents for the exact revisions on each page or scan chunk. PostgreSQL returns up to ten earlier schedules per item in deterministic order. Future and nonpositive revisions cannot appear as history. Historical attempts must match the workspace, item and revision. The limit applies independently to each item after tenant checks, ordered by descending revision and due time with intent ID as a tie breaker. Current intents remain uncapped to preserve schedule counts and readiness. Historical schedules may still locate a row, including when newer history falls outside the window. This bounds historical rows returned to the API. Database execution time was not benchmarked.

## CONTENT-01P render approvals

Calendar reads approved renders once for the returned page, within the same database snapshot. The query groups successful, approved renders by workspace-scoped content ID and revision. Render approval is display evidence and does not affect filtering, readiness, totals or result versions. An empty page requires no render query. The 101-item regression checks two filtered pages of two items each, ordinary pages of 100 and one, and 40 approvals for a single revision. Production latency remains unmeasured.

On 10,000 synthetic items the blocked filter used 304 data queries, down from 403. Median local time fell from 4,185 to 3,697 ms. The unfiltered first page still used eight queries and its median rose from 67 to 88 ms. Each case ran five times after one warmup. All seven cases at both fixture sizes passed the result checks. See [the local benchmark results](qa/calendar-approval-page-evidence.json) for the full comparison.

## CONTENT-01Q pagination during edits

Approval and readiness scans version the ordered set of matching content IDs, revisions, statuses and update times. When results change between pages, the calendar keeps the loaded items and offers a guarded refresh. All views reject detected gaps, duplicate rows and inconsistent totals. The optional resultVersion is a SHA-256 digest computed during the existing full filtered scan and excludes the cursor and page size. It conveys no authority. The refresh action keeps filters and uses the existing unsaved-edit prompt. Network failures still allow retry. Unfiltered pages use structural checks only, so same-count changes without visible gaps or overlap may go undetected. This does not provide a transaction snapshot across concurrent edits or detect every related record change.

## CONTENT-01R consistency during a scan

Each calendar request uses one read-only PostgreSQL Repeatable Read transaction for counts, content, publication evidence, claim reviews and render approvals. An edit during a filtered scan can no longer move an unread item ahead of that scan’s cursor. A request holds one connection for the transaction with a 30-second timeout. Each subsequent request sees its own snapshot. CONTENT-01Q still guards changes between requests. Unfiltered pages cannot detect all changes with unchanged counts. Production latency and pool capacity remain unmeasured.

To reproduce with disposable PostgreSQL, seed 101 blocked drafts with distinct descending update times. After the first 100 rows return and before the second chunk, commit a revision increment on row 101 from a second connection and set its update time ahead of the first row. The initial filtered request must still count 101 and return a cursor. The next request must count 101 with the new revision first and a different resultVersion.

## CONTENT-01S through CONTENT-01Z (proposed local labels): calendar benchmark, oracle, concurrency, and read-path optimization

Checked `docs/TASK_BOARD.md` and `docs/ACTIVE_HANDOFF.md`: no existing `CONTENT-01S..Z` or `CALENDAR-` entries collide (prior track ends at `CONTENT-01R`).

### Call-path map (`GET /api/workspaces/:organizationId/content/calendar`)

- Route in `apps/api/src/content.ts` (`TenantGuard`, read-only for all workspace roles) delegates to `queryWorkspaceContentCalendar` (`apps/api/src/content-calendar.ts`).
- Strict Zod parsing via `contentCalendarQuerySchema` (`packages/core/content-calendar.ts`), then one `RepeatableRead` transaction with `SET TRANSACTION READ ONLY` and a `30000` ms timeout.
- **Unfiltered path** (no `approval`/`readiness`): optional cursor validation (`findFirst`), parallel scheduled `COUNT(DISTINCT c.id)` SQL, `groupBy(status)` (now also summed for `totalInWindow`, replacing duplicate `count`), and `findMany` (`take + 1`, ordered by `updatedAt DESC, id DESC`), followed by `projectCalendarRows` (with history) and `attachCampaignNames`. Returns no `resultVersion`.
- **Filtered path** (`approval` or `readiness` set): narrows `coarseWhere.status` to the mathematically required subset and short-circuits impossible combinations (`status=DRAFT&approval=APPROVED`, `approval=AWAITING_APPROVAL&readiness=PUBLISH_READY`, etc.) with exact zero totals and empty-stream SHA-256 `resultVersion`. Scans `FILTER_SCAN_CHUNK_SIZE = 100` rows per chunk in `updatedAt DESC, id DESC` order, computes SHA-256 `resultVersion` over `[id, revision, status, updatedAt]` independently of `take`/`cursor`, preserves `renderJob.groupBy` and `contentClaimReview.findMany` batching (`CONTENT-01M`/`P`), and defers `campaignName` + `historicalSchedules` (`CROSS JOIN LATERAL`, `revision > 1`) until the final returned page.
- Both paths enforce `findForbiddenContentCalendarFields` before returning.

### Verification & opt-in native benchmark

- **Runs automatically in CI (`npm test`)**: `tests/content-calendar-scale.test.ts` covers refusal/cleanup guards, `EXPLAIN` sanitization, `p95` sample-count gating, PGlite `99`/`100`/`101` full-paged oracle parity (tied timestamps across chunk edges, window boundaries `start-1ms`/`start`/`end`/`end+1ms`, foreign campaign links, unrelated tenant, duplicate schedules, >10 historical revisions, rev `0`/future rev, mismatched attempt revisions, stale/unapproved/failed/foreign renders, expired/missing/valid claim reviews, `resultVersion` stability, foreign `campaignId` `404`, bogus cursor), and query-count N+1 regression guards.
- **Opt-in manual benchmark (NOT run automatically in CI)**:
  ```bash
  npm run build:api
  node scripts/benchmark-content-calendar.mjs --profile=all --samples=5 --warmup=1 --concurrency=1,2,4 --pool-size=4 --out=.local/calendar-scale-bench.json
  ```
  Refuses supplied `DATABASE_URL`/`PG*` env vars or URL flags, occupied ports, port `5432`, non-loopback hosts, and populated directories. Spawns a fresh disposable loopback PostgreSQL cluster (`scram-sha-256` with random fixture-only credentials), applies all 29 migrations, separates seed time from query time, runs native two-connection barrier tests (Case A: 101-row revision+`updatedAt` edit; Case B: new `PublicationSchedule` pulling an out-of-window item into window; Case C: new schedule changing blocked total), runs bounded `1`/`2`/`4`-client reads (`poolSize=4`), captures sanitized `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` summaries, and cleans up only its owned temp directory.

### Measured native PostgreSQL 15.19 results (`10k` profile: 10,000 Alpha + 1,000 Beta items; pool=4, samples=5, warmup=1)

| Case | Queries (before -> after) | Median wall (before -> after) | Speedup |
|---|---:|---:|---:|
| `unfiltered_page1_take25` | 11 -> 8 | 209.7ms -> 125.6ms | 1.67x |
| `unfiltered_campaign_platform_page1` | 5 -> 4 | 46.5ms -> 34.8ms | 1.34x |
| `filtered_readiness_blocked_take25` | 802 -> 404 | 11,888.6ms -> 10,307.0ms | 1.15x |
| `filtered_readiness_publish_ready_take25` | 801 -> 103 | 20,834.4ms -> 2,355.3ms | 8.85x |
| `filtered_approval_awaiting_take25` | 521 -> 263 | 10,665.0ms -> 6,514.4ms | 1.64x |
| `empty_match_status_draft_approval_approved` | 361 -> 0 | 4,418.3ms -> 1.75ms | 2,529x |
| Concurrent `filtered_blocked` c=4 (pool=4) | 4/4 fail (`P2028`, 30,117ms) -> 0/4 fail (22,175ms max) | — | Timeout eliminated |

- Full before/after measurements across `99`, `100`, `101`, `1k`, and `10k`, concurrency Cases A/B/C (all `passed: true`), and sanitized `EXPLAIN` plans are recorded in `docs/qa/calendar-scale-evidence.json`.
- Note: on `10k` `filtered_readiness_blocked_take25`, `dbSum` median was `4,080ms` -> `4,147ms` (variance on unindexed `ContentItem` chunk scans), while wall-clock dropped `-1,582ms` and total queries dropped `-49.6%`.

### Optimizations applied (no schema, index, migration, or frontend changes)

1. Coalesced `PublicationIntent` + `PublicationSchedule` + `PublicationAttempt` (both `@unique` on `intentId`) from 3 Prisma selects into 1 parameterized SQL `LEFT JOIN` per chunk/page.
2. Removed `campaign` display-name select from chunk scans and fetched unique names once for final returned page rows only (retaining tenant ownership inside `contentWorkspaceScope`).
3. Deferred `historicalSchedules` `CROSS JOIN LATERAL` from filtered scan chunks to the final returned page rows only (skipping `revision <= 1`).
4. Replaced redundant unfiltered `contentItem.count({ where })` by summing `groupBy(status)`.
5. Narrowed `coarseWhere.status` for `readiness=PUBLISH_READY` (`status="APPROVED"`) and short-circuited contradictory `status`/`approval`/`readiness` combinations.

### Out-of-scope recommendations & limitations

- Recommended schema indexes (not applied here): `ContentItem(organizationId, updatedAt DESC, id DESC)`, `PublicationIntent(organizationId, contentId, contentRevision)`, `PublicationSchedule(organizationId, dueAt)`, and partial/composite `RenderJob(organizationId, contentId, contentRevision)` `WHERE status = 'SUCCEEDED' AND "approvedAt" IS NOT NULL`.
- All benchmark numbers come from local synthetic loopback fixtures (`64MB` `shared_buffers`), not production hardware or remote network RTT. Prisma Rust pool queue wait is not instrumented separately from wall time. Unfiltered pagination remains structurally checked only (`CONTENT-01Q`/`R`).
- Windows local Playwright note: full `tests/ui/content-calendar.spec.ts` run passed `16/17` (`test 12 CONTENT-01K` hit a pre-existing `page.route` `route.abort` timing quirk where `GET /api/workspaces/:org/content/:id` returned `200`; focused rerun with `DEBUG=pw:api` passed `1/1` in `2.8s`). `/content/:id` GET does not invoke `content-calendar.ts`; full Linux CI verifies all 17 browser flows.
