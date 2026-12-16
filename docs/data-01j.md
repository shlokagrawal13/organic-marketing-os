> Historical branch handoff. DATA-01L resolves the integration prerequisites below. See [current behavior](DATA_GOVERNANCE.md).

# DATA-01J: Personal Account Export Design & Shared Prerequisites Blocker

## Status

**Blocked on shared schema, authentication re-verification, and audit infrastructure.**
No live personal-account HTTP endpoint has been mounted in `apps/api/src`, and `DATA-01K` dependent Account/Security UI wiring is intentionally skipped in favor of the independent fallback task. Security and auditing requirements are not weakened to bypass these prerequisites.

## Findings from Repository Inspection

1. **No existing personal account export API**: Checked `apps/api/src/auth.ts`, `apps/api/src/operations.ts`, `apps/api/src/organizations.ts`, `packages/core/security.ts`, and `apps/web/app/account-security-panel.tsx`. Workspace export exists at `GET /api/workspaces/:organizationId/operations/export` (`OWNER` / `ADMIN` tenant-scoped), while no user-scoped `MASTER_SPEC §146` `Account data` export endpoint exists.
2. **Audit storage requires `Organization.id` (`prisma/schema.prisma`)**:
   - The sole audit table `AuditLog` defines `organizationId String` as a non-nullable foreign key to `Organization` (`onDelete: Cascade`).
   - Verified accounts (`User.verifiedAt != null`) with **0 active memberships** cannot record an `AuditLog` row at all without an uncoordinated schema migration.
   - Verified accounts with **1 or more memberships** cannot safely log personal account export events into any tenant `AuditLog`, because doing so exposes a user's personal activity to another workspace's `OWNER`/`ADMIN` users (visible in `/operations/audit` and `/operations/audit-export`) and breaks tenant isolation.
   - `docs/SECURITY.md` also explicitly lists `"comprehensive auth event auditing"` as open shared work.
3. **No shared step-up reauthentication model on `Session` (`prisma/schema.prisma`)**:
   - `Session` currently contains only `{ id, tokenHash, userId, expiresAt, createdAt }`.
   - `AuthController.changePassword` verifies `currentPassword` inline on a credential-mutation `POST`, whereas no shared `reauthenticatedAt` timestamp or step-up session guard exists for read-only sensitive personal exports (`GET`) without a coordinated `Session` schema/auth change.

## Coordinated Prerequisites Required to Unblock Live Endpoint

1. **User/auth audit persistence (schema coordination)**: Add a dedicated user-scoped / auth audit table (or coordinated nullable-organization audit schema with explicit actor/event constraints) in `prisma/schema.prisma` with an approved Prisma migration.
2. **Step-up reauthentication control (schema + auth coordination)**: Add `reauthenticatedAt` (or a dedicated step-up verification primitive) on `Session` plus a shared recent-reauth guard so read-only personal export requires fresh password verification without conflating `GET` semantics.
3. **Shared throttling policy**: Register dedicated Redis per-user personal export rate-limiting keys aligned with `AuthController` throttling windows.

## Isolated Contract Deliverable

`packages/core/personal-export.ts` and `tests/personal-account-export-contract.test.ts` define and verify the target pure contract without schema changes or unauthenticated/unaudited shortcuts:

- **Session-only actor binding** (`parsePersonalExportRequestParams`): rejects `userId`, `actorId`, `organizationId`, `tenantId`, `includeRevoked`, `includeWorkspaceData`, or any unknown query/body fields.
- **Fail-closed preconditions** (`assertPersonalExportPreconditions`): requires authenticated `userId` + `sessionId`, verified email (`verifiedAt`), fresh `reauthenticatedAt` within `MAX_STEP_UP_REAUTH_AGE_MS` (5 minutes), and un-aborted `AbortSignal`.
- **Explicit allowlist & isolation** (`projectPersonalAccountExport`):
  - **Included (`MASTER_SPEC §146` Account data)**: caller's own `{ id, email, name, verifiedAt, createdAt }` and active memberships `{ organizationId, organizationName, organizationCreatedAt, role, joinedAt }` sorted deterministically up to `MAX_PERSONAL_MEMBERSHIPS` (`500`).
  - **Excluded**: workspace payloads (`Content`, `Campaign`, `Analytics`, `Assets`, `Brand`), revoked/deleted memberships, other users' records, `passwordHash`, `tokenHash`, `token`, `secret`, `sessionId`, OAuth credentials, and billing/credit ledgers (`FORBIDDEN_PERSONAL_EXPORT_FIELDS`).
- **Bounded checksummed output & cleanup** (`serializePersonalAccountNdjson`): emits NDJSON (`manifest`, `account`, `membership*`, `complete`) with `Cache-Control: private, no-store`, `MAX_PERSONAL_EXPORT_BYTES` (`1 MiB`), raw-byte SHA-256 over preceding lines, explicit non-authentication notice (`checksumNote`), cancellation checks, and guaranteed `onCleanup` execution in `finally`.
