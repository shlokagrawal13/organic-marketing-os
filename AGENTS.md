## MEDIA-QUEUE-RECOVERY - 2026-12-30

Recovery checks job age and worker heartbeat at the time of the database update. A renewed token protects pending and output-ready jobs from an incorrect unknown outcome. Tests cover four active jobs, twenty requests per rolling day and replay without a second reservation.

Production builds, 34 focused tests, 5 integration tests, 17 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/media-queue-recovery-evidence.json. MEDIA-PLAN-RESERVATION at b7916acf passed all 41 steps of #858 with a paired receipt. Check the media-queue-recovery receipt. Inspect media recovery for interrupted submissions and retained outputs. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## MEDIA-PLAN-RESERVATION - 2026-12-30

The media API checks the current plan under lock after storage readiness and before reserving credits. An ineligible model cannot create a job, reservation or queue audit. Replaying a saved request returns the original job without a second charge.

Production builds, 34 focused tests, 3 integration tests, 9 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/media-plan-reservation-evidence.json. BRAND-COPY at c518981c passed all 41 steps of #857 with a paired receipt. Check the media-plan-reservation receipt. Review media job limits and queue recovery against the remaining requirements. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## BRAND-COPY - 2026-12-30

Content detail checks current workspace exclusions against each saved audience-facing field. A warning identifies the first matching field without disclosing the list. Review and publication rules are unchanged. Mobile navigation focuses the close button during the opening commit so a later frame cannot pull focus out of workspace search.

Production builds, 40 focused tests, 6 focused HTTP tests, 38 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/brand-copy-evidence.json. TIMED-CLAIMS at a11a3563 passed all 41 steps of #856 on retry. Attempt one failed the mobile finder test. This increment addresses the focus race. Check the brand-copy receipt. Review remaining policy and generated media requirements. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## TIMED-CLAIMS - 2026-12-30

Timed captions require evidence for each detected claim. The fifty-first signal blocks review and invalidates partial evidence. Visible guarantees block structural checks, including during publication of older approvals.

Production builds, 27 focused tests, 6 focused HTTP tests, 25 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/timed-claims-evidence.json. CALENDAR-APPROVAL-PAGE at 5a4d45e3 passed all 41 steps of #855 with a paired receipt. Check the timed-claims receipt. Review remaining semantic policy checks and media generation limits against the master requirements. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## CALENDAR-APPROVAL-PAGE - 2026-12-30

Calendar reads approved renders for the returned page in one workspace and revision scoped query inside the original snapshot. Empty pages skip this read. Filtered scans still evaluate all candidates for readiness, totals and ordering.

Production builds, 36 focused tests, 2 focused HTTP tests, 22 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/calendar-approval-page-evidence.json. MEDIA-TARGET at 65c61873 passed all 41 steps of #854 with a paired receipt. Check the calendar-approval-page receipt. Review claim evidence and unsupported guarantees in timed captions. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## MEDIA-TARGET - 2026-12-30

AI Media rejects duplicate scene identifiers before reserving credits or attaching an asset. The picker filters ambiguous drafts and checks fresh scene identifiers before generation and after attachment. A failed check preserves the prompt and saved content.

Production builds, 50 focused tests, 2 focused HTTP tests, 21 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/media-target-evidence.json. MEDIA-STATUS at 52f7e514 passed all 41 steps of #853 with a paired receipt. Check the media-target receipt. Review remaining Content Calendar read performance and policy coverage against the task board. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## MEDIA-STATUS - 2026-12-30

Media and render status check worker heartbeat freshness. The browser checks generation settings and initial picker pages. Invalid settings or references withdraw consent. A changed quote during target verification blocks submission and preserves the draft. The API locks active reference images during reservation and checks workspace storage paths, accepted formats and the 8 MiB limit before creating jobs. Workers recheck metadata and private file integrity.

Production builds, 44 focused tests, 2 focused HTTP tests, 20 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/media-status-evidence.json. INTEGRATION107-108 at f1faf44f passed all 41 steps of #852 with a paired receipt. Check the media-status receipt. Review AI Media target revision integrity and remaining requirements. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION107-108 - 2026-12-30

Alerts and Value use workspace channel health. Analytics and Attribution distinguish linked accounts from live external measurement. Incomplete aggregates cannot imply zero channels, and attribution exports require explicit availability flags before printing linked counts.

Production builds, 50 focused tests, 2 focused HTTP tests, 27 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration107-108-evidence.json. ADMIN-SOCIAL-ELIGIBILITY at 707e262d passed all 41 steps of #851 with a paired receipt. Check the integration107-108 receipt. Inspect AI Media against master requirements and current ownership. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-SOCIAL-ELIGIBILITY - 2026-12-30

Platform organization details distinguish linked social accounts from locally eligible YouTube accounts. Both counts use one repeatable-read snapshot. The directory and Admin use the same eligibility conditions. Live upload access remains unverified.

Production builds, 13 focused tests, 2 focused HTTP tests, 41 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-social-eligibility-evidence.json. INTEGRATION105-106 at 48bc9bbe passed all 41 steps of #846 with a paired receipt. Check the admin-social-eligibility receipt. Verify Antigravity handoff for #107 and #108. Inspect AI Media gaps against the master requirements. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION105-106 - 2026-12-30

Schedules reject known refresh grants expiring by the selected time. Connections and policy review can load channels beyond the first 50, including older saved selections. The browser checks requested IDs, matching account metadata and repeated rows before merging pages.

Production builds, 55 focused tests, 11 focused HTTP tests, 30 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration105-106-evidence.json. STUDIO-SEEK-FOCUS at 08e2bbd2 passed all 41 steps of #845 with a paired receipt. Check the integration105-106 receipt. Review Platform Admin channel reporting against the linked and eligible definitions. Preserve Antigravity Alerts, Command Center and reporting work and #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## STUDIO-SEEK-FOCUS - 2026-12-30

Scene navigation still focuses the inspector when requested. If the user moves to another control before the next frame, the pending inspector action leaves that control focused.

Production builds, 25 focused tests, 1 HTTP test, 9 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/studio-seek-focus-evidence.json. INTEGRATION103-104 at 831814ec passed all 41 steps of #844 with a paired receipt. Check the studio-seek-focus receipt. Verify Antigravity scheduling and directory handoff for #105 and #106. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION103-104 - 2026-12-30

Social Connections and YouTube policy review check workspace metadata, upload permissions, access and grant expiry. Keyboard retry waits for the latest read. The API blocks a known expired refresh grant before review or dispatch. Local eligibility cannot prove live provider access.

Production builds, 48 focused tests, 10 focused HTTP tests, 27 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration103-104-evidence.json. STUDIO-CAPTION-PACE at 1a2d3f1e passed all 41 steps of #835 with a paired receipt. Check the integration103-104 receipt. Coordinate the Social directory and scheduling follow-up with Antigravity. Review remaining AI media and Studio requirements. Preserve #69, #91 and #92. Live providers, devices, deployment and full acceptance remain open.

## STUDIO-CAPTION-PACE - 2026-12-29

The caption editor offers an optional end-time extension to 20 characters per second for rapid cues with enough free time. It preserves text, starts, adjacent cues and the scene boundary. Changes remain local until the user saves.

Production builds, 25 focused tests, 1 HTTP test, 9 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/studio-caption-pace-evidence.json. INTEGRATION100-102 at 21f4c905 passed all 41 steps of #830 with a paired receipt. Check the studio-caption-pace receipt. Review remaining AI media workflow and Studio requirements. Keep #69, #91 and #92 unchanged. Preserve Antigravity social channel and grant expiry work. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION100-102 - 2026-12-29

PRs #100, #101 and #102 bind localization reads to the authenticated actor, show the saved workspace timezone in Calendar and surface seasonal research. Seasonal counts and results share one repeatable-read snapshot. The shortlist inspects up to 1000 matching records and does not measure live demand.

Production builds, 31 focused tests, 3 HTTP tests, 13 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration100-102-evidence.json. STUDIO-FRACTIONAL-CUES at 8ade8646 passed all 41 steps of #829 with a paired receipt. Check the integration100-102 receipt. Review remaining AI media workflow and Studio requirements. Keep #69, #91 and #92 unchanged. Preserve Antigravity social channel work. Live providers, devices, deployment and full acceptance remain open.

## STUDIO-FRACTIONAL-CUES - 2026-12-29

Script-timed drafts use the last whole millisecond within the scene. Exact millisecond durations stay intact even when multiplication introduces rounding noise. This only affects synthetic drafts.

Production builds, 24 focused tests, 1 HTTP test, 7 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/studio-fractional-cues-evidence.json. MEDIA-ACTIONS at 53168167 passed all 41 steps of #828 with a paired receipt. Check the studio-fractional-cues receipt. Review remaining AI media workflow and Studio requirements. Keep #69, #91 and #92 unchanged. Preserve Antigravity market, calendar, research and workspace settings ownership. Live providers, devices, deployment and full acceptance remain open.

## MEDIA-ACTIONS - 2026-12-29

Attachment responses identify the workspace, generation, content and next revision. Replays are labelled separately. Cancellation checks the job and workspace, distinguishes in-flight requests from final outcomes and avoids claiming a credit release without a reservation ID.

Production builds, 21 focused tests, 1 HTTP test, 23 browser flows and a 29-migration upgrade passed locally. The Windows-incompatible SIGSTOP worker test passed on Linux in #827 and remains part of CI. Both audits found zero vulnerabilities. See docs/qa/media-actions-evidence.json. MEDIA-CONFIRMATION at 354a4764 passed all 41 steps of #827 with a paired receipt. Check the media-actions receipt. Review remaining AI media workflow and Studio requirements. Keep #69, #91 and #92 unchanged. Preserve Antigravity market, calendar, research and workspace settings ownership. Live providers, devices, deployment and full acceptance remain open.

## MEDIA-CONFIRMATION - 2026-12-29

A generation acknowledgement must match the workspace, request key, normalized request, credit limit and a supported status. An uncertain response keeps the draft and retry key. A confirmed replay shows its actual state instead of claiming a new job was queued.

Production builds, 19 focused tests, 1 HTTP test, 23 browser flows and a 29-migration upgrade passed locally. The Windows-incompatible SIGSTOP worker test passed on Linux in #826 and remains part of CI. Both audits found zero vulnerabilities. See docs/qa/media-confirmation-evidence.json. MEDIA-HISTORY-PAGES at 0657b54e passed all 41 steps of #826 with a paired receipt. Check the media-confirmation receipt. Review remaining AI media workflow and Studio requirements. Keep #69, #91 and #92 unchanged. Preserve Antigravity market, calendar, research and workspace settings ownership. Live providers, devices, deployment and full acceptance remain open.

## MEDIA-HISTORY-PAGES - 2026-12-29

Generated media history checks workspace, filters, cursor, offset, page size and total consistency before displaying paginated results. A mismatched older page leaves verified rows available for retry. Legacy items-only responses remain supported for the unfiltered first read.

Production builds, 18 focused tests, 1 HTTP test, 5 browser flows and a 29-migration upgrade passed locally. The separate media worker HTTP test reached SIGSTOP, which Windows does not support. Confirm cancellation on Linux CI. Both audits found zero vulnerabilities. See docs/qa/media-history-pages-evidence.json. STUDIO-PREVIEW-TIMING at 38f20e89 passed all 41 steps of #819 with a paired receipt. Check the media-history-pages receipt. Review remaining AI media workflow and Studio requirements. Keep #69, #91 and #92 unchanged. Preserve Antigravity market, calendar, research and workspace settings ownership. Live providers, devices, deployment and full acceptance remain open.

## STUDIO-PREVIEW-TIMING - 2026-12-29

The preview keeps the final scene visible without reviving expired cues. Decimal scene boundaries tolerate floating point noise. Shifts reject malformed, overlapping and sub-millisecond inputs before editing captions.

Production builds, 23 focused tests, 1 HTTP test, 7 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/studio-preview-timing-evidence.json. STUDIO-TRANSCRIPT-DRAFTS at 666b2196 passed all 41 steps of #816 with a paired receipt. Check the studio-preview-timing receipt. Review remaining AI media workflow and Studio requirements. Keep #69, #91 and #92 unchanged. Preserve Antigravity market, calendar, research and workspace settings ownership. Live providers, devices, deployment and full acceptance remain open.

## STUDIO-TRANSCRIPT-DRAFTS - 2026-12-29

Script-timed drafts retain up to 60 sentences and reject oversized input before replacement. Existing timed captions are checked during review and again on apply. Drafts are synthetic and do not analyze audio.

Production builds, 21 focused tests, 1 HTTP test, 7 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/studio-transcript-drafts-evidence.json. INTEGRATION-95-99 at 746d7261 passed all 41 steps of #815 with a paired receipt. Check the studio-transcript-drafts receipt. Review remaining Studio and media requirements. Keep #69, #91 and #92 unchanged. Preserve Antigravity market, calendar, research and workspace settings ownership. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION-95-99 - 2026-12-29

PRs #95 through #99 add scene subtitle transfer, caption navigation, revision comparison, calendar overlap review and localization comparison. History checks item and revision identity before offering Compare and Restore. Historical snapshots may omit identity when the version row binds them to the item.

Production builds, 26 focused tests, 3 HTTP tests, 9 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration-95-99-evidence.json. ADMIN-HEALTH-TOTALS at ef42585f passed all 41 steps of #814 with a paired receipt. Check the integration-95-99 receipt and confirm all five heads on main. Keep #69, #91 and #92 unchanged. Review outstanding Studio requirements including live transcription and device acceptance. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-HEALTH-TOTALS - 2026-12-29

Admin Health checks totals for publishing attempts, schedules, credit reservations, subscriptions and events against their status counts. Inconsistent reports stay hidden until a fresh read succeeds. Current subscriptions and open credits remain separate from date-filtered activity.

Production builds, 18 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-health-totals-evidence.json. ADMIN-QUEUE-SNAPSHOT at b3f65173 passed all 41 steps of #813 with a paired receipt. Check the admin-health-totals receipt. Review handed-off Studio PRs independently. Keep #69, #91 and #92 unchanged. Review Calendar and Localization handoffs separately and inspect remaining Admin reporting requirements. Studio PRs #95 to #97 have completed handoff and six green CI runs. Detailed review remains open. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-QUEUE-SNAPSHOT - 2026-12-29

Health uses a repeatable-read snapshot for database counts. The browser verifies applied UTC dates, status totals, stalled counts, depth and oldest creation dates. Redis and provider observations are separate. Creation dates cannot establish time in queue.

Production builds, 18 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-queue-snapshot-evidence.json. ADMIN-ASSET-MONTHS at e75ee136 passed all 41 steps of #812 with a paired receipt. Check the admin-queue-snapshot receipt. Review handed-off Studio PRs independently. Keep #69, #91 and #92 unchanged. Review Calendar and Localization handoffs separately and inspect remaining Admin reporting requirements. Studio PRs #95 to #97 have completed handoff and six green CI runs. Detailed review remains open. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-ASSET-MONTHS - 2026-12-29

Storage reports current retained assets grouped by UTC creation month, archived counts and exact known bytes. CSV export rechecks the report. Current references cannot reconstruct historical bucket balances.

Production builds, 54 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-asset-months-evidence.json. ADMIN-CREDIT-MOVEMENTS at 40ad62c0 passed all 41 steps of #811 with a paired receipt. Check the admin-asset-months receipt. Review handed-off Studio PRs independently. Keep #69, #91 and #92 unchanged. Check queue depth reporting against master section 55. Studio PRs #95 to #97 have completed handoff and six green CI runs. Detailed review remains open. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-CREDIT-MOVEMENTS - 2026-12-29

Admin Activity separates granted and removed credits from consumed and released amounts in daily totals, comparisons and CSV. Invalid ledger movements block reporting. Removed credits include manual reductions and cannot establish cash refunds.

Production builds, 50 focused tests, 2 HTTP tests, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-credit-movements-evidence.json. ADMIN-REVERSAL-FILTER at 08c3ea18 passed all 41 steps of #810 with a paired receipt. Check the admin-credit-movements receipt. Review handed-off Studio PRs independently. Keep #69, #91 and #92 unchanged. Check queue depth and historical storage coverage against master section 55. Studio PRs #95 to #97 have completed handoff and six green CI runs. Detailed review remains open. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-REVERSAL-FILTER - 2026-12-29

Admin Billing filters credit reversals by refund adjustment or expiry. The cursor and results use the same filter. Page totals cover verified product credits only. These signed test events cannot confirm a cash refund.

Production builds, 50 focused tests, 2 HTTP tests, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-reversal-filter-evidence.json. ADMIN-INVOICE-LINKS at 23900921 passed all 41 steps of #809 with a paired receipt. Check the admin-reversal-filter receipt. Review handed-off Studio PRs independently. Keep #69, #91 and #92 unchanged. Review Admin credit removal activity and transaction scope. Studio PRs #95 to #97 have completed handoff and six green CI runs. Detailed review remains open. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-INVOICE-LINKS - 2026-12-29

Admin Billing hides paid amounts and timelines for incomplete payment links. Reports exclude foreign subscription links while preserving invoices with no optional subscription. Current plan changes do not invalidate historical invoices.

Production builds, 49 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-invoice-links-evidence.json. ADMIN-PAYMENT-SOURCE at 05c1089b passed all 41 steps of #806 with a paired receipt. Check the admin-invoice-links receipt. Review handed-off Studio PRs independently. Keep #69, #91 and #92 unchanged. Check Admin refund reporting and existing credit reversals against master section 54. Studio PRs #95 to #97 have completed handoff and six green CI runs. Detailed review remains open. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-PAYMENT-SOURCE - 2026-12-29

Daily and monthly payments and currency totals require an applied, processed invoice.paid event in the same workspace and provider. Invalid links count as incomplete. The recording date remains invoice creation time. No stored payment or credit changes.

