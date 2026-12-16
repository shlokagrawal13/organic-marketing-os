> Historical branch handoff. DATA-01L resolves the integration prerequisites below. See [current behavior](DATA_GOVERNANCE.md).

# DATA-01K Status & Independent Fallback Report

## DATA-01K Dependent UI Status

**Skipped cleanly without wiring unreviewed or stubbed endpoints.**
`DATA-01J` is blocked on shared `prisma/schema.prisma` and authentication coordination (`AuditLog.organizationId` non-nullable FK + lack of shared user/auth audit table and `Session.reauthenticatedAt` step-up state — see `docs/data-01j.md` on `data-01j`). Consistent with queue instructions (_"If J is blocked, skip dependent wiring and do the fallback"_), `apps/web/app/account-security-panel.tsx` was left untouched and the **Independent fallback** task was completed on `data-01k` from `origin/main`.

## Independent Fallback Deliverables

1. **Legacy Caller Inventory & Migration Guide**: [docs/data-01-legacy-cleanup-migration.md](./data-01-legacy-cleanup-migration.md)
   - Full repository inventory of `retention-prune`, `reconcile-assets`, `retention-review`, and `reconcile-archived-assets` routes, UI callers, disposable tests, and documentation references.
   - Explicit identification of **unknown external callers** (third-party scripts, cron/webhook workflows, operational `curl` playbooks) that static repo search cannot enumerate.
   - Non-destructive deprecation posture: zero endpoints removed, no automated schedule enabled, no live data or remote media touched.
2. **Disposable HTTP Regression Tests**: `tests/integration/data-governance-cleanup-regression.test.ts`
   - **Role loss mid-workflow**: `OWNER` downgraded to `EDITOR` (`403`) or `ADMIN` removed from workspace (`404`) between preview and execute -> zero rows deleted, zero audit entries written for both `retention-review` and `reconcile-archived-assets`.
   - **Cross-workspace batch isolation**: multi-tenant `OWNER` cannot apply `Org A`'s `previewHash` against `Org B` (`409`); executing `Org A` leaves `Org B`'s eligible retention rows, assets, and financial records intact.
   - **Newly referenced assets after preview**: validates `409 Conflict` invalidation and exclusion on subsequent preview across previously uncovered reference paths: `RenderInput`, `MediaGeneration.assetId`, `RenderJob.options.musicAssetId`, and `RenderJob.snapshot.scenes`.
   - **Legal hold / lease & reservation changes**: validates `423 Locked` + `lastReleaseId` `409 Conflict` across legal hold enable/release on `reconcile-archived-assets`, preservation of `CreditReservation` / `CreditAccount` / `CreditEntry` rows during retention execution, and newly added `PublicationSchedule` / `PublicationIntent` / `Invitation` invalidation mid-review (`409`).
