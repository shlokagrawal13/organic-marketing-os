# RESEARCH-01O: Audience & Community Q&A

## Scope & Architecture

- **Read-Only Route**: `GET /workspaces/:organizationId/research/audience-community-qa` (`packages/core/research-audience-community.ts`, `apps/api/src/research-audience-community.ts`, mounted ahead of `@Get(":id")` in `apps/api/src/research.ts`).
- **Grouping & Evidence-Linked FAQ Ideas**:
  - Aggregates reviewed, accepted, current (`< 30` days), non-`HISTORICAL`/`EXPIRED` `AUDIENCE` and `COMMUNITY` records into three distinct thematic buckets: **Recurring Questions**, **Recurring Objections**, and **Recurring Needs / Pain Points / Requests**, plus consolidated **Evidence-linked FAQ Ideas**.
  - Keeps unstructured accepted records and isolated (`UNREVIEWED`/`REJECTED`, `HISTORICAL`, `STALE_OR_INCOMPLETE`) records in dedicated buckets with `exclusionReasons` and `Open source & revision` drill-down.
- **Measurement Boundary & Privacy Safeguards**:
  - Explicitly keeps `uniquePeopleCount: null` (`peopleCountStatus: "NOT_MEASURED"`) and `countDistinctionNotice` separate from `reviewedObservationCount` and `distinctSourceCount` so workspace observation counts are never conflated with unique individuals.
  - Omits `createdBy` / `reviewedBy` actor IDs from Q&A outputs, projects privacy-safe HTTPS source URLs (`scrubHttpsUrl` / `scrubHttpsUrlDetailed`: stripping credentials, sensitive query keys/values, path `@handles`/emails/phones, percent-encoded variants, and sensitive `#fragments` while keeping safe references and `distinctSourceCount` deduplication), and redacts detected personal email addresses, phone numbers, inline URLs, and `@handles` (`scrubPersonalDetails`) before surfacing summary text.
- **Interactive UI**:
  - `apps/web/app/research-audience-community.tsx` wired into `apps/web/app/research-workspace.tsx` as the `Audience & community Q&A` tab with `useWorkspaceReport` (`AbortController` cancellation), non-destructive drill-down preserving unsaved Explorer and Search Planner drafts, `320px` reflow, dark mode, and permission-loss error recovery.

## Limitations & Manual Verification Gates

- Personal detail scrubbing uses pattern matching over free-text fields (`mailto:`, emails, `@handles`, 9–15 digit phone patterns) and omits actor IDs; analysts remain responsible for not pasting other free-form identifying details into research entries.
- Physical device checks and live screen reader testing (NVDA/JAWS/VoiceOver) remain external manual gates.
