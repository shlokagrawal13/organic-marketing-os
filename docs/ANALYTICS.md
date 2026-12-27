# Analytics status

The dashboard reports internal workspace activity and logged AI usage. Daily trends compare UTC periods. Exports include JSON and CSV. AI estimates and actual media charges remain separate.

Reach, followers, engagement, watch time, conversions and revenue are unavailable because no external source is connected. There are no invented growth charts, time-saved estimates or attribution claims.

Pending: asynchronous official-platform ingestion, raw/source/timestamp metadata, metric normalization, cumulative-vs-incremental semantics, provenance, insights, experiments, attribution and external reports.

## ANALYTICS-01A Workspace Internal Analytics & Drill-Down API

Bounded backend increment adding read-only, tenant- and role-guarded operational analytics over existing workspace database records under `/api/workspaces/:organizationId/analytics`:

- `GET /api/workspaces/:organizationId/analytics/overview`
  - Roles: `OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST` (`CLIENT` denied with `403`, cross-tenant callers denied with `404`).
  - Optional ISO-8601 timezone-offset `startDate` / `endDate` filters (inverted windows or malformed dates return `400 Bad Request`).
  - Aggregates content workflow status counts and approval rate, campaign totals, active/archived asset totals and bytes, AI/render/media job status rollups, active social connection count, and publication intent/schedule/attempt state counts.
  - Explicitly sets `externalAnalyticsAvailable: false` with `externalMetricsNotice` confirming no external social engagement, followers, revenue, or attribution metrics are claimed.
- `GET /api/workspaces/:organizationId/analytics/campaigns`
  - Cursor-paginated (`cursor` UUID, `take` `1..100` defaulting to `25`) campaign rollout summary with linked content status breakdown, approval rate, publication intent count, and confirmed attempt count.
  - Cursor IDs must belong to the requested workspace; missing or cross-tenant cursors yield an empty page without exposing other workspace records.
- `GET /api/workspaces/:organizationId/analytics/ai-usage`
  - Restricted to `OWNER`, `ADMIN`, and `ANALYST` (`CREATOR` / `EDITOR` / `CLIENT` denied with `403`).
  - Aggregates `AIUsage` totals (events, succeeded/failed/fallback/unknown outcome counts, input/output tokens, estimated cost USD, average latency), deterministic `(provider, model, qualityTier)` breakdown, `AIJob` task breakdown, and `MediaGeneration` credit/cost totals without exposing prompts, provider request IDs, or routing internals.
  - AI usage is grouped and summed in PostgreSQL before the rows reach the API process; individual usage events are not loaded into memory for this overview.
- `GET /api/workspaces/:organizationId/analytics/drilldown`
  - Bounded cursor-paginated read-only summary views across `domain` ∈ `content | renders | ai | media | publications` with domain-checked `status` filters and tenant-verified `campaignId` filtering for `content` / `publications` (`404` for cross-tenant/missing campaign IDs, `400` for unsupported status/campaign combinations).
  - Drill-down cursors are checked against the requested workspace and domain before pagination; foreign or missing cursors yield an empty page.
  - Never returns private prompts, hooks, bodies, scenes, snapshots, storage keys, run tokens, request hashes, or OAuth/upload ciphertexts.

### Integration Handoff Note

Shared continuity files (`PROJECT_CHECKPOINT.json`, `docs/TASK_BOARD.md`, `PROJECT_STATUS.md`, `REQUIREMENTS_MATRIX.md`) are left untouched on `analytics-01a` for Codex integration reconciliation.

## ANALYTICS-01B Workspace Performance & Drill-Down UI

Bounded frontend increment wiring the workspace **Performance & usage** view (`apps/web/app/analytics-panel.tsx`, `apps/web/app/analytics-helpers.ts`, `apps/web/app/content-workspace.tsx`, and `apps/web/app/globals.css`) to the tenant- and role-guarded `ANALYTICS-01A` endpoints:

