# Platform Administration (`ADMIN-01A`)

This document describes the bounded **`ADMIN-01A`** read-only platform overview slice added alongside [`docs/PRODUCT_OPERATIONS_GUIDE.md`](PRODUCT_OPERATIONS_GUIDE.md) and [`docs/BILLING.md`](BILLING.md).

## Authority Model

Platform overview endpoints reuse `PlatformGuard` from `apps/api/src/credits.ts` behind global `AuthGuard`:

- An authenticated session (`mos_session` cookie) is required (`401 Unauthorized` otherwise).
- `req.userId` must appear in `PLATFORM_ADMIN_USER_IDS`.
- The user record in PostgreSQL must have a non-null `verifiedAt` timestamp.
- Tenant `OWNER`, tenant `ADMIN`, other workspace roles, zero-membership accounts, and unverified allowlisted accounts receive `403 Forbidden`. Tenant authority never grants platform authority.

## Read-Only Overview Endpoints

All `ADMIN-01A` endpoints live under `/api/platform/overview` and accept HTTP `GET` only (`POST`, `PATCH`, and `DELETE` are unrouted and perform no state changes).

1. `GET /api/platform/overview/summary`
   - Aggregate platform counts across organizations, erased workspaces, organizations under active legal hold (`data.legal_hold.enabled` newer than `data.legal_hold.released`), users, verified/unverified accounts, active memberships, billing subscriptions, credit balances, and AI/render/media job totals.
2. `GET /api/platform/overview/organizations`
   - Cursor-paginated (`cursor` UUID, `take` `1..100`, default `25`) ordered deterministically by `(createdAt desc, id desc)`.
   - Supports `search` (case-insensitive organization name substring, max 120 chars) and `erased` (`true` or `false`). Unknown query parameters or invalid bounds return `400 Bad Request`.
   - Returns safe metadata, erasure and legal-hold flags, resource counts, credit balance summary, and plan/status subscription metadata without provider customer/subscription IDs.
3. `GET /api/platform/overview/organizations/:organizationId`
   - Validates UUID (`400 Bad Request`) and existence (`404 Not Found`).
   - Returns detailed read-only organization overview metadata, legal hold timestamp metadata, `pendingInvitationCount`, `memberListTruncated`, and bounded member summaries (up to 100 members).
4. `GET /api/platform/overview/users`
   - Cursor-paginated (`cursor` UUID, `take` `1..100`, default `25`) ordered deterministically by `(createdAt desc, id desc)`.
   - Supports `search` (name or email case-insensitive substring) and `verified` (`true` or `false`).
   - Exposes verification flags, `platformAdminConfigured` / `platformAdminEligible` state, `membershipCount`, and bounded workspace membership previews (up to 25 memberships per row).
5. `GET /api/platform/overview/users/:userId`
   - Validates UUID (`400 Bad Request`) and existence (`404 Not Found`).
   - Returns user overview metadata, bounded workspace memberships (up to 100), and `activeSessionCount`.

## Sensitive-Field Redaction & Tenant Privacy

`packages/core/platform-admin.ts` enforces strict allowlist DTO projections (`sanitizePlatformOrganizationSummary`, `sanitizePlatformOrganizationDetail`, `sanitizePlatformUserSummary`, `sanitizePlatformUserDetail`) backed by explicit Prisma `select` projections. The overview layer never reads or emits:

- `User.passwordHash`, `Session` rows/hashes, `AuthToken` rows/hashes
- `Invitation` email addresses or `tokenHash`
- `SocialConnection` external account IDs, labels, or OAuth token ciphertexts (`accessTokenCiphertext`, `refreshTokenCiphertext`)
- `BillingSubscription` / `BillingInvoice` provider identifiers (`provider`, `externalCustomerId`, `externalSubscriptionId`, `externalInvoiceId`, `hostedInvoiceUrl`, `invoicePdfUrl`, `lastEventId`)
- Workspace creative or private data (`BrandBrain`, `ResearchRecord`, `ContentItem` hooks/bodies/scenes, `AIJob` prompts, `RenderJob` snapshots/keys, or raw `AuditLog.detail` text)

## Current Limitations (`ADMIN-01A` Scope)

- Read-only overview only: organization/user mutations (role/suspension changes, plan/flag toggles, platform-wide review queues, and web UI admin console screens) belong to subsequent `ADMIN-01*` increments.
- Overview reads do not write entries to workspace `AuditLog`; platform read access relies on API request/HTTP logging.

## Platform Operations, Queues & Redacted Audit Overview (`ADMIN-01B`)

Bounded **`ADMIN-01B`** read-only platform operations slice registered in `PlatformAdminModule` under `/api/platform/operations` behind `AuthGuard` and `PlatformGuard`:

- `GET /api/platform/operations/health`
  - Reports PostgreSQL/Redis readiness, live worker heartbeats (`worker:heartbeat`, `render:heartbeat`, `media-generation:heartbeat`, 30-second freshness window), configured AI provider roles/models with `RedisProviderHealthStore` circuit health (explicitly setting `liveProvidersVerified: false` without exposing secrets or provider URLs), cross-tenant queue totals and stale/stuck job counts (`60`-second heartbeat cutoff across `AIJob`, `RenderJob`, and `MediaGeneration`), `PublicationSchedule`/`PublicationAttempt` counts, open `CreditReservation` backlog (`RESERVED`/`REVIEW`), `BillingSubscription`/`BillingEvent` counts, `AuditLog` counts, and PostgreSQL-grouped `AIUsage` spend totals & `(aiProvider, model, qualityTier)` breakdown within optional ISO-8601 timezone-offset `startDate`/`endDate` bounds.
- `GET /api/platform/operations/jobs`
  - Cursor-paginated (`cursor` UUID, `take` `1..100` defaulting to `25`) operational inspector across `domain` ∈ `ai | renders | media | publications | reservations` with domain-checked `status` filters, `onlyStuck=true` filtering for `ai`/`renders`/`media`, optional `organizationId` filtering (`404 Not Found` if missing), and empty-page isolation for missing or cross-filter cursors.
- `GET /api/platform/operations/audit`
  - Cursor-paginated cross-tenant `AuditLog` metadata inspector filterable by `organizationId` (`404` on unknown org), `actorId`, `action` prefix, and `startDate`/`endDate`.
- Sensitive-field redaction (`packages/core/platform-operations.ts` + `findForbiddenPlatformOpsFields`): omits prompts, hooks, bodies, inputs, outputs, render snapshots, storage object keys, run tokens, request hashes/keys, OAuth/upload ciphertexts, external Stripe IDs, webhook payloads, raw job error text, and raw `AuditLog.detail` text/JSON (`hasError` / `hasDetail` booleans only).
- Read-only endpoints reject `POST`/`PATCH`/`DELETE` (`404`) and write zero `AuditLog` entries; UI console panels and write operations remain future `ADMIN-01*` increments. QA evidence is recorded in `docs/qa/admin01b-evidence.json`.

### Integrated behavior in INTEGRATION-01F

A cursor must match the requested domain and all active filters, including dates, status and stale-only selection for jobs, and actor and action filters for audit records. A mismatched cursor returns an empty page with no next cursor. Counts still describe the filtered set. Out-of-range heartbeat timestamps return an unavailable reading. If any AI usage entry in a group lacks a price, its model and the overall spend return a null estimatedCostUsd and report unpricedEvents. A known zero stays zero. See docs/qa/integration01f-evidence.json.
