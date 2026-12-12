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
