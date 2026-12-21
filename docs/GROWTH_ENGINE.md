# Growth Engine & Experimentation (`GROWTH-01A` – `GROWTH-01F`)

## Architecture & Scope

The Growth Engine enables tenants to define structured creative/distribution hypotheses, track observation evidence with strict provenance labels, inspect guarded statistical comparisons, and manage governed recommendations without fabricating external performance data or automatically mutating active brand rules.

### Data Model (`prisma/schema.prisma`, migration `202612180001_growth_engine`)

1. **`GrowthExperiment`**: Tenant-scoped experiment definition (`organizationId`, optimistic `revision`, `title`, `type`, `status`, `hypothesis`, `objective`, `primaryMetric`, `metricKind`, `secondaryMetrics`, `platform`, optional `campaignId`, UTC `windowStart`/`windowEnd`, `minimumSamplePerVariant`, `confidenceLevel`, `minimumLiftAbsolute`, lifecycle timestamps `activatedAt`/`pausedAt`/`completedAt`/`archivedAt`/`canceledAt`).
   - Supported comparison types (`GrowthExperimentType`): `HOOK_AB`, `DURATION` (e.g., 30s vs 45s), `FORMAT` (e.g., Story vs Education), `THUMBNAIL`, `CTA`, and `VISUAL_STYLE`.
   - Lifecycle state machine (`GrowthExperimentStatus`): `DRAFT -> ACTIVE | CANCELED`, `ACTIVE -> PAUSED | COMPLETED | CANCELED`, `PAUSED -> ACTIVE | COMPLETED | ARCHIVED | CANCELED`, `COMPLETED -> ARCHIVED`. Terminal statuses (`COMPLETED`, `ARCHIVED`, `CANCELED`) are read-only for definition edits.
   - Pre-registration lock: while `ACTIVE` or `PAUSED`, `type`, `primaryMetric`, `metricKind`, `minimumSamplePerVariant`, `confidenceLevel`, `minimumLiftAbsolute`, `windowStart`, and variant keys/control designation cannot be changed.
2. **`GrowthVariant`**: Ordered variants per experiment (`key`, `label`, `isControl` — strictly one control variant per experiment, `summary`, bounded `configuration`, optional workspace `contentId`).
3. **`GrowthObservation`**: Time-bounded measurement evidence per variant (`variantId`, `metricKey`, `provenance`: `MANUAL` vs `VERIFIED_INTERNAL` — `EXTERNAL_SYNC` fails closed until external analytics ingestion exists, `verified`, integer `numerator`/`denominator` for ratios, `value`, `sampleSize`, UTC `windowStart`/`windowEnd`, `observedAt`, `sourceLabel`, `sourceRef`, `idempotencyKey`, `isPartial`).
   - Duplicate prevention enforces `(organizationId, experimentId, idempotencyKey)` uniqueness, cross-arm `sourceRef` exclusion (`409` if the same workspace record is reused on another variant in the same experiment), and `(organizationId, experimentId, variantId, metricKey)` overlapping-interval rejection (`windowStart < newEnd && windowEnd > newStart`, independent of mutable `sourceLabel`).
   - `VERIFIED_INTERNAL` validates same-tenant ownership and status against `ContentItem`, confirmed `PublicationAttempt` (`CONFIRMED` with non-null `completedAt`), or succeeded `RenderJob` (`SUCCEEDED` with non-null `completedAt`) for **source identity only** (`sourceIdentityVerified`); operator-entered counts stay `verified: false` (including historical rows) until independent metrics ingestion derives variant-attributed counts per window.
   - Input validation and comparison evaluation enforce that `windowEnd <= observedAt` and `windowEnd <= now`: observations claiming full-window coverage past `observedAt` or into a future experiment end are rejected on write and clamped/downgraded to `PARTIAL` on evaluation.
4. **`GrowthRecommendation`**: Evidence-linked proposed learnings kept strictly separate from `BrandBrain`, `BrandVersion`, `AIJob`, and publishing tables (`target`, `status`: `PROPOSED -> UNDER_REVIEW | ACCEPTED | REJECTED | OVERRIDDEN -> SUPERSEDED`, `proposedRule`, `evidenceSummary`, `linkedObservationIds`, `requiresBrandApproval`, `brandChangeApproved`, `overrideValue`, `decisionNote`, `revision`).

### Role & Tenant Isolation (`apps/api/src/growth.ts`)