- Replaces client-side latest-100 summaries with workspace-wide database aggregates from `GET /api/workspaces/:organizationId/analytics/overview`, cursor-paginated `campaigns` (`Load more campaigns`), `ai-usage` (gated by role), and cursor-paginated `drilldown` across `content`, `renders`, `ai`, `media`, and `publications`.
- Adds quick presets (`All time`, `Last 7 days`, `Last 30 days`) and accessible date-window inputs (`aria-invalid` / `aria-describedby` validation against inverted or malformed calendar dates).
- Supports keyboard-accessible campaign-to-drilldown filtering (moving focus to `Record drill-down` with live status announcements) while clearing `campaignId` automatically on non-campaign domains (`renders`, `ai`, `media`).
- Avoids client-triggered `403` requests for `CREATOR`/`EDITOR` on `/ai-usage` and `CLIENT` across internal `/analytics/*` endpoints, displaying explicit role notices while retaining `"Channel data is unavailable"` until external connectors are built.
- Preserves JSON report export (`workspace-report.json`) with `generatedAt`, window bounds, and explicit pagination limits.
- Shared continuity files remain untouched on `analytics-01b` for Codex integration reconciliation; QA evidence is recorded in `docs/qa/analytics01b-evidence.json`.

## ANALYTICS-01C Daily Trends API

Bounded backend increment adding tenant- and role-guarded daily internal trend aggregation under `GET /api/workspaces/:organizationId/analytics/trends`:

