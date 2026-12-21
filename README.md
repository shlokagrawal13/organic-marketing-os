# Organic Marketing OS

Organic Marketing OS is a workspace for planning content, creating videos, and managing publishing workflows. Shlok Agrawal founded the project and leads product and engineering.

## Start here

- [Set up the local development environment](docs/SETUP.md). The Docker setup uses local services and does not require a production account.
- [Read the contribution guide](CONTRIBUTING.md) before proposing a change.
- [See the project architecture](docs/ARCHITECTURE.md) and [test strategy](docs/TEST_STRATEGY.md).
- [Check the current handoff](START_HERE.md) and [CI runs](../../actions) for the latest engineering status. Passing CI is not proof of a production deployment.

The engineering history below is retained for reference.

## Current recovery continuation — RECOVERY-01E

Actual physical PostgreSQL backup verification and named-target WAL recovery now have an isolated native fixture and CI step, including corrupt-base/missing-WAL/missing-target controls. See [status](PROJECT_STATUS.md) and [procedure/evidence](docs/POSTGRES_PHYSICAL_PITR.md). All three exact-source CI jobs remain required. Full product acceptance remains partial; CI verifies and does not deploy.

## Current recovery continuation — RECOVERY-01D

Private-object restore now has an acknowledged-write failure probe, guarded residual cleanup/retry and verified application-start gate in the disposable harness. Require all three exact-source CI jobs and fourteen complete Compose phases. See [status](PROJECT_STATUS.md) and [procedure/evidence](docs/PRIVATE_OBJECT_RESTORE_RECOVERY.md). Full product acceptance remains partial; CI verifies and does not deploy.

## Current recovery continuation — RECOVERY-01C

The disposable verifier now rejects corrupt/incomplete cross-store backups before destructive actions and checks fresh-Redis queued/uncertain/private-output recovery plus worker restart. Full acceptance requires all three jobs on the published source. See [current status](PROJECT_STATUS.md) and [scope/evidence](docs/CROSS_STORE_BACKUP_QUEUE_RECOVERY.md). Source ZIPs are not database/media backups; full product acceptance remains partial.

## Current verification continuation — RECOVERY-01B

Native populated Prisma upgrades and interrupted migration/resolve/retry fixtures are locally verified. The pipeline now requires core, complete Compose/atomic cross-store restore, and native populated upgrade jobs on the same published commit. See [current status](PROJECT_STATUS.md) and [native upgrade scope](docs/NATIVE_PRISMA_UPGRADE_RECOVERY.md). A source ZIP is not a database/media backup; full product acceptance remains partial.

## Current continuation — RECOVERY-01A, 2026-10-19 IST

Native PostgreSQL17.11 interruption tests reproduced partial restore under `--exit-on-error` alone (two visible fixture tables after backend termination). `--single-transaction` rolled restored relations back to zero; clean retry restored all synthetic rows, preserved source rows and cleaned up the isolated tmpfs/no-network container. Five focused fixture guards and actual Compose configuration passed; all 25 protected master/migration hashes are unchanged.

The full Compose verifier now checks the native dump hash, runs both interruption controls on its separately owned restore database and uses an atomic final restore before the retained private-media/tenant/SMTP/application checks. Current full local MinIO is network-blocked (normal proxy CONNECT403); full populated app/MinIO acceptance must pass in BOTH exact-source core/Compose CI jobs. No future CI result is claimed by this source checkpoint.

Preceding main `060a7d1` passed both jobs in run `39177109393`:270 unit,38 HTTP,28 browser,5 recovery,24 migrations,44 readability samples,zero audits,all ten Compose phases and five restored private objects. Its final receipt is retained in `docs/qa/native01a-native-ci-evidence.json`. This increment adds one safety regression (expected core total271); current core results are read separately.

Next: publish current source and inspect/fix both exact-source CI jobs, then RECOVERY-01B populated native predecessor upgrade and interrupted migration/retry audit. PITR, other interruption boundaries, in-flight backup/queue recovery, live/deployed providers and full master acceptance remain open. CI verifies and does not deploy.

Evidence: `docs/POSTGRES_RESTORE_INTERRUPTION.md`, `docs/qa/recovery01a-evidence.json`, `docs/qa/recovery01a-postgres-interruption-evidence.json`. Earlier entries retain historical scopes.

## NATIVE-01A initial Compose CI and isolation follow-up — 2026-10-19 IST

Initial published source `7c624d5` passed the complete disposable Compose/native-restore job `117820808071` in run `39176723245`: all nine persistent services, real render, real fixture SMTP, source volumes deleted before restore, native PostgreSQL and five private objects restored into a different project, matching record counts/rows and media hashes, tenant/anonymous isolation and cleanup. The local full-Compose network block remains distinct from this independent CI execution.

The follow-up removes inherited shell database/S3/Compose variables before fixture interpolation; four safety regressions and actual configuration with conflicting dummy parent secrets pass. MinIO release copyright/short-commit build metadata is corrected. These newer changes require BOTH core and Compose jobs on their own exact published commit; read latest Git/Actions. Initial core CI was still running at this receipt's capture, so no whole-run/final-source green claim is made here. Details: `docs/qa/native01a-initial-compose-ci-evidence.json` and `docs/COMPOSE_NATIVE_VERIFICATION.md`.

After exact-source CI, next is RECOVERY-01 interruption/upgrade/PITR and wider recovery audit. Quiesced synthetic restore does not close live/deployed or full master acceptance. The pipeline verifies and does not deploy.

## Current continuation — NATIVE-01A, 2026-10-19 IST

Disposable full-Compose/native-restore verification is implemented. The verifier builds actual migration/runtime/MinIO images; starts all nine persistent services; checks auth, tenant isolation, private upload/range, real FFmpeg render, idempotency, no-key failure and Mailpit delivery; removes the source fixture volumes; then restores a native PostgreSQL dump and checksummed private objects into a different stack and verifies records/media/access through the app.

Local evidence: both application image stages built; four new fixture-safety tests and actual isolated Compose configuration passed; all 25 protected master/migration hashes are unchanged. Full local MinIO build is explicitly blocked by the network allowlist (`storage.googleapis.com` 403). A separate ordinary GitHub Actions job now runs the full disposable Compose/restore acceptance alongside unchanged core checks. Read the exact current Git/Actions result and its complete-mode sanitized report before claiming full acceptance; no CI result is claimed in advance by this source checkpoint.

Prior RESEARCH-01I source `d42a3bb` passed exact-source native run `39174119655` (266 unit,38 HTTP,28 browser,5 recovery; builds,24 migrations,44 readability samples,populated archive restore,zero audits). Its closure is retained in `docs/qa/research01i-native-ci-evidence.json`. Current expected core unit count is 270 with the four added isolation tests; current core CI evidence must be read separately.

Next: finish standing-authorized publication and inspect BOTH exact-source CI jobs, fixing failures. After complete fixture startup/restore acceptance, continue RECOVERY-01 interrupted restore/upgrade and broader native recovery audit. Live-provider/deployed acceptance, broader research, PITR/in-flight recovery and full master acceptance remain open. CI verifies and does not deploy.

Evidence and procedure: `docs/COMPOSE_NATIVE_VERIFICATION.md`, `docs/qa/native01a-evidence.json`. Earlier entries retain their dated historical scopes.

## Current continuation — RESEARCH-01I, 2026-10-19 IST

Optional industry/trend interpretations are locally verified: source-scoped topic, observed pattern, business relevance, proposed opportunity, explicit missing/recorded counter-signals and assumptions. All six research categories now support structured manual interpretation. Historical library status and observation freshness are labeled separately. Existing current/historical/evergreen/emerging/expired classification, review and observation expiry remain enforced; recency does not establish measured momentum or a forecast. Missing counter-signals are not proof that contrary evidence is absent.

Fresh local verification: API/web builds; 266 unit/export, 38 native HTTP, 28 production browser and 5 recovery cases; 24 fresh migrations; 44 readability samples; populated mixed-insight/industry-counter-signals/calendar/empty-list/legacy/selection/coverage/reference archive restore; both audits with zero vulnerabilities. All 25 protected master/migration hashes unchanged; no migration, dependency or pipeline changes.

This checkpoint records local verification. Read latest Git/Actions for its standing-authorized source publication and own exact-commit CI. Predecessor main `e1cbab4` passed run `39159687691` (260/37/26/5); its native receipt is retained in `docs/qa/research01h-native-ci-evidence.json`.

RESEARCH-01 remains Partial. Manual patterns and opportunities do not establish verified trends, momentum, market size, forecasts, factual/semantic quality or effectiveness. No live source tracking occurred. Live provider/deployed acceptance, native PostgreSQL/private-media cross-store recovery and full master acceptance remain open. CI verifies and does not deploy.

Next: finish/read exact-source publication and CI, fixing any failure; then NATIVE-01 complete disposable Compose/MinIO startup and native populated PostgreSQL/private-media restore readiness audit. Recheck available infrastructure and preserve populated services.

Evidence: `docs/INDUSTRY_TREND_INSIGHTS.md`, `docs/qa/research01i-evidence.json` and `docs/qa/research01i-unit-receipts.json`. Earlier entries retain their historical scopes.

## Current continuation — RESEARCH-01H, 2026-10-19 IST

