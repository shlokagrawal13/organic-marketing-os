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
- **Workspace- and User-Isolated Local Planning Drafts (`packages/core/research-planner-storage.ts`, `apps/web/app/research-search-planner.tsx`, `apps/web/app/research-workspace.tsx`)**:
  - Persists saved drafts strictly under `localStorage` key `mos.research.searchPlannerDraft.v2.<workspaceId>.<userId>` with payload `{ version: 2, workspaceId, userId, saved, savedAt }` verified against `/api/auth/me` and `GET /research/search-planner` `viewerUserId`.
  - Intentionally ignores legacy un-scoped `v1` keys (never auto-assigning them), preserves same-user edits across tab switches and drill-downs (`ResearchReadOnlyPreviewCard`), and purges in-memory and revoked workspace drafts fail-closed on signout, account switch, or `401`/`403`/`404` responses.

## Limitations & Manual Verification Gates

- Planning drafts are client/browser-scoped per workspace (`localStorage`) rather than server-persisted entities; no backend schema/migration was modified.
- Physical device checks and live assistive technology audits (NVDA/JAWS/VoiceOver) remain open manual gates alongside GitHub Actions CI completion.