- **Roles & isolation**: Accessible to `OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, and `ANALYST` (`CLIENT` denied with `403`, non-members denied with `404`). Optional `campaignId` filters are verified against the workspace (`404` for foreign/missing campaigns).
- **Exact UTC day bucketing & event definitions**:
  - `contentCreated`: Workspace `ContentItem` count grouped into UTC calendar days by `createdAt`.
  - `rendersSucceeded`: `RenderJob` count with `status = 'SUCCEEDED'` and non-null `completedAt` grouped into UTC calendar days by `completedAt`.
  - `confirmedPublications`: `PublicationAttempt` count with `status = 'CONFIRMED'` and non-null `completedAt` grouped into UTC calendar days by `completedAt`. Never inferred from `PublicationSchedule` or undated attempts.
- **No join inflation & SQL precision**: Each entity is aggregated in its own PostgreSQL query with session-timezone-independent UTC bounds and correlated `EXISTS` predicates for optional campaign filtering.
- **Bounded windows & equal-length comparison**: Defaults missing windows to 30 UTC days (`MAX_ANALYTICS_TREND_DAYS = 93` days enforced with `400 Bad Request` on larger spans), marks in-progress UTC days / partial boundaries explicitly (`isPartial`, `partialReason`), returns `ZERO_BASELINE` (`percentChange: null`) instead of fabricated percentages, and discloses excluded legacy undated completions in `dataQuality`.

## ANALYTICS-01D Accessible Trend Charts, Comparison & Breakdown UI

Bounded frontend increment rendering **Daily production trends** in **Performance & usage** (`apps/web/app/analytics-panel.tsx`, `apps/web/app/analytics-helpers.ts`, `apps/web/app/analytics-panel.module.css`):

- **Accessible chart & daily UTC table**: Pairs a keyboard-scrollable grouped bar chart (`role="region"`, `tabIndex={0}`, high-contrast light/dark and `@media (forced-colors: active)` non-color pattern strokes, series filter tabs, screen-reader day summaries) with a sticky-bounded `Daily production trends breakdown` table and expandable metric definitions (`ContentItem.createdAt`, `RenderJob.completedAt`, `PublicationAttempt.completedAt`) plus provenance.
- **Equal-length period comparison**: Displays explicitly labeled current and prior UTC date ranges, raw deltas, and percentage changes while rendering `"No prior baseline (prev 0)"` whenever previous-period totals are zero.
- **Filter support & distinct state semantics**: Respects active date presets/ranges (up to 93 UTC days) and trend campaign scoping (`Campaign scope`) while distinguishing zero recorded internal activity (`0` events across selected UTC days) from unavailable data (`>93` UTC day windows or external channels) and incomplete periods (`In-progress UTC day`, `Partial range boundary`, excluded undated legacy completions, and cursor pagination disclosures).
- **Safe JSON export & stale clearing**: Cancels and clears stale trend snapshots across workspace switches, role/access revocations, date window edits, and campaign changes; updates `workspace-report.json` with `trends` and explicit pagination completeness limits (`campaignsTotalCount`, `campaignsTruncated`, `drilldownTotalCount`, `drilldownTruncated`, `paginationNotice`).

## ANALYTICS-01E Restricted Daily AI Usage & Estimate Coverage

Bounded backend + frontend increment adding restricted daily AI usage and media cost reporting under `GET /api/workspaces/:organizationId/analytics/ai-usage-trends` alongside enriched semantics on `GET /api/workspaces/:organizationId/analytics/ai-usage`:

- **Strict role restriction**: Accessible exclusively to `OWNER`, `ADMIN`, and `ANALYST` (`EDITOR`, `CREATOR`, and `CLIENT` denied with `403`, cross-tenant callers with `404`). Frontend skips restricted requests for unauthorized roles so no client `403` noise is generated.
- **Explicit cost & token coverage semantics**:
  - `costStatus` classifies each bucket and period total as `NONE`, `COMPLETE`, `PARTIAL`, or `UNKNOWN`.
  - Unpriced periods (`events > 0`, `pricedEvents === 0`) return `estimatedCostUsd: null` (`"Unknown cost"` in UI) rather than `$0.00`.
  - Partial totals are labeled with exact `pricedEvents / events` (`estimateCoveragePercent`), and missing token telemetry is tracked via `tokensUnreportedEvents` rather than fabricated.
  - `AIUsage.estimatedCostUsd` (model-rate estimates) and `MediaGeneration.actualCostUsd` (billed settlements) are queried in separate PostgreSQL UTC-day aggregations (`createdAt`) and never combined (`costSemantics.estimatesAndActualsCombined: false`).
- **Provenance, definitions, redaction & limits**: Exposes UTC day bounds, `AIUsage`/`MediaGeneration` event timestamp provenance, metric definitions, partial-day flags, and limitations while redacting raw prompts, outputs, credentials, routing metadata, and `providerRequestId`. Enforces `MAX_ANALYTICS_TREND_DAYS = 93` on daily queries (`400 Bad Request` above 93 UTC days; `ai-usage` rollup continues supporting wider windows).

## ANALYTICS-01F Safe UTF-8 CSV Export & Accessibility Verification

Bounded frontend + core increment adding **Export CSV** (`workspace-analytics-report.csv`) alongside JSON **Export report** (`workspace-report.json`) in **Performance & usage**:

- **UTF-8 BOM & RFC-4180 CSV structure**: Prefixes `\uFEFF` for clean Excel Unicode handling while exporting normalized sections (`metadata`, `overview`, `trends`, restricted `ai_usage` / `ai_usage_trends`, `campaigns`, `drilldown`) including explicit date range, workspace scope, `generatedAt`, external channel unavailability notice, and pagination completeness (`campaignsLoaded`/`totalCount`/`truncated`, `drilldownLoaded`/`totalCount`/`truncated`).
- **Spreadsheet formula-injection hardening (CWE-1236)**: Strips unsafe C0/C1 control characters (`[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]`), neutralizes string triggers beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` (directly or after leading whitespace/NBSP/BOM/zero-width characters) by prepending `'`, escapes double quotes (`""`), and preserves commas, quotes, multiline LF values, and Unicode inside quoted RFC-4180 fields.
- **Role permissions, redaction & stale revocation**: Enforces identical `canExportAnalyticsReport` role, error, loading, window, campaign-scope, and domain guards across CSV and JSON downloads; blocks `CLIENT` and revokes stale downloads immediately across filter edits, workspace switches, request races/failures, and live role downgrades (`CREATOR`/`EDITOR` exports omit AI sections); validates payloads with `findForbiddenAnalyticsFields`.
- **Responsive & accessibility verification**: Scoped CSS module (`apps/web/app/analytics-panel.module.css`) maintains `scrollWidth <= 320` on `320px` mobile viewports, `scrollWidth <= 640` at `200%` zoom, WCAG contrast compliance in Light/Dark themes, `@media (forced-colors: active)` non-color pattern strokes, and keyboard navigation (`focus-visible` outlines on chart viewport, controls, and definition disclosures).
- Shared continuity files (`PROJECT_CHECKPOINT.json`, `docs/TASK_BOARD.md`, `PROJECT_STATUS.md`, `REQUIREMENTS_MATRIX.md`, `CHECKPOINT_MANIFEST.json`) remain untouched on `analytics-01c-f` for Codex integration reconciliation; sanitized QA evidence is recorded in `docs/qa/analytics01cf-evidence.json`.