Production builds, 49 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-payment-source-evidence.json. ADMIN-MONTHLY-COVERAGE at 16ebf7ea passed all 41 steps of #803 with a paired receipt. Check the admin-payment-source receipt. Review handed-off Studio PRs independently. Keep #69, #91 and #92 unchanged. Check the remaining Admin analytics requirements and subscription link integrity. Studio PRs #95 to #97 have completed handoff and six green CI runs. Detailed review remains open. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-MONTHLY-COVERAGE - 2026-12-29

Monthly payments count included invoices, other currencies and incomplete records over the displayed UTC window. The average uses all included invoices, including zero amounts. Partial months contribute to totals but stay outside month comparisons.

Production builds, 49 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-monthly-coverage-evidence.json. ADMIN-PRICE-HISTORY at 720d0c6b passed all 41 steps of #800 with a paired receipt. Check the admin-monthly-coverage receipt. Review handed-off Studio PRs independently. Keep #69, #91 and #92 unchanged. Review invoice recording dates and payment source quality against Admin reporting requirements. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-PRICE-HISTORY - 2026-12-29

Admin Activity displays up to twelve monthly snapshots and exports verified currency totals with unpriced counts. One database query applies the same event history to every cutoff. Prices do not measure net MRR or collections.

Production builds, 48 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-price-history-evidence.json. ADMIN-ACTIVE-PRICES at a47f98c7 passed all 41 steps of #795 with a paired receipt. Check the admin-price-history receipt. Review handed-off Studio PRs independently. Keep #69, #91 and #92 unchanged. Check monthly payment coverage and revenue evidence. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-ACTIVE-PRICES - 2026-12-29

Admin Activity shows recorded active monthly prices by currency and counts unpriced workspaces separately. The CSV rechecks the report before download. This is not net MRR or collected revenue.

Production builds, 47 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-active-prices-evidence.json. SCENE-ASSETS-94 at 6df94986 passed all 41 steps of #794 with a paired receipt. Check the admin-active-prices receipt. Review monthly price trends and remaining revenue evidence. Draft PRs #69, #91 and #92 have heads already in main. Preserve Antigravity Studio, Calendar and Localization work. Live providers, devices, deployment and full acceptance remain open.

## SCENE-ASSETS-94 - 2026-12-29

Video Studio separates draft searches from applied results, checks the latest asset before selection and handles archived assets. The API filters visual assets before pagination and reads counts and rows in one snapshot. The picker rejects incomplete pages and restores keyboard focus on retry.

Production builds, 21 focused tests, 4 HTTP tests, 13 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/scene-assets-94-evidence.json. ADMIN-HISTORY-PAGES at acd8180c passed all 41 steps of #793 with a paired receipt. Check the scene-assets-94 receipt. Leave #69 untouched. Review remaining Admin and billing scope and external acceptance dependencies against the master spec. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-HISTORY-PAGES - 2026-12-29

Admin plan history and credit reversal responses include the applied page size and cursor. The browser checks both on empty and populated pages. Keyboard retry reads the same page without replaying a billing operation.

Production builds, 23 focused tests, 2 HTTP tests, 55 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-history-pages-evidence.json. INTEGRATION-89-93 at 8437c87d passed all 41 steps of #788 with a paired receipt. Check the admin-history-pages receipt. Review PR 94 after the scene picker pagination handoff. Leave #69 untouched. Check remaining Admin and billing scope against master acceptance. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION-89-93 - 2026-12-28

Generated media adds paged history, source selection and target revision checks. Growth reads related records in a consistent snapshot. After an uncertain experiment update or transition, the editor blocks new writes until a matching detail refresh succeeds.

Production builds, 37 focused tests, 3 HTTP tests, 20 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration-89-93-evidence.json. ADMIN-FAILURE-PAGES at baa7a926 passed all 41 steps of #787 with a paired receipt. Check the integration-89-93 receipt. Review Admin plan history and credit reversal evidence. Keep scene asset work separate and leave #69 untouched. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-FAILURE-PAGES - 2026-12-28

Admin payment and webhook failure histories reject missing, mismatched and repeated page anchors. The server checks the cursor and reads records in the same read-only snapshot. Keyboard retry requests the selected page again.

CI #786 passed both recovery jobs but failed one of 883 unit tests. A historical research fixture used the system date. The test now checks approval at capture and one millisecond before expiry, then rejection at expiry. Production checks are unchanged.

Production builds, 22 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-failure-pages-evidence.json. ADMIN-BILLING-LISTS at ebf5b547 passed all 41 steps of #785 with a paired receipt. Check the admin-failure-pages receipt. Review Growth #90 and #93 and generated media #89, #91 and #92 when handed off. Leave #69 untouched. Inspect plan history and credit reversal pagination separately. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-BILLING-LISTS - 2026-12-28

Admin billing reads cursor ownership and rows from one snapshot. Invoice and subscription pages verify workspace, dates, status, cursor and page size before displaying records or empty results.

Production builds, 18 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-billing-lists-evidence.json. ADMIN-BILLING-TIMELINE at ec289037 passed all 41 steps of #784 with a paired receipt. Check the admin-billing-lists receipt. Review Growth #90 and #93 and the generated media stack #89, #91 and #92 against Antigravity handoff and current ownership. Leave #69 untouched. Check platform payment failure lists independently. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-BILLING-TIMELINE - 2026-12-28

Admin billing checks the requested event and pagination cursor before displaying webhook attempts. A mismatched empty response offers a keyboard-accessible retry without replaying any billing event.

Production builds, 18 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-billing-timeline-evidence.json. ADMIN-PAGE-RETRY at 1719611a passed all 41 steps of #783 with a paired receipt. Check the admin-billing-timeline receipt. Review the Antigravity handoff and PR dependencies for #89 through #93. Inspect Admin invoice and subscription list filters on empty pages. Leave #69 untouched. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-PAGE-RETRY - 2026-12-28

Platform pages keep controls outside the error announcement. Retry focuses the results group and reads the same page. A credit ledger regression checks recovery from a temporary failure and removal of results and filters when access is revoked.

Production builds, 10 focused tests, 1 HTTP test, 40 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-page-retry-evidence.json. ADMIN-CREDIT-LISTS at 27700767 passed all 41 steps of #782 with a paired receipt. Check the admin-page-retry receipt. Review the Antigravity handoff and PR dependencies for #89 through #93. Check Admin billing detail retry behavior independently. Leave #69 untouched. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-CREDIT-LISTS - 2026-12-28

Admin credit pages read cursor ownership, totals and rows from one snapshot. The browser verifies applied filters even on empty results, reconciles queue and review counts, and checks complete ledger totals without treating later pages as the whole ledger.

Production builds, 10 focused tests, 1 HTTP test, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-credit-lists-evidence.json. ADMIN-CREDIT-DETAIL at 46447789 passed all 41 steps of #775 with a paired receipt. Check the admin-credit-lists receipt. Review Admin credit pagination during access changes and check Antigravity handoff for #89 through #93 before integration. Leave #69 untouched. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-CREDIT-DETAIL - 2026-12-28

Admin credit detail reads the reservation, ledger and resolution audits in one read-only snapshot. The API rejects linked work or usage from another workspace. The UI verifies nested workspace and reservation IDs, duplicate IDs, ledger sequence, source, amounts and settlement state before display.

Production builds, 10 focused tests, 1 HTTP test, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-credit-detail-evidence.json. RETENTION-88 at c83eea66 passed all 41 steps of #774 with a paired receipt. Check the admin-credit-detail receipt. Review credit list summaries and applied filters. Check handoff for Generated Media PRs #89 and #91 and Growth #90. Leave #69 untouched. Live providers, devices, deployment and full acceptance remain open.

## RETENTION-88 - 2026-12-28

Retention review adds read-only status, paged history, a verified NDJSON report and CLI. One SQL query computes batch and total archived bytes without loading names. Unsafe estimates fail instead of showing zero. Manual cleanup is unchanged. Policy approval, scheduling and private object deletion remain open.

Production builds, 53 focused tests, 30 HTTP tests, 7 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/retention-88-evidence.json. BILLING-LEDGER-SCOPE at 62190ef3 passed all 41 steps of #769 with a paired receipt. Check the retention-88 receipt. Review Admin credit detail scope and verify handoffs before reviewing PRs #89, #90 and dependent #91. Keep #69 untouched. Live providers, devices, deployment and full acceptance remain open.

## BILLING-LEDGER-SCOPE - 2026-12-28

Credits validates the workspace, cursor, selected reservation state, row ordering and unique IDs before rendering ledger and hold pages. Invalid pages leave verified rows available. Denial clears billing data. Ledger writes and settlement are unchanged.

Production builds, 19 focused tests, 4 HTTP tests, 15 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/billing-ledger-scope-evidence.json. BILLING-INVOICE-SCOPE at 36279961 passed all 41 steps of #764 with a paired receipt. Check the billing-ledger-scope receipt. Review retention PR #88 after the handoff. Keep Generated Media and Growth work separate. Review Admin credit detail scope. Live providers, devices, deployment and full acceptance remain open.

## BILLING-INVOICE-SCOPE - 2026-12-28

Workspace invoice history checks workspace IDs, continuation markers and duplicate rows before display. Unsupported links are suppressed on list and detail reads. The browser checks destinations again before showing a link. Stored invoices and credits are unchanged.

Production builds, 17 focused tests, 3 HTTP tests, 15 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/billing-invoice-scope-evidence.json. ADMIN-CLOSING at c542259 passed all 41 steps of #761 with a paired receipt. Check the billing-invoice-scope receipt. Review credit ledger page scope and reservation integrity. Integrate PR #88 only after the separate follow-up handoff. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-CLOSING - 2026-12-28

Admin Activity and the price CSV separate past due, unpaid, paused and trialing workspaces. Counts reconcile with active and canceled outcomes. Their combined opening price stays separate from cancellations, active changes and payments.

Production builds, 44 focused tests, 1 HTTP tests, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-closing-evidence.json. VIDEO-STUDIO-87 at a1c7feb passed all 41 steps of #758 with a paired receipt. Check the admin-closing receipt for exact CI. Review retention PR #88 against current main. Check Billing invoice history and access boundaries. Live providers, devices, deployment and full acceptance remain open.

## VIDEO-STUDIO-87 - 2026-12-28

PR #87 adds interactive scenes, draft preview, bounded undo and redo, revision comparison, guided checks, reviewed transcript fixtures, scoped AI rewrites and audio controls. A pointer drag changed a 2-second draft to 3.14 before release. Resize previews now stay outside persistence until commit. Escape drops the preview and one undo restores a committed resize.

Production builds, 31 focused tests, 2 HTTP tests, 11 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/video-studio-87-evidence.json. MEDIA-INCIDENT at d93a530 passed all 41 steps of #757 with a paired receipt. Check the video-studio-87 receipt for exact CI. Review Admin revenue history and Billing gaps. Keep Antigravity retention work separate. Live transcription, real footage, physical devices and extended CJK variation rendering remain open. Live providers, devices, deployment and full acceptance remain open.

## MEDIA-INCIDENT - 2026-12-28

Interrupted submission, retained output and uncertain provider completion each create one AI review notification for the requester in the same transaction. The initial regression found zero of three notices. The panel warns about possible charges without calling the outcome a failure. Opening the library never resubmits the request.

Production builds, 49 focused tests, 13 HTTP tests, 10 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/media-incident-evidence.json. RENDER-INCIDENT at b03a96c passed all 41 steps of #754 with a paired receipt. Check the media-incident receipt for exact CI. Review PR 87 at its latest head and inspect remaining media worker health reports. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## RENDER-INCIDENT - 2026-12-28

A stale render claim that changes a running job to failed writes one actor-scoped notification in the audit transaction. A fixed message and workspace render link exclude private errors and titles. The new regression found zero events before the fix and now checks rollback, duplicate recovery, peer and outsider isolation. A separate browser failure showed 20 of 40 after acknowledgement. Stream and timer refresh now request the loaded window up to 100 rows.

Production builds, 39 focused tests, 15 HTTP tests, 9 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/render-incident-evidence.json. WORKER-HEALTH at 8957fba passed all 41 steps of #753 with a paired receipt. Check the render-incident receipt for exact CI. Review interrupted media generation and uncertain provider outcomes before extending notifications. Check PR 87 ownership. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## WORKER-HEALTH - 2026-12-28

Workspace Alerts, Operations and AI status use the platform heartbeat validator. Malformed timestamps and clock leads over 60 seconds cannot hide a backlog or mark workers active. Operations evaluates all workers at one instant.

Production builds, 29 focused tests, 4 HTTP tests, 42 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/worker-health-evidence.json. GROWTH-NOTIFICATION at d99d9de passed all 41 steps of #752 with a paired receipt. Check the worker-health receipt for exact CI. Review incident notifications and remaining media health consumers after checking ownership. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## GROWTH-NOTIFICATION - 2026-12-27

Growth recommendation acceptance records an Analytics alert for the author inside the review transaction. The panel supports filtering and muting. Canonical workspace links open Growth without exposing the recommendation text. Existing admin visibility applies. The Calendar browser test now waits for both held routes before releasing them.

Production builds, 51 focused tests, 19 HTTP tests, 37 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/growth-notification-evidence.json. CALENDAR-SEEK at 059bc3b passed all 41 steps of #751 after retry. Attempt 1 timed out waiting for a simulated Calendar failure. Both new local Calendar runs passed. Check the growth-notification receipt for exact CI. Review incident notification requirements and current task ownership. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## CALENDAR-SEEK - 2026-12-27

Filtered Calendar scans continue from the prior timestamp and ID under Repeatable Read. The API no longer retains every visited ID. The 100-row limit, full ordered result version and workspace and campaign boundaries remain in force.

Production builds, 29 focused tests, 4 HTTP tests, 20 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/calendar-seek-evidence.json. STORAGE-CSV at 632a078 passed all 41 steps of #750 with a paired receipt. Check the calendar-seek receipt for exact CI. Review remaining master requirements and current ownership. Large Calendar scans still read all candidate rows. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## STORAGE-CSV - 2026-12-27

Admin Storage exports aggregate references and exact known byte counts by type. Missing sizes are separate from measured zero. Storage and Activity share a download control that checks authorization and report equality immediately before saving.

Production builds, 37 focused tests, 1 HTTP tests, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/storage-csv-evidence.json. PROVIDER-OUTCOMES at 8577694 passed all 41 steps of #749 with a paired receipt. Check the storage-csv receipt for exact CI. Check large Calendar scans and review current task ownership. Large calendar scans still need work on query volume. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## PROVIDER-OUTCOMES - 2026-12-27

Provider charts separate text attempts from media jobs. Failure and resolution rates use counts across providers. Unknown outcomes, cancellations and pending jobs remain outside the failure denominator. No live availability inference is made.

Production builds, 34 focused tests, 1 HTTP tests, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/provider-outcomes-evidence.json. WEBHOOK-OUTCOMES at 246d0ed passed all 41 steps of #748 with a paired receipt. Check the provider-outcomes receipt for exact CI. Review recorded storage usage and queue health against master section 55. Large calendar scans still need work on query volume. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## WEBHOOK-OUTCOMES - 2026-12-27

Admin Billing filters processing attempts by Failed, Applied or Ignored. Cursor and row queries use the same scope. The browser checks the selected outcome and clears pagination and open timelines on changes. Individual event timelines still include all outcomes.

Production builds, 15 focused tests, 1 HTTP tests, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/webhook-outcomes-evidence.json. MONTHLY-TREND at 6534ccf passed all 41 steps of #747 with a paired receipt. Check the webhook-outcomes receipt for exact CI. Review provider status reporting and remaining Admin requirements. Large calendar scans still need work on query volume. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## MONTHLY-TREND - 2026-12-27

Admin monthly payment history charts recorded amounts for one applied currency and shows invoice count and amount changes between the last two complete UTC months. Partial months remain visible and are excluded from comparison. The report measures recorded invoices only.

Production builds, 33 focused tests, 1 HTTP tests, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/monthly-trend-evidence.json. CALENDAR-VALIDATION at ee24cdf passed all 41 steps of #744 with a paired receipt. Check the monthly-trend receipt for exact CI. Check Billing event history and provider status gaps. Large calendar scans still need work on query volume. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## CALENDAR-VALIDATION - 2026-12-27

Calendar scans reuse a validated draft for structural and claim checks. Malformed records stay blocked. All seven benchmark cases passed at both sizes. The 10k blocked filter median went from 10797 to 5758 ms on local PostgreSQL with five samples per build.

Production builds, 29 focused tests, 4 HTTP tests, 20 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/calendar-validation-evidence.json. REVIEW-86 at 6fa5225 passed all 41 steps of #743 with a paired receipt. Check the calendar-validation receipt for exact CI. Review Admin and Billing reporting gaps. Large calendar scans still need work on query volume. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## REVIEW-86 - 2026-12-27

Integrated PR #86 at 63dc884. Review Queue groups requests by UTC calendar age for the current revision and supports oldest-first sorting and refresh. Admin monthly CSV verifies the applied end date, currency and every displayed row before download.

Production builds, 62 focused tests, 5 HTTP tests, 54 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/review-86-evidence.json. ASSETS-85 at 53d656e passed all 41 steps of #740 with a paired receipt. Check the review-86 receipt for exact CI. Review outstanding Admin and Billing gaps and large-workspace calendar filtering. Preserve Antigravity Video Studio ownership. Live providers, devices, deployment and full acceptance remain open.

## ASSETS-85 - 2026-12-27

Integrated PR #85 at b4d8fc9. Asset reuse can scan older pages with one read-only snapshot per page, strict row checks and bounded results. Admin exports price comparisons separately after a fresh access and data check. Unavailable prices remain blank.