Optional seasonal/calendar interpretations are locally verified: manual event classification, cultural context, business relevance, proposed opportunity and assumptions; explicit unknown dates/zone or declared inclusive local date window. Impossible/reversed dates and invalid named zones are rejected. Ended declared windows withdraw evidence at capture, execution and provider boundary without rewriting history. Unknown timing remains a research hypothesis requiring confirmation before scheduling.

Fresh local verification: API/web builds; 260 unit/export, 37 native HTTP, 26 production browser and 5 recovery cases; 24 fresh migrations; 44 readability samples; populated mixed-insight/unknown-and-declared-calendar/empty-list/legacy/selection/coverage/reference archive restore; both audits with zero vulnerabilities. All 25 protected master/migration hashes are unchanged; no migration, dependency or pipeline changes.

This checkpoint records local verification. Read latest Git/Actions for its standing-authorized source publication and own exact-commit CI. Predecessor main `324f1fe` passed run `39156593160` (254/36/24/5); its native receipt is retained in `docs/qa/research01g-native-ci-evidence.json`.

RESEARCH-01 remains Partial. Event classification is not verified holiday/recurrence/custom or measured demand. No automatic calendar ingestion or scheduling occurred. Live provider/deployed acceptance, factual/semantic quality, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. CI verifies and does not deploy.

Next: finish/read exact-source publication and CI, fixing any failure; then RESEARCH-01I bounded industry/trend opportunity audit from master sections 18–19, preserving temporal distinctions, manual provenance, selection, coverage and assumptions.

Evidence: `docs/SEASONAL_CALENDAR_INSIGHTS.md`, `docs/qa/research01h-evidence.json` and `docs/qa/research01h-unit-receipts.json`. Earlier entries retain their historical scopes.

## Current continuation — RESEARCH-01G, 2026-10-19 IST

Optional audience/community interpretations are locally verified. Audience scope and observed need retain optional interests/questions/pain-points as explicit empty lists when missing; community context, declared signal, observed theme and proposed content test retain assumptions. The actual provider and research/audience/community agent traces use the same frozen source context. Review, revision, tenant, expiry, latest-100, 10-source and 24,000-byte gates remain enforced.

Fresh local verification: API/web builds; 254 unit/export, 36 native HTTP, 24 production browser and 5 recovery cases; 24 fresh migrations; 44 bounded readability samples; populated predecessor/SEARCH/AUDIENCE/COMMUNITY/empty-list archive restore; both dependency audits with zero vulnerabilities. All 25 existing master/migration hashes are unchanged; no migration, dependency or pipeline changes.

This checkpoint records local verification. Its standing-authorized source publication and own exact-commit CI must be read from latest Git/Actions before completion is claimed. The predecessor main `e9c0b09` passed run `39150525720` (249/35/22/5); its native receipt is retained in `docs/qa/research01f-native-ci-evidence.json`.

RESEARCH-01 remains Partial. Source-scoped interpretations do not establish population-wide interests, measured frequency/sentiment, personal profiles or factual/semantic quality. No interactions are collected or responses sent. Live/provider/deployed acceptance, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. CI verifies and does not deploy.

Next: finish/read this increment's exact-source publication and CI, fixing any failure; then RESEARCH-01H bounded seasonal/calendar-context audit from master sections 22–23, preserving manual event/date/timezone uncertainty, source review, market/language selection, coverage and assumptions.

Evidence: `docs/AUDIENCE_COMMUNITY_INSIGHTS.md`, `docs/qa/research01g-evidence.json` and `docs/qa/research01g-unit-receipts.json`. Earlier entries retain their historical scopes.

## Current continuation — RESEARCH-01F, 2026-10-18 UTC

Optional structured competitor/search insights are locally verified. A reviewed manual source can retain competitor theme/format/positioning/opportunity/differentiation or proposed search query/intent/keywords/questions/answer angle, always with explicit assumptions. Insight-only edits clear acceptance; captured analysis stays immutable and shares the existing tenant, revision, expiry, latest-100, 10-source and 24,000-byte gates. Old/null records preserve their earlier evidence fingerprints.

Fresh local verification: API/web builds; 249 unit/export, 35 native HTTP, 22 production browser and 5 recovery cases; 24 fresh migrations; 44 bounded readability samples; populated predecessor/structured-insight archive restore; both audits with zero vulnerabilities. All 24 pre-existing master/migration hashes are unchanged. Source ZIP integrity is verified separately.

This checkpoint records local verification, not future CI success. Standing-authorized source publication and its own exact-commit CI must be read from the latest Git/Actions before completion is claimed. The previous final main `35557b2` passed run `39139191945` (242/33/20/5); its closure receipt is now retained in `docs/qa/research01e-final-ci-evidence.json`.

RESEARCH-01 remains Partial. Insights are analyst interpretations; no source retrieval, measured demand, factual/relevance or semantic no-copy acceptance occurred. Live/provider/deployed acceptance, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. CI verifies and does not deploy.

Next: finish/read this increment's exact-source publication and CI, fixing any failure; then RESEARCH-01G bounded structured audience/community insights from master sections 18 and 47, preserving source/review/selection/coverage and assumptions.

Evidence: `docs/STRUCTURED_RESEARCH_INSIGHTS.md`, `docs/qa/research01f-evidence.json` and `docs/qa/research01f-unit-receipts.json`. Earlier entries below retain their original scopes.

## Current HTTP/browser fixture follow-up — 2026-10-18 IST

RESEARCH-01E application source `0378110432b954c93631f0851f9ee182413589a1` remains native-verified by run `39134469984`. After the recorded browser bootstrap timeout, follow-up run `39137826516` passed 242 unit cases but stopped at 32/33 HTTP cases: the existing media test received a 429 response instead of Gujarati captions. Browser/recovery were not run in that attempt.

A shared guarded fixture-budget helper now resets inherited counters before the independent media, research and policy browser fixtures. The regression verifies real auth/API 429 responses at the normal 40/600 budgets and restored authenticated navigation after fixture reset. Production code, rate limits, timeouts and assertions remain unchanged. Fresh complete native verification passed 33 HTTP, 20 browser and 5 recovery cases.

This newer fixture/evidence commit requires its own full CI; read the latest HEAD in Git/Actions. No success is claimed in advance. The earlier browser response remains unobserved because its artifact bytes were inaccessible; the deterministic reproduction and this explicit media HTTP 429 are distinguished in `docs/qa/research01e-api-fixture-followup.json` and the earlier receipt. Next remains RESEARCH-01F structured competitor/search insights. Full live/factual/master acceptance remains open.

## Current CI fixture follow-up — 2026-10-18 IST

RESEARCH-01E application source `0378110432b954c93631f0851f9ee182413589a1` remains verified by native Actions run `39134469984` (242 unit, 33 HTTP, 19 browser, 5 recovery; builds, readability, audits and populated coverage restore passed). Later continuity run `39135793894` passed units/HTTP but stopped at 18/19 browser cases when the existing YouTube review test lost navigation after reload; recovery did not run in that attempt.

Auth-budget exhaustion deterministically reproduced the missing-navigation state (429); resetting only the isolated fixture buckets restored the same session and navigation (200). A guarded shared auth/API reset now isolates the affected browser fixtures, and a new regression case retains the normal runtime limiter assertion. The exact failed CI response remains unobserved because its artifact bytes were blocked by proxy 403; the detailed receipt distinguishes that gap from the reproduced mechanism.

Fresh complete native follow-up: 33 HTTP, 20 production browser and 5 recovery cases passed. Production code, runtime rate limits, timeouts and verification steps are unchanged. This fixture/evidence follow-up requires its own full CI; read the newer HEAD in Git/Actions. No follow-up CI success is claimed in advance. See `docs/qa/research01e-ci-fixture-followup.json`. Next remains RESEARCH-01F structured competitor/search insights; full live/factual/master acceptance remains open.

## Current continuation — RESEARCH-01E published native CI, 2026-10-18 IST

RESEARCH-01E source is public on main at `0378110432b954c93631f0851f9ee182413589a1` (tree `837efee7163de4c2a6eedf041420852c87a9b2ca`); all 35 published paths and the full tree matched local verification. Exact-source native Actions run `39134469984` passed: 242 unit/export, 33 HTTP, 19 production browser and 5 recovery cases. Builds, readability, migrations, restore and both audits passed.

RESEARCH-01E adds bounded research coverage and missing-data explanations. The latest-100 matching window records eligibility/rejection and source/byte omission counts, with one lookahead flag. Immutable capture counts and current category gaps reach the actual provider and trace. The viewer explains bounded scope and exclusions without exposing omitted source bodies; older jobs retain unknown coverage. Export and populated restore preserve the metadata without changing migrations.

Fresh verification: API/web production builds, 242 unit/export cases, 33 native HTTP cases, 19 production browser cases, 5 recovery cases, 23 unchanged migrations, 44 bounded readability samples, populated PGlite restore including coverage/selection/recommendation context, and both zero-vulnerability dependency audits.

Coverage describes source counts inside a bounded capture window; it does not establish completeness, truth, rights, quality, relevance or semantic entailment. No source retrieval or live trend/competitor/search measurement occurred. Live source/provider/deployed acceptance, wider research and POLICY-01, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. CI verifies and does not deploy.

This continuity/evidence commit follows the native-verified application source. Read Git/Actions for its own newer HEAD and follow-up CI result; this receipt does not claim that follow-up result in advance. Local receipts/screenshots are verified separately. CI artifact bytes were not independently inspected; see the native receipt for the observed download limitation.