## ANALYTICS-01G token coverage

The summary and daily reports count a request once if either token field is present. A reported zero counts as present. Separate input-only and output-only requests in the same group both count. Taking the larger of the two field counts undercounted this case. Tests compare both reports across two days and check a narrower date range.

## Exact campaign lookup from Workspace Search

`GET /workspaces/:organizationId/analytics/campaigns` accepts an optional validated UUID `campaignId` query parameter while keeping existing `startDate`, `endDate`, `cursor`, `take`, and `ANALYTICS_ROLES` (`OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST`, denying `CLIENT` with `403`) enforcement. `totalCount` and `items` share the same `{ organizationId, ...(campaignId ? { id: campaignId } : {}), ...(createdAt ? { createdAt } : {}) }` filter. `AnalyticsService.getCampaigns` independently checks workspace ownership across campaigns, linked content items, publication intents, and confirmed publication attempts before counting or serializing rows. An attempt must match its intent's content ID and revision. The search detail checks that the response covers all dates and that the approval rate matches approved items divided by non-archived items. Missing campaign IDs and foreign-organization campaign IDs return the same empty authorized shape (`200`, `totalCount: 0`, `items: []`) without leaking existence, raw payloads, billing data, or provider metrics. External reach, impressions, clicks, and revenue remain unavailable unless verified platform sources exist.

## ANALYTICS-01H through ANALYTICS-01K Publication Platform Cohort Comparison

Bounded read-only increment adding internal publication cohort comparison by stored platform, filtered drill-down with scoped keyset cursors, accessible comparison UI, and formula-hardened CSV export:

- **Cohort endpoint (`GET /workspaces/:organizationId/analytics/publication-platforms`)**:
  - Roles: `OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST` (`CLIENT` denied with `403`, non-members denied with `404`, anonymous requests denied with `401`). Read-only (`POST`/`PATCH`/`DELETE` return `404`).
  - Optional strict query parameters: ISO-8601 timezone-offset `startDate` / `endDate` (defaulting to last 30 UTC days; max `93` UTC days enforced with `400 Bad Request`), workspace-verified `campaignId` UUID (`404` when missing or foreign), and `comparePrevious` (`"true" | "false"`, default `"true"`).
  - **Cohort unit**: One unit equals one `PublicationIntent` whose `createdAt` falls within the exact UTC millisecond bounds `[startAt, endAt]`, grouped by its exact stored `platform` string and compared against the immediately preceding equal-length UTC window.
  - **Attempt vs intent separation**: Reports current linked `PublicationAttempt` state (`noAttempt`, `RESERVED`, `SUBMITTING`, `UNKNOWN`, `CONFIRMED`, `REJECTED`, `BLOCKED`) separately from `PublicationIntent` status (`PREPARED`, `INVALIDATED`, `CANCELED`). Preparation alone is never counted as publishing; `externalAnalyticsAvailable` remains `false`; outcomes can change after the cohort window ends.
  - **Independent ownership & reconciliation**: Bounded parameterized PostgreSQL `FULL OUTER JOIN` aggregation (`curr_grouped` ∪ `prev_grouped` computed completely before `ORDER BY currTotal DESC, prevTotal DESC, platform COLLATE "C" ASC LIMIT 101`, avoiding fake zero substitution for platforms ranked past 101 in one period) verifies workspace ownership across `PublicationIntent`, `ContentItem`, optional `Campaign`, and `PublicationAttempt` (`organizationId`, `contentId`, and `contentRevision` must match the intent). `draftSchema.platform` limits new UI/API content drafts to 8 platform values, while `PublicationIntent.platform` and `ContentItem.platform` remain unconstrained `TEXT` columns in PostgreSQL so >100 distinct stored values are possible via legacy/direct imports. Legitimate older intent revisions (`ContentItem.revision > PublicationIntent.contentRevision`) are preserved. `dataQuality` separates `workspaceDiagnostics` (`rawIntentCount`, missing/foreign content & campaign exclusions, and `otherCampaignOrUnassignedIntentCount`, never attributed to a campaign) from `selectionDiagnostics` (`eligibleIntentCount`, `inconsistentAttemptLinksExcluded`, `returnedIntentCount`, `omittedIntentCount`, and `totalPlatformCount`). Reconciliation flags verify bucket sums, aggregate totals with omitted counts when truncated, and exact workspace partitioning.
