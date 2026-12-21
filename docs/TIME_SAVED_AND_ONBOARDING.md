# Time Saved Engine, 8-Stage Onboarding & Command Center (`VALUE-01A`–`VALUE-01E`)

This feature suite implements Master Specification requirements **10 (Onboarding)**, **49 (Time Saved Engine)**, **74 (Time Zone Handling)**, **78 (Dashboard UX)**, **85 (Onboarding Progress)**, **122 (Alerts)**, **142 (First-Time User Experience)**, and **143 (First Value Moment)** without requiring external analytics connectors or fabricating live metrics.

## Implemented API Endpoints

All routes are mounted under `/api/workspaces/:organizationId` (`apps/api/src/value.ts`, `TenantGuard` tenant isolation):

| Endpoint                 | Roles                                                                      | Purpose                                                                                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /time-saved`        | `OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST` (`CLIENT` rejected `403`) | Returns Current-period, equal-length Previous-period, and Historical all-time estimates, breakdown by automation, bounded paginated `byContent` and `byCampaign` tables, and versioned benchmark assumptions (`2026-12-18.v1`). |
| `GET /time-saved/export` | `OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST` (`CLIENT` rejected `403`) | Streams downloadable UTF-8 CSV (with BOM `\uFEFF`, CRLF, formula-injection neutralization, metadata & pagination completeness rows) or JSON (`private, no-store`, `nosniff`), recording an audit event `time_saved.exported`.   |
| `GET /command-center`    | All active tenant members (strict role-based payload filtering)            | Computes 8-stage Onboarding Progress, workspace-timezone local "Today's plan", Content ready counts/items, role-scoped Important alerts, and staff-only Time Saved snapshot.                                                    |

## Time Saved Benchmark Assumptions (`2026-12-18.v1`)

Estimated manual work uses fixed reference assumptions per completed automation event minus measured server execution duration (`completedAt - startedAt`, capped at 24h per record):

| Automation Event    | Source Record                                   | Estimated Manual Minutes                                        |
| ------------------- | ----------------------------------------------- | --------------------------------------------------------------- |
| `ai_strategy`       | `AIJob` (`task="strategy"`, `SUCCEEDED`)        | 120m                                                            |
| `ai_content`        | `AIJob` (`task="content"`, `SUCCEEDED`)         | 90m                                                             |
| `ai_scene`          | `AIJob` (`task="scene"`, `SUCCEEDED`)           | 20m                                                             |
| `media_image`       | `MediaGeneration` (`kind="image"`, `SUCCEEDED`) | 45m                                                             |
| `media_voice`       | `MediaGeneration` (`kind="voice"`, `SUCCEEDED`) | 30m                                                             |
| `media_video`       | `MediaGeneration` (`kind="video"`, `SUCCEEDED`) | 90m                                                             |
| `video_render`      | `RenderJob` (`SUCCEEDED`)                       | 35m base + 8m/scene (capped 1–50) + 5m bonus per `reusedScenes` |
| `scheduled_publish` | `PublicationSchedule` (`CONFIRMED`)             | 15m                                                             |

### Honesty & Non-Fabrication Rules

- Missing `startedAt` or `completedAt` timestamps never fabricate machine runtime or credit net saved minutes; unmeasured records are excluded from `netTimeSavedMinutes`, reported under `unmeasuredEstimatedManualMinutes` / `missingTimingItems`, and disclosed with `incompleteTiming: true` and `timingCoveragePercent`. For `PublicationSchedule`, only `claimedAt` counts as an execution start (never `dueAt`).
- Net savings (`signedMeasuredNetMinutes` and floored `netTimeSavedMinutes = max(0, signedMeasuredNetMinutes)`) aggregate across comparable measured records before any zero floor (`positiveOnlySavedMinutes` is exposed separately).
- Equal-length prior-period comparisons return `deltaPercent: null` (`direction: "NO_BASELINE"`) when prior savings are `0` (never `Infinity` or `NaN`), and flag `incompleteCoverage` when source limits are reached.
- Source queries filter `[previousStartAt, endAt)` directly in PostgreSQL so late completions and custom historical windows are not clipped by recent rows, while all-time `historical` totals use complete PostgreSQL SQL aggregation, metadata queries bound referenced content/campaign IDs, and all nested relations verify matching `organizationId`.
- Raw prompts, provider request IDs, worker run tokens, password hashes, OAuth ciphertexts, and private S3 object keys are never returned or exported.

## 8-Stage Onboarding Journey (`packages/core/onboarding.ts`)

1. **Business setup** — `BrandBrain.profile` name, industry/businessType, products.
2. **Brand identity** — `CreativeDNA` voice and visual style.
3. **Social connections** — active non-revoked `SocialConnection`.
4. **Audience** — `BrandBrain.profile` target audience and customer problems.
5. **Goals** — `BrandBrain.profile` USP, marketing goals, and platform list.
6. **First strategy** — completed `AIJob` (`task="strategy"`), distinguishing approved review vs generated run.
7. **First content** — non-archived `ContentItem` created/approved.
8. **First publication** — confirmed `PublicationAttempt` (`CONFIRMED`) only; prepared intents (`PREPARED`) or queued schedules report `IN_PROGRESS` rather than claiming external delivery.

## Workspace Timezone & Role-Scoped Alerts

- "Today's plan" computes exact `[todayStartUtc, todayEndUtc)` calendar-day bounds in `Organization.timezone` (e.g. `Asia/Kolkata`), counting all non-canceled, non-rejected, current-revision, tenant-owned qualifying schedules (`scheduledTodayCount`) with the exact same predicate and deterministic `(dueAt ASC, id ASC)` tie ordering used for the 6-item preview.
- Alerts strictly follow least privilege:
  - `OWNER` / `ADMIN` / `ANALYST` receive low credit balance alerts (when credit mode is active).
  - `OWNER` / `ADMIN` receive expiring/pending-refresh `SocialConnection` alerts.
  - Staff roles (`OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST`) receive recent failed job (`AIJob` / `MediaGeneration` / `RenderJob`), `NEEDS_REVIEW` schedule, and critical `UNKNOWN` attempt alerts.
  - `CLIENT` receives no internal operational alerts or Time Saved telemetry.

## Open Limitations & External Gates

- Manual-effort benchmarks are transparent product reference assumptions, not time-motion empirical team studies.
- External social reach, impressions, follower growth, and downstream CRM revenue attribution remain unavailable until authorized external platform/CRM connectors are verified.

## Report access and downloads

Changing export scope, changing report filters, refreshing or leaving the page cancels the pending Time saved download. A 401, 403 or 404 clears the report, filters and export notice. Retry report fetches a fresh report without issuing an export. A temporary export error leaves the report available.

Workspace activity fetches up to 100 recent rows on entry. Export reads the same authorized endpoint again and downloads only the new response. Temporary failures preserve the visible rows and offer a read-only retry. Access denial clears the list and cached history. Parallel brand and history reads give access denials precedence over temporary errors.