Next: Continue RESEARCH-01F: audit and implement the next bounded structured competitor/search insight slice from master sections 20–21. Preserve manual-source provenance, tenant/revision/review gates, frozen selection/coverage and explicit assumptions; run full verification, push and inspect exact-commit CI. Live adapters, semantic/factual-quality acceptance and full master acceptance remain open.

Evidence: `docs/RESEARCH_COVERAGE.md`, `docs/qa/research01e-evidence.json` and `docs/qa/research01e-native-ci-evidence.json`.

## Current continuation — RESEARCH-01E local verification, 2026-10-18 IST

RESEARCH-01E adds bounded research coverage and missing-data explanations. The latest-100 matching window records eligibility/rejection and source/byte omission counts, with one lookahead flag. Immutable capture counts and current category gaps reach the actual provider and trace. The viewer explains bounded scope and exclusions without exposing omitted source bodies; older jobs retain unknown coverage. Export and populated restore preserve the metadata without changing migrations.

Fresh verification: API/web production builds, 242 unit/export cases, 33 native HTTP cases, 19 production browser cases, 5 recovery cases, 23 unchanged migrations, 44 bounded readability samples, populated PGlite restore including coverage/selection/recommendation context, and both zero-vulnerability dependency audits.

Coverage describes source counts inside a bounded capture window; it does not establish completeness, truth, rights, quality, relevance or semantic entailment. No source retrieval or live trend/competitor/search measurement occurred. Live source/provider/deployed acceptance, wider research and POLICY-01, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. CI verifies and does not deploy.

This checkpoint is locally verified; standing-authorized source publication and exact-commit native CI are pending. Earlier entries below retain historical scopes.

Next: Continue RESEARCH-01F: audit and implement the next bounded structured competitor/search insight slice from master sections 20–21. Preserve manual-source provenance, tenant/revision/review gates, frozen selection/coverage and explicit assumptions; run full verification, push and inspect exact-commit CI. Live adapters, semantic/factual-quality acceptance and full master acceptance remain open.

Evidence: `docs/RESEARCH_COVERAGE.md`, `docs/qa/research01e-evidence.json`.

## Current continuation — RESEARCH-01D published native CI, 2026-10-18 IST

RESEARCH-01D source is public on main at `0dbefdfd30526d33d3d14f85b43e741e266a547d` (tree `fefa4c2bc939db77edb564afdcaa36991ec082ea`); all 36 published paths and the full tree matched local verification. Exact-source native Actions run `39130392281` passed: 239 unit/export, 32 HTTP, 18 production browser and 5 recovery cases. Builds, readability, migrations, restore and both audits passed.

RESEARCH-01D adds explicit bounded category/market/language filters to strategy requests. The tenant query filters before the latest-100 limit; canonical choices freeze in job snapshots and actual provider/trace context. Reviewers see captured filters independently of later form changes. Empty matches remain missing research/assumptions; old snapshots remain readable. Export and populated restore retain the criteria without migration changes.

Fresh verification: API/web production builds, 239 unit/export cases, 32 native HTTP cases, 18 production browser cases, 5 recovery cases, 23 unchanged migrations, 44 bounded readability samples, populated PGlite restore including research selection and recommendation/run/step reference JSON, and both zero-vulnerability dependency audits.

Selection restricts a bounded input window and does not rank relevance or consider every library entry. Manual source declarations and excerpt matching do not establish truth, rights, source quality or semantic entailment. Live research/provider/deployed acceptance, wider research and POLICY-01, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. CI verifies and does not deploy.

This continuity/evidence commit follows the native-verified application source. Read Git/Actions for its own newer HEAD and follow-up CI result; this receipt does not claim that follow-up result in advance. Local receipts/screenshots are verified separately. CI artifact bytes were not independently inspected; see the native receipt for the observed download limitation.

Next: Continue RESEARCH-01E: audit master research requirements against the retained manual intake, selection and recommendation review. Implement the next bounded source-coverage/missing-data explanation increment, preserving tenant/revision/expiry checks; verify, push and inspect exact-commit CI. Live adapters, relevance/factual-quality acceptance and full master acceptance remain open.

Evidence: `docs/STRATEGY_RESEARCH_SELECTION.md`, `docs/qa/research01d-evidence.json` and `docs/qa/research01d-native-ci-evidence.json`.

## Current continuation — RESEARCH-01D local verification, 2026-10-18 IST

RESEARCH-01D adds explicit bounded category/market/language filters to strategy requests. The tenant query filters before the latest-100 limit; canonical choices freeze in job snapshots and actual provider/trace context. Reviewers see captured filters independently of later form changes. Empty matches remain missing research/assumptions; old snapshots remain readable. Export and populated restore retain the criteria without migration changes.

Fresh verification: API/web production builds, 239 unit/export cases, 32 native HTTP cases, 18 production browser cases, 5 recovery cases, 23 unchanged migrations, 44 bounded readability samples, populated PGlite restore including research selection and recommendation/run/step reference JSON, and both zero-vulnerability dependency audits.

Selection restricts a bounded input window and does not rank relevance or consider every library entry. Manual source declarations and excerpt matching do not establish truth, rights, source quality or semantic entailment. Live research/provider/deployed acceptance, wider research and POLICY-01, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. CI verifies and does not deploy.

This checkpoint is locally verified; standing-authorized source publication and exact-commit native CI are pending. Earlier entries below retain historical scopes.

Next: Continue RESEARCH-01E: audit master research requirements against the retained manual intake, selection and recommendation review. Implement the next bounded source-coverage/missing-data explanation increment, preserving tenant/revision/expiry checks; verify, push and inspect exact-commit CI. Live adapters, relevance/factual-quality acceptance and full master acceptance remain open.

Evidence: `docs/STRATEGY_RESEARCH_SELECTION.md`, `docs/qa/research01d-evidence.json`.

## Current CI fixture follow-up — 2026-10-18 IST

RESEARCH-01C application source `689141d2ea14cb89bfdbf267d385867cda8bff71` remains native-verified by Actions run `39116498113` (237 unit, 31 HTTP, 18 browser, 5 recovery; restore, builds, readability and both audits passed). Its later evidence-only closure run `39126112183` passed 237 unit and 31 HTTP but stopped at 17/18 browser cases: Playwright rejected a datetime-local value ending in `:00` after Chromium normalized it to minutes. Recovery was not run in that failed attempt.

The browser fixture now always exercises zero seconds using canonical browser-local minute precision and checks the saved UTC value. The old failure was reproduced in UTC and Asia/Kolkata; the canonical input/UTC round-trip and all 6 native research browser cases passed. Only the test fixture and continuity/evidence changed; verification steps remain intact. This follow-up requires its own full CI: read the newer HEAD and its result from Git/Actions; no follow-up success is claimed here in advance. See `docs/qa/research01c-ci-fixture-followup.json`. The next implementation increment remains RESEARCH-01D source selection/filter criteria. Full product/live/semantic acceptance remains open.

## Current continuation — RESEARCH-01C published native CI, 2026-10-18 IST

RESEARCH-01C source is public on main at `689141d2ea14cb89bfdbf267d385867cda8bff71` (tree `115e80d858422042758eb5c6faaf6129e5e31e7a`); all 40 published paths and the full tree matched local verification. Exact-source native Actions run `39116498113` passed: 237 unit/export, 31 HTTP, 18 production browser and 5 recovery cases. Builds, readability, migrations, restore and both audits passed.

RESEARCH-01C adds structured recommendation source references and explicit assumptions. Deterministic checks bind source IDs, captured revisions and exact excerpts; invalid/missing references block approval. Approval rechecks current reviewer membership and cited live source acceptance/fingerprint/expiry. The UI displays matched excerpts, blocked findings or evidence-gap assumptions and gates Use idea on approval. Tenant export/restore preserves recommendation output and agent run/step reviews.

Fresh verification: API/web production builds, 237 unit/export cases (9 new reference cases), 31 native HTTP cases (4 new reference/approval cases), 18 production browser cases, 5 recovery cases, 23 unchanged migrations, bounded readability, populated PGlite restore including recommendation/run/step reference JSON, and both zero-vulnerability dependency audits.

Reference matching does not establish truth, source quality, relevance or semantic entailment, nor automatically validate every strategy field. All claims and assumptions need human review. Historical approvals are not retroactively certified or revoked after later source changes. Live research/provider/deployed acceptance, wider research and POLICY-01, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. CI verifies and does not deploy.

This continuity/evidence commit follows the native-verified application source. Read Git/Actions for its own newer HEAD and follow-up CI result; this receipt does not claim that follow-up result in advance. Local receipts/screenshots are verified separately. CI artifact bytes were not independently inspected; see the native receipt for the observed download limitation.

Next: Continue RESEARCH-01D: add explicit bounded research selection/filter criteria to strategy requests, with reviewer-visible category, market and language choices and immutable capture of those choices. Preserve tenant/revision/expiry checks and missing-data behavior; verify actual provider input and reviewer UX, then push and inspect exact-commit CI. Live source adapters, source-quality/semantic acceptance and full master acceptance remain open.

Evidence: `docs/STRATEGY_REFERENCE_REVIEW.md`, `docs/qa/research01c-evidence.json` and `docs/qa/research01c-native-ci-evidence.json`.