- **Filtered drill-down (`GET /workspaces/:organizationId/analytics/drilldown?domain=publications`)**:
  - Legacy drill-down calls remain compatible. Adds optional `platform` (non-blank exact match, max 120 chars) and `outcome` (`NO_ATTEMPT | RESERVED | SUBMITTING | UNKNOWN | CONFIRMED | REJECTED | BLOCKED`), both rejected with `400` on non-`publications` domains.
  - Uses the exact same ownership/revision SQL predicates as `publication-platforms` (also scoping `PublicationSchedule` to `organizationId`) and sanitizes `attemptOutcomeCode` to safe uppercase code tokens (`/^[A-Z][A-Z0-9_]{0,63}$/`).
  - Uses PostgreSQL CTE keyset pagination on `(createdAt, id)` scoped to every active filter; missing, foreign, or mismatched-filter cursors return `200` with `items: []` and `nextCursor: null`.
- **Dashboard & safe CSV export (`apps/web/app/analytics-panel.tsx`, `analytics-helpers.ts`, `analytics-panel.module.css`)**:
  - Renders **Publication activity by platform** with horizontal accessible comparison bars (solid current vs striped previous + `forced-colors: active` patterns), numeric table equivalent including `PREVIOUS_ONLY` (`Prior only`) platforms, zero/unavailable/partial/exclusion disclosures, keyboard drill-down (`Inspect current` / `Inspect prior`), `Back to platform comparison` focus return, `Platform filter` / `Attempt outcome filter`, and strict stale-response / access-revocation clearing.
  - Adds **Export platform CSV** (`publication-platform-cohort.csv`) and includes `publication_platforms` rows inside `workspace-analytics-report.csv` and `workspace-report.json`. Reuses UTF-8 BOM (`\uFEFF`), RFC-4180 CRLF quoting, C0/C1 control-char stripping, CWE-1236 formula-injection hardening, and `findForbiddenAnalyticsFields`. Workspace JSON/CSV exports are automatically paused while inspecting a prior-period cohort so mixed periods cannot be downloaded together.
- **Limitations & handoff**: Live external reach, impressions, clicks, engagement, revenue, and attribution remain unavailable without connected platform analytics sources. Shared continuity files (`PROJECT_CHECKPOINT.json`, `docs/TASK_BOARD.md`, `PROJECT_STATUS.md`, `REQUIREMENTS_MATRIX.md`, `CHECKPOINT_MANIFEST.json`) are intentionally left untouched on `analytics-01h-k` for Codex integration reconciliation; scoped QA evidence is tracked in `docs/qa/analytics01hk-evidence.json`.

## Publication Platform Controls & Export Scope (`analytics-platform-controls`)

Stacked follow-up increment off `analytics-01h-k` adding client-side controls and stricter session/comparison semantics inside **Publication activity by platform**:

