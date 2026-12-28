# Read-Only Retention Review, History & Report Guide

> **Scope status:** This increment provides read-only retention visibility, bounded history, verified NDJSON reports, and a single-workspace one-shot CLI helper. **Production retention scheduling is separate and inactive**, **no approved legal retention period is configured in this repository**, **database row deletion does not delete private object-storage bytes**, and **`DATA-01` is NOT closed**.

## Endpoints (OWNER / ADMIN, `TenantGuard`, read-only `RepeatableRead`)

All routes live under `/api/workspaces/:organizationId/operations/retention-review/` and perform **zero database writes**, **zero cleanup**, **zero audit rows**, and **zero external notifications**:

| Method & Path                      | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                    | Query Parameters                                                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `GET .../retention-review/status`  | Legal hold state (`active` / `inactive` / `unknown`), exact total vs batch-capped (`100`) eligible record counts across all 4 existing categories, archived-asset DB metadata summary (read-only mirror of `reconcile-archived-assets` without `FOR UPDATE`), DB-tracked storage metadata, latest prune/reconcile summaries, legacy unscoped history indicator, and optional operator-supplied review interval calculation | `reviewIntervalDays` (optional integer `1..3650`)                                                                                     |
| `GET .../retention-review/history` | Keyset-paginated (`createdAt DESC, id DESC`), HMAC-SHA256 cursor-bound, strictly allowlisted history for `retention.pruned`, `data.assets.reconciled`, `data.legal_hold.enabled`, and `data.legal_hold.released`                                                                                                                                                                                                           | `action`, `startDate`, `endDate` (ISO-8601 w/ offset), `cursor` (opaque, org + filter + expiry bound), `take` (`1..50`, default `20`) |
| `GET .../retention-review/report`  | Streaming-verifiable NDJSON report (`manifest`, `status`, up to `200` most recent `historyEvent` rows, and `complete` SHA-256 trailer over exact preceding UTF-8 bytes including `\n`; `2 MiB` max; `Cache-Control: private, no-store`)                                                                                                                                                                                    | `action`, `startDate`, `endDate`, `reviewIntervalDays`                                                                                |

### Existing Manual Cleanup Routes Untouched

- `POST .../operations/retention-review`, `POST .../operations/reconcile-archived-assets`, `POST .../operations/retention-prune`, and `POST .../operations/reconcile-assets` retain their exact original implementations, transaction locks, confirmation checks, and eligibility rules inside `apps/api/src/operations.ts`.
- Read-only helpers live strictly in `apps/api/src/retention-review.ts` and are verified for candidate/byte parity against the untouched `POST` dry-run previews across boundaries, active holds, cross-tenant references, retained outputs, schedules with attempts, and `>100` archived assets.
- Legacy routes remain untouched for unknown external callers (`docs/data-01-legacy-cleanup-migration.md`).

### Privacy, Schema & Data-Quality Semantics

- Both the browser verifier (`apps/web/app/retention-review-helpers.ts`) and CLI (`scripts/retention-review-report.mjs`) enforce identical **strict exact-key allowlists** across `manifest`, `manifest.filters`, `status`, nested objects, `historyEvent`, `counts`, and `complete` records. Unapproved extra fields are rejected even with a valid recomputed SHA-256 digest.
- Both require exact HTTP `200` and exact case-insensitive `application/x-ndjson` with only an optional single `charset=utf-8` parameter (quoted or unquoted). Suffixes (`application/x-ndjson-extra`), unknown/duplicate parameters, partial `206` responses, and redirects are rejected with fixed diagnostic messages that never echo untrusted headers, raw errors, cookies, or private paths.
- Responses and reports exclude raw audit `detail` JSON, hold `reason`, `caseReference`, `releaseReason`, `actorId`, `entityId`, `previewHash`, `lastReleaseId`, user names/emails, object keys, tokens, and request keys/hashes.
- `actorStatus` reports `present` / `deleted` / `unknown` without revealing user IDs. `reconciliationScope` distinguishes `archived_unreferenced` vs `legacy_unscoped` vs `unknown`. `dataQuality` marks `complete` / `partial` / `malformed`.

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

Security & OS Notes:

- `--review-interval-days` is strictly an **operator-supplied illustrative cadence** — omit it if no interval is approved; never treat it as a legal retention period.
- Refuses secrets/cookies passed as CLI flags (`--cookie`, `--token`, `--password`, `--authorization`), non-HTTPS non-loopback URLs, and HTTP redirects (`redirect: "manual"`).
- `--timeout-ms` (`50..120000`, default `30000`) enforces a finite deadline covering response headers and body streaming.
- Enforces the `2 MiB` cap early on declared `Content-Length` and independently on arrived decoded chunks, canceling the stream on overflow. Handles split multibyte UTF-8 sequences cleanly via whole-line fatal UTF-8 decoding after bounded buffering.
- Publishes `--output` exclusively without overwriting existing paths or following symlinks: verifies destination with `lstat`, writes and `fsync`s a private random staging file (`O_CREAT | O_EXCL | O_NOFOLLOW` where supported, mode `0o600`) in the destination directory, atomically links via `link()`, and unlinks only the owned staging file in `finally`. On filesystems that disallow hard links or cross-device links (`EXDEV`/`EPERM`/`ENOSYS`/`EOPNOTSUPP`), staging is removed and the command fails closed.
- **OS permission limitation:** POSIX filesystems enforce `0o600` owner-only bits; Windows/NTFS applies inherited directory ACLs rather than POSIX mode bits, and symlink creation/testing depends on OS privileges.
- SHA-256 verification detects corruption or tampering and **does not authenticate the sender**.

## Performance & Schema Notes

The read-only asset query calculates the full estimate and the first 100 eligible rows in one SQL statement. It orders the batch by archive time and ID to match the manual preview. Only counts and byte sums leave the database. The report fails if the estimate cannot be represented as a safe integer. These figures do not establish that any files were deleted.

- Existing `AuditLog` index is `(organizationId, createdAt)` (`prisma/schema.prisma`). No schema or migration changes were made in this branch.
- On Linux CI native PostgreSQL 17.12 (`ba3d4f9a`), the 5,000-row synthetic fixture (`250` matching retention events interleaved with `4,750` unrelated rows and 5-way tied timestamps) paginated in `8 ms` / `6.6 ms` (Push `#759`) and `10.3 ms` / `9.9 ms` (PR `#760`).
- **Recommended follow-up for Codex (out of scope here):** for very large multi-million-row audit histories, consider adding a composite index on `AuditLog ("organizationId", "action", "createdAt" DESC, "id" DESC)`.

## Remaining Gates (Not Closed by This Increment)

- Approved legal/business retention periods and policy sign-off.
- Production scheduling / alerting (intentionally inactive here).
- Remote private object-store deletion and physical storage reclamation verification.
- Full `DATA-01` closure, live/deployed/provider acceptance, and external caller migration off legacy `retention-prune` / `reconcile-assets`.
