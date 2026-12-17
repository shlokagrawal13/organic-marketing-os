# RESEARCH-01P & RESEARCH-01Q — Research Quality/Confidence & Citations/Traceability

## Scope & Implemented Behavior

### RESEARCH-01P: Evidence Quality & Confidence Assessment

- **Backend**: `GET /workspaces/:organizationId/research/quality-assessment` implemented across `packages/core/research-quality.ts`, `apps/api/src/research-quality.ts`, and `apps/api/src/research.ts`.
  - Evaluates workspace research observations inside bounded SQL/scan windows (`MAX_RESEARCH_QUALITY_SCAN = 1000`) with strict query validation (`category`, `confidenceTier`, `market`, `language`, `observedFrom`, `observedTo`).
  - Produces transparent, deterministic quality scorecards (`qualityScore` out of 100):
    - Team review acceptance (`reviewAcceptedScore`: `/25`)
    - Source provenance & authorization (`provenanceScore`: `/20`)
    - Observation recency & active temporal scope (`recencyScore`: `/20`)
    - Structured insight & assumption completeness (`structuredInsightScore`: `/20`)
    - Independent manual source corroboration (`corroborationScore`: `/15`)
  - Enforces deterministic confidence tiers (`HIGH`, `MEDIUM`, `LOW`, `INSUFFICIENT`): single-source observations cannot claim `HIGH` confidence; missing/unauthorized/undated observations stay `INSUFFICIENT`; unreviewed/rejected/stale/historical/expired observations stay `LOW` and `eligibleForStrategy: false`.
  - Surfaces `EMERGING` scope cautions, explicit `missingCriteria`, and multi-source corroboration clusters (`multiSourceCorroboratedTopicsCount` vs `singleSourceOnlyCount`) without fabricating statistical certainty or live source reachability.
- **Frontend**: `Quality & confidence` sub-view in `apps/web/app/research-quality.tsx` wired into `apps/web/app/research-workspace.tsx`.
  - Supports category, confidence tier, market, language, and observation date filters with inline Gregorian date-range validation, loading/retry states, abort/stale-response protection via `useWorkspaceReport`, read-only preview handoff preserving dirty Explorer drafts, and 320px/dark/forced-colors layout support.

### RESEARCH-01Q: Citations & Source Traceability

- **Backend**: `GET /workspaces/:organizationId/research/citations` implemented across `packages/core/research-citations.ts`, `apps/api/src/research-citations.ts`, `apps/api/src/research-lineage.ts`, and `apps/api/src/research.ts`.
  - Classifies each record's citation health (`VERIFIED_ACTIVE`, `NEEDS_REVIEW`, `DRIFTED_OR_STALE`, `MISSING_CITATION`), computes domain concentration (`concentrationPercent`, flagging `overRelianceWarning` when `totalWithDomain >= 3` and share exceeds 40%), counts `uncitedEligibleCount`, and links each record to recent strategy `AIJob` + `AIAgentRun` snapshots via `hydrateStrategyLineageRows`.
  - Applies privacy-safe URL & personal-detail scrubbing (`scrubHttpsUrlDetailed`, `scrubPersonalDetails`), checks `findForbiddenStrategyLineageFields`, and omits creator/reviewer IDs (`createdBy`, `reviewedBy`).
- **Frontend**: `Citations & traceability` sub-view in `apps/web/app/research-citations.tsx` wired into `apps/web/app/research-workspace.tsx`.
  - Renders verified/review/stale/missing summaries, domain concentration table with over-reliance badges, privacy-safe citation ledger, and an interactive Strategy Lineage Drift Explorer querying `GET /workspaces/:organizationId/research/strategy-lineage/:jobId` with client-side URL/text scrubbing and read-only source preview handoff preserving unsaved Explorer drafts.

## Limitations & Manual Verification Boundaries

- Quality scores and confidence tiers summarize internally entered metadata and team acceptance; they do not verify factual truth, live URL reachability, or business performance outcomes.
- Domain concentration and corroboration group normalized source URLs/labels entered manually by the team.
- Live screen-reader assistive-tech narration on physical devices remains an open manual QA check beyond automated Playwright accessibility/reflow checks.

## Integration review

The original key stripped non-ASCII characters and truncated text at 64 characters. Different Hindi topics sharing an English prefix could receive HIGH confidence from unrelated records. Topic identity now retains punctuation and full Unicode text, normalizes case, whitespace and NFC, and requires a usable source URL and label on each eligible contribution. Confidence describes the saved evidence only. It cannot establish external factual accuracy.