- **Independent `Compare with previous period` toggle** (default ON): Sends `comparePrevious=false` only to `publication-platforms` without changing `overview` or `trends`. When disabled, hides previous bars, legend swatches, prior inspection buttons, presence tags, and deltas; clears any open prior-period cohort drill-down with predictable focus return; falls back prior-volume sorting to current volume; blocks mismatched exports; and emits `COMPARISON_DISABLED` / `COMPARISON_UNAVAILABLE` / `"unavailable"` in CSV and JSON reports rather than implying zero or `CURRENT_ONLY`.
- **Local Unicode search & deterministic sorting**: `Find platform` (NFKC case-insensitive trimmed substring) and `Sort platforms` (current volume high/low, name A–Z/Z–A, plus prior volume high/low only when `comparisonAvailable` is `true`) drive both the chart and the numeric table identically with zero extra network calls. Displays visible vs returned vs total platform counts distinct from full cohort totals, explains top-100 truncation, provides `Reset platform view`, preserves filters and focus on drill-down return, and resets workspace-specific state on workspace switches.
- **Explicit CSV export scope**: `Platform CSV scope` toggles standalone `publication-platform-cohort.csv` between `All returned rows` (`ALL_RETURNED`, default) and `Visible filtered rows` (`VISIBLE_FILTERED`), recording `export_scope`, `exported_platforms`, `returned_platforms`, `total_platforms`, `omitted_platforms`, `search_filter`, `sort_order`, and `totals_scope=FULL_COHORT` inside metadata while keeping `workspace-report.json` and `workspace-analytics-report.csv` full-cohort.
- **401 session clearing & DST calendar note**: All analytics fetch/pagination handlers now immediately abort in-flight work, clear protected snapshots, and show a session-expired notice on `401`. Browser `YYYY-MM-DD` filters continue converting local calendar day bounds (`00:00:00.000`–`23:59:59.999` local time) to ISO UTC instants via `toIsoWindowBoundary`, including spring-forward/fall-back DST dates; exact UTC day bucketing remains server-side (`UTC_DAY`). In non-UTC timezones (for example `UTC+05:30`), selecting 93 local calendar days spans 94 UTC calendar days, so both client gating (`checkAnalyticsTrendsWindowSupport`) and the API enforce the exact 93-UTC-day bound. Scoped QA evidence is tracked in `docs/qa/analytics-platform-controls-evidence.json`.

## Parallel reads and access loss

A failed overview request cannot mask a later workspace denial from a parallel campaigns read. Revoking only AI usage still permits the other authorized reports.

## Content outcomes by platform and format (`analytics-content-outcomes`)

Read-only Performance report grouping saved `ContentItem` records by normalized platform and content format with optional campaign scoping and existing applied date range:

- **Endpoints (under `/api/workspaces/:organizationId/analytics`, `OWNER`/`ADMIN`/`EDITOR`/`CREATOR`/`ANALYST`, denying `CLIENT` with `403`, cross-tenant with `404`, and anonymous with `401`)**:
  - `GET /content-outcomes`: Complete PostgreSQL `FULL OUTER JOIN` aggregation across current and immediately preceding equal UTC periods (when bounded) before applying `LIMIT 1..100`. Leaves `All time` and one-sided bounds exact without converting them to 30 days. Counts each `ContentItem` once regardless of versions, renders, or publication attempts. Status counts (`DRAFT`, `REVIEW`, `APPROVED`, `ARCHIVED`) and approval share (`APPROVED / (total - ARCHIVED)`, returning `null` when the denominator is zero) reflect **current** workflow status of items created in each UTC period — not historical status as of that date, approval events, or audience engagement. Missing/blank platform or format values group under `Unknown (unspecified)` without colliding with literal stored `"UNKNOWN"`. Zero-baseline comparisons return `percentChange: null` (`ZERO_BASELINE`).
  - `GET /content-outcomes/items`: Signed HMAC-SHA256 cursor-paginated item list (`15 min` TTL, bound to `organizationId` and canonical filter hash, rejecting tampered, mismatched, and expired cursors with `400`). Uses keyset `(createdAt DESC, id DESC)` ordering and correlated scalar subqueries for safe outcome counts and separate render counts (`0` N+1 queries).
  - `GET /content-outcomes/items/:contentId`: Read-only item publication outcomes detail separating `CONFIRMED`, `FAILED` (`REJECTED`/`BLOCKED`), `UNCERTAIN` (`RESERVED`/`SUBMITTING`/`UNKNOWN`), and `ABSENT` evidence across **current** vs **earlier** revisions. Excludes cross-tenant or revision-mismatched attempts and schedules (counted in `dataQuality`), flags anomalous future revisions (`contentRevision > item.revision`), sanitizes `attemptOutcomeCode` to uppercase code tokens only, and keeps `RenderJob` records strictly separate from publication evidence. Missing and foreign items return indistinguishable `404` responses.
  - `GET /content-outcomes/export?format=csv|json`: Freshly authorized single `RepeatableRead` read-only snapshot exporting all matching groups up to `500` groups (explicitly refusing `>500` with `400`, never silently truncating). Sets `Content-Disposition: attachment`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `X-Analytics-Content-Complete: COMPLETE_ALL_GROUPS`, and `X-Analytics-Content-Scope` SHA-256 hash. CSV uses UTF-8 BOM (`\uFEFF`), CRLF RFC-4180 quoting, and CWE-1236 formula neutralization (including leading whitespace/NBSP/BOM/zero-width chars). Both formats exclude private content, audit details, unnecessary internal UUIDs, and provider metadata.