Production builds, 49 focused tests, 3 HTTP tests, 47 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/assets-85-evidence.json. PRICE-TOTALS at ba3b870 passed all 41 steps of #737 with a paired receipt. Check the assets-85 receipt for exact CI. Check review queue aging ownership. Review monthly payment history CSV access separately. Live providers, devices, deployment and full acceptance remain open.

## PRICE-TOTALS - 2026-12-26

Admin Cancellations shows opening and closing totals for the same set of active workspaces with comparable prices. Totals must reconcile with increases and decreases. A zero baseline suppresses percentage change. No comparable pairs means both totals are unavailable.

Production builds, 76 focused tests, 5 HTTP tests, 52 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/price-totals-evidence.json. PRICE-COVERAGE at 3fdcaed passed all 41 steps of #736 with a paired receipt. Check the price-totals receipt for exact CI. Check Antigravity handoff for #85 and verify malformed recommendation handling before integration. Review export coverage for subscription comparisons. Live providers, devices, deployment and full acceptance remain open.

## PRICE-COVERAGE - 2026-12-26

Admin Cancellations separates missing or invalid monthly prices from changes of currency. Comparable pairs and both exclusions must account for every workspace active at both endpoints. No comparison means no net amount.

Production builds, 76 focused tests, 5 HTTP tests, 52 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/price-coverage-evidence.json. ANALYTICS-84 at 5228f46 passed all 41 steps of #733 with a paired receipt. Check the price-coverage receipt for exact CI. Review #85 with Asset Library ownership confirmed. Check consistency of asset counts and results during concurrent edits. Live providers, devices, deployment and full acceptance remain open.

## ANALYTICS-84 - 2026-12-26

Integrated PR #84 at 016a64a. Performance groups content in review by planned date. Page cursors also check page size. Admin Cancellations counts Starter and Growth changes separately from price differences for the same active Stripe subscription at both endpoints. Unknown plans and replaced subscriptions remain unclassified.

Production builds, 76 focused tests, 5 HTTP tests, 52 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/analytics-84-evidence.json. ANALYTICS-83 at 2522780 passed all 41 steps of #730 with a paired receipt. Check the analytics-84 receipt for exact CI. Review billing price coverage for unavailable and changed currencies. Check Asset Library ownership before integration. Live providers, devices, deployment and full acceptance remain open.

## ANALYTICS-83 - 2026-12-26

Integrated PR #83 at 2d309b7. Performance searches and sorts loaded groups while exports check the complete response. Admin Cancellations compares monthly list prices for workspaces active at both endpoints, including reactivations. Missing and cross-currency prices are excluded from movement. This measures endpoint differences only.

Production builds, 71 focused tests, 4 HTTP tests, 52 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/analytics-83-evidence.json. SUBSCRIPTION-PRICES at 0b24fc3 passed all 41 steps of #727 with a paired receipt. Check the analytics-83 receipt for exact CI. Review billing price coverage for unavailable and changed currencies. Check ownership of the separate Review Queue before integration. Live providers, devices, deployment and full acceptance remain open.

## SUBSCRIPTION-PRICES - 2026-12-25

Verified Stripe subscription updates retain eligible one-unit monthly list prices. Admin Activity shows opening amounts and canceled share by currency. Missing prices stay separate. No backfill, entitlement change or net revenue inference.

Production builds, 32 focused tests, 2 HTTP tests, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/subscription-prices-evidence.json. OUTCOME-DETAILS at 6696b5c passed all 41 steps of #726 with a paired receipt. Check the subscription-prices receipt for exact CI. Assess plan changes within active subscriptions and same-currency price movement. Keep Content Outcomes explorer with Antigravity. Live providers, devices, deployment and full acceptance remain open.

## OUTCOME-DETAILS - 2026-12-25

Content outcomes checks each page against platform, format, period, status and selected campaign. Details reconcile publication evidence with current and earlier revisions and validate separate render counts. Invalid responses stay hidden and readers can retry. The regression first reproduced acceptance of a different platform.

Production builds, 31 focused tests, 3 HTTP tests, 11 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/outcome-details-evidence.json. ANALYTICS-82 at f48165f passed all 41 steps of #725 with a paired receipt. Check the outcome-details receipt for exact CI. Assess recording historical subscription prices from verified events without inferring them from invoices. Check PR ownership first. Live providers, devices, deployment and full acceptance remain open.

## ANALYTICS-82 - 2026-12-25

Integrated PR #82 at 8805072. Performance compares current workflow status for items created in each period by platform and format. Item details separate publication evidence by revision from renders. Downloads require exact media types, filter scope and a matching SHA-256 checksum. Server error details stay private.

Production builds, 31 focused tests, 3 HTTP tests, 11 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/analytics-82-evidence.json. CAPTION-FOCUS at 462ad72 passed all 41 steps of #724 with a paired receipt. Check the analytics-82 receipt for exact CI. Review item detail validation and platform historical subscription evidence. Check active ownership first. Live providers, devices, deployment and full acceptance remain open.

## CAPTION-FOCUS - 2026-12-25

Analytics PR run #721 failed at caption-editor-tools.spec.ts when the split preview stayed open after a duration edit. A new local regression detected missing focus when the preview appeared. Split and merge previews now focus during layout, before the next input. The browser test also verifies the duration changed and retained focus. The exact timing on the old runner is unknown.

Production builds, 24 focused tests, 2 HTTP tests, 6 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/caption-focus-evidence.json. ADMIN-MONTHLY at 1eba405 passed all 41 steps of #723 with a paired receipt. Check the caption-focus receipt for exact CI. Recheck PR #82 head, handoff and updated test merge before integration. Continue Admin reporting gap assessment. Live providers, devices, deployment and full acceptance remain open.

## ADMIN-MONTHLY - 2026-12-25

Platform Activity offers up to twelve UTC months of recorded paid invoices through the applied end date. Amounts stay in one currency and in minor units. Other currencies and incomplete rows have separate counts. This does not establish net revenue or recurring revenue churn.

Production builds, 30 focused tests, 1 HTTP tests, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin-monthly-evidence.json. TREND-SCOPE at 83cd9b7 passed all 41 steps of #722 with a paired receipt. Check the admin-monthly receipt for exact CI. Review Analytics PR #82 ownership before integration. Assess the source history needed to measure recurring revenue churn. Live providers, devices, deployment and full acceptance remain open.

## TREND-SCOPE - 2026-12-25

Trend Review removes private URL parameters and personal details in source labels before grouping records. The interactive response includes authorized workspace identity. The panel verifies workspace, filters and both date windows, clears denied reports and offers manual retry outside alerts for temporary failures.

Production builds, 10 focused tests, 2 HTTP tests, 4 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/trend-scope-evidence.json. VIDEO-8081 at 340c72d passed all 41 steps of #719 with a paired receipt. Check the trend-scope receipt for exact CI. Assess historical revenue reporting in Admin. Keep Analytics separate for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## VIDEO-8081 - 2026-12-25

Integrated PRs #80 and #81. Saved renders support bounded manual retries and local scene and caption search. Timed captions validate individual fields, split at grapheme boundaries and merge adjacent cues. Browsers without Intl.Segmenter only offer splits for printable ASCII. Other text stays editable. Windows preview tests passed with local font paths. The additional media HTTP test failed on Hindi rendering because Windows FFmpeg lacks librsvg. Verify this and Japanese render review in Linux CI.

Production builds, 24 focused tests, 2 HTTP tests, 9 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/video-8081-evidence.json. GROWTH-79 at 25652ef passed all 41 steps of #712 with a paired receipt. Check the video-8081 receipt for exact CI. Review Trend Review privacy and stale results, then Admin historical reporting. Keep Analytics separate for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## GROWTH-79 - 2026-12-25

Integrated PR #79. Growth adds searchable internal sources, filtered experiment history and current recommendation evidence. The first 25 publications and paged search both exclude mismatched content before applying the limit. Pagination checks record timestamps and audit action. Evidence reflects current records, not a frozen decision snapshot.

Production builds, 15 focused tests, 4 HTTP tests, 9 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/growth-79-evidence.json. RESEARCH-78 at c021c69 passed all 41 steps of #707 with a paired receipt. Check the growth-79 receipt for exact CI. Review Trend Review source privacy and stale results. Keep Video Studio review and caption editing separate for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## RESEARCH-78 - 2026-12-25

Integrated PR #78. Competitor comparison, search planning and community Q&A verify workspace and applied filters, discard obsolete responses and clear denied results. The server scrubs competitor and search source fields before deriving identifiers and groups. The browser also checks older responses. Sources differing only in removed private fields may group together.

Production builds, 28 focused tests, 5 HTTP tests, 9 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/research-78-evidence.json. CAMPAIGN-IDEMPOTENCY at a391bf2 passed all 41 steps of #706 with a paired receipt. Check the research-78 receipt for exact CI. Review trend source identities and stale responses in research-trend-review.tsx. Keep Growth separate for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## CAMPAIGN-IDEMPOTENCY - 2026-12-25

Campaign creation accepts an optional UUID request key. The workspace, actor and key determine a stable campaign ID. Concurrent inserts share the database primary key and audit transaction. Same data returns the existing row and changed details return 409. Retry reuses the original payload only in the open dialog. Closing or reloading discards the key. Unkeyed clients keep previous behavior. The isolated verifier supports --web-port after another local site answered on port 3000. Checks ran on port 13589. Redis 5 lacked GETDEL and all five OAuth tests initially failed. One MULTI/EXEC now requires successful read and deletion before exchanging the code. Concurrent callbacks, replay and access controls passed.

Production builds, 16 focused tests, 18 HTTP tests, 27 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/campaign-idempotency-evidence.json. BRIEFS-77 at 1894b16 passed all 41 steps of #703 with a paired receipt. Check the campaign-idempotency receipt for exact CI. Review Research Intelligence PR #78 against current main and confirm ownership before integration. Live providers, devices, deployment and full acceptance remain open.

## BRIEFS-77 - 2026-12-25

PR #77 binds brief and insight results to workspace and filters and protects private drafts and retry flows. Assembly checks the submitted fields, source IDs and revisions. The browser rebuilds Markdown from validated fields using the server formatter and reports unavailable clipboard access.

Production builds, 28 focused tests, 5 HTTP tests, 8 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/briefs-77-evidence.json. RESEARCH-76 at 7c3bda0 passed all 41 steps of #700 with a paired receipt. Check the briefs-77 receipt for exact CI. Review duplicate prevention for campaign creation. Keep competitor comparison, search planner and audience research separate for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## RESEARCH-76 - 2026-12-24

PR #76 validates citation and quality results against workspace and filters. Strategy lineage details require both the authorized workspace ID and requested job ID. The quality test checks a safe alert, absence of server text and successful retry outside the alert. This resolves both follow-ups in research-report-safety-evidence.json. Branch runs #698 and #699 failed the old raw error assertion.

Production builds, 12 focused tests, 4 HTTP tests, 19 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/research-76-evidence.json. STRATEGY-75 at 463d4eb passed all 41 steps of #693 with a paired receipt. Check the research-76 receipt for exact CI. Review server-side duplicate prevention for campaign creation. Reserve Briefs and Strategy Insights for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## STRATEGY-75 - 2026-12-24

PR #75 checks strategy evidence and recommendation references, rejects stale reads and protects keyboard retry. The panel reads only selected frozen research fields through a workspace and strategy job scoped endpoint. Coverage distinguishes captured records from sources still usable at generation. Explicit Agent trace downloads retain their original contract.

Production builds, 26 focused tests, 12 HTTP tests, 17 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/strategy-75-evidence.json. COMMAND-CENTER-74 at f74bf22 passed all 41 steps of #690 with a paired receipt. Check the strategy-75 receipt for exact CI. Review server-side duplicate prevention for campaign creation. Reserve Citations and Quality reports for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## COMMAND-CENTER-74 - 2026-12-24

PR #74 adds workspace and role checks, safe errors and keyboard retry to Command Center cards. Integration rejects mixed workspace IDs and oversized previews. All dashboard reads including time saved share one read-only repeatable-read transaction and cutoff. Only owners and admins receive credit balance alerts.

Production builds, 11 focused tests, 1 HTTP test, 9 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/command-center-74-evidence.json. PLATFORM-DETAIL-FILTERS at 2e7c3ab passed all 41 steps of #689 with a paired receipt. Check the command-center-74 receipt for exact CI. Review campaign creation retries for server-side duplicate prevention. Reserve strategy review for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## PLATFORM-DETAIL-FILTERS - 2026-12-24

Editing dates or the payment currency closes comparisons and currency details and cancels pending reads. The main report keeps its applied filters. Discarding currency edits restores the applied code and keyboard focus. Secondary panels stay closed until reopened.

Production builds, 42 focused tests, 1 HTTP test, 39 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/platform-detail-filters-evidence.json. PLATFORM-EXPORT-FILTERS at 4436667 passed all 41 steps of #688 with a paired receipt. Check the platform-detail-filters receipt for exact CI. Review the status and ownership of Command Center PR #74 before integration. Review campaign creation retries for server-side duplicate prevention. Live providers, devices, deployment and full acceptance remain open.

## PLATFORM-EXPORT-FILTERS - 2026-12-23

Platform Activity pauses CSV export for edited dates and unapplied payment currencies. Editing a filter cancels an in-flight verification. Applying or discarding edits restores export and the server access check. The displayed report keeps its applied filters.

Production builds, 42 focused tests, 1 HTTP test, 38 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/platform-export-filters-evidence.json. AI-COST-72-73 at 00d59c3 passed all 41 steps of #685 with a paired receipt. Check the platform-export-filters receipt for exact CI. Review platform report comparison and detail access during filter changes. Keep Workspace Command Center separate for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## AI-COST-72-73 - 2026-12-23

PRs #72 and #73 validate AI Cost reports and exports and give analysts read-only access in Performance without billing requests. Each report uses one read-only repeatable-read transaction for bounded scans, totals, full-window aggregates and content details. A successful export writes its audit entry outside the snapshot.

Production builds, 7 focused tests, 1 HTTP test, 16 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/ai-cost-72-73-evidence.json. ACTIVITY-SUMMARY at 99ef9ba passed all 41 steps of #684 with a paired receipt. Check the ai-cost-72-73 receipt for exact CI. Review platform Activity export filters and access loss. Keep Workspace Command Center separate for Antigravity. Live providers, devices, deployment and full acceptance remain open.

## ACTIVITY-SUMMARY - 2026-12-23

Workspace Activity returns up to 100 recent summaries ordered by creation time and ID. Member responses and JSON downloads omit actor IDs, entity IDs and raw audit details except numeric revision. Dashboard and export reads reject malformed, duplicate and mixed-workspace rows. Stored audit history is unchanged.

Production builds, 8 focused tests, 1 HTTP cases, 7 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/activity-summary-evidence.json. ATTRIBUTION-SCOPE at 0d073f4 passed all 41 steps of #679 with a paired receipt. Check the activity-summary receipt for exact CI. Review AI Cost #72 and dependent #73 with current ownership before integration. Check platform activity export filters separately. Live providers, devices, deployment and full acceptance remain open.

## ATTRIBUTION-SCOPE - 2026-12-23

Attribution overview and item pages return the authorized workspace ID. The panel checks workspace, campaign and date range on both reads, plus item readiness and page bounds. Mismatches block CSV and JSON downloads and cannot append rows.

Production builds, 12 focused tests, 2 HTTP cases, 4 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/attribution-scope-evidence.json. TIME-SAVED-EXPORTS at 90e75db passed all 41 steps of #678 with a paired receipt. Check the attribution-scope receipt for exact CI. Check ownership of AI Cost #72 before integration. Review activity exports and report access separately. Live providers, devices, deployment and full acceptance remain open.

## TIME-SAVED-EXPORTS - 2026-12-23

Time saved rejects mismatched workspaces before showing a report. Downloads check the media type, workspace and UTC window. CSV checks the requested scope, section order, column count and formula triggers. JSON checks report sections and forbidden fields.

Production builds, 8 focused tests, 1 HTTP cases, 6 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/time-saved-exports-evidence.json. RESEARCH-71 at 13a8ac7 passed all 41 steps of #677 with a paired receipt. Check the time-saved-exports receipt for exact CI. Review pending AI Cost #72 against current main and check ownership before integration. Review other reporting downloads for mismatched workspace and date filters. Live providers, devices, deployment and full acceptance remain open.

## RESEARCH-71 - 2026-12-23

Integrated #71 (a3478d7). Obsolete exports are cancelled and denied reports cleared. JSON, CSV and Markdown downloads require exact media types. CSV checks the shared 19-column header and every quoted field against the serializer, including formula neutralization.

Production builds, 3 focused tests, 1 HTTP cases, 3 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/research-71-evidence.json. PUBLISHING-68-70 at ca3ef10 passed all 41 steps of #674 with a paired receipt. Check the research-71 receipt for exact CI. Review workspace report access and export coverage against the current task board and active PR ownership. Live providers, devices, deployment and full acceptance remain open.

## PUBLISHING-68-70 - 2026-12-23

Integrated #68 (e58753c), its dependent #69 (2ddbd7e), then #70 (664883a). Publishing review checks action confirmations and locks pending dispatch. Connections hide revoked rows. BullMQ 6.3.5 brings cron-parser 5.10.1 to resolve the two moderate audit findings. Policy saves check revision and normalized rules and offer a read-only check after ambiguous responses.

Production builds, 31 focused tests, 4 HTTP cases, 12 browser flows and a 29-migration upgrade passed locally. Credits HTTP passed separately. Windows recovery passed 2/5. Two renders lacked the configured font and media restart timed out before UNKNOWN. Verify Linux CI. Both audits found zero vulnerabilities. See docs/qa/publishing-68-70-evidence.json. CALENDAR-RETRY at cc1c944 passed all 41 steps of #669 with a paired receipt. Check the publishing-68-70 receipt for exact CI. Review #71 separately for research export MIME, headers and record boundaries. Keep AI cost work separate. Live providers, devices, deployment and full acceptance remain open.