## Current continuation — RESEARCH-01C local verification, 2026-10-18 IST

RESEARCH-01C adds structured recommendation source references and explicit assumptions. Deterministic checks bind source IDs, captured revisions and exact excerpts; invalid/missing references block approval. Approval rechecks current reviewer membership and cited live source acceptance/fingerprint/expiry. The UI displays matched excerpts, blocked findings or evidence-gap assumptions and gates Use idea on approval. Tenant export/restore preserves recommendation output and agent run/step reviews.

Fresh verification: API/web production builds, 237 unit/export cases (9 new reference cases), 31 native HTTP cases (4 new reference/approval cases), 18 production browser cases, 5 recovery cases, 23 unchanged migrations, bounded readability, populated PGlite restore including recommendation/run/step reference JSON, and both zero-vulnerability dependency audits.

Reference matching does not establish truth, source quality, relevance or semantic entailment, nor automatically validate every strategy field. All claims and assumptions need human review. Historical approvals are not retroactively certified or revoked after later source changes. Live research/provider/deployed acceptance, wider research and POLICY-01, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. CI verifies and does not deploy.

This checkpoint is locally verified; standing-authorized source publication and exact-commit native CI are pending. Earlier entries below retain historical scopes.

Next: Continue RESEARCH-01D: add explicit bounded research selection/filter criteria to strategy requests, with reviewer-visible category, market and language choices and immutable capture of those choices. Preserve tenant/revision/expiry checks and missing-data behavior; verify actual provider input and reviewer UX, then push and inspect exact-commit CI. Live source adapters, source-quality/semantic acceptance and full master acceptance remain open.

Evidence: `docs/STRATEGY_REFERENCE_REVIEW.md`, `docs/qa/research01c-evidence.json`.

## Current continuation — RESEARCH-01B published native CI, 2026-10-18 IST

RESEARCH-01B bounded strategy research context source is public on main at `7ecc56363639141582032904ba2070484e3ca83a` (tree `33419fca5a7ba40c1a7282064ed90ac5b01d853a`). All 38 published paths and the full tree matched the locally verified source. Exact-source native Actions run `39110770249` succeeded: 228 unit/export, 27 HTTP, 16 production browser and 5 recovery cases. API/web builds, bounded readability, 23 fresh PostgreSQL migrations, Redis, populated upgrade/archive restore and both zero-vulnerability dependency audits passed.

Native job logs and artifact metadata/upload digest were checked. Independent artifact ZIP/digest/image-byte inspection is not claimed; see the native evidence record for the actual download limitation. Local unit receipts and desktop/dark/mobile screenshots are saved and verified separately.

Manual source entry, URL syntax checks and team acceptance do not establish source reachability, factual accuracy or rights. New strategy jobs consume bounded manual research snapshots; generated citation validity and live model quality remain unverified. RESEARCH-01 remains partial; wider trend/competitor/SEO/localization/calendar/community work is open. POLICY-01, live-source/provider/deployed production acceptance, native PostgreSQL plus private-media cross-store restore and full master acceptance remain open. CI is verification-only.

This continuity/evidence commit follows the native-verified application source. Read Git/Actions for its own newer HEAD and follow-up CI result; this source receipt does not claim that follow-up result in advance. Standing implementation/verification/push/CI authorization is saved in AGENTS.md. Earlier dated local/unpublished notes below are historical.

Next: Continue RESEARCH-01C: add explicit generated recommendation/citation references bound to captured research source IDs. Validate unknown, missing and unsupported references, retain visible missing-data/assumption states, and test actual model-output fixtures plus reviewer UX. Do not treat context delivery as proof of factual correctness. Then push and inspect exact-commit CI; live source adapters and quality acceptance remain open.

Evidence: `docs/RESEARCH_STRATEGY_CONTEXT.md`, `docs/qa/research01b-evidence.json`, `docs/qa/research01b-native-ci-evidence.json`.

## Current continuation — RESEARCH-01B, 2026-10-18 IST

RESEARCH-01B connects current accepted tenant research to strategy generation. Jobs freeze bounded source versions/citations/provenance at queue time; workers omit changed, withdrawn or expired evidence and disclose legacy/missing data. Provider and fallback boundaries recheck eligibility. The research trace and actual model request contain identical resolved evidence; strategy history displays selected sources. Content/scene behavior is preserved.

Fresh checks: API/web production builds, 228 unit/export cases (8 new research-context cases), 27 native HTTP cases (4 new strategy-context cases), 16 production browser cases, 5 recovery cases, 23 unchanged migrations on disposable PostgreSQL 17.11/Redis 7.4.11, bounded readability, populated PGlite restore including a strategy snapshot and a legacy job, and both zero-vulnerability dependency audits.

This supplies manual, team-reviewed observations; no source pages are fetched or independently verified. Synthetic provider tests prove input delivery and policy behavior, not live model quality, correct interpretation or generated citation validity. Wider research, POLICY-01, live/deployed provider acceptance, native PostgreSQL/private-media cross-store restore and full master acceptance remain open. The pipeline verifies and does not deploy the application.

This source checkpoint records local verification; routine authorized publication and exact-source native CI must still complete. Current pipeline/CI closure is in progress. Earlier dated entries below retain historical scopes and are superseded for current behavior.

Next: Continue RESEARCH-01C: add explicit generated recommendation/citation references bound to captured research source IDs. Validate unknown, missing and unsupported references, retain visible missing-data/assumption states, and test actual model-output fixtures plus reviewer UX. Do not treat context delivery as proof of factual correctness. Then push and inspect exact-commit CI; live source adapters and quality acceptance remain open.

Evidence: `docs/RESEARCH_STRATEGY_CONTEXT.md` and `docs/qa/research01b-evidence.json`.

## Current continuation — RESEARCH-01A published native CI, 2026-10-18 IST

RESEARCH-01A manual research intake/review source is public on main at `7ca6e9f7250f14c6a032dcb7e2c83431f1d2c237` (tree `9a03e15a11e7596c11c494cbd07558a9a0889c20`). All 34 published paths and the full tree matched the locally verified source. Exact-source native Actions run `39106314144` succeeded: 220 unit/export, 23 HTTP, 15 production browser and 5 recovery cases. API/web builds, bounded readability, 23 fresh PostgreSQL migrations, Redis, populated upgrade/archive restore and both zero-vulnerability dependency audits passed.

Native job logs and artifact metadata/upload digest were checked. Independent artifact ZIP/digest/image-byte inspection is not claimed; see the native evidence record for the actual download limitation. Local unit receipts and desktop/dark/mobile screenshots are saved and verified separately.

Manual source entry, URL syntax checks and team acceptance do not establish source reachability, factual accuracy or rights. Strategy/model jobs do not consume this library yet. RESEARCH-01 remains partial; wider trend/competitor/SEO/localization/calendar/community work is open. POLICY-01, live-source/provider/deployed production acceptance, native PostgreSQL plus private-media cross-store restore and full master acceptance remain open. CI is verification-only.

This continuity/evidence commit follows the native-verified application source. Read Git/Actions for its own newer HEAD and follow-up CI result; this source receipt does not claim that follow-up result in advance. Standing implementation/verification/push/CI authorization is saved in AGENTS.md. Earlier dated local/unpublished notes below are historical.

Next: Continue RESEARCH-01B: integrate a bounded snapshot of current accepted workspace research into strategy generation. Freeze citations/provenance/revisions at queue time, re-evaluate expiry at worker execution, pass identical evidence into agent trace and actual model input, and retain explicit missing-evidence behavior. Verify delayed/stale, rejected/unreviewed, tenant isolation and real model-input fixture cases; then push and inspect exact-commit CI.

Evidence: `docs/RESEARCH_EVIDENCE.md`, `docs/qa/research01a-evidence.json`, `docs/qa/research01a-native-ci-evidence.json`.

## Current continuation — RESEARCH-01A, 2026-10-18 IST

RESEARCH-01A manual research evidence library is implemented and locally verified: tenant-scoped intake/detail/list, one declared citation per record, server collection time, observation-age freshness, temporal classification, optimistic edits and human accept/reject review. Edits clear acceptance; every mutation advances revision. Browser controls preserve conflicts and unsaved workspace changes, handle temporary errors and fail closed after role removal.

Fresh local checks: API/web production build; 220/220 unit/export receipts (6 new focused research cases); 23/23 HTTP cases (5 new research cases); 15/15 production browser cases (3 new research cases); 5/5 recovery cases; 23 migrations on disposable PostgreSQL 17.11 with Redis 7.4.11; bounded readability; populated PGlite upgrade/archive restore including research citation/provenance/review; both dependency audits with zero vulnerabilities.

This increment accepts manually supplied references and does not fetch source pages or verify factual truth/rights. Strategy/model jobs do not consume the library yet. RESEARCH-01 remains partial, as do POLICY-01 and full master acceptance. Live-source/provider and deployed production acceptance plus native PostgreSQL/private-media cross-store restore remain open. The existing CI pipeline verifies the application and does not deploy it.

This source checkpoint records local verification; public push and exact-source CI are pending and must be completed before claiming publication closure. Standing user authorization for routine push/CI remains in AGENTS.md. Earlier dated state below is historical.

