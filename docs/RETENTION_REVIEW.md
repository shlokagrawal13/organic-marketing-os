# Read-Only Retention Review, History & Report Guide

> **Scope status:** This increment provides read-only retention visibility, bounded history, verified NDJSON reports, and a single-workspace one-shot CLI helper. **Production retention scheduling is separate and inactive**, **no approved legal retention period is configured in this repository**, **database row deletion does not delete private object-storage bytes**, and **`DATA-01` is NOT closed**.

## Endpoints (OWNER / ADMIN, `TenantGuard`, read-only `RepeatableRead`)

All routes live under `/api/workspaces/:organizationId/operations/retention-review/` and perform **zero database writes**, **zero cleanup**, **zero audit rows**, and **zero external notifications**:

| Method & Path                      | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                      | Query Parameters                                                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `GET .../retention-review/status`  | Legal hold state (`active` / `inactive` / `unknown`), exact total vs batch-capped (`100`) eligible record counts across all 4 existing categories, archived-asset DB metadata summary (reusing the exact `reconcile-archived-assets` SQL predicate with `FOR UPDATE` disabled), DB-tracked storage metadata, latest prune/reconcile summaries, legacy unscoped history indicator, and optional operator-supplied review interval calculation | `reviewIntervalDays` (optional integer `1..3650`)                                                                                     |
| `GET .../retention-review/history` | Keyset-paginated (`createdAt DESC, id DESC`), HMAC-SHA256 cursor-bound, strictly allowlisted history for `retention.pruned`, `data.assets.reconciled`, `data.legal_hold.enabled`, and `data.legal_hold.released`                                                                                                                                                                                                                             | `action`, `startDate`, `endDate` (ISO-8601 w/ offset), `cursor` (opaque, org + filter + expiry bound), `take` (`1..50`, default `20`) |
| `GET .../retention-review/report`  | Streaming-verifiable NDJSON report (`manifest`, `status`, up to `200` most recent `historyEvent` rows, and `complete` SHA-256 trailer over exact preceding UTF-8 bytes including `\n`; `2 MiB` max; `Cache-Control: private, no-store`)                                                                                                                                                                                                      | `action`, `startDate`, `endDate`, `reviewIntervalDays`                                                                                |

### Existing Manual Cleanup Routes Unchanged

- `POST .../operations/retention-review` (actor-bound, batch-pinned manual prune)
- `POST .../operations/reconcile-archived-assets` (actor-bound, batch-pinned DB-only archived asset delete)
- Legacy routes `POST .../operations/retention-prune` and `POST .../operations/reconcile-assets` remain untouched for unknown external callers (`docs/data-01-legacy-cleanup-migration.md`).

### Privacy & Data-Quality Semantics

- Responses and reports exclude raw audit `detail` JSON, hold `reason`, `caseReference`, `releaseReason`, `actorId`, `entityId`, `previewHash`, `lastReleaseId`, user names/emails, object keys, tokens, and request keys/hashes.
- `actorStatus` reports `present` / `deleted` / `unknown` without revealing user IDs.
- `reconciliationScope` distinguishes `archived_unreferenced` (newer route) vs `legacy_unscoped` (legacy route) vs `unknown`.
- `dataQuality` marks `complete` / `partial` / `malformed` for legacy or corrupted detail payloads instead of crashing or fabricating counts.

## One-Shot Read-Only CLI (`scripts/retention-review-report.mjs`)

Use for manual or externally triggered single-workspace inspection. It connects only to the authorized HTTP API (no DB access, no tenant enumeration, no background timers, no writes/deletes):

```powershell
# Preferred: supply ephemeral session cookie via stdin or environment variable (never CLI args)
$env:MARKETING_OS_SESSION_COOKIE = "mos_session=<ephemeral-hex-cookie>"
node scripts/retention-review-report.mjs `
  --api-url https://your-host.example/api `
  --workspace-id <workspace-uuid> `
  --review-interval-days 30 `
  --output .\retention-review.ndjson
```

Notes:

- `--review-interval-days` is strictly an **operator-supplied illustrative cadence** — omit it if no interval is approved; never treat it as a legal retention period.
- Refuses secrets/cookies passed as CLI flags (`--cookie`, `--token`, `--password`, `--authorization`).
- Refuses non-HTTPS non-loopback URLs and HTTP redirects (`redirect: "manual"`).
- Verifies manifest, workspace ID, exact filters, forbidden-key exclusion, row count, truncation flag, and SHA-256 over exact raw preceding bytes before writing `--output` (mode `0o600`). SHA-256 detects corruption or tampering and **does not authenticate the sender**.

## Performance & Schema Notes

- Existing `AuditLog` index is `(organizationId, createdAt)` (`prisma/schema.prisma`). No schema or migration changes were made in this branch.
- On a local 5,000-row PGlite synthetic fixture (`250` matching retention events interleaved with `4,750` unrelated rows and 5-way tied timestamps), keyset pagination completed in `61.4 ms` (page 1) and `39.5 ms` (page 2) with 5 SQL statements per call inside one read-only `RepeatableRead` snapshot.
- **Recommended follow-up for Codex (out of scope here):** for very large multi-million-row audit histories, consider adding a composite index on `AuditLog ("organizationId", "action", "createdAt" DESC, "id" DESC)`.

## Remaining Gates (Not Closed by This Increment)

- Approved legal/business retention periods and policy sign-off.
- Production scheduling / alerting (intentionally inactive here).
- Remote private object-store deletion and physical storage reclamation verification.
- Full `DATA-01` closure, live/deployed/provider acceptance, and external caller migration off legacy `retention-prune` / `reconcile-assets`.
