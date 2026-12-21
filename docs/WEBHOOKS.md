# Webhook Architecture & Idempotent Event Inbox (WEBHOOKS-01A-C)

`packages/core/webhooks.ts`, `apps/api/src/webhooks.ts`, and `apps/web/app/webhooks-panel.tsx` expose a read-only workspace inspection surface and dry-run validator for `docs/MASTER_SPEC.md` Section 65 (`65. WEBHOOKS`) over existing idempotent database records, without altering `BillingEvent` signatures or adding outbound webhook delivery workers.

## Domain Coverage Matrix

- **Payment events (`PAYMENT`)**: Signed raw-body Stripe & HMAC-SHA256 test inbox (`BillingEvent` unique `(provider, externalId)`, 5-minute replay tolerance, payload hash conflict `409`).
- **Rendering completion (`RENDERING`)**: Worker completion transitions & `Notification.eventKey` deduplication keyed by `RenderJob` unique `(organizationId, requestKey)`.
- **Publishing events (`PUBLISHING`)**: Single-attempt dispatch state machine keyed by `PublicationAttempt` `(organizationId, requestKey)` with explicit non-replay on `UNKNOWN`.
- **AI provider callbacks (`AI_MEDIA`)**: Durable worker polling & `MediaGeneration` `(organizationId, requestKey)` ledger; third-party async push webhooks remain unconfigured.
- **Social platform events (`SOCIAL`)**: PKCE single-use state OAuth callbacks (`SocialConnection`); live subscriber platform push events remain open.

## Endpoints & Security Boundaries

- `GET /api/workspaces/:organizationId/webhooks/overview` — Restricted to `OWNER` & `ADMIN` (`EDITOR`, `CREATOR`, `ANALYST`, `CLIENT` denied with `403`, cross-tenant `404`). Strips raw `payload`, `signingSecret`, `externalId`, `runToken`, `providerRequestId`, `outputKey`, and token ciphertexts. Uses exact workspace SQL counts for `summary` and `domainMatrix` even when the paginated event table is capped at 250 items per domain / 50 social connections, explicitly disclosing `coverage` when capped, and labels unattributed media callbacks `internal-media-worker` rather than assuming a vendor.
- `POST /api/workspaces/:organizationId/webhooks/verify` — Stateless dry-run validator (`HTTP 200`) verifying HMAC-SHA256 signatures (`timingSafeEqual`), 300-second replay windows, stored idempotency hashes, and HTTPS SSRF destination bounds (blocking non-HTTPS, credentials in URLs, `localhost`, single-label hosts, RFC1918, `169.254.0.0/16`, `100.64.0.0/10`, and private/loopback IPv6 literals). Never stores or echoes `signingSecret`.
- `GET /api/workspaces/:organizationId/webhooks/export` — Audited (`webhooks.exported`) JSON or CWE-1236 formula-safe UTF-8 BOM (`0xEF 0xBB 0xBF`) CSV export with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`; browser exports and verifier requests abort cleanly on domain filter changes, access loss, or panel unmount.

## Access-loss, simulator guard, and error-sanitization hardening (`webhooks-access-review`)

- `webhooks-panel.tsx` and pure helpers in `webhooks-panel-helpers.ts` handle `401` (session expired), `403` (restricted to owners/admins), and `404` (workspace unavailable) consistently across overview `GET`, dry-run verify `POST`, and both CSV and JSON exports.
- Access loss only triggers when the failing request still matches the active workspace/scope, preventing stale responses from a prior workspace from calling `onDenied` on the new workspace. On access loss it aborts sibling requests, clears private simulator inputs (`signingSecret`, `signatureHex`, `timestampInput`, `destUrl`, `idemKey`, `rawPayload`, `verifyProvider`), verification results, cached rows, filters, errors, and export notices, calls `onDenied`, and provides a discriminated accessible fallback view when rendered standalone.
- Switching workspaces (`base`) resets simulator inputs, `domainFilter`, and `skip` cleanly. Synchronous `exportLockRef` and `verifyLockRef` prevent duplicate clicks, CSV responses require `text/csv` content types (failing closed on HTML proxy pages), JSON/overview/verify payloads validate shape before rendering/downloading, `signingSecret` and `signatureHex` disable browser autocomplete, errors are strictly allowlisted via `sanitizeUserFacingError` (`COMMON_SAFE_UI_ERRORS` + `WEBHOOKS_SAFE_ERRORS`), and `Retry` sits outside `<span role="alert">` and replays only `GET /webhooks/overview`.