Next: Continue RESEARCH-01B: integrate a bounded snapshot of current accepted workspace research into strategy generation. Freeze citations/provenance/revisions at queue time, re-evaluate expiry at worker execution, pass identical evidence into agent trace and actual model input, and retain explicit missing-evidence behavior. Verify delayed/stale, rejected/unreviewed, tenant isolation and real model-input fixture cases; then push and inspect exact-commit CI.

Evidence: `docs/RESEARCH_EVIDENCE.md`, `docs/qa/research01a-evidence.json` and `docs/qa/research01a-unit-receipts.json`.

## Current continuation — POLICY-01E–G published native CI, 2026-10-18 IST

Accumulated POLICY-01E/F/G source is public on main at `a8495b7179b25f4246716b1a8e00e5f560baa0ec` (tree `32cacfb1c795ffa0426d62b18af4d95965e33a65`); all 54 published paths and the complete tree matched local Git. Exact-source Actions run `39059080016` succeeded: 214 unit/export, 18 HTTP, 12 production browser and 5 recovery cases. API/web builds, bounded English readability, 22 fresh native PostgreSQL migrations, Redis, populated upgrade/archive restore and both zero-vulnerability dependency audits passed. The final native log summary records 214 unit passes; the bounded reporter prints 19 media-case names. Artifact metadata and successful upload were checked; independent ZIP/digest/image inspection is blocked by the environment download-host policy (CONNECT 403).

Standing user instruction: implement, verify, push routine project changes and inspect/fix exact-commit CI before claiming completion. No repeated push permission is required; preserve unrelated changes and never force-push. See AGENTS.md.

POLICY-01 and full master acceptance remain partial. CI is verification-only: deployment, live-provider acceptance and native PostgreSQL plus private-media cross-store restore remain open. Historical local/unpublished notes below are superseded by this publication record; their dated test scopes remain historical.

This evidence/continuity commit follows the verified application source. Its own commit identity and follow-up CI result are read from Git/Actions; the source receipt does not claim that follow-up result in advance.

Next: Start RESEARCH-01 with a bounded source-backed research/evidence foundation: read MASTER_SPEC sections 18-23 and 47, define tenant-scoped research records with citations, collection/review timestamps, provenance and stale/missing-data states, then implement and verify the first ingestion/review workflow. Do not invent source metrics or claim live research from fixtures. POLICY-01 remains partial for wider semantic/multi-platform checks.

Evidence: `docs/qa/policy01g-native-ci-evidence.json` and `docs/qa/policy01g-native-unit-receipts.json`.

Earlier dated records below are historical.

## Latest local increment — POLICY-01G

POLICY-01G workspace YouTube policy-management UI is locally verified under Connections. Owners/admins can edit deployment-bounded metadata/visibility/disclosure settings, acknowledge changes and save the loaded revision. Conflicts preserve edits and require explicit reload; transient errors and invalid stored rules are recoverable. Navigation/workspace changes protect unsaved edits; role removal fails closed and restricted roles never load the editor. Web production build, all 12 production browser cases and a final 3-case focused/visual rerun passed against disposable services with 22 PGlite migrations. Backend/schema/dependency code is unchanged from F; no new native CI, live-provider, recovery or full master acceptance is claimed. Accumulated G/F/E/context changes remain local/unpublished. See [the management UI contract](docs/POLICY_01G_MANAGEMENT_UI.md).

## Latest local increment — POLICY-01F

POLICY-01F is locally verified: OWNER/ADMIN workspace YouTube policy API with monotonic revisions, deployment-bound validation and audited updates; upload preview/save and manual/scheduled dispatch bind the current workspace policy. Workspace data export and populated archive restore include the policy. Current checks: 12 focused units, 18 isolated HTTP, 1 focused production browser, 22 PGlite migrations, and 2 additional policy HTTP cases against dedicated PostgreSQL 17.11/Redis 7.4.11 fixtures with 22 native migrations. API/web production builds and populated PGlite upgrade/archive restore passed. POLICY-01 remains partial. No public push, native CI, live provider, full Compose/MinIO, native cross-store restore or full master acceptance is claimed. See [the workspace policy contract](docs/POLICY_01F_WORKSPACE_RULES.md) and [current resume context](docs/RESUME_CONTEXT.md). Current F/E/context changes remain local/unpublished.

## Latest local increment — POLICY-01E

POLICY-01E is locally verified: validated declarative YouTube metadata/visibility/disclosure rules now bind saved reviews and maintenance receipts to the rule fingerprint. Reservation rejects stale or missing reviews before inserting an attempt; the preview and browser use the same rules. Full unit/export 213/213, isolated HTTP 16/16 and focused production browser 1/1 passed; 21 fresh PGlite migrations and API/web production builds passed. No native CI, live provider, full Compose/MinIO or native cross-store recovery is claimed for this source. POLICY-01 remains partial; this increment and the retained context-recovery changes are local/unpublished. See [the policy audit](docs/POLICY_01E_AUDIT.md) and [current resume context](docs/RESUME_CONTEXT.md).

## Continuing this project

The current resume point is POLICY-01D, with public closure `0eeaff6`. Begin with [docs/RESUME_CONTEXT.md](docs/RESUME_CONTEXT.md) and `PROJECT_CHECKPOINT.json`; older dated release notes below are historical. The full product remains partial.

# Organic Marketing OS — 0.9.2

## EDITOR-01W local verification complete — 2026-10-07 UTC

EDITOR-01W recovered from the durable WIP checkpoint and reran final verification on rebuilt dependencies. Modern fonts passed 187/187 unit cases with complete receipts; Ubuntu fonts-noto-core 20201225-2 passed the same 187/187 suite. The production build passed, isolated local application verification passed 7 HTTP, 7 production-browser and 5 recovery/configuration cases with 12 migrations, both npm audits reported zero vulnerabilities, and 30 generated control QA frames across both fontsets were reviewed with no clipping/visibility failure. Public GitHub publication and native W CI are not attempted yet and require separate explicit approval.

## EDITOR-01V publication and own native CI closure — 2026-10-07 (IST)

EDITOR-01V's exact approved 48 files are published at 96e1af064e8c6e2673c33260b157201f5ddfa3bd, tree a7a3bee4048a80a23717a4269d00e057f7203083; all 254 public blob paths/modes/hashes match the immutable reviewed source. Own native Actions 37646367807 attempt 1 passed: 168 unit cases with complete terminal summary and unique case receipts, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, API/web production builds, 12 migrations, populated PGlite upgrade/archive restore and both zero-vulnerability npm audits. Native CJK reference/export checks and prior fifteen-script regressions passed. Artifact ZIP digest, CRC and every retained PNG/receipt hash were verified. EDITOR-01 stays Partial.

Own V application CI uses disposable native PostgreSQL 17/Redis 7, S3Proxy, real FFmpeg and synthetic providers. Populated upgrade/archive restore separately uses PGlite. CJK variations/per-overlay locales, broader font/device/readability, Indic/SEA joiners/controls, ASR/audio/effects/platform/semantic acceptance, full Compose/MinIO, native PostgreSQL/private-media cross-store restore, live providers and master acceptance remain open.

The public source remains the exact approved 48-file payload. This later publication/CI closure is retained locally in the portable handoff and has not been published. Earlier dated pending sections are historical. Dual-font local verification remains separate: 336 unit receipts, 183488 clean-export reference layouts, 144 CJK exports/432 timed frames and sixteen representative visual reviews. Next: focused Indic/SEA joiner/control acceptance and broader font/device readability.

## EDITOR-01V saved CJK locale and font/readability verification — 2026-10-07 (IST)

EDITOR-01V is locally verified: saved per-render zh-Hans/zh-Hant/ja/ko locale, four independently default-disabled script opt-ins, controlled language-sensitive Fontkit outlines and conservative grapheme-safe wrapping. Complete 168/168 units passed on each of the modern and actual Ubuntu CI font sets (336 unique case receipts, 38 summaries, zero failed/cancelled/skipped/todo), 7 HTTP, 7 production-browser and 5 recovery/config cases. API/web production builds, 12 fresh migrations, populated PGlite upgrade/archive restore and both zero-vulnerability audits passed. HarfBuzz 8.3.0 matches 14775 covered CJK strings (42 curated; all 11172 modern Hangul syllables), 160 regional Han font/locale cases and 28 mixed-script reference runs; four generated Han strings without font coverage are explicitly rejected. Clean full/production CJS/ESM exports independently match 183488 layouts across both font sets and retain the fifteen-script regressions. Each font set passed 72 new CJK exports / 216 decoded timed frames; sixteen representative frames were visually reviewed. ICU 74.2 strict independently accepts every emitted boundary in 176 cases. Natural recovery lock=119962ms, provider submission count 1. Public V publication and its own native CI remain pending; EDITOR-01 stays Partial.

Saved locale, trusted single TTF/OTF (16 MiB cap), complete-grapheme fallbacks, controlled outlines, effective cue overrides, captions-off and original Unicode/SRT are retained. NFC is shaping/measurement only. Locale/font changes rebuild caches; unchanged renders reuse them. Scene revision: mos-render-9-cjk-locale-uax14. The prior fifteen-script outline revision and guarded Fontkit 2.0.4 patch remain unchanged. Pinned linebreak 1.1.0 uses a Unicode 13 baseline with strict non-starters/opening-bracket and Korean/dictionary word protection; this is bounded acceptance, not universal current-Unicode conformity. Missing fonts, truncated fonts, oversized units, invalid/missing locale and mixed RTL are rejected. HTTP missing-locale requests create no job. Browser verifies saved locale and Japanese snapshot video. See docs/CJK_RENDERING.md and docs/qa/cjk-batch-evidence.json.

