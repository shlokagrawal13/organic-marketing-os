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
## Completed: ADMIN, ANALYTICS, SECURITY and CONTENT backend integration - 2026-12-13

Antigravity PRs #14–#17 were reviewed and merged without editing their worktrees. Combined implementation ab3b21f/run #336 and final continuity 1fcb7d1/[run #339](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/49008825299) each passed all three jobs and 41 required steps. The final run's four artifact ZIP bytes, SHA-256 digests, CRCs and embedded reports were verified; the portable source ZIP and external receipt are paired in organic-marketing-os-project-files. Tenant/revision and accessibility corrections remain integrated. ADMIN, ANALYTICS, SECURITY and CONTENT are partial product tracks; real provider, deployed, device, production durability and full-master gates remain open. CI verifies fixtures and does not deploy.
<!-- INTEGRATION01C_CURRENT_END -->


<!-- A11Y01B_CURRENT_START -->
## Completed: A11Y-01B media preview names and asset editor keyboard reopen - 2026-12-11

Asset-library video/audio players use asset-specific accessible names and the storyboard video uses its scene number. The asset editor restores focus only after React commits the closed state, so Escape followed immediately by Enter reopens it. Initial commit 6bea57a/run #324 exposed the reopen failure; corrected implementation dea1bca/run #325 passed 78/78 browser cases and all three jobs/41 steps. Continuity commit b2c22a71b09b7e1f747c641f640f8941e2445740 passed exact [run #327](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/48820909029): 22/22 native application, 8/8 Compose/restore and 11/11 populated upgrade/PITR steps; 449/449 unit cases, 78/78 browser cases, 26 migrations and zero audit vulnerabilities. All four final artifact ZIPs matched API SHA-256 and passed CRC; embedded reports were inspected. The portable source ZIP and external final receipt are paired outside the repository. Real screen readers, physical devices, native High Contrast, deployed/live-provider and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- A11Y01B_CURRENT_END -->
<!-- A11Y01_INTEGRATION_START -->
## Completed: A11Y-01 automated integration - 2026-12-11

PR #13 at 60fc993 was reviewed and merged into main at bb5c67c7189c260da0f82aa7f3cb47d03f834ef1. Exact [run #321](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/48773687328) passed all three jobs/41 steps, and its portable source ZIP/external receipt are paired. The branch's mobile drawer, focus and field-specific aria-invalid review issues were addressed. Automated keyboard, semantic, contrast, zoom and forced-colors coverage is integrated; real screen-reader/device and deployed acceptance remains open.
<!-- A11Y01_INTEGRATION_END -->
# Active handoff - integrated backend lanes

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

Implementation handles the existing `notification-error` SSE event, safely clamps server retry hints to 1–30 seconds, falls back to bounded attempt delays for malformed data, closes only the failed stream and prevents duplicate retry timers. Polling, tenant/role scope, category filtering, preferences, acknowledgement actions, focus containment, scroll isolation and deep links are unchanged. Local API/web builds, 35/35 focused notification units, diff checks and 6/6 browser cases pass. The focused verifier used owned Redis 6391 and SMTP 1026 after a non-destructive Compose stop/start; final health is connected.

Implementation `d4681ba`/run `43881394742`, continuity `463585b`/run `43885421548` and final `071e8ea`/run `43891569037` passed all three jobs and 41 required steps. Final package and external receipt are paired outside the repository; artifact bytes/reports remain uninspected because artifact/log routes returned proxy/auth 401/403. See [design](NOTIFICATION_STREAM_ERROR_RECOVERY.md). Preserve real services/volumes/credentials and Antigravity worktrees; production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open.
<!-- NOTIFY01O_CURRENT_END -->
<!-- NOTIFY01N_CURRENT_START -->
## Current: NOTIFY-01N category unread state and acknowledgement retry safety - 2026-11-16

