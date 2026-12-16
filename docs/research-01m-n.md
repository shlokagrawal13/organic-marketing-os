# RESEARCH-01M & RESEARCH-01N: Competitor Comparison and Search & Answer Planning

## Scope & Architecture

### `RESEARCH-01M` — Competitor Comparison

- **Read-Only Endpoint**: `GET /workspaces/:organizationId/research/competitor-comparison` (`packages/core/research-competitors.ts`, `apps/api/src/research-competitors.ts`, mounted ahead of `@Get(":id")` in `apps/api/src/research.ts`).
- **Comparable Side-by-Side Comparison & Strict Separations**:
  - Evaluates `COMPETITOR` observations scoped strictly to `organizationId` and optional `subject`, `theme`, `market`, `language`, `observedFrom`, `observedTo` filters.
  - Primary **Subject Columns** and **Theme Comparison Matrix** include only authorized, accepted, current (`< 30` days), non-`HISTORICAL`, non-`EXPIRED` records, while isolating unreviewed/rejected, incomplete/missing-evidence, historical, and stale records into explicit review buckets.
  - Separates recorded factual metadata (`summary`, `observedAt`, `sourceUrl`, `sourceLabel`, `market`, `language`, `revision`) from analyst interpretation (`subject`, `contentTheme`, `format`, `positioning`, `opportunity`, `differentiation`, `assumptions`) and explicitly lists every missing field on legacy or incomplete entries.
  - Never invents engagement metrics or copycat competitor templates.

### `RESEARCH-01N` — Search & Answer Planning

- **Read-Only Endpoint**: `GET /workspaces/:organizationId/research/search-planner` (`packages/core/research-search-planner.ts`, `apps/api/src/research-search-planner.ts`).
- **Evidence-Linked Planning Without Fabricated Metrics**:
  - Groups accepted, current `SEARCH` records by `(intent, query)` and extracts evidence-linked FAQ opportunities, keyword lists, answer outline seeds, and coverage checklists directly from stored fields.
  - Keeps accepted unstructured `SEARCH` records and isolated unreviewed/rejected/historical/stale records in separate audit buckets.
  - Explicitly discloses zero live search volume, rankings, AI copy generation, or auto-publishing.
- **Workspace-Isolated Local Planning Drafts (`apps/web/app/research-search-planner.tsx`)**:
  - Persists saved drafts per workspace ID in `localStorage` (`mos.research.searchPlannerDraft.v1.<workspaceId>`) and preserves unsaved in-memory planner and explorer drafts across tab switches and drill-downs (`ResearchReadOnlyPreviewCard` when Evidence explorer has unsaved edits).

## Limitations & Manual Verification Gates

- Planning drafts are client/browser-scoped per workspace (`localStorage`) rather than server-persisted entities; no backend schema/migration was modified.
- Physical device checks and live assistive technology audits (NVDA/JAWS/VoiceOver) remain open manual gates alongside GitHub Actions CI completion.