- Protected by `AuthGuard`, `TenantGuard` (`401` unauthenticated, `404` non-member or foreign tenant entity), and CSRF header verification (`X-Requested-With: MarketingOS`).
- Read endpoints (`GET experiments`, `GET experiments/:id`, `GET internal-sources`, `GET experiments/:id/observations`, `GET experiments/:id/comparison`, `GET experiments/:id/recommendations`): `OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST` (`CLIENT` denied `403`).
- Experiment create/edit (`POST/PUT experiments`): `OWNER`, `ADMIN`, `EDITOR`, `CREATOR`.
- Observations & recommendation proposals (`POST observations`, `POST recommendations`): `OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST`.
- Governance approvals (`POST transition`, `POST recommendations/:recId/review`): `OWNER`, `ADMIN`, `EDITOR` only (`CREATOR`/`ANALYST`/`CLIENT` denied `403`).
- Secret & prompt hygiene: input validators and outbound payload assertions scan keys and values recursively via `findForbiddenGrowthFields` to block tokens, credentials, URL userinfo, or raw prompt exposure.
- Every state mutation acquires transactional row locks (`Organization -> Membership -> entity`) and appends an immutable `AuditLog` record.

### Statistical Comparison Guardrails (`packages/core/growth.ts`)

- Only actual recorded observations are aggregated (`No observations yet`, `Incomplete variant coverage`, `Zero sample size` explicitly handled).
- Zero-baseline control values (`control.observedValue === 0`) set `baselineState = "ZERO_BASELINE"` and return `percentDelta = null` (never `Infinity`, `NaN`, or invented lift %).
- Winner declaration (`STATISTICALLY_SUPPORTED`) is blocked unless **all** conditions pass:
  1. Every configured variant has non-overlapping, non-shared (`DUPLICATE_OR_OVERLAPPING_EVIDENCE` blocks pooled inference), complete (`windowEnd <= observedAt` and `windowEnd <= now`, non-partial, >=95% experiment window) **independently verified** (`verified === true && provenance === "VERIFIED_INTERNAL"`) observations. All persisted operator-entered and source-linked counts remain measurement-unverified (`UNVERIFIED_PROVENANCE`, keeping comparisons strictly descriptive and gating per-variant `zScore`, `pValue`, confidence intervals, and `statisticallySignificantVsControl = false`).
  2. Primary metric scale is `RATIO` (aggregate `COUNT`/`CONTINUOUS` metrics omit parametric inference because unit-level variance is unavailable: `METHODOLOGY_REQUIRES_DISTRIBUTION`).
  3. Every variant meets `max(30, experiment.minimumSamplePerVariant)` and normal-approximation count floors (`np >= 5`, `n(1-p) >= 5`).
  4. Control baseline is non-zero.
  5. Two-sided pooled two-proportion z-test with Bonferroni adjustment (`alpha / challengerCount`) yields `p < alpha_adjusted` AND positive absolute lift >= `minimumLiftAbsolute` AND no exact top-challenger tie.

### Governance & Brand Separation (`GROWTH-01E`)

- `BRAND_BRAIN_CHANGE` and `CREATIVE_DNA_CHANGE` proposals (or any proposal with `requiresBrandApproval: true`) cannot be `ACCEPTED` or `OVERRIDDEN` without explicit `confirmBrandChange: true` and reviewer rationale (`>= 5` chars).
- Accepting or overriding a recommendation records governance approval only (`appliedToBrandBrain: false`, `appliedToPromptsOrPublishing: false`). Active `BrandBrain`, AI system/user prompts, and scheduled publications are never modified automatically.

### Known Dependencies & Open Gates

- **Live External Platform Analytics Ingestion Pending**: No YouTube/Instagram/TikTok/LinkedIn platform metrics API is connected. Real post performance, reach, watch-time curves, revenue, and external attribution remain unavailable; `EXTERNAL_SYNC` submissions fail closed with explicit disclosure.
- **Physical Device & Assistive Technology**: Automated Playwright suites verify Chrome desktop (`1280x800`), `320px` narrow mobile reflow, `640x400` (`200%` zoom proxy), computed WCAG contrast ratios across light & dark themes, and `forced-colors` media emulation; physical mobile devices and screen-reader AT walkthroughs remain open manual checks.
- **Verification Evidence**: Detailed unit, PGlite upgrade, HTTP integration, Chrome Playwright, and audit receipts are recorded in `docs/qa/growth01af-evidence.json`.

## Access loss

An active 401, 403 or 404 from the experiment, options, observation, comparison or recommendation requests closes the private view. Reopen Growth to fetch fresh data. Temporary reference failures still allow creation.