Implementation commit `58ef05d` adds category unread labels and correct filtered read-all visibility from the existing selected-feed count. An unread notification remains open and retryable when its acknowledgement fails; successful retry preserves the existing tenant-safe navigation. Local 34/34 notification units, API/web builds, formatting/diff checks and 5/5 focused browser cases pass. Implementation, continuity, manifest and final handoff commits `58ef05d`, `3dc3a14`, `1055069` and `64d40ce` passed exact runs 43864226369, 43865463216, 43865571801 and 43865708415 across all three jobs and 41 required steps. Artifact metadata is recorded; artifact bytes/reports remain uninspected because proxy/auth routes returned 401/403.

The focused Windows verifier used owned Redis 6380 and existing Chrome. The project Compose stack was stopped without deleting containers/volumes for the fixture run, then restarted; `/api/health` reports database and Redis connected. Preserve `apps/web/next-env.d.ts`, real services, credentials, volumes and Antigravity worktrees.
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

<!-- NOTIFY01F_CURRENT_START -->
## Current: NOTIFY-01F notification preference controls UI - 2026-11-12

NOTIFY-01F adds an accessible notification-preferences panel to the existing notification center. It exposes native checkbox controls for Render, Publish, AI, Billing, Approval and Content categories, reads and writes the existing tenant/user-bound preferences endpoints, and keeps changes local until the user selects **Save preferences**. Back, Cancel and close discard unsaved changes; a successful save refreshes the feed and unread badge so muted categories disappear from the default view. The close-discard regression protects against reopening stale local choices.

The UI increment adds no schema or migration, external email/push/realtime transport, provider call or delivery SLO claim. Existing polling, read/unread/read-all, category filtering, generation guards, role/tenant checks and E's replacement preference API remain unchanged. Local API/web production builds, 31/31 focused notification unit tests and diff checks pass. Local browser execution remains unclaimed because the owned verifier fails closed when Redis 127.0.0.1:6379 is occupied; real services, volumes, credentials, Antigravity worktrees and the user's uncommitted apps/web/next-env.d.ts change remain untouched.

The exact final F commit **004aa8d95d5cb4bac071e031537e4addf906797a** was verified by [run 43112150245](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43112150245); all three jobs and every required step passed. Results are 430 unit, 77 HTTP, 68 browser, 5 recovery, 26 migration files, 44 readability samples (36 standard plus 8 busy), zero production/full dependency-audit vulnerabilities and all 24 Compose phases. The implementation source and runner pin are carried from e56e9731b934ec315d54b3765263c2cfe6e7663d, with core on ubuntu-24.04/HarfBuzz 8.3.0. Artifact names, sizes and API digests are recorded, while artifact ZIP bytes and embedded reports remain uninspected because the download route is proxy403-blocked. The portable source package and final external receipt close F's package status. Production/live-provider, external notification delivery/realtime/SLO, remote durability/RPO-RTO, deployed and full-master acceptance remain open; CI does not deploy.
<!-- NOTIFY01F_CURRENT_END -->

# Active handoff - NOTIFY-01F notification preference controls UI integration

<!-- NOTIFY01E_CURRENT_START -->
## Historical: NOTIFY-01E notification preferences and category muting - 2026-11-12

NOTIFY-01E is closed on exact published source commit 121c63c135fb03ea6e24c8b24bb41b31d765edf2; [GitHub Actions run 43073695509](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43073695509) passed all three jobs and all 41 required steps. The verified result is 431 unit, 77 HTTP, 68 browser, 5 recovery, 26 migrations, 44 readability samples (36 standard plus 8 busy), zero production/full dependency-audit vulnerabilities and all 24 Compose phases. The native upgrade report preserved 26/26 migrations; the populated PostgreSQL PITR report compared 38 tables with 11 populated tables and 19 rows; the Compose report bound in-flight claims, a WAL target, four historical objects and one admitted callback while denying ten admission controls.