## CALENDAR-RETRY - 2026-12-22

Reloading calendar options checks the active filter and pending campaign assignment against their workspace and IDs. The date and assignment survive a stale cursor. A mismatched response blocks saving. Retry only reads and later pages remove duplicates.

Production builds, 31 focused tests, 12 HTTP cases, 35 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/calendar-retry-evidence.json. CALENDAR-CAMPAIGNS at ed08931 passed all 41 steps of #666 with a paired receipt. Check the calendar-retry receipt for exact CI. Review pending publishing changes on #69 and #70 against Antigravity feedback before integration. Preserve #68 as the parent of #69 and keep research export work separate. Live providers, devices, deployment and full acceptance remain open.

## CALENDAR-CAMPAIGNS - 2026-12-22

Calendar filters and planning share 25-row campaign pages. The planner includes its saved campaign from the calendar item even when that option is outside the current page. Access denial clears both option lists and blocks plan saves. Temporary failures allow read-only retry. The editor and calendar share option validation and pagination.

Production builds, 31 focused tests, 12 HTTP cases, 34 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/calendar-campaigns-evidence.json. CAMPAIGN-SELECTOR at 2339480 passed all 41 steps of #659 with a paired receipt. Check the calendar-campaigns receipt for exact CI. Review publishing PRs #68 through #70 in dependency order against current main and check active ownership. Live providers, devices, deployment and full acceptance remain open.

## CAMPAIGN-SELECTOR - 2026-12-22

The editor verifies the linked campaign by workspace and ID and loads options 25 at a time. It preserves the draft ID during loading, errors and retries, removes duplicate options and clears option names on access denial. The content library no longer requests the old 100-row list. Calendar filtering is unchanged.

Production builds, 15 focused tests, 11 HTTP cases, 18 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/campaign-selector-evidence.json. CAMPAIGN-DIRECTORY at 7b241b5 passed all 41 steps of #655 with a paired receipt. Check the campaign-selector receipt for exact CI. Review the calendar campaign filter beyond 100 entries and check current PR ownership before changing it. Live providers, devices, deployment and full acceptance remain open.

## CAMPAIGN-DIRECTORY - 2026-12-22

Campaigns loads 25 rows per page using creation time and ID. The API checks cursor ownership and counts only workspace content. Retry keeps existing rows on temporary errors. Denial clears the list and pagination. Keyboard focus moves to the first appended heading. Direct campaign reads and editor selectors retain their existing contracts.

Production builds, 15 focused tests, 12 HTTP cases, 17 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/campaign-directory-evidence.json. CAMPAIGN-CREATE at 9cc6ecc passed all 41 steps of #654 with a paired receipt and reverified the keyboard flow from #653. Check the campaign-directory receipt for exact main CI. Review the editor campaign selector for existing links beyond the first 100 campaigns and check current PR ownership. Live providers, devices, deployment and full acceptance remain open.

## CAMPAIGN-CREATE - 2026-12-21

Campaign creation locks the form during a pending write. Validation errors preserve drafts. Denied writes clear the form and list. Unconfirmed outcomes offer list review instead of resubmitting. This client guard does not provide server-side idempotency.

Production builds, 15 focused tests, 12 HTTP cases, 22 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/campaign-create-evidence.json. CAMPAIGN-DIRECT at dd3b7a8 failed #653 on keyboard dialog opening while New campaign could be disabled during initial load. Both recovery jobs passed. The test now waits for enabled state and verifies focus before Enter. All four accessibility flows passed locally. The next main CI covers both changes. Check the campaign-create receipt for exact main CI. Review the 100-row campaigns list limit, including older records and tenant-checked pagination. Check current PR ownership first. Live providers, devices, deployment and full acceptance remain open.

## CAMPAIGN-DIRECT - 2026-12-21

Content workspace checks campaign identity and tenant before display. Parallel reads prioritize access denial and cancel obsolete loads. Campaign errors suppress empty prompts, disable creation and offer a read-only retry.

Production builds, 15 focused tests, 11 HTTP cases, 17 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/campaign-direct-evidence.json. CAMPAIGN-REFRESH at ffbe800 passed all 41 steps of #652 with a paired receipt. Check the campaign-direct receipt for exact main CI. Review duplicate campaign creation and dialog draft handling during pending writes. Check PR ownership before starting. Live providers, devices, deployment and full acceptance remain open.

## CAMPAIGN-REFRESH - 2026-12-21

Campaign analytics details can refresh recorded counts. Refresh clears old data, moves focus to the heading and marks the view busy. Retry actions stay outside announcements. Denied reads retain existing search access handling.

Production builds, 15 focused tests, 2 HTTP cases, 5 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/campaign-refresh-evidence.json. INTEGRATION-65-67 at 898cb5f passed all 41 steps of #651 with a paired receipt. Check the campaign-refresh receipt for exact main CI. Review direct campaign navigation and related workspace access handling against active PR ownership. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION-65-67 - 2026-12-21

PRs #65–67 protect asset intelligence, asset lineage and publication search detail against late responses and access changes. Integration requires the current workspace ID and rejects hidden private fields, excessive nesting, malformed inventory lists and misleading CSV media types.

Production builds, 13 focused tests, 3 HTTP cases, 10 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration65-67-evidence.json. INTEGRATION-63-64 at 1c174af passed all 41 steps of #650 with a paired receipt. Check the integration65-67 receipt for exact main CI. Review remaining workspace search detail views for stale results and denied reads. Check current PR ownership first. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION-63-64 - 2026-12-21

PRs #63 and #64 clear denied localization and webhook data and cancel obsolete checks and exports. Integration rejects malformed lists, mismatched workspace or locale in reports and previews, and misleading CSV types. Resetting filters after denial cannot trigger a fresh read.

Production builds, 15 focused tests, 2 HTTP cases, 18 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration63-64-evidence.json. EXPORT-ACCESS at 42b7814 passed all 41 steps of #649 with a paired receipt. Check the integration63-64 receipt for exact main CI. Review asset intelligence #65, asset search #66 and publication search #67 against current main before integration. Live providers, devices, deployment and full acceptance remain open.

## EXPORT-ACCESS - 2026-12-21

Workspace status and export denial (401, 403 or 404) clears private health data and cancels pending requests. A temporary refresh failure keeps the previous view. Leaving Settings cancels personal downloads. Both exports still verify NDJSON before saving.

Production builds, 26 focused tests, 22 HTTP cases, 8 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/export-access-evidence.json. REPORT-ACCESS at 46665fd passed all 41 steps of #638 with a paired receipt. Check the export-access receipt for exact main CI. Review PR #63 before integration. Reject malformed localization lists and misleading CSV types. Keep Antigravity worktrees separate. Live providers, devices, deployment and full acceptance remain open.

## REPORT-ACCESS - 2026-12-21

Activity refreshes on entry and before exporting up to 100 rows. Denial clears history. Time saved clears denied reports and filters, cancels obsolete downloads and retries reads without replaying exports.

Production builds, 13 focused tests, 2 HTTP cases, 16 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/report-access-evidence.json. INTEGRATION-60-62 at f471453 passed all 41 steps of #637 with a paired receipt. Check the report-access receipt for exact CI. Review workspace data export and personal export handling for obsolete downloads. Respect the Antigravity evening queue. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION-60-62 - 2026-12-21

Team PRs #60–62 add separate member and invitation pages, server search, retry controls and keyboard focus recovery. Integration preserves organizationId, matches literal pattern characters, and clears private data on workspace 404 while keeping stale cursor recovery. The UI verifier accepts digits in test names.

Production builds, 12 focused tests, 2 HTTP cases, 16 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration60-62-evidence.json. GROWTH-ATTRIBUTION-ACCESS at 19d8b20 passed all 41 steps of #634 with a paired receipt. Check the integration60-62 receipt for exact CI. Review Time saved and Activity for stale reads on access loss. Check parallel work before editing. Live providers, devices, deployment and full acceptance remain open.

## GROWTH-ATTRIBUTION-ACCESS - 2026-12-21

Growth clears the private view and drafts when an active request returns 401, 403 or 404. Attribution clears protected analytics on denied reads, pagination, exports and UTM previews. A temporary sibling error cannot mask a later denial.

Production builds, 24 focused tests, 3 HTTP cases, 20 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. The extra full Windows HTTP run passed 122 of 133. Four platform APIs exited early and passed on isolated reruns. Five OAuth cases lost the database and failed again on a fresh fixture with callback and exchange mismatches. Windows lacked SIGSTOP and the configured render font. Check exact Linux CI for these suites. See docs/qa/growth-attribution-access-evidence.json. INTEGRATION-58-59 at e0678d7 passed all 41 steps of #629 with a paired receipt. Check the growth-attribution-access receipt for exact CI. Review Time saved and Activity for stale reads after permission changes. Check Team PR ownership before integration. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION-58-59 - 2026-12-21

Run #628 stopped at Activate experiment with the new draft still loading. The selection effect now owns the detail read after creation. The test checks for one detail request and an enabled action. All 11 workspace finder tests passed locally. The exact CI transport timing is unknown.

Account Security #58 keeps confirmed changes separate from failed session reads. Repeated refresh failures keep the confirmation and a read-only retry without repeating the write. Team #59 filters loaded members and invitations by name, email and role. Losing access clears the search, invitation address and role selection.

Production builds, 13 focused tests, 2 HTTP cases, 34 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration58-59-evidence.json. MEDIA-ANALYTICS-ACCESS at 6367ac0 passed all 41 steps of #623 with a paired receipt. Check the integration58-59 receipt for exact main CI. Review Growth reference lists and recommendation data on permission loss. Check Attribution read and export denials. Live providers, devices, deployment and full acceptance remain open.

## MEDIA-ANALYTICS-ACCESS - 2026-12-21

Generated Media clears history, prompts, rights, selected sources, scene targets and pending retry data after a denied read or write. Automatic reads pause until a successful manual refresh. Analytics treats a delayed workspace denial as authoritative even after a temporary error. An AI usage denial alone leaves the workspace overview available.

Production builds, 32 focused tests, 2 HTTP cases, 27 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/media-analytics-access-evidence.json. INTEGRATION-55-57 at 867b16d passed all 41 steps of #622 with a paired receipt. Check the media-analytics-access external receipt for exact CI. Review the remaining parallel reads in Growth and Attribution. Check the Sessions and Team handoff before integration. Live providers, devices, deployment and full acceptance remain open.

## INTEGRATION-55-57 - 2026-12-21

Calendar #55 limits campaign names and historical schedules to the returned page during filtered scans. Asset library #56 pages 50 items with retry and boundary recovery. Notifications #57 adds an unread-only filter with acknowledgement reconciliation. Asset and notification lists use ID tie-breakers. A shared parallel read helper prevents a temporary failure from masking a delayed denial in Credits, Assets and Notifications.

Production builds, 72 focused tests, 5 HTTP cases, 37 browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/integration55-57-evidence.json. BILLING-ACCESS at af2e736 passed all 41 steps of #621 with a paired receipt. Verify the exact integration main run and pair the receipt. Review remaining parallel reads for mixed access failures. Check Sessions and Team ownership before starting new work. Live providers, devices, deployment and full acceptance remain open.

## BILLING-ACCESS - 2026-12-21

A billing 503 previously masked a later credit history 403 and left both balances and the adjustment draft visible in an isolated browser reproduction. The parallel reads now reject access loss immediately and report temporary errors only after sibling reads finish. A successful retry starts with an empty adjustment draft.

Production builds, 18 focused tests, 1 HTTP test, fifteen browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/billing-access-evidence.json. BILLING-SETTLEMENT at 72f6e6c passed all 41 steps of #616 with a paired receipt. Verify the exact billing-access main run and pair the receipt. Review Calendar #55, Assets #56 and Notifications #57 before integration. Live providers, devices, deployment and full acceptance remain open.

## BILLING-SETTLEMENT - 2026-12-21

After an uncertain reservation review, the same submission can be retried. Changed values require a successful credits refresh first. After a confirmed adjustment or settlement, stale balances and write controls stay hidden if history cannot be refreshed. Refresh only reads data. An isolated HTTP replay produced one settlement entry and one audit record.

Production builds, 18 focused tests, 1 HTTP test, fourteen browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/billing-settlement-evidence.json. BILLING-FORMS at cb050ca passed all 41 steps of #613 with a paired receipt. Check the billing-settlement receipt. Review Calendar PR #55 and monitor the separate asset and notification queues. Review stale credit history during partial refresh failures. Live providers, devices, deployment and full acceptance remain open.

## BILLING-FORMS - 2026-12-21

The amount, reason, consumption and review evidence fields are disabled while Credits is busy. Transient failures restore editing with all four values intact. In the mounted view, adjustment retries reuse the original amount, trimmed reason and key. After a failed submission, starting a different adjustment requires a successful history refresh and explicit restart. A platform downgrade clears admin drafts. Leaving the page does not cancel a server operation.

Production builds, 18 focused tests, 2 HTTP cases, eleven browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/billing-forms-evidence.json. ANALYTICS-5354 at a22e941 passed all 41 steps of #610 with a paired receipt. Check the billing-forms receipt for exact main CI. Review reservation settlement and history reconciliation after uncertain responses. Monitor Calendar, Assets and Notifications without editing their worktrees. Live providers, devices, deployment and full acceptance remain open.

## ANALYTICS-5354 - 2026-12-21

Integrated #53 (4677489) then #54 (eb52715). Platform cohorts join both periods before limiting results. Workspace diagnostics are distinct from campaign totals. The panel adds comparison, search, sorting, scoped export and access-loss handling. These are internal activity counts only.

Production builds, 21 focused tests, 2 HTTP cases, nine browser flows and a 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/analytics5354-evidence.json. BILLING-ACTIONS at 2a5aec6 passed all 41 steps of #609 with a paired receipt. Check the analytics5354 external receipt for exact main CI. Protect credit form edits while writes are pending. Keep Calendar, Assets and Notifications with Antigravity. Live providers, devices, deployment and full acceptance remain open.

## BILLING-ACTIONS - 2026-12-21

Denied checkout, portal, credit adjustment and reservation review actions clear the credit view and private drafts on 401, 403 or 404. Temporary failures preserve retry keys where supported. Late results cannot redirect or refresh an abandoned view.

Research evidence validation now rejects normalized IPv4 and bracketed IPv6 hosts without importing node:net into the browser. Local dev returned HTTP 200 on an isolated port. Local production builds, 18 credit and 76 research/evidence tests, two HTTP cases, nine browser flows and populated upgrade passed. Both audits reported zero vulnerabilities. See docs/qa/billing-actions-evidence.json.