The first expanded HTTP matrix timed out at its inherited 120-second whole-case deadline. The bounded 180-second corrected case retains all assertions and each 60-second per-render wait; its fresh complete flow passed. The Japanese contextual-kerning issue and an incorrect mixed-reference font assumption were corrected without waiving failed inputs. Failed/incomplete probes are retained separately and excluded. Recovery used verified U closure revision 2026-10-07.11 / SHA-256 52e071434cc4bf6be68cf9eba61aa47c33c0322216f209a10227974aa5aa9e92; older checkout and runtime data remain preserved.

Local application verification uses disposable PGlite WASM PostgreSQL, native Redis 7.2.11, S3Proxy and synthetic providers. Public main ca7d7a34eddd791df55f0996c41b77d27179db9e / U Actions 37608908118 remains the last verified native application CI and applies only to U. No V public write is authorized or attempted. CJK variation sequences/per-overlay languages, broader font/device/readability, Indic/SEA joiner/control, ASR/audio/custom effects/platform/semantic acceptance, native cross-store restore/full Compose/MinIO and live/master acceptance remain open. Historical sections retain prior evidence.

## EDITOR-01U CI-fix publication and own native CI closure — 2026-10-07 (IST)

EDITOR-01U's explicitly approved 28-file CI-fix/source/docs/evidence payload is published at ca7d7a34eddd791df55f0996c41b77d27179db9e, tree d45e9e17d04a96cbbcb66654ae1958d216c5eb8e; all 242 public paths/modes/blob hashes match immutable reviewed source 5480b3fd3a7fa96687abe37804f0fd4d811fd5e7. Its own Actions 37608908118 attempt 1 completed successfully at 2026-10-07T10:50:25Z. Clean install with guarded Fontkit postinstall, API/web production builds, all 144 unit cases with zero failed/cancelled/skipped/todo and 144 unique receipts/18 summaries, 7 HTTP, 7 production-browser, 5 recovery/config cases, 12 fresh migrations, populated PGlite upgrade/archive restore and both zero-vulnerability audits passed. The actual Ubuntu fonts passed all five new HarfBuzz reference/export matrices including the Myanmar mark offset, and retained Indic regressions. Native timings/archive hashes and artifact integrity are retained separately. The previous original U run failed 140/143 and remains excluded from pass evidence. Local dual-font verification retains 288 unit receipts, 65560 clean-export reference layouts, 180 new-script exports/540 timed frames and 20 visually reviewed representative frames; those local counts are separate from this native CI.

Own U CI-fix application CI uses disposable native PostgreSQL 17/Redis 7, S3Proxy, real FFmpeg and synthetic providers. Populated upgrade/archive restore separately uses PGlite. Docker/full Compose/MinIO, native PostgreSQL/private-media cross-store restore, live providers, physical-device readability and full master acceptance remain open.

All fifteen script opt-ins remain independently default-disabled. Shared registry, trusted complete-grapheme font runs, controlled Fontkit outlines, Unicode SRT and bounded dictionary wrapping are retained. Indic/SEA joiners/word-break controls, CJK, broader font/device/readability, ASR/audio/custom effects/platform/semantic acceptance and live/master acceptance remain open; EDITOR-01 stays Partial. Next: CJK/font/readability, then focused Indic/SEA joiner and device acceptance.

This dated continuity closure is retained locally in the portable handoff; it was not added to the approved public payload. Original older dirty checkout and user runtime data remain preserved. Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current state.


## EDITOR-01U publication and CI-fix verification — 2026-10-07 (IST)

EDITOR-01U's exact approved 43 files are published at ed82e963cfaa4033703c3f22ca992b60aab26ea3 (tree 8d0f8bcdae09e284a4650241c35036b4eeb74fc5); all 240 public paths/modes/blob hashes match immutable reviewed source. Own Actions 37604254705 attempt 1 failed 140/143 unit cases: two inherited-Thai-flag assertions and one older-Noto Myanmar mark offset. Audits/upgrade/native application flows were skipped and are not pass evidence. The CI follow-up is locally verified: complete 144/144 units on each of the newer and actual Ubuntu CI font sets (288 case receipts, 36 summaries), 7 HTTP, 7 production-browser, 5 recovery/config cases, API/web production builds, 12 fresh migrations, populated PGlite upgrade/archive restore and both zero-vulnerability npm audits. Four clean CJS/ESM exports independently matched 65560 HarfBuzz 8.3.0 layouts across both font sets and all fifteen registered scripts. Each font set also passed 90 new-script exports/270 timed frames, 115 curated/7406 unique covered new-script strings and 18 combined reference runs; twenty representative frames were visually reviewed. The corrected payload and its own native CI remain pending.

The runtime fix uses coverage-sensitive mark-to-base attachment and preserves contiguous uncovered MultipleSubst boundaries. The first multiplied output now carries its multiplied flag. Pristine and exact complete R/T/original U/fixed U patch inputs are accepted under the original upstream hash/version guard; partial/unknown/version-changed inputs still fail before any export write. Bengali/Gujarati tests explicitly isolate and restore the Thai opt-in. Every outline revision is now fontkit-outlines-v3-context-mark-base-coverage; the scene cache is mos-render-8-mark-base-coverage. Dependency records, schema/migrations and frontend remain unchanged. No glyph mismatch was waived or failing input removed.

Own CI-fix local application harness: disposable serialized PGlite, Redis 7.2.11, S3Proxy 4.1.1, real FFmpeg and synthetic providers. Native PostgreSQL CI requires publishing the separately reviewed fix payload; no Docker/full Compose/MinIO, native cross-store restore, live providers, physical devices or master acceptance established. Recovery naturally expired a 119873ms Redis lock, retained the provider receipt/private output/completed queue job and made exactly one video submission.

All fifteen per-script opt-ins still default to false. Indic/SEA joiners and word-break controls, CJK, broader font/device/readability, ASR/audio/custom effects/platform acceptance and live/master acceptance remain open; EDITOR-01 stays Partial. Original older dirty checkout and user runtime data are preserved. Publish the separately reviewed CI-fix payload and verify its own native run before continuing CJK/font/readability. Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define current state.


## EDITOR-01U Southeast Asian/Tibetan verification — 2026-10-07 (IST)

EDITOR-01U is locally verified: separately opt-in Thai/Lao/Khmer/Myanmar/Tibetan overlays use the shared registry, trusted complete-grapheme font/script runs and controlled Fontkit outlines. Passed API/web production builds, a complete 143-unit summary (zero failed/cancelled/skipped/todo, 143 unique case receipts and 18 summaries), 7 HTTP, 7 production-browser and 5 recovery/configuration cases, 12 fresh migrations, populated PGlite upgrade/archive restore and both zero-vulnerability npm audits. HarfBuzz 8.3.0 independently matches 115 curated and 7406 unique total covered new-script strings in both CJS/ESM and runtime emitted outlines, plus 18 combined Latin/Greek/Cyrillic/fifteen-script reference runs. Each new script passed 18 pure/mixed exports and 54 decoded timed frames across six geometries/standard-inset placement (90 exports/270 frames total); ten portrait/mixed-landscape samples were visually reviewed for visibility and clipping. Clean full and production-only installs matched 32780 reference layouts across four exports, including all fifteen scripts; their patched bytes match the working install. Default DejaVuSans Lao additionally matched 21 cases in both exports and runtime outlines. Recovery naturally expired a 119920ms Redis lock; its case took 128.1s with exactly one video submission and the retained provider receipt/private output/completed queue job. The exact U publication payload and its own native CI remain pending.

All five new RENDER_<SCRIPT>_ENABLED flags default to false and remain independent of the ten Indic opt-ins. Both API and worker need each selected opt-in, trusted complete-grapheme/derived-glyph TTF/OTF coverage and FFmpeg librsvg. Tibetan diagnostics use NotoSerifTibetan-Regular.ttf. Missing original/derived glyphs, truncated fonts and mixed RTL fail before queue/storage/cache work; separate overlays, effective caption overrides and Unicode SRT remain supported. Dictionary word wrapping protects leading vowels, multi-grapheme words and Tibetan tsheg; oversized words reduce size or fail readably. Preserve legitimate joiners/word-break controls and use image fallback until their acceptance is verified. Fourteen modern Lao letters absent from the pinned test font (112 generated diagnostic strings) were identified as missing coverage and excluded from matching evidence, not accepted as .notdef.

The version/upstream-hash-guarded, idempotent Fontkit 2.0.4 CJS/ESM postinstall retains R/T null-anchor/mark-filtering/Sinhala fixes and adds Sara Am handling, copied nearest-first OpenType backtrack arrays, a dedicated per-syllable Myanmar shaper, contextual multiple-substitution cursor/base-attachment corrections and Tibetan USE category/dotted-circle fixes. The checked Myanmar grammar reproduces 84 states with 42 category columns offline. Every outline revision and the scene cache version are bumped for shared shaping/measurement changes. Pipe output preserves split UTF-8 without raising its size cap; large reference tests use batches of 100. Dependency records/versions/lockfile, schema/migrations and frontend are unchanged. HarfBuzz/Python remains a test oracle. Raw logs, installed dependencies and test-font bytes are excluded. Initial failures and corrections remain in docs/qa/southeast-batch-evidence.json; an earlier 142/143 unit run with an outdated error-wording assertion is excluded, and the full suite was rerun successfully.

