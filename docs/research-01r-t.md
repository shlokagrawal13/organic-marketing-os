# RESEARCH-01R, RESEARCH-01S & RESEARCH-01T — Brief Prep, Comparison & Insights, and Reporting Exports

## Scope & Implemented Behavior

### RESEARCH-01R: Research-to-Content Brief Preparation

- **Backend**: `GET /workspaces/:organizationId/research/brief-candidates` & `POST /workspaces/:organizationId/research/brief-assemble` across `packages/core/research-brief.ts`, `packages/core/research-brief-storage.ts`, `apps/api/src/research-brief.ts`, and `apps/api/src/research.ts`.
  - Separates strategy-eligible `ACCEPTED` + `CURRENT` (<30 days) HTTPS-provenance records from excluded unreviewed, rejected, stale, historical, expired, or incomplete records.
  - On `POST /research/brief-assemble` (contributors & analysts), re-validates every requested source ID, rejects missing/foreign/unreviewed/rejected/stale/historical/revision-drifted sources (`400`), pins exact citation revisions, pairs grounded talking points with counter-signals/assumptions & missing category disclosures, and formats copy-ready Markdown without mutating `ContentItem` records.
- **Frontend**: `Content brief prep` tab (`apps/web/app/research-briefs.tsx`) wired into `apps/web/app/research-workspace.tsx` with `v2` `(workspaceId, userId)` `localStorage` draft isolation (`mos.research.contentBriefDraft.v2.<ws>.<user>`), account-switch/signout/revocation clearing, dirty Explorer preview preservation, and `320px`/dark/`forced-colors` support.

### RESEARCH-01S: Research Comparison & Actionable Strategy Insights

- **Backend**: `GET /workspaces/:organizationId/research/strategy-insights` across `packages/core/research-strategy-insights.ts`, `apps/api/src/research-strategy-insights.ts`, and `apps/api/src/research.ts`.
  - Produces a 6-category readiness comparison (`READY_CORROBORATED`, `SINGLE_SOURCE_ONLY`, `GAP_NO_ACTIVE_EVIDENCE`), a market-by-category coverage matrix, explicit coverage gaps & community objections, and prioritized strategy themes (`HIGH` / `MEDIUM` / `WATCH`) that pair actionable opportunities with explicit counter-signals, assumptions, and source citations.
- **Frontend**: `Comparison & strategy insights` tab (`apps/web/app/research-strategy-insights.tsx`) wired into `apps/web/app/research-workspace.tsx`.

### RESEARCH-01T: Research Reporting & Privacy-Safe Exports

- **Backend**: `GET /workspaces/:organizationId/research/report` & `GET /workspaces/:organizationId/research/report/export` (`format=json|csv|markdown`) across `packages/core/research-report-export.ts`, `apps/api/src/research-report-export.ts`, `apps/api/src/research-citations.ts`, and `apps/api/src/research.ts`.
  - Computes privacy-scrubbed executive quality/citation reports, neutralizes spreadsheet formula injection triggers (`neutralizeCsvCell` prefixing `'` before `=`, `+`, `-`, `@`, `\t`, `\r` including whitespace-prefixed formulas), omits actor IDs & restricted lineage fields, and sets `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, and attachment headers.
- **Frontend**: `Reporting & exports` tab (`apps/web/app/research-reporting.tsx`) wired into `apps/web/app/research-workspace.tsx`.

## Limitations & Manual Verification Boundaries

- Exported reports and insights reflect workspace team-entered observations and review states; they do not verify external links or predict campaign revenue/reach.
- Live screen-reader verification on physical hardware remains a manual QA check outside automated Playwright browser suites.

## Integration review

Report exports scrub identifying patterns in market and language filter values as well as record fields. Domain concentration and category totals use the selected records after eligibility and confidence filtering. Scan coverage and the recent strategy job drift count describe the broader workspace context. The Markdown serializer quotes free text and separates verified HTTPS destinations from link labels. Review free text before sharing. Pattern matching cannot guarantee anonymity.