The increment adds tenant- and user-bound GET/PUT/PATCH notification preferences, immutable audit-log preference updates, default muted-category filtering for the notification feed and unread summary, and explicit include/category overrides. No migration or external delivery claim is added. The first exact attempt 43070242889 correctly exposed a contradictory PATCH expectation; commit 121c63c fixed the test to match replacement semantics before the accepted run. Local Prisma generation, API/web builds, 31 focused notification tests and zero audits pass. The Windows full unit attempt remains environment-limited at 305/430, and the owned HTTP verifier remains fail-closed because Redis port 6379 is occupied.

See [NOTIFY-01E evidence](docs/qa/notify01e-evidence.json) and the external receipt/source package in the desktop project-files folder. Preserve the user uncommitted next-env.d.ts change and Antigravity worktrees. The next action is the next bounded NOTIFY-01 increment; production live/deployed/provider, remote durability/RPO-RTO and full-master acceptance remain open; CI does not deploy.
<!-- NOTIFY01E_CURRENT_END -->

<!-- DATA01F_INTEGRATION_CURRENT_START -->
## Current: DATA-01D through DATA-01F exact CI closure - 2026-11-11

DATA-01D, DATA-01E and DATA-01F were reviewed in the separate integration worktree and are now published on exact main commit fe3c090e3ce759f9f233501e312aadd43a232706. [GitHub Actions run 42919208576](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/42919208576) passed all three jobs and all 41 required steps: 424 unit, 74 HTTP, 68 browser, 5 recovery, 26 migrations, 44 readability samples, zero audits and all 24 Compose phases. Four evidence artifacts were downloaded; downloaded ZIP bytes and embedded reports were inspected; the API digest versus downloaded ZIP SHA-256 comparison gap is recorded.

The accepted increment adds strict ISO-8601 audit-range validation, cancellation-safe export cleanup, workspace-row locking with legal-hold/in-flight rechecks and exact byte aggregation beyond the 100-row preview. Local API/web/Prisma builds and 20 focused data-governance tests pass. Local DATA HTTP is explicitly unaccepted because the owned verifier refused occupied port 3000 before startup; existing services stayed untouched. See [DATA-01F evidence](qa/data01f-evidence.json).

NOTIFY-01D lifecycle wiring is exact-source CI verified on e6fbd33ce79b590bd34462f5306585d39a542214 / run 43030351133. All Antigravity worktrees and the user's uncommitted apps/web/next-env.d.ts change remain untouched. Remote durability/RPO-RTO, live/deployed/provider and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- DATA01F_INTEGRATION_CURRENT_END -->

<!-- NOTIFY01C_DATA01C_CURRENT_START -->
## Current: NOTIFY-01C / DATA-01C exact-source closure - 2026-11-11

NOTIFY-01C and DATA-01C are closed on exact source commit `e4f74b45fe936296f171a86cde9469be5da39d91`. GitHub Actions [run 42875217657](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/42875217657) completed successfully with all three jobs and every required step: native application verification, disposable Compose/native restore, and native populated upgrade/migration recovery. Four evidence artifacts were uploaded; names, sizes and SHA-256 digests were recorded in the final receipt.

The implementation includes the guarded tenant notification center, unread/read/read-all actions, atomic low-credit and policy-review alerts, locked retention pruning, and private-output preservation. A final boundary regression fixed the exact-threshold case (20 credits to 17 now emits one deduplicated alert) without changing ledger immutability or transaction boundaries. Focused notification/data tests and API build passed locally; Windows full-suite/render prerequisites and occupied Redis limitations remain recorded rather than treated as acceptance.

The source receipt is [docs/qa/notify01c-final-ci-receipt.json](qa/notify01c-final-ci-receipt.json). The portable source package is `organic-marketing-os-v0.9.2-notify01c-20261111.zip` outside the repository. Review the separate Antigravity `notify-01d`/`data-01d` branches against this integrated main before selecting the next bounded slice. Live/deployed/provider, remote durability and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- NOTIFY01C_DATA01C_CURRENT_END -->

# Historical handoff - NOTIFY-01B / DATA-01B integration

