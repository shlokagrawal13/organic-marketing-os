# DATA-01H: Pre-Download Verification of Audit Compliance NDJSON

## Scope

Strengthens client-side audit compliance export in `apps/web/app/operations-governance-panel.tsx` via bounded streaming validation in `apps/web/app/ndjson-export-verifier.ts` and `buildAuditExportExpectation` in `apps/web/app/operations-governance-helpers.ts`, preserving integrated scope, role (`401`/`403` `onDenied`), and cancellation guards.

## Verification Checks Performed Before Creating a Download URL

1. **Streaming Byte Framing & Memory Bound**: Reads the HTTP response via `ReadableStream<Uint8Array>` line-by-line (capped per single line and overall size), decodes each line with fatal UTF-8 validation (`TextDecoder("utf-8", { fatal: true })`), and avoids retaining parsed row arrays or full-file UTF-16 strings so large exports remain bounded.
2. **Manifest & Active Scope Checks**: Confirms line 1 is `{ type: "manifest", format: "audit-ndjson" }` matching the active workspace `organizationId` and exact applied `action` / UTC `startDate` / UTC `endDate` filters with no unexpected filter attributes.
3. **Row Structure & Order**: Confirms every intermediate record is `{ type: "auditLog", data: ... }` with valid string `id`, matching `organizationId`, `action`, `createdAt`, optional `actorId`/`entityId`, and adherence to active action prefix and UTC time window.
4. **Terminal Record & Raw-Byte SHA-256 Digest**: Hashes exact received UTF-8 bytes of the manifest and all `auditLog` rows (including exact `\n` newlines) incrementally via `StreamingSha256`, verifying that a unique terminal `{ type: "complete", data: { count, sha256 } }` line matches both the downloaded row count and the raw-byte digest, rejecting truncated streams, duplicate completions, reordered records, malformed JSON, CRLF tampering, and trailing data before creating any `Blob` URL.
5. **Post-Validation Scope Recheck & Honest Messaging**: Re-verifies request signal, workspace/filter scope, and pending filter state after asynchronous verification completes. Displays accessible `role="alert"` errors with a dedicated **Retry audit export** button (without hiding the table), and notes clearly that SHA-256 checksums detect transfer corruption or tampering rather than authenticating the sender.

## Verification Coverage

- Unit tests: `tests/ndjson-export-verifier.test.ts` and `tests/operations-governance-ui.test.ts`.
- Browser Playwright tests: `tests/ui/operations.spec.ts` and `tests/ui/operations-governance.spec.ts` (`DATA-01H` test covering real API fixtures, Unicode, empty results, tampered digest, truncated stream, duplicate completion, wrong workspace, mid-verification filter edit, permission loss, and retry).