BILLING-HISTORY (3acc0de, #604) and BILLING-RESERVATIONS (bc5319a, #600) passed all 41 steps each. Both external receipts match their source archives. Check the external billing-actions receipt for exact main CI. Review Analytics #53 and its dependent #54 in order. Check credit form edits during pending submissions. Live providers, deployment, devices and full acceptance remain open.

## BILLING-HISTORY - 2026-12-21

Credits & usage now pages invoices by period end, creation time and ID. Both invoice and credit history retain the previous page on temporary errors and clear workspace billing data on access denial.

Local production builds, 18 focused unit tests, two HTTP cases, four browser flows and populated upgrade passed. Both audits reported zero vulnerabilities. See docs/qa/billing-history-evidence.json.

BILLING-RESERVATIONS (bc5319a, #600) and MEDIA-01F (1841290, #599) passed all 41 steps each. Both external receipts match their source archives. Run #603 failed during physical media restart with a fetch error. The exact transport cause is unknown. Recovery reads now use separate connections and identify the failing stage without logging private URLs or cookies. All 34 focused recovery checks passed locally.

Check the external billing-history-recovery-final-ci-receipt.json for exact main CI. Review Analytics PR #53 against current main before integration. Live providers, deployment, devices and full acceptance remain open.

## BILLING-RESERVATIONS - 2026-12-21

Credits & usage shows open holds in pages of 100. Filter by Reserved or Needs review across the workspace. Matching timestamps use ID order. Settling the last item on a page keeps its position usable.

Local production builds, 8 unit tests, one HTTP case, two browser flows and populated upgrade passed. Both audits reported zero vulnerabilities. See docs/qa/billing-reservations-evidence.json.

SWITCH-52 (114718f, #598) and MEDIA-01F (1841290, #599) passed all 41 steps each. Both external receipts match their source archives. Check the external billing-reservations receipt for exact main CI. Review the workspace invoice and ledger pagination access paths. Keep Analytics H–K separate. Live providers, deployment, devices and full acceptance remain open.

## MEDIA-01F - 2026-12-20

Media generation responses explicitly select public fields. Workspace NDJSON also omits provider job and request identifiers. Internal worker records remain intact.

API build, six media units and 21 isolated HTTP export cases passed locally. Windows cannot pause the media worker with SIGSTOP and the browser render failed to read the configured font. Check full Linux CI. See docs/qa/media01f-evidence.json.

PR #52 merged at [114718f, run #598](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/50628154280). Verify both external receipts for SWITCH-52 and MEDIA-01F. Check Analytics H–K ownership before starting the next Admin or Billing item. Live providers, devices, deployment and full acceptance remain open.

## SWITCH-52 - 2026-12-20

Workspace switching waits for pending writes. YouTube connections clear cached channel details, notices and actions on 401 or 403 during authorization, disconnection or refresh. Denied writes cannot trigger a follow-up list read.

PR #52 at e576594 passed runs #595 and #596. Combined local verification passed Prisma, API and web builds, 5 guard tests, 1 collaboration HTTP test, 12 browser flows and the populated 29-migration upgrade. Both audits found zero vulnerabilities. See docs/qa/switch52-evidence.json.

Check switch52-final-ci-receipt.json for exact main CI and ZIP. Review generated media provider identifiers in API responses. Keep Analytics H–K separate. Live providers, physical devices, deployment and full acceptance remain open.

ADMIN-01BF at [07dc4c7, run #597](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/50611287634) passed all three jobs and 41 steps. The source ZIP and receipt match.

## ADMIN-01BF - 2026-12-20

Admin Overview shows the Stripe mode, local override indicator and separate signed test webhook status. The existing validation rules are shared without exposing credentials or constructing a Stripe client for the report.

Prisma, API and web builds, 34 focused tests, 2 HTTP cases, 38 browser flows and a populated 29-migration upgrade passed locally. Both audits found zero vulnerabilities. See docs/qa/admin01bf-evidence.json.

Pair admin01bf-final-ci-receipt.json with the published SHA and ZIP. Review the PR #52 handoff and latest main overlap before integration.

Configuration does not verify live connectivity or delivery. Live providers, devices, deployment and full acceptance remain open.

ADMIN-01BE closed at [31540fa, run #594](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/50606860683). All 41 steps across three jobs passed. The source ZIP and receipt match.

## EDITOR-01AQ completed

Japanese selector caption frames passed all four placement bounds. Final e71637f passed [run #357](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/49392237619) with 41 steps across three jobs. The ZIP and receipt are paired. Product variation rendering remains disabled.

## Completed ANALYTICS-01B integration

PR #20 added internal metrics, date filters, drill-down and role-guarded exports. Implementation 312626c (#355) and final fa95418 (#356) passed all three jobs and 41 steps each. Source ZIP and receipt paired. External metrics and attribution remain open.

<!-- INTEGRATION01D_CURRENT_START -->
## Completed: RESEARCH-01J and SECURITY-01B integration - 2026-12-15

PRs #18 and #19 were merged into main with tenant-scoped read-only research lineage, Account Security session controls and corrected stale-only pagination. Implementation ff2be76/[run #353](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/49372576501) and final continuity 62a39d4/[run #354](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/49377354817) each passed three jobs and 41 required steps. The external source ZIP and final receipt are paired; the artifact API metadata was recorded, while artifact ZIP bytes/reports remain uninspected. PR #20 was separate at this checkpoint and was integrated subsequently. Live-provider, device, deployment and full-master gates remain open.
<!-- INTEGRATION01D_CURRENT_END -->

<!-- EDITOR01AP_CURRENT_START -->
## Completed: EDITOR-01AP test-only decoded CJK variation frames - 2026-12-15

Implementation ffc6772/run #346 and final continuity f6aa9c8/[run #348](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/49144315256) each passed three jobs and 41 required steps. The external portable source ZIP and final receipt are paired and CRC/manifest checked; artifact metadata is recorded but artifact bytes/reports were not inspected. Product CJK variation rendering remains fail-closed. Full-scene/caption/cache/device, live-provider, deployed and full-master acceptance remain open; CI does not deploy.
<!-- EDITOR01AP_CURRENT_END -->

<!-- EDITOR01AO_CURRENT_START -->
## Completed: EDITOR-01AO CJK selector layout and scene-cache prerequisite - 2026-12-13

Implementation 422fb3c/run #340 and final continuity db8403e/[run #344](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/49138091229) each passed all three jobs and 41 required steps. The unchanged scene-cache key has direct BMP/supplementary selector identity tests for title/captions, and pinned Japanese default/mapped/missing pairs pass shaping, measurement and layout checks. The external portable source ZIP and final receipt are paired in organic-marketing-os-project-files. Four final artifact names/sizes/digests were recorded; artifact bytes and embedded reports were not inspected because download returned HTTP 401. Product CJK variation rendering remains fail-closed. Decoded frames, full-scene/caption/cache/device acceptance, live providers, deployment and full-master acceptance remain open. CI verifies fixtures and does not deploy.
<!-- EDITOR01AO_CURRENT_END -->

<!-- INTEGRATION01C_CURRENT_START -->
## Current: ADMIN, ANALYTICS, SECURITY and CONTENT backend integration - 2026-12-12

Draft PRs #14–#17 were reviewed and integrated without editing their Antigravity worktrees. Merge commits retain all four branch heads as ancestors; combined implementation ab3b21f passed exact [run #336](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/49005227703) across all three jobs and 41 required steps. The integration registers both platform-admin and analytics modules and adds targeted tenant/revision safeguards: active owned session cursors, workspace/domain-owned analytics cursors, current-revision calendar schedules, and PostgreSQL-grouped AI usage. The original backend APIs remain read-only where specified and retain role, tenant and secret redaction guards.

Local Prisma/API/web production build, 18 focused unit/PGlite tests, formatting and both zero-vulnerability audits passed. A full Windows unit attempt had 338 pass/126 environment failures: 74 missing render fonts, 45 missing FFmpeg librsvg and 7 missing Python/HarfBuzz command; no other failure category. The owned HTTP verifier refused occupied port 3000 before contacting existing services. Run #334 exposed an existing missing-cursor HTTP assertion, and #335 exposed a rapid asset-editor reopen race; both fixes retain the original assertions. Exact Linux CI supplies the pinned fixtures and verifies full native application, Compose and migration/PITR jobs. The separate continuity commit and portable source package/final receipt require their own exact CI; inspect the paired external receipt for closure. No provider or deployment acceptance is claimed.

ADMIN-01, ANALYTICS-01, SECURITY-01 and CONTENT remain partial product tracks. Admin write tools, external analytics/attribution, frontend calendar, live providers, real devices, deployed acceptance, production durability and full-master acceptance remain open. Preserve real credentials, databases, media, volumes and Antigravity research worktree.
<!-- INTEGRATION01C_CURRENT_END -->


<!-- A11Y01B_CURRENT_START -->
## Completed: A11Y-01B media preview names and asset editor keyboard reopen - 2026-12-11

Asset-library video/audio players use asset-specific accessible names and the storyboard video uses its scene number. The asset editor restores focus only after React commits the closed state, so Escape followed immediately by Enter reopens it. Initial commit 6bea57a/run #324 exposed the reopen failure; corrected implementation dea1bca/run #325 passed 78/78 browser cases and all three jobs/41 steps. Continuity commit b2c22a71b09b7e1f747c641f640f8941e2445740 passed exact [run #327](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/48820909029): 22/22 native application, 8/8 Compose/restore and 11/11 populated upgrade/PITR steps; 449/449 unit cases, 78/78 browser cases, 26 migrations and zero audit vulnerabilities. All four final artifact ZIPs matched API SHA-256 and passed CRC; embedded reports were inspected. The portable source ZIP and external final receipt are paired outside the repository. Real screen readers, physical devices, native High Contrast, deployed/live-provider and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- A11Y01B_CURRENT_END -->
<!-- A11Y01_INTEGRATION_START -->
## Completed: A11Y-01 automated integration - 2026-12-11

PR #13 at 60fc993 was reviewed and merged into main at bb5c67c7189c260da0f82aa7f3cb47d03f834ef1. Exact [run #321](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/48773687328) passed all three jobs/41 steps, and its portable source ZIP/external receipt are paired. The branch's mobile drawer, focus and field-specific aria-invalid review issues were addressed. Automated keyboard, semantic, contrast, zoom and forced-colors coverage is integrated; real screen-reader/device and deployed acceptance remains open.
<!-- A11Y01_INTEGRATION_END -->
<!-- EDITOR01AN_CURRENT_START -->
## Completed: EDITOR-01AN CJK missing-UVS fallback rejection - 2026-12-11

The patched Fontkit Cmap 14 lookup returns .notdef for a base/selector pair absent from both default and explicit non-default mappings. Declared default and explicit mappings retain their behavior in CJS/ESM coverage for BMP and supplementary selectors. Product CJK variation rendering remains fail-closed. Implementation 1221d85/run #319 passed all three jobs/41 steps; final continuity commit 3337b4708aa96c9d90c8bcddd1a5849990b3d343 passed exact [run #320](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/48763901933), all three jobs/41 steps. Its portable source ZIP and external final receipt are paired outside the repository. Final artifact metadata was recorded, while artifact bytes/reports were uninspected. Selector-aware layout/cache identity, decoded-frame review, broader script/font/device acceptance, live-provider, deployed and full-master gates remain open.
<!-- EDITOR01AN_CURRENT_END -->
<!-- NOTIFY01P_HISTORY_START -->
## Completed: NOTIFY-01P text AI failure notification - 2026-11-30

NOTIFY-01P records an actor-scoped notification for committed FAILED text AI jobs in normal failure handling and stale-heartbeat recovery. A strict tenant-bound detail read and same-workspace link open the exact older or scene job. The final published commit and exact three-job CI are recorded in the paired external receipt; the source ZIP passed CRC and SHA-256 verification. Production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open.
<!-- NOTIFY01P_HISTORY_END -->
<!-- NOTIFY01O_CURRENT_START -->
## Current: NOTIFY-01O server-declared notification stream error recovery - 2026-11-16

NOTIFY-01O consumes the existing `notification-error` SSE event and its bounded `retryAfterMs` hint. The client closes only the failed stream, shows **Reconnecting...**, clamps valid hints to the existing 1–30 second window, falls back to the attempt backoff for malformed hints, and prevents duplicate retry timers. The existing 60-second polling fallback remains active.

This is a bounded web-stream resilience increment: no schema, migration, producer, provider, external delivery, durable replay, cross-process fan-out, recovery fixture or tenant/role contract changed. Existing notification snapshots, filtering, preferences, acknowledgement actions, focus containment, scroll isolation and tenant-safe deep links remain unchanged. Local API/web builds, 35/35 focused notification units, formatting/diff checks and 6/6 focused browser cases pass. The local owned verifier used Redis 6391 and SMTP 1026 after safely stopping/restarting the project Compose stack; health returned database/redis connected.

See [NOTIFY-01O design](docs/NOTIFICATION_STREAM_ERROR_RECOVERY.md). Implementation `d4681ba`/run `43881394742`, continuity `463585b`/run `43885421548` and final `071e8ea`/run `43891569037` passed all three jobs and 41 required steps. The portable source package and external receipt are paired outside the repository; artifact bytes/reports remain uninspected because artifact/log routes returned proxy/auth 401/403. Preserve real services/volumes/credentials and Antigravity worktrees. Production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- NOTIFY01O_CURRENT_END -->
<!-- NOTIFY01N_CURRENT_START -->
## Current: NOTIFY-01N category unread state and acknowledgement retry safety - 2026-11-16

NOTIFY-01N uses the existing tenant-scoped `summary.byCategory` projection to label notification category filters with unread counts. The selected feed's existing `unreadCount` gates the category-scoped **Mark all ... as read** action, while **All categories** continues to use the summary total. If an unread notification's acknowledgement fails, the panel remains open and navigation waits for a successful retry.

This is a bounded in-app UI increment: no schema, migration, notification producer, provider call, external delivery, durable replay, cross-process fan-out, SSE contract, recovery fixture or role/tenant guard changes are added. Existing muted-category behavior, read/unread actions, pagination, preferences, focus containment, scroll isolation, reconnect, polling fallback and tenant-safe deep links remain unchanged. Local Prisma generation, API/web production builds, 34/34 focused notification unit tests, formatting and the 5/5 focused notification browser cases pass. Implementation `58ef05d` passed exact run [43864226369](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43864226369); continuity `3dc3a14` passed [43865463216](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43865463216); manifest `1055069` passed [43865571801](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43865571801); and final handoff/reconciliation `64d40ce` passed [43865708415](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43865708415), each across all three jobs and 41 required steps. Four artifact names, sizes and API digests are recorded in the evidence; artifact bytes/reports remain uninspected because download/log routes returned proxy/auth 401/403. The Windows focused verifier used owned Redis 6380 and existing Chrome; the project Compose stack was stopped without deleting volumes and restarted with DB/Redis health confirmed.

See [NOTIFY-01N evidence](docs/qa/notify01n-evidence.json) and [category acknowledgement design](docs/NOTIFICATION_CATEGORY_ACKNOWLEDGEMENT_VISIBILITY.md). The user's uncommitted `apps/web/next-env.d.ts` and Antigravity worktrees remain untouched. Production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- NOTIFY01N_CURRENT_END -->
<!-- NOTIFY01M_CURRENT_START -->
## Current: NOTIFY-01M filtered notification acknowledgement - 2026-11-16

NOTIFY-01M connects the existing notification category selector to the existing category-scoped read-all endpoint. **All categories** keeps the workspace-scoped action; a selected category labels the action with its category, sends the category query, and refreshes the selected feed after acknowledgement. The unread badge remains summary-based.

This is a bounded in-app UI increment: no schema, migration, notification producer, provider call, external delivery, durable replay, cross-process fan-out, SSE contract, recovery fixture or role/tenant guard changes are added. Existing muted-category behavior, read/unread actions, pagination, preferences, focus containment, scroll isolation, reconnect, polling fallback and tenant-safe deep links remain unchanged. Local Prisma generation, API/web production builds, 34/34 focused notification unit tests, formatting and the 4/4 focused notification browser cases pass. The focused Windows verifier used owned Redis 6380 and existing Chrome; other services and real credentials were not contacted.

Implementation commit 00f97432fe1459b54dbe42378c9e21da8f47ce3 passed exact run 43752790194. Continuity documentation commit fd1f025938c197279e9bfc7ec21df39403d9a7f5 passed exact run 43755578622, and final reconciliation commit c47f18baf2dd9c8c5a9ea1ad9b44f16ac37427cd passed exact run 43757868315 across all three jobs and all 41 required steps (22 application, 8 Compose/restore, 11 populated-upgrade/PITR). Four final artifact names, sizes and API digests are recorded in the QA evidence and external receipt; artifact ZIP bytes and embedded reports remain uninspected because artifact/log routes returned proxy/auth 401/403. The portable source package and external receipt are paired outside the repository. Production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- NOTIFY01M_CURRENT_END -->
<!-- NOTIFY01L_HISTORY_START -->
## Historical: NOTIFY-01L focus containment and scroll isolation - 2026-11-15

NOTIFY-01L keeps keyboard focus inside the existing tenant-bound notification dialog while it is open. Tab and Shift+Tab wrap between the first and last usable controls, including when focus was moved outside the modal, and the dialog/list contain overscroll so the workspace behind the popover does not scroll. Existing focus-on-open, Escape dismissal and bell focus restoration remain unchanged.

This is a bounded browser interaction increment: no schema, migration, API query, notification producer, provider call, external delivery, durable replay, cross-process fan-out, realtime SLO or recovery fixture changes are added. Existing category filtering, 20-item pagination, unread summary, read/unread actions, preference saves, SSE reconnect, polling fallback and tenant-safe deep links remain unchanged. Local Prisma generation, API/web production builds, 34/34 focused notification unit tests, formatting and diff checks pass. The default owned verifier still fails closed before fixture startup when Redis 127.0.0.1:6379 is occupied; the focused notification UI command passes 3/3 on an owned Redis 6380 with existing Chrome, while leaving the existing service untouched. The alternate-port and browser overrides are bounded to local verification; CI defaults remain unchanged.

Implementation commit 7b08fe33c2bd8efd7f7b06f3fc504ca9aac07205 remains included in the published source. Published verifier-support commit 946d79bdac162b18f2075adbe969b42809843c98 passed [exact run 43720943323](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43720943323) across all three jobs and all 41 required steps (22 application, 8 Compose/restore, 11 populated-upgrade/PITR); the four artifact names, sizes and API digests are recorded. Artifact bytes and embedded reports remain uninspected because artifact/log routes returned proxy/auth 401/403. The portable source package and final external receipt are paired outside the repository. The existing Redis service on 127.0.0.1:6379 was preserved; the focused Windows notification UI check used owned Redis 6380 and existing Chrome. Production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- NOTIFY01L_HISTORY_END -->
<!-- NOTIFY01K_HISTORY_START -->
## Historical: NOTIFY-01K keyboard-safe notification center - 2026-11-15

NOTIFY-01K makes the existing notification center keyboard-safe without changing its tenant-bound data contract. Opening the bell moves focus to the dialog close control; the popover exposes an explicit heading relationship, modal semantics and trigger controls; Escape dismisses the view and restores focus to the bell. The close action also restores focus after the existing preference-draft discard path.

This is a bounded browser interaction increment: no schema, migration, API query, notification producer, provider call, external delivery, durable replay, cross-process fan-out, realtime SLO or recovery fixture changes are added. Existing category filtering, 20-item pagination, unread summary, read/unread actions, preference saves, SSE reconnect, polling fallback and tenant-safe deep links remain unchanged. Local Prisma generation, API/web production builds, 34/34 focused notification unit tests, formatting and diff checks pass. The owned verifier fails closed before fixture startup because Redis 127.0.0.1:6379 is occupied; no existing service is contacted.

Implementation commit 23d4f0913b66795c4ee62e1f8b4492dbf3cb6720 passed [exact run 43643899707](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43643899707). Continuity/checkpoint/evidence commit 0dfcd0105aef26645f955f4c7e142bc7b4debe13 passed [exact run 43705123066](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43705123066) across all three jobs and all 41 required steps (22 application, 8 Compose/restore, 11 populated-upgrade/PITR). Four artifact names, sizes and API digests are recorded; artifact bytes and embedded reports remain uninspected because artifact/log routes returned proxy/auth 401/403. The portable source package and final external receipt are paired outside the repository at the recorded project-files path. No application/runtime behavior changed in the continuity commit. Production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- NOTIFY01K_HISTORY_END -->

<!-- NOTIFY01J_HISTORY_START -->
## Historical: NOTIFY-01J bounded notification feed filtering and pagination - 2026-11-15

NOTIFY-01J adds a bounded notification-center feed control over the existing tenant-scoped list API. The panel filters the visible feed by All, Render, Publishing, AI, Billing, Approval or Content notifications and requests a deterministic 20-item page at a time. Load more appends the next page without changing the overall unread badge, which remains sourced from the tenant- and role-scoped summary endpoint.

This is a client/UI increment only: no schema, migration, provider call, external delivery, durable replay, cross-process fan-out or delivery-SLO claim is added. Existing category muting, explicit category overrides, read/unread actions, tenant/role guards, SSE reconnect, polling fallback, generation cancellation and deep-link behavior remain unchanged. Local Prisma generation, API/web production builds, 34/34 focused notification tests, formatting and diff checks pass. The owned verifier remains fail-closed before fixture startup because Redis 127.0.0.1:6379 is occupied; an isolated alternate-port focused verifier passed the 3/3 notification browser cases without contacting the existing service.

Implementation commit 66d8782f5b8c0a6df21384a4a611597bdaf6e2f5 passed [exact run 43636741527](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43636741527). Continuity commit 79323d0d24663466cb7a4277f14aef464ed6c745 passed [exact run 43639145310](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43639145310) across all three jobs and all 41 required steps (22 application, 8 Compose/restore, 11 populated-upgrade/PITR). Four artifact names, sizes and API digests are recorded; artifact bytes and embedded reports remain uninspected because artifact/log routes returned proxy/auth 401/403. The portable source package and final external receipt are paired outside the repository. Production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- NOTIFY01J_HISTORY_END --><!-- NOTIFY01I_CURRENT_START -->
## Current: NOTIFY-01I tenant-safe notification deep links - 2026-11-14

NOTIFY-01I activates the existing tenant-bound notification link field in the workspace UI. Clicking an unread notification acknowledges it, closes the popover and opens the matching content, render, media, publication/calendar or billing view. Policy-review notifications use their existing data.contentId when available. Absolute, cross-workspace, malformed and unknown paths fail closed; render targets are re-read through the tenant-scoped API before selection.

This is a bounded in-app navigation increment: no schema, migration, provider call, external delivery, durable replay, cross-process fan-out or realtime delivery-SLO claim is added. Existing notification creation, category muting, read/unread actions, SSE reconnect and polling fallback remain unchanged. Local Prisma generation, API/web production builds, 34/34 focused notification tests, formatting and diff checks pass. The owned UI verifier remains fail-closed before fixture startup because Redis 127.0.0.1:6379 is occupied; no existing service was contacted.

Implementation commit 1c00b201a7be10687a1f39897eb4d74f0155fa15 passed [exact run 43588517881](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43588517881), then continuity commit d0116c0472129b4ec97f379f9b0371243a493972 (docs/checkpoint/evidence only) passed [exact run 43622753095](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43622753095) across all three jobs and all 41 required steps (22 application, 8 Compose/restore, 11 populated-upgrade/PITR). Final artifact names, sizes and digests are recorded in the external receipt; artifact bytes/reports remain uninspected because the download/API routes returned proxy/auth 401/403. The current portable package and final receipt are outside the repository at the recorded project-files path. No application/runtime behavior changed in the continuity commit. Production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- NOTIFY01I_CURRENT_END -->

<!-- NOTIFY01H_CURRENT_START -->
## Current: NOTIFY-01H bounded live-stream reconnect - 2026-11-13

NOTIFY-01H adds controlled reconnect behavior to the optional tenant/role-guarded notification SSE stream. A transient EventSource failure closes only the failed connection, exposes a clear **Reconnecting...** state, and retries with bounded delays of 1s, 2.5s, 5s, 10s and a capped 30s. The existing 60-second list polling fallback remains active, and navigation/unmount clears pending timers and closes the stream.

The increment is client-side only: no schema, migration, provider call, external delivery, durable replay, cross-process fan-out or delivery-SLO claim is added. Existing cursor/count-only snapshots, tenant/role checks, category muting, explicit preference saves, read/unread actions and the 60-second server stream bound remain unchanged. API/web production builds, 33 focused notification unit tests, formatting and diff checks pass. The owned Windows UI verifier was run through verify-local and failed closed before fixture startup because 127.0.0.1:6379 is occupied; no existing service was contacted.

Implementation commit 8cbfc4169032a48d9e5c342b2a948787684025b0 passed run 43303938997, and continuity commit b9178ce19bfca66ff0f0a42f56875e34d0a4d8df passed run 43307569387; both exact runs passed all three jobs and every required step. The final run page exposed four artifact sizes/digests; authenticated artifact bytes/reports and job logs remain unavailable from this environment (artifact API returned 401 and logs returned 403), so no byte/report inspection is claimed. The paired source package and external receipt close this bounded increment. Preserve real services, credentials, volumes, Antigravity worktrees and the user's uncommitted apps/web/next-env.d.ts change. See [NOTIFY-01H evidence](docs/qa/notify01h-evidence.json) and [stream reconnect design](docs/NOTIFICATION_STREAM_RECONNECT.md). External delivery, durable/cross-process realtime, remote durability/RPO-RTO, deployed/live-provider and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- NOTIFY01H_CURRENT_END -->

<!-- INTEGRATION01A_CURRENT_START -->
## Current integration - 2026-11-10

UX-01L exact commit dafdb93/run41921508171 passed all three jobs/every required step; four artifact bytes, digests, CRCs and reports verified. Imported docs/qa/ux01l-final-ci-receipt.json closes L's older pending status. NOTIFY-01A and DATA-01A are integrated on exact main 607b8fb; run 42784451013 passed all three jobs and 41 steps. Continuity/checkpoint commit 5e8b537 also passed run 42805024713 (all three jobs). NOTIFY-01B and DATA-01B were reviewed against that integrated main, merged at 058cf27 and published with docs at f1ba479; run 42810027002 passed all three jobs and all 41 steps. Native-upgrade/PITR and Compose artifacts were verified by digest; the browser artifact was uploaded and its name, size and digest were recorded, but its bytes/report remain uninspected because downloads were proxy403-blocked. Focused notification 20/20 and data-governance 11/11 checks plus API/web builds pass. Local HTTP remains blocked by Windows FFmpeg/fontconfig and occupied Redis; the harness fails closed on occupied ports. See docs/ACTIVE_HANDOFF.md, docs/qa/integration01b-evidence.json and docs/qa/integration01a-evidence.json. CI does not deploy; live/deployed/full-master gates remain open.
<!-- INTEGRATION01A_CURRENT_END -->

<!-- UX01K_CI_FOLLOWUP_START -->
First K commit 34330e1/run41824933052 passed native upgrade but core unit stopped at one stale tenant-parameter count (378 pass/1 fail); later core checks were skipped, so it is not acceptance. The research SQL adds a fifth tenant-bound branch. Follow-up retains the injection/tenant-marker assertion and expects five parameters; focused3 unit pass. Application runtime, dependencies, 6 HTTP/6 browser local checks and 25 migrations are unchanged. A NEW exact final commit must pass all three jobs/every required step. See docs/qa/ux01k-ci-attempt1.json.
<!-- UX01K_CI_FOLLOWUP_END -->

<!-- UX01K_CURRENT_START -->
## Current: UX-01K - 2026-11-04

UX-01J exact commit bea0036/run41689987187 passed ALL THREE jobs/every required step (379 unit,49 HTTP,66 browser,5 recovery,25 migrations,44 readability,zero audits,24 Compose phases); four artifact ZIP bytes/digests/CRCs and embedded reports verified. Imported docs/qa/ux01j-final-ci-receipt.json closes J's packaged own-CI pending status. UX-01K adds tenant-bound saved research to workspace search and exact older-record opening. Local6 HTTP/6 browser pass in an owned fixture. K needs its own exact-commit CI. Recovery fixtures ended at P; production/live/deployed/full-master gates remain open. CI does not deploy.
See docs/ACTIVE_HANDOFF.md, docs/WORKSPACE_RESEARCH_SEARCH.md and docs/qa/ux01k-evidence.json.
<!-- UX01K_CURRENT_END -->

<!-- UX01J_CURRENT_START -->
## Current: UX-01J - 2026-11-03

UX-01I exact commit e3bac58/run41511073906 passed ALL THREE jobs and every required step (379 unit,49 HTTP,63 browser,5 recovery,25 migrations,44 readability,zero audits,24 Compose phases); four artifact bytes/digests/CRCs and embedded reports verified. Imported docs/qa/ux01i-final-ci-receipt.json closes I's packaged own-CI pending status. UX-01J adds opt-in session-scoped workspace settings autosave; default manual save and all prior assertions remain. Local1 HTTP/15 browser pass in an owned fixture. J needs its own exact-commit CI. Recovery fixtures ended at P; production/live/deployed/full-master gates remain open. CI does not deploy.
See docs/ACTIVE_HANDOFF.md, docs/WORKSPACE_SETTINGS_AUTOSAVE.md and docs/qa/ux01j-evidence.json.
<!-- UX01J_CURRENT_END -->

<!-- UX01I_CURRENT_START -->
## Current: UX-01I - 2026-11-03

UX-01H exact commit 2ce3f79/run41505259473 passed ALL THREE jobs and every required step (379 unit,49 HTTP,61 browser,5 recovery,25 migrations,44 readability,zero audits,24 Compose phases); four artifact bytes/digests/CRCs and embedded reports verified. Imported docs/qa/ux01h-final-ci-receipt.json closes H's packaged own-CI pending status. UX-01I adds browser-local settings draft backup with explicit recovery and no automatic server write; local1 HTTP/12 browser pass in an owned fixture. I needs its own exact-commit CI. Recovery fixtures ended at P; production/live/deployed/full-master gates remain open. CI does not deploy.
See docs/ACTIVE_HANDOFF.md, docs/WORKSPACE_SETTINGS_BROWSER_BACKUP.md and docs/qa/ux01i-evidence.json.
<!-- UX01I_CURRENT_END -->

<!-- UX01H_CURRENT_START -->
## Current: UX-01H - 2026-11-03

UX-01G exact commit 9923998/run41338503240 passed ALL THREE jobs and every required step (379 unit,49 HTTP,59 browser,5 recovery,25 migrations,44 readability,zero audits,24 Compose phases); four artifact bytes/digests/CRCs and embedded reports verified. Imported docs/qa/ux01g-final-ci-receipt.json closes G's packaged own-CI pending status. UX-01H adds explicit local settings draft import with workspace/revision checks and no automatic write; local1 HTTP/10 browser pass in an owned fixture. H needs its own exact-commit CI. Recovery fixtures ended at P; production/live/deployed/full-master gates remain open. CI does not deploy.
See docs/ACTIVE_HANDOFF.md, docs/WORKSPACE_SETTINGS_IMPORT.md and docs/qa/ux01h-evidence.json.
<!-- UX01H_CURRENT_END -->

<!-- UX01G_CURRENT_START -->
## Current: UX-01G - 2026-11-02

UX-01F exact commit ccedd6d/run41306424547 passed ALL THREE jobs and every required step (379 unit,49 HTTP,58 browser,5 recovery,25 migrations,44 readability,zero audits,24 Compose phases); four artifact bytes/digests/CRCs and embedded reports verified. Imported docs/qa/ux01f-final-ci-receipt.json closes F's packaged own-CI pending status. UX-01G adds explicit settings conflict review and selective field choice; local1 HTTP/8 browser pass in an owned fixture. G needs its own exact-commit CI. Recovery fixtures ended at P; production/live/deployed/full-master gates remain open. CI does not deploy.
See docs/ACTIVE_HANDOFF.md, docs/WORKSPACE_SETTINGS_CONFLICT_REVIEW.md and docs/qa/ux01g-evidence.json.
<!-- UX01G_CURRENT_END -->

<!-- UX01F_CURRENT_START -->
## Current: UX-01F - 2026-10-31

UX-01F adds tenant-bound, server-side workspace settings revisions and safe conflict recovery. UX-01E exact commit 5f13d3d/run41063345723 passed ALL THREE jobs/every required step (379 unit,48 HTTP,57 browser,5 recovery,24 migrations,44 readability,zero audits,24 Compose phases); imported docs/qa/ux01e-final-ci-receipt.json closes E's older pending notice. F's local 11 HTTP/30 browser and3 snapshot-unit checks pass with25 migrations; own exact-commit CI is pending. Manual save remains explicit. All24 prior migrations and all24 Compose phases are preserved; recovery fixtures ended at P. Production/live/deployed/full-master gates remain open; CI does not deploy.
See docs/ACTIVE_HANDOFF.md, docs/WORKSPACE_SETTINGS_REVISION.md and docs/qa/ux01f-evidence.json.
<!-- UX01F_CURRENT_END -->

<!-- UX01E_CURRENT_START -->
## Current: UX-01E - 2026-10-30

Read docs/ACTIVE_HANDOFF.md for concise active context. UX-01D final a432d67/run40656660621 passed ALL THREE jobs/every required step; imported docs/qa/ux01d-final-ci-receipt.json closes D's older pending notices. E protects workspace settings drafts, navigation/reload/sign-out, explicit save acknowledgement and uncertain-response recovery; see docs/WORKSPACE_SETTINGS_DRAFTS.md and docs/qa/ux01e-evidence.json. Local10 HTTP/29 browser checks pass. Settings remain manually saved; server revision/concurrency support is still open. E needs ALL THREE jobs/every required step on its own exact final commit and paired external receipt/source ZIP. Older sections are historical. Recovery fixtures closed at P; no Q/R. Production/live/deployed/full-master gates remain open; CI does not deploy.
<!-- UX01E_CURRENT_END -->

<!-- UX01D_CURRENT_START -->
## Current: UX-01D - 2026-10-28

Read docs/ACTIVE_HANDOFF.md for concise active context. UX-01C final0549b2d/run40572018125 passed ALL THREE jobs/every required step; imported docs/qa/ux01c-final-ci-receipt.json closes C's older pending notices. D adds Brand Brain/Creative DNA autosave, shared revision persistence, local export/confirmed reload and knowledge navigation/read/history guards; see docs/KNOWLEDGE_AUTOSAVE.md and docs/qa/ux01d-evidence.json. Local focused checks pass; D needs ALL THREE jobs/every required step on its own exact final commit, paired external receipt/source ZIP. Older sections are historical. Recovery fixtures closed at P; no Q/R. Production/live/deployed/full-master gates remain open. CI does not deploy.
<!-- UX01D_CURRENT_END -->

<!-- UX01C_CURRENT_START -->
## Current: UX-01C — 2026-10-28

Read [active handoff](docs/ACTIVE_HANDOFF.md) for concise current context and acceptance. UX-01B final81287c3/run40518599731 passed all three jobs/every required step; docs/qa/ux01b-final-ci-receipt.json closes its older pending notices. C adds draft/scene autosave and conflict recovery; see docs/DRAFT_AUTOSAVE.md and docs/qa/ux01c-evidence.json. Local focused checks pass; C requires ALL THREE jobs/every required step on its own exact final commit, paired external receipt/source ZIP. Older entries are historical. Recovery fixtures closed at P; no Q/R. Production/live/deployed/full-master gates remain open; CI does not deploy.
<!-- UX01C_CURRENT_END -->

<!-- UX01B_CORE_BUDGET_START -->
## UX-01B core CI time budget - 2026-10-27

Fixture-budget follow-up aa8c4eb7a09142c65a0cd2f9ae0f3581fcd7f74c/run40512689694 passed native upgrade, all24 Compose phases, core build,379 unit,44 readability and zero audits. Core media installation spent14min27s downloading116MB at134kB/s. The application flow was cancelled at about25 minutes, matching the configured job cap, before complete HTTP/browser/recovery acceptance. A same-source single-core retry reached GitHub startup_failure with zero jobs and an unexpected-error annotation. Later retry APIs reject the empty current attempt/old job. These are not final acceptance; see docs/qa/ux01b-ci-attempt2.json. Both earlier B attempts and their gaps remain recorded.

The reviewed CI change increases only the core job total budget25 to40 minutes. Every command, test, audit gate, required step and application assertion is unchanged. YAML/format and exact single-value comparison pass. The fixture-budget fix and local5 HTTP/5 browser/exhausted-budget429 control remain; application runtime, dependencies,24 migrations and protected specification are unchanged. The new source needs ALL THREE jobs and every required step on its own exact published commit, including fresh all24-phase Compose. Pair the refreshed source ZIP with external ux01b-final-ci-receipt.json; no previous commit/run substitutes.

Planned recovery fixtures remain closed at P; no Q/R. Production durability/RPO-RTO, live/deployed/full-master acceptance and21 broad product tracks remain open. CI verifies fixtures and does not deploy.
<!-- UX01B_CORE_BUDGET_END -->

<!-- UX01B_CI_FOLLOWUP_START -->
## UX-01B isolated HTTP rate-budget follow-up - 2026-10-27

First B publication 4d37eaa9d6c86f53704b46ed39d02b39867ced04/run40447671309 passed native upgrade/physical recovery, all24 Compose phases, core build,379 unit,44 readability samples and zero audits. Core HTTP passed40/43; the last three search scenarios hit the shared fixture loopback budget with429. Browser/recovery phases did not execute. This is not final acceptance. See docs/qa/ux01b-ci-attempt1.json.

The follow-up uses the existing isolation-guarded resetFixtureRateBudget before each independent search HTTP scenario. Every authentication/tenant/role/data assertion and the production600-per60-second limiter remain unchanged. Follow-up local5 HTTP/5 browser pass. An additional independent Redis fixture starts with an exhausted API budget: the actual unchanged production limiter returns429, then all5 HTTP cases pass with the isolated case setup. Both fixture cleanups/environment checks pass. API/UI/dependencies/migrations/workflow are unchanged from the first B publication. A new exact final commit must pass ALL THREE jobs and every required step; pair its external final receipt with the refreshed portable source ZIP.
<!-- UX01B_CI_FOLLOWUP_END -->

<!-- UX01B_CURRENT_START -->
## UX-01B publication-preparation search - 2026-10-27

UX-01A final c2e12212085d0b276e9315eb1ca83e1d1f2402b2/run40444776576 passed ALL THREE jobs and every required step: 378 unit,41 HTTP,31 browser,5 recovery,24 migrations,44 readability samples,zero audits and all24 Compose phases. Four artifact ZIP byte/digest/CRC and embedded reports were verified. The imported docs/qa/ux01a-final-ci-receipt.json closes A's packaged own-CI pending status; earlier pending notices below are historical. Planned recovery fixtures remain closed at P; no Q/R.

B searches saved publication preparations using their frozen title/body/hook/platform, without substituting later content edits. Tenant-bound queries retain the existing seven-field result projection and bounded pagination. PREPARED/INVALIDATED/CANCELED are included explicitly. Exact read-only details show preparation identity/status/revision/platform, explain that preparation is not an external publishing result, and link separately to current content. Detail cancellation on back/workspace changes and existing read/upload-approval roles are preserved. Search/detail UI performs no publication mutation. See docs/WORKSPACE_SEARCH.md and docs/qa/ux01b-evidence.json.

Local3 focused unit,5 native HTTP and5 browser checks pass, along with API build/web typecheck/zero full and production audits. Twenty-four unchanged migrations were applied in independent owned fixtures; populated user services and real environment absence are preserved. Desktop/390px mobile details are checked. This new source requires ALL THREE jobs and every required step on its own exact published commit; pair external ux01b-final-ci-receipt.json with the fresh portable source ZIP. A's green CI does not verify B.

Remaining: other search domains, large-tenant performance, autosave/conflict/nested workspace and wider product UX/accessibility;21 broad product tracks remain open. Production durability/RPO-RTO, deployed real-provider and full-master acceptance remain separate open gates. CI verifies fixtures and does not deploy.
<!-- UX01B_CURRENT_END -->

<!-- UX01A_CURRENT_START -->
## UX-01A workspace search - 2026-10-27

RECOVERY-01P final 2bacb67629706b472b370e0ae5481984a5240ef3/run40249061054 passed ALL THREE jobs and every required step: 376 unit, 38 HTTP, 28 browser, 5 recovery, 24 migrations, 44 readability samples, zero audits and all24 Compose phases. All four artifact ZIP bytes/digests/CRCs were verified. [P final receipt](docs/qa/recovery01p-final-ci-receipt.json) closes P's packaged own-CI pending status; older recovery notices below are historical. Planned local/CI recovery-fixture work is closed; no Q/R is planned. Production durability/retention/RPO-RTO and deployed real-provider restore remain open separately.

The next product increment adds workspace search across saved content, campaigns and asset names/tags using PostgreSQL full-text queries. Every SQL branch is tenant-bound, reads follow existing membership/role rules, and results omit private object keys/full bodies. Whole-word query, type/archive filters, deterministic bounded pagination, exact record opening, workspace-switch cancellation and existing unsaved-change confirmation are implemented. A reviewed delayed-content response race is fixed with selection generations and a new-draft browser regression. See docs/WORKSPACE_SEARCH.md and docs/qa/ux01a-evidence.json.

Local2 focused unit,3 native HTTP and3 browser tests pass; API build, web typecheck and zero full/production audits pass. Twenty-four unchanged migrations were applied to an independent disposable fixture. Existing user services and environment absence remain unchanged; no paid/provider calls. Initial test-harness failures are recorded in evidence. This exact new source still requires ALL THREE jobs and every required step on its own published commit. Pair external ux01a-final-ci-receipt.json with the fresh portable source ZIP to close packaging-time status; P's green run does not verify UX-01A.

Global search beyond these three domains, autosave/conflict handling, nested workspaces, wider UX/accessibility and 21 broad product tracks remain open. Live/deployed/full-master acceptance remains open. CI verifies fixtures and does not deploy.
<!-- UX01A_CURRENT_END -->

<!-- RECOVERY01P_CURRENT_START -->
## RECOVERY-01P live claims at a named WAL target - 2026-10-26

O final 6e0da77aef2f9c5baa55773ce81f83ab07e122ba/run40224355433 passed ALL THREE jobs and required steps: 372 unit, 38 HTTP, 28 browser, 5 recovery, 24 migrations, 44 readability, zero audits and 23 Compose phases. All four artifact ZIP bytes/digests/CRCs were verified. Read docs/qa/recovery01o-final-ci-receipt.json; this closes O's earlier own-CI pending notice.

P retains all 23 predecessor phases and adds a twenty-fourth. A native verified base is captured before genuine worker claims. Actual workers reach acknowledged render/private-media/provider barriers before PostgreSQL creates a named archived WAL point. Independent owned target stores receive the base, WAL, pinned review and four exact private objects. Actual missing/corrupt retained WAL blocks startup. Source PostgreSQL and S3 are stopped during native replay/promotion and restored application execution. Full37-table rows, pre/base/post-target marker exclusions, actual three claim tokens, ten changed-evidence denials and one admitted callback are checked. Restored leases expire naturally; actual APIs, owner retry, render/media/AI workers, private decoded output, tenant/revision checks, immutable credits, UNKNOWN/REVIEW no replay and three-worker restart pass. The provider ledger is a separate read-only synthetic receipt source. See docs/PHYSICAL_INFLIGHT_WAL_RECOVERY.md and docs/qa/recovery01p-evidence.json.

Local86 focused tests, zero audits and P-focused19-phase Windows runtime verification passed with inspected unchanged application/MinIO images; no fresh local image build is claimed. Full verifier retains all24 phases and requires ALL THREE CI jobs and every required step on its exact final published commit. Pair an external recovery01p-final-ci-receipt.json with the fresh portable source ZIP to close packaging-time status. All24 migrations, master specification, production runtime/dependencies and real .env remain unchanged; owned fixtures cleaned up.

P is the last planned local/CI recovery-fixture increment. After its own exact-source CI passes, close this fixture work and move to the next product task; do not invent Q/R. Production durable backup/retention/RPO-RTO and deployed real-provider restore acceptance remain open separately. Independent local fixture volumes are not remote durability or atomic production cross-store PITR. Live/deployed/full-master acceptance and 21 broad product tracks remain open. CI verifies fixtures and does not deploy.
<!-- RECOVERY01P_CURRENT_END -->

<!-- RECOVERY01O_CURRENT_START -->
## RECOVERY-01O retained WAL and private-object recovery set — 2026-10-26

N final 89bc28ada95c5dee61e8d2d30c65f1bbff03b5cc/run40124492777 passed ALL THREE jobs and required steps: 369 unit, 38 HTTP, 28 browser, 5 recovery, 24 migrations, 44 readability, zero audits and 22 Compose phases. All four artifact ZIP bytes/digests/CRCs were verified. Read docs/qa/recovery01n-final-ci-receipt.json; this closes N's earlier own-CI pending notice.

O adds a twenty-third Compose phase while retaining all 22 predecessors. The native fixture copies a verified physical base and archived target WAL to separate owned tmpfs paths, denies actual missing/corrupt retained WAL before recovery startup, then promotes the populated 24-migration application schema from those retained copies. A pinned review binds the named point, full application snapshot, three historical S3 versions, exact restored private bytes and the reviewed do-not-replay provider effect. Before writers start, nine changed-evidence controls deny callbacks; one exact set admits the existing HTTP/worker/tenant/credit checks. See docs/PHYSICAL_RETENTION_GATE.md and docs/qa/recovery01o-evidence.json.

Local 82 focused tests, standalone native target recovery, zero full/production audits and 23-phase fresh-image Windows Compose integration pass; fixture cleanup and real .env are unchanged. Final guards also reread the retained base manifest identity and fresh application evidence. The Compose process began before those final guard edits, so exact final-source acceptance requires ALL THREE CI jobs and every required step after normal publication. All 24 migrations, protected master specification and production application runtime remain unchanged. Pair an external recovery01o-final-ci-receipt.json with the fresh portable source ZIP to close packaging-time status.

The retained copies share one disposable tmpfs container; this is not remote durability, scheduled retention or atomic production cross-store PITR. The named WAL point still precedes actual live worker claims; N's later live-claim point is a separate online backup. Real-provider reconciliation, populated publication, production operations, live/deployed and full-master acceptance remain open. Next: RECOVERY-01P bind genuine in-flight claims to a WAL target and independently retained cross-store recovery set. 21 broad task tracks remain open. CI verifies fixtures and does not deploy.
<!-- RECOVERY01O_CURRENT_END -->

<!-- RECOVERY01N_CURRENT_START -->
## RECOVERY-01N online physical point with live claims — 2026-10-24

M final c7d66099a74a97b085f77a58bcfe14e99f29503e/run39993615176 passed ALL THREE jobs and required steps: 364 unit, 38 HTTP, 28 browser, 5 recovery, 24 migrations, 44 readability, zero audits and 21 Compose phases. All four artifact ZIP digests/CRCs were checked. Read docs/qa/recovery01m-final-ci-receipt.json; this closes M's historical own-CI pending notice.

N adds a twenty-second Compose phase while retaining all earlier assertions. Actual compiled render/media workers and one synthetic provider effect have live database claims before an online native PostgreSQL backup. Two owned workers are paused only during capture so heartbeat writes cannot alter the point, then unpaused in finally. Native pg_verifybackup, backup manifest and tar digests, complete 37-table application snapshot, four exact private objects, three claim tokens and one accepted-but-unacknowledged provider receipt bind the pinned review. A second generated volume receives the physical tar; full restored rows and private bytes match. Fresh Redis has zero keys and no writers exist. Nine changed-evidence controls deny admission; one exact review admits. The accepted effect stays UNKNOWN/REVIEW with no replay, and M's SIGKILL/lease/retry/credit/restart checks remain. See docs/PHYSICAL_INFLIGHT_POINT.md and docs/qa/recovery01n-evidence.json.

Local75 focused unit tests (four new) and18 selected Windows Compose phases pass with inspected unchanged predecessor images; cleanup and real environment unchanged. A broad Windows unit attempt failed local render font/librsvg prerequisites, which CI installs; no broad local pass is claimed. The first online capture correctly failed when a worker heartbeat changed the snapshot; the scoped pause/unpause guard resolved that, and both attempts are recorded. The PowerShell redirection wrapper emitted NativeCommandError/exit1 despite the verifier's passed=true report, so own exact-source CI is required for clean full22-phase execution. The initial N implementation left application runtime and dependencies unchanged; the audit follow-up below changes them. All24 migrations, protected specification and workflow remain unchanged. This source requires ALL THREE jobs and required steps on its exact final commit, including fresh images. Pair an external recovery01n-final-ci-receipt.json with the portable source ZIP to close packaging-time status.

This second point is after claims in a restored fixture; it does not place them at the earlier named WAL target or establish atomic production cross-store PITR. Redis is rebuilt empty and provider acceptance is synthetic. Production backup/retention/RPO-RTO, real-provider reconciliation, populated publication, live/deployed/full-master acceptance remain open. Next after own CI: RECOVERY-01O WAL-target/cross-store retention and operational recovery prerequisites. 21 broad task tracks remain open. CI verifies fixtures and does not deploy.
<!-- RECOVERY01N_AUDIT_FOLLOWUP_START -->
First published N commit 0bcaeda20c3740c57840efb544ba25a3bed66ee6/run40091700143 passed native recovery, all22 Compose phases, core build,368 unit and44 readability samples, but failed the required production dependency audit (five advisories); full audit and HTTP/browser steps were skipped. It is not final acceptance. The follow-up pins patched Zod4.6.7 and Nodemailer10.2.1, updates transitive body-parser2.4.0, Multer2.5.0 and smtp-server3.21.1, and uses Zod4 prefault to preserve omitted render-option defaults. Local locked install/Fontkit, Prisma/API/web build,75 recovery-focused plus2 render-option tests, and zero production/full audits pass. Application and lockfile changed; all24 migrations/master hashes and CI workflow remain unchanged. A new exact final commit needs all three jobs and every required step. See docs/qa/recovery01n-ci-attempt1.json and docs/qa/recovery01n-evidence.json.
<!-- RECOVERY01N_AUDIT_FOLLOWUP_END -->

<!-- RECOVERY01N_CURRENT_END -->

<!-- RECOVERY01M_CURRENT_START -->
## RECOVERY-01M actual worker interruption after physical restore — 2026-10-23

L final 0aa3f994791565b0b508ccc216b12faa3e0bca8b/run39974681959 passed ALL THREE jobs and required steps:343 unit,38 HTTP,28 browser,5 recovery,24 migrations,44 readability,zero audits,20 Compose phases. All four artifact-byte digests/CRCs were verified. Read docs/qa/recovery01l-final-ci-receipt.json. This closes L own-CI pending notices below; older entries remain historical.

M adds a twenty-first Compose phase, retaining every predecessor assertion. A scoped host-verifier lifecycle guard prevents exit13 during unreferenced readiness waits and releases after asynchronous cleanup, with actual child-process negative/success/failure tests. Complete snapshot reads are batched into two SQL round trips; real all24-migration equality/digest and rejection tests retain the entire old projection. A pinned v3 review binds 30 rows/37 tables, three historical private objects, one queued render, retained media and a second queued request/reservation. Actual compiled workers reach acknowledged barriers after FFmpeg/private segment PUT and retained PNG read; the actual provider adapter reaches accepted-but-unacknowledged submission. Both owned worker processes must die by SIGKILL/exit137/zero restarts. The complete database stays unchanged while all three DB leases expire naturally without edits. Fresh Redis reconstruction, explicit tenant/role-checked idempotent owner retry, retained ingestion/exact credits and private decoded outputs pass. Ambiguous media becomes UNKNOWN with REVIEW credits and exactly one provider submission, stable across all-three-worker restart. See docs/PHYSICAL_WORKER_INTERRUPTION.md and docs/qa/recovery01m-evidence.json.

Local71 focused tests including21 new M cases and final M-focused17 Windows runtime phases pass. The prior full21 attempt passed I/J/K/L then rejected M fixture missing updatedAt; that insert is fixed and failure retained, with cleanup/.env unchanged. Inspected unchanged predecessor application/build and pinned MinIO images were used; no fresh local image build is claimed. All24 migrations/master hashes and production runtime/dependencies/workflow remain unchanged. This source requires ALL THREE jobs/required steps on its own exact final commit, including full21-phase fresh-source Compose. Pair external recovery01m-final-ci-receipt.json with the fresh portable source ZIP to close its packaging-time pending status.

The physical target contains queued work; actual claims/kills/provider acceptance happen after import. Capturing real in-flight claims/provider effects across the physical point, production backup operations, real-provider/live/deployed/full-master acceptance remain open. Next after own CI: RECOVERY-01N capture and restore a physical point containing genuine in-flight claims with exact provider-effect receipts bound across that point and fail-closed replay decisions.21 broad task tracks remain open. CI verifies fixtures and does not deploy.
<!-- RECOVERY01M_CURRENT_END -->

<!-- RECOVERY01L_CURRENT_START -->
## RECOVERY-01L physical media faults and stale claims — 2026-10-23

K final 1cf75fbd0429f7976296b926875b8d533ea8d675/run39837076273 passed ALL THREE jobs and every required step:325 unit,38 HTTP,28 browser,5 recovery,24 migrations,44 readability,zero full/production audit vulnerabilities,19 Compose phases. All four artifact-byte digests/CRCs were verified. Read docs/qa/recovery01k-final-ci-receipt.json. This closes K own-CI pending notices below; the earlier red5e90488/run39832920032 remains a historical dependency-audit failure.

L fixes render startup so tool validation precedes BullMQ consumption and dispatch. Three actual-entrypoint regression tests pass on the fix and fail on prior published source. L also adds a twentieth Compose phase while retaining all19 prior phases and assertions. Four actual S3 missing/corrupt controls cover both retained PNGs, denying startup with zero callbacks/Redis keys and an unchanged full database snapshot. Verified historical bytes repair each object before admission. A separate pinned pre-target review admits only known stale claims: actual dispatcher fails the old render without replay; tenant/role-checked owner HTTP retry is idempotent and preserves frozen revision/inputs; actual workers complete one render and retained-media ingestion without provider resubmission. Credits settle once, private bytes decode, and all three restarts preserve original failed/terminal rows, queues, ledger and hashes. See docs/PHYSICAL_MEDIA_FAULT_RECOVERY.md and docs/qa/recovery01l-evidence.json.

Local66 focused tests including18 new guards, bounded positive PostgreSQL SQL-readiness follow-up, syntax/format/diff checks and zero full/production audits and L-focused17 fresh-application-image Windows runtime phases pass, cleanup and .env unchanged. Application runtime/build images were freshly built with Next16.4.2 and the fixed worker; pinned MinIO was inspected and reused. All24 migrations/master hashes are unchanged. L still requires ALL THREE jobs on its own exact final commit, with fresh images. Carry external recovery01l-final-ci-receipt.json with the fresh portable source ZIP to close this packaging-time pending status.

Stale claims are synthetic frozen rows, not a real process-kill test or diagnosis of K's initial Windows timing failure. Production retention/durability/backup operations, real-provider, populated publication, live/deployed/full-master acceptance remain open. CI verifies fixtures and does not deploy. Next after own CI: RECOVERY-01M barrier-controlled real worker process interruption during rendering/private-output ingestion and ambiguous media-provider recovery at a physical target.21 broad task tracks remain open.
<!-- RECOVERY01L_CURRENT_END -->

<!-- RECOVERY01K_CURRENT_START -->
## RECOVERY-01K populated physical media recovery — 2026-10-23

J final b27947509465ba2f5283932239b73e85e683fe1b/run39786556233 passed ALL THREE jobs and required steps:315 unit,38 HTTP,28 browser,5 recovery,24 migrations,44 readability,zero audits,18 Compose phases. All four artifact-byte digests/CRCs were verified. Read docs/qa/recovery01j-final-ci-receipt.json. This closes J own-CI pending notices below; older entries are historical.

K adds a nineteenth Compose phase, retaining all previous assertions. Two valid 640×360 PNGs, one queued render and one retained OUTPUT_READY media job are captured before the physical target. Three historical private object versions and the full27-row/37-table snapshot bind the restored cluster. A pinned pre-target media review, exact objects, zero Redis keys and absent writers gate startup; ten invalid prerequisite controls deny callbacks. Actual workers render/ingest, actual API bytes decode with expected dimensions/duration and remain private/tenant-scoped; both credit reservations settle once and all three worker restarts preserve rows/queues/bytes. See docs/PHYSICAL_MEDIA_RECOVERY.md and docs/qa/recovery01k-evidence.json.

Local59 focused tests and cached-image Windows17-phase K-focused runtime verification passed; initial full19-phase attempt failed at K after I/J passed, with fixture cleanup and .env unchanged. No local image rebuild is claimed. All24 migrations and master specification hashes remain unchanged. This source requires ALL THREE jobs on its own exact final commit; carry external recovery01k-final-ci-receipt.json with the portable source ZIP to close that packaging-time pending status.

Next after own CI: RECOVERY-01L missing/corrupt retained media and interrupted render/media worker recovery at the physical target.21 broad task tracks remain open. Production backup operations, real-provider reconciliation, live/deployed and full-master acceptance remain open. CI verifies fixtures and does not deploy.
Initial K 5e90488fc9ac0319cd421f64c4061a506fa18799/run39832920032 passed native and full19-phase Compose,325 unit and44 readability samples, then core failed its required dependency audit. It is not final acceptance. Next.js is now pinned to16.4.2; only Next and its matching @next/env/SWC lock entries change. Locked install/Fontkit patch, zero full and production audits and local API/web production build pass. Existing cached-image runtime evidence predates this dependency update. The new final commit requires ALL THREE jobs, including fresh full19-phase Compose and actual HTTP/browser acceptance. See docs/qa/recovery01k-ci-attempt1.json and the securityFollowup in docs/qa/recovery01k-evidence.json.
<!-- RECOVERY01K_CURRENT_END -->

<!-- RECOVERY01J_CURRENT_START -->
## RECOVERY-01J physical application recovery — 2026-10-22

I final b1386511451e4482d580ae6825590d6b3c0cc306/run39773094289 passed ALL THREE jobs and required steps:307 unit,38 HTTP,28 browser,5 recovery,24 migrations,44 readability,zero audits,17 Compose phases. All four artifact-byte digests/CRCs were verified. Final receipt: docs/qa/recovery01i-final-ci-receipt.json. This closes I own-CI pending notices below; older entries are historical.

J adds an eighteenth Compose phase while retaining every previous assertion. The clean stopped physically recovered PostgreSQL cluster is copied in memory to an owned empty volume in a separate internal-network stack. Receiver hash and full37-table snapshot must match before any writer starts. Exact retained historical bytes are restored into the private application bucket. Restored users log in through actual APIs; media anonymous/tenant/role failures, stale revision/approval invalidation, empty Redis reconstruction, uncertain-effect no replay, immutable credits/one consumption and all-three-worker restart are verified. Seven invalid startup prerequisite controls deny callbacks. See docs/PHYSICAL_APPLICATION_RECOVERY.md and docs/qa/recovery01j-evidence.json.

Local49 focused tests and separate cached-image Windows18-phase runtime verification passed, cleanup and .env unchanged. No local image rebuild is claimed. The standalone/I native fixture remains19 rows; J is a UUID-resource/credential/context variant with21 rows in11 of37 application tables, using all24 unchanged migrations. All25 protected master/migration hashes remain unchanged. This source requires ALL THREE jobs on its own exact final commit; carry external recovery01j-final-ci-receipt.json with its portable source ZIP to close that status.

J exercises one synthetic Asset/queued AI job and one enumerated post-target provider effect. It serves the original three-byte payload, not a decoded image. Render/media workers complete idle dispatcher cycles; populated physical render/media/publication execution, real-provider reconciliation, production backup operations and live/deployed/full-master acceptance remain open. CI verifies fixtures and does not deploy. Next after own-CI acceptance: RECOVERY-01K valid historical media and populated physical render/media worker recovery.21 broad task tracks remain open.
<!-- RECOVERY01J_CURRENT_END -->

<!-- RECOVERY01I_CURRENT_START -->
## RECOVERY-01I pre-target physical/object binding — 2026-10-22

H final 8f636d4f4dd3f99bda50d991631a530e052cfa6c/run39704487708 passed ALL THREE jobs and required steps:300 unit,38 HTTP,28 browser,5 recovery,24 migrations,44 readability,zero audits,16 Compose phases. Final receipt: docs/qa/recovery01h-final-ci-receipt.json. It closes prior H own-CI pending notices below; earlier notices are historical.

I captures a real MinIO version/reference manifest before PostgreSQL creates its named physical recovery point. The manifest binds the physical fixture/base backup, approved application snapshot and typed Asset reference. Later SQL deletes the reference, while S3 overwrites/deletes the current object. Recovered full application rows/column metadata and exact historical bytes must match the saved capture. Changed point/base/snapshot/inventory, current/missing versions and permanent version loss deny the probe; ownership-scoped cleanup and all previous16 Compose phases/assertions remain. See docs/PRE_TARGET_PHYSICAL_OBJECT_BINDING.md and docs/qa/recovery01i-evidence.json.

Local38 focused tests and standalone native rerun pass. The separate cached-image Windows runtime check passed all17 phases; no image rebuild is claimed. Initial native/Compose rejection-assertion failures are retained. Native pg_ctl false-ready status was observed; negative cases now require foreground PostgreSQL exit1 plus native fatal and SQL rejection. No assertion was weakened; precise timing cause is not claimed.25 protected master/migration hashes remain unchanged. This source requires ALL THREE jobs on its own exact final commit; carry external recovery01i-final-ci-receipt.json with its portable ZIP to close that status.

The physical probe binds one synthetic Asset; it does not start the application from historical objects or establish coordinated Redis/real-provider recovery. Production retention/remote backup/RPO-RTO, live/deployed/full-master acceptance remain open. CI verifies fixtures and does not deploy. Next after I acceptance: RECOVERY-01J physical restore into an application bucket with fresh-Redis/reviewed-effect startup prerequisites.21 broad task tracks remain open.
<!-- RECOVERY01I_CURRENT_END -->

<!-- RECOVERY01H_CURRENT_START -->
## RECOVERY-01H verified implementation and final continuity — 2026-10-22

H implementation f33276cbe55d6363e3f44abea1278b81d247881e/run39702680294 passed ALL THREE jobs and every required step:300 unit,38 HTTP,28 browser,5 recovery,24 migrations,44 readability and zero production/full audit vulnerabilities. All16 Compose phases passed, binding6 restored application references to6 historical versions; fresh-Redis/immutable-credit/restart/no-replay assertions remain. All four artifact ZIP digests/CRCs, decoded job receipts and300 unique unit receipts were inspected. See docs/qa/recovery01h-native-ci-evidence.json. Local31 focused tests and separate cached-image Windows16-phase runtime verification passed, with fixture cleanup and .env unchanged. No local rebuild is claimed.

This final documentation/evidence payload requires ALL THREE jobs on its own exact final commit. Carry the external recovery01h-final-ci-receipt.json with the source ZIP to close this capsule’s own-CI status. The source ZIP is portable source/context, not a database/media backup. G final dd2b34e/run39698034764 is reconciled in docs/qa/recovery01g-final-ci-receipt.json; its original Windows cold queued-AI failure remains distinct from its successful diagnostic, without an invented cause. Previous pending notes below are historical.

H is bounded logical-restore reference/manifest verification; historical copies are created after restore. Physical DB/S3/Redis PITR, production backup/retention operations, real-provider reconciliation and live/deployed/full-master acceptance remain open. CI verifies fixtures and does not deploy. Next after final closure CI: RECOVERY-01I pre-target historical application manifest/physical snapshot binding.21 broad task tracks remain open. See docs/APPLICATION_OBJECT_BINDING.md.
<!-- RECOVERY01H_CURRENT_END -->

<!-- RECOVERY01G_CURRENT_START -->
## RECOVERY-01G verified implementation and evidence closure — 2026-10-22

G implementation f6ac3ecb59bcc26ae03bc402636a197a1367b1b8 passed ALL THREE jobs and required steps in Actions run39695812351:295 unit,38 HTTP,28 browser,5 recovery,24 migrations,44 readability samples and zero production/full audit vulnerabilities. The full Compose fixture passed15 phases, retaining every old phase and verifying historical versions, native missing-version rejection, denied anonymous access, exact provider receipt/one submission, owned version cleanup and original source preservation. Current artifacts downloaded through the normal route and ZIP digests/CRC were inspected. Receipt: docs/qa/recovery01g-native-ci-evidence.json. F40b936f/run39289873313 remains separate historical acceptance.

Current payload persists that verified G receipt and reconciles active checkpoint/current-verification/changed-path/publication/handoff fields. It requires ALL THREE CI jobs on its own exact final closure commit; the final external receipt closes this capsule's pending closure-CI status. Current source and portable ZIP must match; no previous green commit substitutes for the final run. See docs/HISTORICAL_OBJECT_RECOVERY.md and docs/qa/recovery01g-evidence.json.

Next after final closure CI: RECOVERY-01H bounded binding of recovered application object references to a historical version manifest, preserving fresh-Redis and reviewed external-effect prerequisites. The sampled LSN remains only a correlation label. Coordinated DB/S3/Redis PITR, production backup operations, real-provider reconciliation, live/deployed and full-master acceptance remain open. CI verifies fixtures and does not deploy.
<!-- RECOVERY01G_CURRENT_END -->

## Current recovery state — reconciled 2026-10-22

RECOVERY-01F is verified at 40b936fdd29cb2d3754c84602ab3bc10ff4ff03c, Actions run39289873313: all three jobs and required steps passed (285 unit,38 HTTP,28 browser,5 recovery,24 migrations,44 readability,zero audit vulnerabilities). Final receipt: docs/qa/recovery01f-native-ci-evidence.json. Earlier pending-F/E notes below are historical. F compared exact application rows and captured column metadata; it did not compare every schema property.

RECOVERY-01G Windows changes are preserved and undergoing their own verification. The prior local Compose log ended during MinIO build without a final report; it is not a pass. G adds historical version readback and external-effect reconciliation prerequisites to the full Compose verifier while retaining all 14 existing phases. G requires its own exact final commit and all THREE CI jobs. F's green CI does not verify G. Next: finish local/native G checks, refresh continuity and portable source ZIP, push normally and inspect/fix all three exact-source jobs. Coordinated DB/object/Redis PITR, production operations, live/deployed and full-master acceptance remain open. CI verifies fixtures and does not deploy.

## RECOVERY-01F populated application physical recovery — 2026-10-19

Local follow-up: locked install completed (269 packages; Fontkit patch verified). The broader recovery regression initially exposed a pre-existing Windows path literal mismatch in tests/native-upgrade-verification.test.ts; platform-resolved valid paths fix it while every rejection assertion remains. All 14 focused recovery/isolation tests now pass. Initial source 6bfca24/run39289498693 was published; this follow-up requires all three jobs on its own final commit.

Extended the existing no-network/tmpfs physical recovery fixture with all 24 unchanged SQL migrations and 19 synthetic rows in 11 of 37 application tables. Exact target row/column snapshots, later-change exclusion, source preservation, restored immutable-credit/FK/idempotency checks and tenant/role/revision predicates are implemented. Existing corrupt-base, missing-WAL, unreachable-target, promotion and retry assertions remain. Harness-only historical object/queue/external-effect prerequisites fail closed; this does not establish coordinated S3/Redis PITR or HTTP authorization.

Local four focused guards and PGlite SQL contract pass; syntax/editor checks pass. Windows Docker daemon is unavailable, so native acceptance requires all THREE jobs on the exact new published commit. The supplied predecessor receipt closes 22e0824/run39250074116, independently rechecked through GitHub API. Resume integrity passed after 464 CRLF-only files were restored exclusively when LF hashes matched the saved manifest; no other drift. No application, migration, dependency or CI workflow changes.

See docs/APPLICATION_PHYSICAL_RECOVERY.md and docs/qa/recovery01f-evidence.json for scope, changed paths and evidence. Next: publish and inspect/fix exact-source core, full 14-phase Compose and native-upgrade/physical jobs. Then RECOVERY-01G: historical private-object version retention/readback and external-effect reconciliation prerequisites in an isolated fixture. Production backup operations, live/deployed/full-master acceptance remain open. CI verifies fixtures and does not deploy.

# Project instructions

Start with `START_HERE.md`, `PROJECT_CHECKPOINT.json`, `PROJECT_STATUS.md` and `docs/TASK_BOARD.md`. Then read the relevant domain document and related code before editing. The supplied master specification is preserved in `docs/MASTER_SPEC.md`. These files carry project context across chats, accounts and development environments; do not depend on previous chat memory.

Keep Next.js for the UI and NestJS for application APIs. Preserve PostgreSQL/Prisma and Redis/BullMQ. Do not substitute localStorage, SQLite, static dashboards or a Next.js-only backend for the prescribed architecture.

Never populate business analytics with invented data. Test fixtures belong only in tests/harnesses and must remain visibly separate from runtime providers. Never commit secrets or `.env`.

Every tenant route must validate session membership and constrain resource access by organization. Test cross-tenant access and role failures. Content edits invalidate approval; critical changes require optimistic revision checks.

Implement in verifiable increments. Update status, requirement mappings and changelog. A successful build is not production verification. Do not label the full product complete until the master acceptance flow, live-provider tests and restore verification pass.

For frontend code also follow `apps/web/AGENTS.md` and the installed Next.js docs.

## Continuity contract

The user wants the agent to continue implementation and perform verification independently, without repeatedly asking them to test or resupply the project history. Resolve routine local work autonomously. Ask only for an essential missing decision, external capability or authorization that is not already present. The user clarified that missing API keys meant product AI-provider keys.

Before a large change, set the active task and a concrete next action in `PROJECT_CHECKPOINT.json`. At each completed increment, and before returning a deliverable, update it together with `docs/TASK_BOARD.md`, `docs/SESSION_LOG.md`, both status copies and relevant requirement/changelog entries. Record exact changed paths, checks actually run, known failures, and externally blocked work. If interrupted, preserve the working tree and clearly record incomplete work; never mark it verified from a previous build.

On resume, check the source against `CHECKPOINT_MANIFEST.json` using `python scripts/package_handoff.py --check` when Python 3 is available. A mismatch means inspect and retain intervening edits, reconcile the checkpoint and then continue; do not silently overwrite user changes. If the tool is unavailable, compare the recorded files and evidence manually and say that integrity was not automatically checked.

Create a fresh portable source checkpoint using `python scripts/package_handoff.py` after updating the records. It includes the code, specification, progress and evidence. Keep real `.env`, credentials, user databases/media volumes and raw test logs separate. A source ZIP or workspace record export is not a native database/media backup. When a private Git repository is available, preserve the same continuity files there and record the commit/branch; do not claim a push that did not succeed.

Current native/live verification limits are evidence gaps, not permanent bans. Recheck the actual environment and newly authorized connections on resume. Do not assume a GitHub connector supplies terminal execution or that a previous account's connections carry into a new account. Never use the user's populated services as disposable test fixtures. Preserve existing `.env`, named volumes and prior migrations.

## Authorized verification and publication workflow

On 2026-10-18 the user explicitly requested the previous complete workflow: implement, verify, push code to GitHub and inspect the CI/CD pipeline on the published commit. This is standing authorization for routine project commits/pushes and CI verification; do not stop at local-only changes or repeatedly ask for push approval. Preserve unrelated work, check the exact changed scope, never force-push over intervening commits, and inspect/fix CI failures before claiming completion. The existing pipeline is verification-only; do not claim a deployment or live-provider acceptance from a green CI run. Keep publication/CI receipts and continuity records aligned with exact source commits.
<!-- NOTIFY01G_CURRENT_START -->
## Current: NOTIFY-01G bounded notification live updates - 2026-11-12

NOTIFY-01G adds an optional tenant- and role-guarded Server-Sent Events snapshot stream. It emits only a change cursor plus total/unread counts, checks the existing muted/user/broadcast scope every two seconds and closes after 60 seconds. The notification panel refetches its guarded list when a snapshot changes, retains the existing 60-second polling fallback and exposes live/connecting/fallback state. Existing notification creation, read/unread actions, category muting, explicit preference saves, tenant/revision/security checks and migrations are preserved.

Exact implementation commit `a7c6e1c216678c36ba4ce225a4cb606dee321a49` / run `43129027400` (https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43129027400) passed all three CI jobs and every required step: 431 unit, 78 HTTP, 68 browser, 5 recovery, 26 migrations, 44 readability samples (36 standard plus 8 busy), zero production/full audit vulnerabilities and 24 Compose phases. The first G run's single browser routing failure was fixed by routing EventSource through the `/api` rewrite; the fresh run above is the acceptance run. Uploaded artifact names, sizes and SHA-256 digests are recorded in `docs/qa/notify01g-evidence.json`; artifact bytes/reports remain uninspected because the download path is proxy403-blocked, while upload digests and CI logs were verified.

The portable source package is `C:/Users/shlok/Desktop/organic-marketing-os-project-files/organic-marketing-os-notify01g-final.zip` and the paired external receipt is `C:/Users/shlok/Desktop/organic-marketing-os-project-files/notify01g-final-ci-receipt.json`. CI verifies owned fixtures and does not deploy. This bounded increment does not add email, SMS, mobile push, cross-process fan-out, durable replay or a realtime delivery SLO; production/live-provider, remote durability/RPO-RTO, deployed and full-master acceptance remain open. Preserve real services, credentials, volumes, Antigravity worktrees and the uncommitted `apps/web/next-env.d.ts`.
<!-- NOTIFY01G_CURRENT_END -->