UX-01L is closed on exact `main` commit `dafdb93a562c5bf53d9dfaa159340754775a6e07` and [run 41921508171](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/41921508171): all three jobs and every required step passed (379 unit, 50 HTTP, 67 browser, 5 recovery, 25 migrations, 24 Compose phases, zero audits). Four artifact bytes/digests/CRCs and embedded reports were checked; [imported receipt](qa/ux01l-final-ci-receipt.json) closes its packaged pending status.

Current integration merges Antigravity's PR #1 `notify-01a` head `73ff67b` and PR #2 `data-01a` head `f22119d` into main without editing their worktrees. NOTIFY-01B (`notify-01b`, head `6db62d6`) adds publishing and AI failure notifications; DATA-01B (`data-01b`, head `ff85254`) adds tenant-scoped social-connection disconnect, credential scrubbing and schedule/attempt cascade. Both were reviewed against integrated main, with three data branch trailing-blank-line violations removed during the merge resolution. The implementation merge is `058cf27`; docs were published at `f1ba479`. Focused notification 20/20 and data-governance 11/11 checks plus API/web builds pass. Exact [run 42810027002](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/42810027002) passed all three jobs and all 41 steps. Artifact names, sizes and digests were recorded; browser artifact bytes/report remain uninspected because downloads were proxy403-blocked. The prior continuity checkpoint `5e8b537` passed [run 42805024713](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/42805024713). See [current evidence](qa/integration01b-evidence.json) and [prior receipt](qa/integration01a-final-ci-receipt.json). Local HTTP could not run safely because FFmpeg/fontconfig failed and an existing Redis occupied port 6379; the harness refuses occupied ports before fixture startup. See [integration evidence](qa/integration01a-evidence.json).

At the time of this historical handoff, later NOTIFY-01C–E and DATA-01C–F were still on Antigravity-owned branches; they are now reconciled in the current sections above. Preserve all prior assertions, master specification, real environment/user services and media/volumes. Recovery fixtures ended at P; production/live-provider/deployed/full-master acceptance remains open. CI does not deploy.

## Historical UX-01L handoff

Verified predecessor: UX-01K exact commit `44cdc0193c88f296e73bc97ffa869642985b7f78`, [run 41826622865](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/41826622865). All three jobs and every required step passed: 379 unit, 50 HTTP, 67 browser, 5 recovery, 25 migrations, 44 readability samples, zero dependency-audit vulnerabilities and all 24 Compose phases. Four artifact ZIP byte digests, CRCs and embedded reports were verified. [Imported receipt](qa/ux01k-final-ci-receipt.json) closes K's packaged own-CI pending status. First K run 41824933052 remains a historical failed assertion, not acceptance.

Current: [UX-01L keyboard focus for publication search details](WORKSPACE_SEARCH_FOCUS.md). Opening a saved preparation focuses its detail heading; returning focuses the exact result trigger, or the search input if that result has disappeared. The query, filters and result list remain intact. This is a client-side focus change; no API, provider, dependency or migration change. [Browser regression](../tests/ui/workspace-search.spec.ts) covers forward/back focus and retains frozen/current content behavior.

UX-01L local verification: 6 HTTP and 6 browser checks pass after 25 migrations in an owned fixture; a further final-source keyboard Enter/Shift+Tab case and 6 HTTP checks pass in another owned fixture. Both cleaned up with unchanged real environment. The first browser run passed 5/6 but hit the existing current-content assertion's five-second limit while the local content view was loading; the assertion remains exact with a bounded 20-second wait, and the full focused suite passed on rerun. [QA evidence](qa/ux01l-evidence.json) records all attempts. L is closed on exact commit `dafdb93a562c5bf53d9dfaa159340754775a6e07` / run `41921508171`; see [final receipt](qa/ux01l-final-ci-receipt.json). Do not count K's green run for L. Preserve all prior assertions, 25 migrations, the master specification and user data. Recovery fixtures ended at P; production/live-provider/deployed/full-master acceptance remains open. CI does not deploy.

