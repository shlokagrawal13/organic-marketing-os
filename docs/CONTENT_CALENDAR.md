# Workspace Content Calendar & Approval-Readiness Summary (`CONTENT-01A`)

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
