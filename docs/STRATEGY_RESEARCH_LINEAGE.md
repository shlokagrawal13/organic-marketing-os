# Strategy Recommendation Lineage & Stale Research-Context Summary (`RESEARCH-01J`)

## Scope and Requirements Traceability

`RESEARCH-01J` closes a bounded read-only visibility gap derived directly from the saved Master Specification and Research domain records:

- **`docs/MASTER_SPEC.md` Sections 17–19**: Strategy must explain recommendations, research must feed strategy as structured knowledge, and the system must _"Never present stale information as current."_
- **`docs/STRATEGY_REFERENCE_REVIEW.md` (`RESEARCH-01C`)** & **`docs/RESEARCH_STRATEGY_CONTEXT.md` (`RESEARCH-01B`)**: Generation and approval already verify recommendation references and source freshness/fingerprints at queue/run/approval time, while explicitly preserving historical approvals without auto-revoking them when sources later change. Previously, `GET /api/workspaces/:organizationId/ai/jobs` stripped `brandContext` and `GET /api/workspaces/:organizationId/ai/jobs/:id/trace` exposed frozen context without evaluating subsequent live source drift.

`RESEARCH-01J` exposes two bounded read-only endpoints under `ResearchController` (zero Prisma schema changes and zero `apps/api/src/main.ts` changes):

- `GET /api/workspaces/:organizationId/research/strategy-lineage`
- `GET /api/workspaces/:organizationId/research/strategy-lineage/:jobId`

## Access Control, Isolation, and Read-Only Guarantees

- Guarded by `TenantGuard`: unauthenticated callers receive `401`; non-members or callers from another organization receive `404`.
- Accessible to all workspace members (`OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST`) in read-only mode (`readOnly: true`, zero `AuditLog` mutations, write methods rejected).
- Strict query validation (`strategyLineageQuerySchema`) rejects unknown parameters, invalid `agentState` values, invalid booleans, invalid UUID cursors, and out-of-range pagination (`take` bounded `1..50`, default `10`; `staleOnly` bounded scan max `100` jobs).
- A `staleOnly` page may contain no matches while older jobs remain. In that case `hasMore` and `nextCursor` continue the bounded scan instead of claiming the entire history is exhausted; callers should follow the cursor to reach older stale records. The page summary counts jobs evaluated in that scan, not all workspace history.
- Strategy-only enforcement on detail lookups: non-strategy AI jobs (`content`, `scene`) and cross-tenant jobs return `404`.
- Foreign or tampered snapshots fail closed (`INVALID_SNAPSHOT`); legacy pre-snapshot jobs remain explicit (`LEGACY_NOT_CAPTURED`) without substituting current library sources.

## Live Drift Classification & Non-Leakage

Each captured research source in a strategy snapshot is compared at read time (`checkedAt`) against the live tenant-scoped `ResearchRecord` without leaking edited copy (`summary`, `insight`) or secrets (`runToken`, `brandContext`, `frozenContext`, ciphertexts, `creativeDna`, `approvedContent`):

- `CURRENT`: matching revision and SHA-256 fingerprint, `ACCEPTED`, authorized `MANUAL` provenance, valid insight, within the 30-day observation window, non-historical scope, and active seasonal local window (when applicable).
- `STALE_EXPIRED`: observation `>= 30` days old, explicit `EXPIRED` scope, or ended inclusive local seasonal window.
- `REVISED_SINCE_CAPTURE`: source revision incremented after snapshot capture (edited/re-reviewed copy is never substituted or exposed in old strategy lineage).
- `WITHDRAWN_OR_UNAUTHORIZED`: acceptance rejected or source authorization/provenance withdrawn.
- `HISTORICAL_SCOPE` / `UNREVIEWED` / `MODIFIED_OR_INVALID` / `MISSING_OR_DELETED`.

Each strategy recommendation (`1..12`) reports its captured basis (`RESEARCH` vs `ASSUMPTION`), bounded summary, assumption, server-resolved source metadata/excerpt match, and `liveLineageStatus` (`CURRENT_VERIFIED_REFS`, `STALE_OR_DRIFTED_REFS`, `ASSUMPTION_NO_SOURCES`, `BLOCKED_REFERENCES`).

## Explicit Limitations

- Lexical excerpt matching, revision comparison, and freshness checks do not verify live URL reachability, factual truth, semantic entailment, source representativeness, or live-model quality.
- Historical human approvals (`APPROVED` / `REJECTED`) remain point-in-time decisions (`pointInTimeApprovalPreserved`) and are never automatically revoked.
- No live provider adapters, Prisma migrations, or frontend lineage UI views are added in this increment.
