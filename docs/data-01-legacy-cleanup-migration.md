# Legacy Governance Cleanup Migration Guide (`retention-prune` & `reconcile-assets`)

## Executive Summary

First-party dashboard callers in `apps/web/app/operations-governance-panel.tsx` already use the actor-bound, batch-pinned endpoints:

- `POST /api/workspaces/:organizationId/operations/retention-review`
- `POST /api/workspaces/:organizationId/operations/reconcile-archived-assets`

Legacy compatibility routes remain mounted in `apps/api/src/operations.ts`:

- `POST /api/workspaces/:organizationId/operations/retention-prune`
- `POST /api/workspaces/:organizationId/operations/reconcile-assets`

**Do not remove or break legacy routes without production telemetry verification**, because unknown external callers cannot be enumerated from repository static analysis alone.

---

## Caller Inventory (Repository Scan + External Risk Assessment)

Verified across `apps/`, `packages/`, `tests/`, `docs/`, and `scripts/`:

| Surface                      | Path & Line(s)                                                                                                                 | Route(s) Referenced                                                                          | Classification & Action Needed                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| API controller               | `apps/api/src/operations.ts:637`, `1281`                                                                                       | `@Post("retention-prune")`, `@Post("reconcile-assets")`                                      | Legacy handlers retained intentionally; do not delete without external telemetry audit                      |
| API controller (replacement) | `apps/api/src/operations.ts:646`, `1141`                                                                                       | `@Post("retention-review")`, `@Post("reconcile-archived-assets")`                            | Target reviewed endpoints with `previewHash`, `lastReleaseId`, 100-row cap, and `FOR UPDATE` workspace lock |
| First-party Web UI           | `apps/web/app/operations-governance-panel.tsx:491`, `548`, `581`, `626`                                                        | `retention-review`, `reconcile-archived-assets` only                                         | **Already migrated**; zero UI callers use legacy routes                                                     |
| Integration test fixtures    | `tests/integration/data-export.test.ts:434`, `441`, `457`, `792`, `828`, `873`, `887`                                          | `retention-prune`, `reconcile-assets`                                                        | Disposable backwards-compatibility tests; keep intact until routes sunset                                   |
| Regression test fixtures     | `tests/integration/data-export.test.ts:964`, `1053`, `1158` and `tests/integration/data-governance-cleanup-regression.test.ts` | `retention-review`, `reconcile-archived-assets`                                              | Target contract & regression coverage                                                                       |
| Documentation / QA receipts  | `docs/DATA_GOVERNANCE.md`, `docs/REQUIREMENTS_MATRIX.md`, `docs/qa/data01{c,e,f,g}-evidence.json`                              | Historical docs and QA metadata                                                              | Reference records only                                                                                      |
| **Unknown external callers** | **External scripts, customer automation, CLI/`curl` jobs, cron runners, webhook scripts**                                      | Potentially calling `/operations/retention-prune` or `/operations/reconcile-assets` directly | **Unobservable from repository code — MUST be audited via HTTP gateway/API logs before deprecation**        |

### Unknown External Caller Risk

Static inspection proves no first-party application code (`apps/web`, workers, scripts) invokes `retention-prune` or `reconcile-assets`. However, **external API consumers, customer ops scripts, or CI/automation hooks outside this git repository may still depend on those HTTP endpoints**, especially `?dryRun=true` previews or legacy unpinned `POST` execution. Before scheduling route removal:

1. Inspect reverse-proxy / API access logs over a full billing/operational cycle for requests matching:
   - `POST /api/workspaces/*/operations/retention-prune*`
   - `POST /api/workspaces/*/operations/reconcile-assets*`
2. Inspect workspace `AuditLog` entries for `retention.pruned` without reviewed flow adoption or `data.assets.reconciled` where `detail->>'scope' IS NULL` (legacy `reconcile-assets` omits `detail.scope`, whereas `reconcile-archived-assets` sets `detail.scope = 'archived-unreferenced'`).
3. Notify identified caller owners using the migration playbook below before any deprecation warning header or sunset date is introduced.

---

## Migration Playbook

### 1. `retention-prune` -> `retention-review`

| Aspect                     | Legacy `retention-prune`                                 | Replacement `retention-review`                                                                                                                   |
| -------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Method & path              | `POST /api/workspaces/:orgId/operations/retention-prune` | `POST /api/workspaces/:orgId/operations/retention-review`                                                                                        |
| Preview call               | Query param `?dryRun=true`, empty body                   | JSON body `{ "dryRun": true }`                                                                                                                   |
| Preview output             | Aggregate counts across entire org                       | Exact up-to-100 IDs/category pinned into SHA-256 `previewHash` + `hasMore` flag                                                                  |
| Execution call             | Query param omitted / `?dryRun=false`                    | JSON body `{ "dryRun": false, "previewHash": "<64-hex>" }`                                                                                       |
| Concurrency / drift safety | Deletes all matching rows at execution time              | Bound to actor `userId`, `organizationId`, legal hold `lastReleaseId`, and reviewed batch; returns `409 Conflict` if candidates or holds changed |
| Multi-batch loop           | Single unbounded delete                                  | If `hasMore === true`, re-run preview (`{ "dryRun": true }`) and confirm next `previewHash`                                                      |

**HTTP handling updates required in callers:**

- Handle `409 Conflict` by discarding the cached `previewHash` and issuing a fresh `{ "dryRun": true }` preview before re-confirming.
- Handle `423 Locked` whenever a workspace legal hold is enabled (even between preview and execution; releasing a hold changes `lastReleaseId`, intentionally invalidating pre-hold `previewHash` values).
- Handle `403 Forbidden` if caller role changed from `OWNER`/`ADMIN` after preview.

### 2. `reconcile-assets` -> `reconcile-archived-assets`

| Aspect                     | Legacy `reconcile-assets`                                                                                                 | Replacement `reconcile-archived-assets`                                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Method & path              | `POST /api/workspaces/:orgId/operations/reconcile-assets`                                                                 | `POST /api/workspaces/:orgId/operations/reconcile-archived-assets`                                                                                                                                                                            |
| Scope danger               | Deletes **unarchived** assets too when `renderInputs` & `generations` are empty — ignores draft/version/render JSON refs! | Restricts strictly to `archivedAt IS NOT NULL`                                                                                                                                                                                                |
| JSON reference protection  | None (can delete assets referenced in draft scenes or queued renders)                                                     | Excludes `ContentItem.scenes`, `ContentVersion.snapshot->'scenes'`, `RenderJob.snapshot->'scenes'`, `RenderJob.options->>'musicAssetId'`, and `MediaGeneration.request->'$.sourceAssetIds[*]'` plus `RenderInput` & `MediaGeneration.assetId` |
| Preview / Execute contract | `?dryRun=true` / empty `POST`                                                                                             | `{ "dryRun": true }` -> returns `candidates`, `estimatedBytes`, `hasMore`, `previewHash`; execute via `{ "dryRun": false, "previewHash": "<64-hex>" }`                                                                                        |
| Concurrency safety         | Deletes all matching workspace rows                                                                                       | Pinned up-to-100 ordered batch, actor/hold/org-bound `previewHash`, row-locked `FOR UPDATE` + column recheck (`archivedAt`, `name`, `bytes`, `mimeType`) -> `409` on any change                                                               |

**Important safety reminder:** Neither `reconcile-assets` nor `reconcile-archived-assets` deletes objects from private object storage (S3/R2). Remote storage reclamation remains separate out-of-band work after database reconciliation.