- **UI (`apps/web/app/analytics-content-outcomes.tsx`, `analytics-content-drilldown.tsx`, `analytics-content-helpers.ts`, `analytics-content.module.css`)**: Mounted in Performance with no new global navigation. Pairs an accessible stacked status bar chart with a full table equivalent, preserves group/period/campaign and restores focus on return, cancels obsolete reads/downloads on scope/filter/dirty/denial/unmount, prevents stale rows on first new frame, distinguishes item `404` from workspace denial, keeps retry buttons outside `role="alert"`, blocks exports while date filters are dirty, and validates media types, headers, shape, and forbidden fields before creating any download Blob.
- **Limitations & benchmark**: Measured on a disposable 600-item / 60-group / 30-render / 20-intent PGlite fixture (`getOutcomes`: `8` queries / `241.5 ms`; `listGroupItems`: `6` queries / `182.8 ms`; `getItemOutcomes`: `7` queries / `49.8 ms`; `exportOutcomes` CSV: `8` queries / `126.0 ms` / `21039` B; JSON: `8` queries / `118.3 ms` / `65344` B). Each interactive read uses its own `REPEATABLE READ` snapshot, so separate page loads or summary refreshes can reflect later workflow changes. External reach, impressions, clicks, engagement, conversions, and revenue remain unavailable. Scoped QA evidence is in `docs/qa/analytics-content-outcomes.json`.

Content outcomes downloads require Web Crypto, exact media types and matching filter and SHA-256 response headers. The browser checks the original UTF-8 bytes including the CSV BOM before saving. The checksum detects incomplete transfers. Authorization remains with the tenant guard.

### Content outcomes explorer

Search, presence and sorting operate locally on up to 100 loaded groups. The table and chart use the same visible groups. Totals retain the applied report scope. CSV and JSON downloads cover a fresh report of up to 500 groups and validate structure and totals before saving. CSV lacks a full prior status breakdown and neither format includes campaign UUIDs. Matching labels alone cannot prove campaign identity.

## Review queue

In Performance, filter by creation date and campaign to see items currently in review. Planned dates are grouped into overdue, today (UTC), later and unscheduled. These counts can change as reviewers work. Restart from page one after a UTC date change. A cursor is specific to the workspace, filters, bucket and page size.

### Review waiting time

The queue uses the latest recorded review request for the current workspace, item and revision through the observation time. A request just before midnight UTC counts as one calendar day old just after midnight. Missing evidence stays unknown. Counts reflect the selected planning group before the age filter. Oldest first puts unknown times last. Refresh keeps applied filters and starts a new first page. Each page has its own read snapshot.
