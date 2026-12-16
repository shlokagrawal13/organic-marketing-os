# RESEARCH-01K & RESEARCH-01L: Workspace Evidence Explorer and Trend Review

## Scope & Architecture

### `RESEARCH-01K` — Workspace Research Evidence Explorer

- **Additive Read Route**: `GET /workspaces/:organizationId/research/explorer` mounted ahead of `@Get(":id")` in `apps/api/src/research.ts`, leaving the existing `GET /workspaces/:organizationId/research` (`take: 100`) contract untouched for `strategy-research.tsx` and existing consumers.
- **Pre-Pagination Filtering & Deterministic Cursor Pagination**:
  - Core validator and evaluator in `packages/core/research-explorer.ts` (`researchExplorerQuerySchema`, Gregorian `isValidCalendarDateString`, `evaluateResearchRecordView`).
  - Server query in `apps/api/src/research-explorer.ts` applies tenant scoping, category, review status, market, language, and declared observation date filters before keyset pagination (`(updatedAt DESC, id DESC)`), plus bounded chunk scanning up to `MAX_RESEARCH_EXPLORER_SCAN = 1000` when filtering by runtime `freshness`.
  - Rejects foreign, malformed, or filter-mismatched cursors with `400 Bad Request`.
- **UI & Non-Destructive Drill-Down**:
  - `apps/web/app/research-explorer-filters.tsx` and `apps/web/app/research-workspace.tsx` provide filter controls, subset/pagination honesty (`Showing X of Y` vs scanned-slice disclosure), `AbortController` stale-response cancellation, and read-only source preview (`ResearchReadOnlyPreviewCard`) when opening an exact revision while unsaved draft edits exist.

### `RESEARCH-01L` — Industry & Seasonal Trend Review

- **Read-Only Trend Comparison Endpoint**: `GET /workspaces/:organizationId/research/trend-review` (`apps/api/src/research-trends.ts`, core logic in `packages/core/research-trends.ts`).
- **Comparable Time Windows & Evidence Isolation**:
  - Compares `INDUSTRY` and `SEASONAL` workspace observations across explicit `baselineFrom..baselineTo` and `currentFrom..currentTo` calendar windows (defaulting to two 14-day windows within the 30-day active evidence window).
  - Enforces reuse eligibility (`ACCEPTED`, `CURRENT` freshness, non-`HISTORICAL`, non-`EXPIRED`, valid `observedAt`, valid structured insight, and `!seasonalWindowElapsed`), keeping unreviewed/rejected, historical, expired/seasonal-elapsed, stale, and undated observations isolated and inspectable in dedicated buckets.
  - Deduplicates distinct manual sources using normalized `https` URLs (excluding `#hash` fragments and lowercasing hostname) or normalized source labels.
  - Strictly separates `MISSING_BASELINE`, `MISSING_CURRENT`, and `BOTH_MISSING` (`null` deltas) from an exact measured `0` observation delta (`COMPARABLE`), and surfaces explicit `sampleLimited` scope notices when matching records exceed `MAX_TREND_REVIEW_SCAN = 1000`.
  - Explicitly labels `EMERGING` temporal scopes and analyst notes as editorial context rather than measured popularity, volume, or demand.
- **Interactive Trend Review View**:
  - `apps/web/app/research-trend-review.tsx` + `apps/web/app/research-intelligence-shared.tsx` wire the `Evidence explorer` / `Trend review` sub-navigation with `useWorkspaceReport` URL-scoped `AbortController` protection, `320px` responsive reflow, dark-mode & `forced-colors` support, error retry, and non-destructive drill-down back to live record revisions.

## Limitations & Manual Verification Gates

- Workspace research intake remains manual and self-reported; no live external search volume, ranking telemetry, URL reachability checks, or demand forecasting is performed.
- Browser automated tests verify Chrome desktop (`1280x800`), dark mode toggle, keyboard Enter navigation, and `320px` viewport reflow; physical mobile devices, live screen readers (NVDA/JAWS/VoiceOver), and Windows OS High Contrast mode outside automated emulation remain external manual gates.
