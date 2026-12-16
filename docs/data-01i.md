# DATA-01I: Protected Workspace NDJSON Export Verification & Cancellation

## Scope

Hardens workspace data export in `apps/web/app/operations-workspace.tsx` by reusing the streaming verification primitives in `apps/web/app/ndjson-export-verifier.ts` and `parseNdjsonDownloadFilename` in `apps/web/app/operations-governance-helpers.ts`, without altering backend export endpoints or removing existing payload/redaction guarantees.

## Verification & Protection Controls

1. **Workspace NDJSON Envelope & Counts (`verifyWorkspaceExportResponse`)**:
   - Verifies line 1 is `{ type: "manifest", data: { schemaVersion: 1, organizationId, createdAt } }` bound strictly to the active workspace.
   - Tracks per-type counts in a compact scalar map (without retaining parsed AST arrays) and verifies `complete.data.counts` matches every observed record type including `manifest: 1`.
   - Rejects intermediate records carrying a foreign `organizationId`, wrong `workspace.id`, or restricted unredacted credential/internal storage keys (`passwordHash`, `tokenHash`, `runToken`, `accessTokenCiphertext`, `refreshTokenCiphertext`, `uploadSessionCiphertext`, `operationKey`, `requestHash`, `requestKey`, `objectKey`, `outputKey`, `thumbnailKey`, `captionsKey`).
2. **64 MiB Size Bound & Exact Raw-Byte SHA-256**:
   - Enforces the `64 MiB` (`DEFAULT_MAX_WORKSPACE_EXPORT_BYTES`) pre-flight `Content-Length` and streaming byte cap plus per-line (`4 MiB`) bounds.
   - Hashes exact raw UTF-8 wire bytes preceding the unique terminal `complete` line (including `\n` newlines) before allocating any download `Blob` URL, rejecting truncated streams, duplicate completions, trailing bytes, malformed JSON/UTF-8, wrong workspace, count mismatches, and digest mismatches.
3. **Cancellation, Rate Limit & Duplicate-Click Guards**:
   - Uses `AbortController`, synchronous `exportingRef` duplicate-click locking, workspace scope matching (`scopeRef`), unmount cleanup, and `401`/`403` `onDenied` cancellation to abort stale/unauthorized downloads immediately.
   - Surfaces `429` cooldown messages and validation failures in a dedicated `role="alert"` banner inside the Export panel with a keyboard-accessible **Retry workspace export** button, sanitizes server `Content-Disposition` filenames, revokes `Blob` URLs cleanly, and states explicitly that SHA-256 checksums detect transfer corruption or tampering rather than authenticating the sender.