Own U application checks use disposable serialized PGlite, native Redis 7.2.11, S3Proxy, real FFmpeg and synthetic providers. Populated upgrade/archive restore separately uses PGlite (4865827-byte archive, SHA-256 9d83b40a6628f8a540b66f851ff96bf83a932924edc3ae06132a56f86cd964a5). T public main eede92658ebde9e214c998442ae7988b4e1734e4 / Actions 37529863574 is still the last published native PostgreSQL/Redis evidence and applies only to T. No U public write or live/paid-provider call has been attempted. Original older dirty checkout was preserved; U was recovered and verified in an isolated checkout. Reference/frame acceptance is bounded, not every language/font case or physical-device readability. Indic/SEA joiners and word-break controls, CJK, broader font/device/readability, ASR/audio/custom effects/platform acceptance, actual Docker/full Compose/MinIO, native PostgreSQL/private-media cross-store restore and live/master acceptance remain open; EDITOR-01 stays Partial. After U publication/own CI, continue CJK/font/readability, then focused Indic joiner and device acceptance.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current U state.


## EDITOR-01T publication closure — 2026-10-07 (IST)

EDITOR-01T's approved 48-file source/config/docs/evidence payload is published and its own native CI verified. Public main eede92658ebde9e214c998442ae7988b4e1734e4, tree 5a9241f00bae03348b46d03cf384f57aeba78336; all 231 public blob paths/modes/SHAs match immutable local source a54dad774cf7569c42a1a005f12a24c0ca98fe4f. Actions run 37529863574 attempt 1 completed successfully at 2026-10-06T21:04:17Z. Logs confirm clean npm install with the guarded Fontkit patch, API/web production builds, a complete 113-unit summary with zero failed/cancelled/skipped/todo cases, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, 12 fresh migrations, populated PGlite upgrade/archive restore and both zero-vulnerability npm audits. All seven independent script reference diagnostics and render matrices pass: 100 curated strings plus 656 generated Sinhala cases, 13 combined script reference runs, 126 exports and 378 decoded timed frames. CI reference engine: HarfBuzz 8.3.0 (emitted in all seven CI script diagnostics). Recovery naturally expired a 119830ms Redis lock; its case took 158.6s with exactly one video submission and the retained provider receipt/private output/completed queue job.

The shared registry centralizes script settings for API and worker while retaining separate script/font runs, opt-ins and acceptance tests. Gurmukhi, Odia (Unicode Oriya), Tamil, Telugu, Kannada, Malayalam and bounded non-joiner Sinhala remain disabled by default. Trusted complete-grapheme TTF/OTF coverage and FFmpeg librsvg are required. The guarded Fontkit 2.0.4 CJS/ESM fix covers null GPOS anchors, GDEF mark filtering/precedence and Sinhala mark advances while retaining the existing Indic GSUB shaper. Hindi/Bengali/Gujarati shaping fingerprints are bumped; plain overlay identity is retained. A 1e-7-pixel fractional-edge tolerance preserves actual-overflow rejection. Dependency records/versions, schema/migrations and frontend are unchanged. HarfBuzz/Python is a test oracle, not a runtime dependency. Local clean full/production-only installs matched 3024 reference runs. Previously resolved or incomplete findings remain preserved; no failed/incomplete run is counted as pass evidence.

Native application CI uses disposable PostgreSQL 17/Redis 7, S3Proxy, real FFmpeg and synthetic providers. Populated upgrade/archive restore separately uses PGlite; it does not establish native PostgreSQL/private-media cross-store restore. No live/paid provider or user runtime data was used. Bounded reference/frame checks do not establish every language/font case or physical-device readability. Sinhala ZWJ/ZWNJ conjuncts remain explicitly unverified: preserve legitimate joiners and use image fallback; do not strip them. Other Indic joiners, Thai/Lao/Khmer/Myanmar/Tibetan, CJK, general bidi/font/device/readability, ASR, wider audio/custom effects/platform acceptance, actual Docker/full Compose/MinIO, native cross-store restore, live providers and full master acceptance remain open; EDITOR-01 remains Partial.

This dated 16-file publication/CI continuity closure is retained locally in the portable handoff; no additional public payload was attempted. The approved public source is the exact tree above. Historical pending sections below describe earlier checkpoints. Next: Southeast Asian/Tibetan, then CJK/font/readability batches, with independent per-script checks and explicit joiner/device gaps; release counts depend on actual findings.

## EDITOR-01T shared registry and Indic batch verification — 2026-10-07 (IST)

EDITOR-01T is locally verified: one shared script registry adds separately opt-in Gurmukhi, Odia (Unicode Oriya), Tamil, Telugu, Kannada, Malayalam and bounded non-joiner Sinhala overlays. Passed API/web production builds, 113 unit, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, 12 migrations, populated PGlite upgrade/archive restore and both zero-vulnerability npm audits. Independent HarfBuzz 8.3.0 matches 100 curated strings plus 656 generated Sinhala consonant/vowel cases against both CJS/ESM exports and runtime emitted outlines; 13 independently referenced runs compose Latin/Greek/Cyrillic plus all ten registered Indic scripts. Each new script passed 18 pure/mixed exports and 54 decoded timed frames across six geometries/standard-inset placement (126 exports/378 frames total); 14 representative portrait/mixed-landscape samples were visually reviewed for visibility and clipping. Recovery naturally expired a 119932ms Redis lock; its case took 128.1s with exactly one video submission and the retained provider receipt/private output/completed queue job. The exact 48-file source/config/docs/evidence public payload and its own native CI are pending.

The shared registry drives API/worker Unicode preflight, whole-grapheme script/font runs and outline cache revisions. All seven new RENDER_<SCRIPT>_ENABLED flags default to false; Odia uses RENDER_ODIA_ENABLED and NotoSansOriya-Regular.ttf. Both API and worker need each selected opt-in, trusted complete-grapheme single TTF/OTF coverage and FFmpeg librsvg. Same-overlay Arabic/Hebrew mixing, controls/emoji and the remaining unsupported scripts stay blocked; separate overlays, effective cue overrides and unburned Unicode SRT remain supported. Sinhala ZWJ/ZWNJ conjuncts are explicitly outside acceptance: preserve the joiners and use an image; no stripping recommendation. Other Indic joiner controls retain the existing rejection. Fontkit 2.0.4 has a version/upstream-hash-guarded, idempotent CJS/ESM postinstall for permitted null GPOS anchors, GDEF mark-filtering sets (both coverage formats; IgnoreMarks overrides filtering, filtering overrides attachment class) and Sinhala GDEF-mark advances before GPOS while retaining the existing Indic GSUB shaper. Clean full and production-only installs matched 3024 independent reference runs across their four exports. Truncated sfnt tables now fail inspection before storage/cache. Fractional inset edges use only a 1e-7-pixel rounding tolerance, retaining real-overflow rejection. Every existing Indic shaping fingerprint is bumped (Hindi v4, Bengali/Gujarati v2); the new batch uses fontkit-outlines-v1-indic-registry-mark-filter-sinhala. Ordinary plain paths retain their identity. The npm unit command uses two file workers and requires cumulative Node summary and per-case receipts; zero exit without a complete summary fails verification. Dependency versions/lockfile, schema/migrations and frontend are unchanged; HarfBuzz/Python is a test oracle, not a runtime renderer dependency. Test-font bytes/raw logs are excluded.

Initial findings are retained in docs/qa/indic-batch-evidence.json: truncated Telugu fixture, Kannada mark-set filtering, Sinhala mark advances, two fractional inset matrix failures and an incorrect HTTP Analyst/outsider assertion were resolved or corrected; an incomplete full-unit log was excluded and the whole suite rerun with terminal-count checks. No failed/incomplete run is used as pass evidence.

Own T application verification uses disposable serialized PGlite, native Redis 7.2.11, S3Proxy, real FFmpeg and synthetic providers; populated upgrade/archive restore separately uses PGlite. S public commit 51cd7ae5cb2f3898dd3dea49d464ee156f7449a0 / Actions 37519604078 remains the latest native PostgreSQL 17/Redis 7 CI evidence, scoped to S only. These checks establish bounded reference/render acceptance, not every font/language case, general bidi semantics or physical-device readability. Sinhala/other Indic joiner acceptance, Thai/Lao/Khmer/Myanmar/Tibetan, CJK and broader font/device/readability QA remain open. ASR, wider audio/custom effects/platform acceptance, actual Docker/full Compose/MinIO, native cross-store restore, live providers and full master acceptance also remain open; EDITOR-01 stays Partial. Next planned batches are Southeast Asian/Tibetan, then CJK/font/readability; their number of releases depends on actual failures and acceptance findings, not an assumed fixed release count.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current T state.

### Historical EDITOR-01H checkpoint

EDITOR-01H enables Arabic/Hebrew rendered titles and burned captions when the configured font covers them. FFmpeg drawtext now pins `text_shaping=1`; Devanagari/Indic/CJK remain blocked with named errors until broader font/shaping support exists. Passed 42 unit cases, API/web production build and the full isolated verifier with 7 HTTP, 6 browser and 5 recovery scenarios. Local only; public publication and remote CI await current-payload approval.