Parallel ownership: Codex owns UX/search UI and main integration. Antigravity owns the separate NOTIFY-01A and DATA-01A backend branches. Their pre-integration green CI does not establish merge or integrated-main acceptance. Reconcile both branches against current main without discarding either history; do not edit their worktrees here.
Method: focused local checks then full exact-commit CI and artifact review. Preserve assertions, real environment/user services, migrations and master specification. Only owned fixtures. Recovery fixtures closed at P; no Q/R. Production/live-provider/deployed/full-master gates remain open. CI does not deploy; the source ZIP is not a runtime backup.

<!-- NOTIFY01A_NOTE_START -->
## NOTIFY-01A integration note - 2026-11-10

The NOTIFY-01A backend branch `notify-01a` (PR #1) adds the `Notification` table (migration `202611030001_in_app_notifications`, 26 migrations and 38 tables) and tenant-bound list/get/read APIs. Branch CI is recorded in [notification evidence](qa/notify01a-evidence.json); integrated-main acceptance passed on exact commit `607b8fb` / run `42784451013`. The merge carries 26-migration assertions in the application snapshot and recovery scripts. No external delivery or realtime/SLO claim. Later NOTIFY branches remain separate and must be reviewed against integrated main.
<!-- NOTIFY01A_NOTE_END -->

<!-- DATA01A_NOTE_START -->
## DATA-01A integration note - 2026-11-10

DATA-01A branch `data-01a` (PR #2) expands the NDJSON workspace export to publication, billing, claim-review and social-connection records with credential stripping. It adds member revocation with session invalidation and immutable financial/audit history preservation. Review found that the branch endpoint could remove an OWNER, unlike the existing team endpoint; integration adds an owner guard and regression. Branch evidence is in [DATA-01A evidence](qa/data01a-evidence.json); integrated-main CI passed on exact commit `607b8fb` / run `42784451013`. Later DATA branches remain separate until reviewed.
<!-- DATA01A_NOTE_END -->
<!-- NOTIFY01G_CURRENT_START -->
## Current: NOTIFY-01G bounded notification live updates - 2026-11-12

NOTIFY-01G adds an optional tenant- and role-guarded Server-Sent Events snapshot stream. It emits only a change cursor plus total/unread counts, checks the existing muted/user/broadcast scope every two seconds and closes after 60 seconds. The notification panel refetches its guarded list when a snapshot changes, retains the existing 60-second polling fallback and exposes live/connecting/fallback state. Existing notification creation, read/unread actions, category muting, explicit preference saves, tenant/revision/security checks and migrations are preserved.

Exact implementation commit `a7c6e1c216678c36ba4ce225a4cb606dee321a49` / run `43129027400` (https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43129027400) passed all three CI jobs and every required step: 431 unit, 78 HTTP, 68 browser, 5 recovery, 26 migrations, 44 readability samples (36 standard plus 8 busy), zero production/full audit vulnerabilities and 24 Compose phases. The first G run's single browser routing failure was fixed by routing EventSource through the `/api` rewrite; the fresh run above is the acceptance run. Uploaded artifact names, sizes and SHA-256 digests are recorded in `docs/qa/notify01g-evidence.json`; artifact bytes/reports remain uninspected because the download path is proxy403-blocked, while upload digests and CI logs were verified.

The portable source package is `C:/Users/shlok/Desktop/organic-marketing-os-project-files/organic-marketing-os-notify01g-final.zip` and the paired external receipt is `C:/Users/shlok/Desktop/organic-marketing-os-project-files/notify01g-final-ci-receipt.json`. CI verifies owned fixtures and does not deploy. This bounded increment does not add email, SMS, mobile push, cross-process fan-out, durable replay or a realtime delivery SLO; production/live-provider, remote durability/RPO-RTO, deployed and full-master acceptance remain open. Preserve real services, credentials, volumes, Antigravity worktrees and the uncommitted `apps/web/next-env.d.ts`.
<!-- NOTIFY01G_CURRENT_END -->