### Historical EDITOR-01G publication

EDITOR-01G inspects the exact configured TTF/OTF glyph mappings before worker
storage/cache/media work. Missing glyphs produce safe scene/cue/codepoint errors
in render history; captions-off Unicode SRT stays supported. Passed 41 unit, 7 HTTP, 6 production-browser and 5 recovery/configuration cases,
API/web production builds, 12 fresh migrations and a full npm audit with zero
advisories. Published to public main as `d9a205799e69725bd4642014f8aaeeea710e1b3f`;
tree `79c3d129f6c824e12163ef66b22c705d1ecfc0c3` matched 187/187 blobs. Actions
run `37277131959` completed successfully with configured native PostgreSQL/Redis
application verification. No live/paid provider was used.
Multilingual shaping remains open; see `docs/VIDEO_PIPELINE.md` for font setup.

### Historical EDITOR-01F publication

EDITOR-01F adds conservative rendered-text script preflight before queueing and
in the worker. Scene/cue errors explain unsupported text; captions-off Unicode
SRT and unused fallback captions are preserved. Passed 37 unit, 7 HTTP, 6 browser
and 5 recovery scenarios, API/web builds and populated PGlite upgrade/restore.
Published EDITOR-01F to public `main` as `72b796d6d93ae5f5da475e3c33d021858131df1e`;
tree `97e227fa6352de563f6e3d018704960f8e34264d` matched all 185 local blob paths,
modes and SHAs. Actions run `37228966502` completed successfully.
This does not implement multilingual shaping or configured-font glyph coverage.

### Earlier named export presets

EDITOR-01E adds named Reels / Shorts (1080×1920), Landscape video (1920×1080) and Square feed (1080×1080) export presets plus Custom. Preset-only requests normalize into immutable job options; conflicting dimensions are rejected. Source drafts/approval stay unchanged; history shows saved settings and identical geometry reuses scene caches. Passed 36 unit tests, 7 HTTP, 6 production-browser and 5 recovery/configuration scenarios, API/web production builds, all 12 migrations and populated PGlite upgrade/fresh restore. Published to public main as application commit `06e5da96ec4e811b0a95510247db25c3d54ac669`; remote tree `092b502cca399cfe732d9743202f310b0c80d994` matched the local 185-blob tree exactly, and Actions run `37207895511` completed successfully. No live/paid provider was used. Presets cover geometry only; automatic platform text/composition changes, policy/safe-area validation and publishing remain open.

A working account, brand, content, media, workspace-operations and AI-credit milestone of the supplied AI Marketing OS V3 specification. **The full product is not finished or production-ready.** See `docs/PROJECT_STATUS.md` and the 161-row `docs/REQUIREMENTS_MATRIX.md` for the exact state.

Continuing in a new chat/account or coding agent? Begin with **`START_HERE.md`**. The source includes a current checkpoint, stable task IDs, verification evidence, access requirements and a one-message resume prompt. Generate/verify portable source checkpoints with `scripts/package_handoff.py` (optional Python 3 utility; no new application dependency).

## Upgrading an existing installation

Follow **`docs/UPGRADE_0.9.md`** and the referenced earlier upgrade notes. Preserve your existing `.env` and Docker volumes; do not run `docker compose down -v`.

## First installation

Install Node.js 24 and Docker Desktop with Compose. From this directory:

```bash
npm run setup
docker compose up -d --build
```

Open http://localhost:3000 and create your own account. Development verification/reset/invitation emails appear at http://localhost:8025. No demo account or performance data is seeded. The first image build needs internet access. Docker/MinIO execution for this release has not been verified in the build environment, where Docker is unavailable.

## What works

- NestJS API, PostgreSQL/Prisma with twelve migrations, Redis/BullMQ and a Next.js frontend.
- Accounts, HttpOnly sessions, rotation/revocation, email verification/recovery, organizations, roles, invitations and team access.
- Persistent Brand Brain/Creative DNA, version history, optimistic revisions and restore.
- Drafts, cumulative scene timelines, reorder/duplicate scene editing, comments, review/rejection/approval, approval invalidation, campaigns, editorial calendar, search and JSON exports.
- Queued text strategy/script/scene generation with compatible primary/fallback providers, validation and usage records.
- **Policy-aware model routing:** task capability, plan, declared quality, shared Redis health, configured dollar caps and comparable-fallback enforcement; ambiguous provider outcomes never start a second paid call.
- **Generated media:** saved image/voice/video jobs, rights and estimate acceptance, plan-aware models, bounded image/voice options, separately quoted editing with one to four verified private image references, fixed credit reservations, retained UNKNOWN output review, private validated outputs, restart recovery and revision-checked scene attachment. Enabled explicitly by an administrator; no live provider acceptance claimed.
- **Asset library:** private image/video/audio uploads, validation, previews, tags, search, deduplication, downloads, archive and restore.
- **Video studio:** uploaded media attached to scenes, reorderable/duplicable timeline scenes, per-scene Fit/Fill framing for images and video, actual FFmpeg MP4 rendering, uploaded narration/background music, manual timed caption cues with legacy full-scene fallback, portrait/landscape/square formats, progress/cancel/retry, reusable scene cache, preview and MP4/SRT/thumbnail downloads. Caption timing is manual, not automatic transcription or speech alignment.
- Separate approval for the exact rendered content revision, responsive light/dark UI.
- **Workspace health:** actual database/queue/storage/worker checks, tenant job counts, tracked storage usage and private workspace data export for owners/admins.
- **Credits & usage:** immutable history, accepted AI quotes, atomic reservations/settlement, queued-cancel release and review of uncertain provider outcomes. Restricted verified platform administrators can grant/correct/resolve credits. Self-hosted mode stays the default.
- **Billing:** database plans/entitlements/subscriptions, durable invoice records/views, explicit refund/dispute/fraud/proration policy and the official Stripe SDK contract for test/live configuration, hosted Checkout and Portal sessions, strict plan-price mapping, raw-signature webhook verification and Stripe subscription/paid-invoice mapping. The UI exposes billing only when configured; redirects never grant access.
- **Recovery:** queued AI jobs recover missing queue entries; interrupted provider calls fail without automatic replay; new jobs retain their original brand context.

To try the new workflow: **Asset library → upload media → Content library → Video draft → attach assets to scenes → Save → Render → Preview/download**. Review/approve the content before approving its rendered video. Text in a voiceover field is a script; it does not automatically synthesize speech. Generate AI voice explicitly in Asset library → Generate with AI, or attach recorded narration.

## AI configuration

In `.env`, set `AI_PRIMARY_URL`, `AI_PRIMARY_KEY`, `AI_PRIMARY_MODEL`, and declare its verified `AI_PRIMARY_QUALITY`. The provider must support compatible `/chat/completions`, JSON object responses and `max_completion_tokens`. Optional fallback uses `AI_FALLBACK_*` and is used only when its capability, quality, plan, health and cost policy remains compatible. Configure current per-million token rates before setting `AI_MAX_REQUEST_USD`; unknown-cost routes are blocked when a dollar cap is active. Then recreate API/text-worker containers. Never commit `.env` or put credentials in frontend code.

AI generation is fixture-tested, not live-provider verified. The test fixture is isolated in the verification harness and is never an application fallback. Rendering uploaded media needs no AI provider key.

For image/voice/video presets, explicit opt-in and current operator estimates, follow `docs/GENERATED_MEDIA.md`. Start the separate `media-worker`; provider keys stay on the server.

## Product-credit configuration

`BILLING_MODE=self_hosted` is the backward-compatible default. To enforce product credits, use `BILLING_MODE=credits`, configure per-task prices and restricted `PLATFORM_ADMIN_USER_IDS`, and restart API/text worker consistently. `BILLING_WEBHOOK_SECRET` protects the provider-neutral test endpoint. Stripe is disabled by default; `STRIPE_MODE=test` requires a test secret key, webhook secret and distinct Starter/Growth price IDs. Use `live` only after sandbox acceptance and production review. See `docs/BILLING.md`. No real Stripe account or payment was used in this release.

## Remaining work

Live generated-media acceptance and additional provider controls; word-aligned captions, motion/effects and platform variants; live sourced research/trends/SEO/AEO; official social OAuth/publishing; external analytics and growth learning; actual Stripe sandbox/live acceptance and money-moving refund/dispute lifecycle checks; retention/deletion; production observability, native cross-store restore exercises and full master acceptance. These require implementation, not just credentials.

## Verification

Run `npm run build`, `npm test`, `npm run verify:upgrade` and the isolated
`node scripts/verify-local.mjs --production-web` harness. See
`docs/VERIFICATION_REPORT.md` and `docs/qa/verification-summary.json` for checks
actually completed. The earlier missing Redis binary was resolved with the
optional checksum-pinned installer. Test fixtures never become runtime fallbacks.

EDITOR-01T production/full npm audits (2026-10-07 IST) report zero known npm advisories. This dated result excludes Java/S3Proxy, system FFmpeg/librsvg and application security. Native PostgreSQL races/restore, Docker/MinIO, live
providers and full master acceptance remain open.

The workspace NDJSON export includes records and authenticated media references;
it is not a database/media restore backup. The latest approved public source is EDITOR-01T at `eede92658ebde9e214c998442ae7988b4e1734e4`; Actions run `37529863574` passed its own native application verification. The dated publication/CI continuity closure is retained locally in this handoff.
