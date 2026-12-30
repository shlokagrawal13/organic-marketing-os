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

NOTIFY-01O closes the client gap for the API's existing `notification-error` SSE event. The browser consumes `retryAfterMs`, clamps it to the 1–30 second safety window, uses bounded attempt backoff for malformed hints, closes only the failed stream and suppresses duplicate reconnect timers. The existing 60-second polling fallback and all tenant/role, category, preference, acknowledgement, focus, scroll and deep-link assertions remain unchanged. Local API/web builds, 35/35 focused notification units and 6/6 focused browser cases pass. Implementation `d4681ba`/run `43881394742`, continuity `463585b`/run `43885421548` and final `071e8ea`/run `43891569037` passed all three jobs and 41 required steps. The final package and external receipt are paired outside the repository; artifact bytes/reports remain uninspected because artifact/log routes returned proxy/auth 401/403.

See [stream error recovery design](NOTIFICATION_STREAM_ERROR_RECOVERY.md). The local verifier used owned Redis 6391 and SMTP 1026 after safely stopping/restarting the project Compose stack; no volumes were deleted.
<!-- NOTIFY01O_CURRENT_END -->
<!-- NOTIFY01N_CURRENT_START -->
## Current: NOTIFY-01N category unread state and acknowledgement retry safety - 2026-11-16

NOTIFY-01N is the completed bounded notification-center increment. It presents existing `summary.byCategory` unread counts, gates filtered read-all on the selected feed count, and keeps the panel open when unread acknowledgement fails so the user can retry before navigation. Local 34/34 unit, API/web builds, formatting/diff and 5/5 browser cases pass; implementation, continuity, manifest and final handoff commits `58ef05d`, `3dc3a14`, `1055069` and `64d40ce` passed exact three-job CI runs 43864226369, 43865463216, 43865571801 and 43865708415 (41 required steps each). No schema, migration, provider, delivery, recovery or role/tenant contract changed.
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

The exact published docs/continuity source commit **10d68efbc265e512d624cd59972abefb0a2490b7** was verified by [run 43109067299](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43109067299); all three jobs and every required step passed. Results are 430 unit, 77 HTTP, 68 browser, 5 recovery, 26 migration files, 44 readability samples (36 standard plus 8 busy), zero production/full dependency-audit vulnerabilities and all 24 Compose phases. The implementation source and runner pin are carried from e56e9731b934ec315d54b3765263c2cfe6e7663d, with core on ubuntu-24.04/HarfBuzz 8.3.0. Artifact names, sizes and API digests are recorded, while artifact ZIP bytes and embedded reports remain uninspected because the download route is proxy403-blocked. The portable source package is generated from this reconciled source and the external final receipt records its hash. Production/live-provider, external notification delivery/realtime/SLO, remote durability/RPO-RTO, deployed and full-master acceptance remain open; CI does not deploy.
<!-- NOTIFY01F_CURRENT_END -->

<!-- NOTIFY01E_CURRENT_START -->
## Current: NOTIFY-01E preferences and category muting - 2026-11-12

NOTIFY-01E is closed on exact main commit 121c63c135fb03ea6e24c8b24bb41b31d765edf2; [run 43073695509](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43073695509) passed all three jobs and all 41 required steps: 431 unit, 77 HTTP, 68 browser, 5 recovery, 26 migrations, 44 readability samples, zero audits and all 24 Compose phases. The bounded feature adds user/tenant-scoped notification preferences with audit-log updates, muted feed/summary defaults and explicit include/category overrides. The first attempt 43070242889 failed one contradictory PATCH assertion and was corrected before the accepted run. See [QA evidence](qa/notify01e-evidence.json) and [active handoff](ACTIVE_HANDOFF.md).

The next action is to review the next bounded NOTIFY-01 increment against this integrated main. Keep all prior notification, tenant, role, credit, migration and recovery assertions. Antigravity worktrees and the user uncommitted apps/web/next-env.d.ts change remain untouched. Production/live-provider/deployed, remote durability/RPO-RTO and full-master acceptance remain open; CI does not deploy.
<!-- NOTIFY01E_CURRENT_END -->

<!-- DATA01F_CURRENT_START -->
## Current: DATA-01D through DATA-01F exact CI closure - 2026-11-11

DATA-01D, DATA-01E and DATA-01F are integrated on exact main commit fe3c090e3ce759f9f233501e312aadd43a232706. [GitHub Actions run 42919208576](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/42919208576) passed all three jobs and all 41 required steps. The verified result is 424 unit, 74 HTTP, 68 browser, 5 recovery, 26 migrations, 44 readability samples (36 standard plus 8 busy), zero production/full dependency-audit vulnerabilities and all 24 Compose phases. All four evidence artifacts were downloaded, downloaded ZIP bytes and embedded reports were inspected; the API digest versus downloaded ZIP SHA-256 comparison gap is recorded.

The DATA hardening covers strict audit date validation, disconnect-safe export cleanup, transaction-time workspace locking/legal-hold rechecks, exact all-candidate reconciliation bytes and safe OWNER-only erasure while preserving immutable financial records. Local API/web/Prisma builds and 20 focused governance tests pass; local DATA HTTP remains recorded as blocked by the owned verifier's occupied-port fail-closed guard. See [DATA-01F evidence](qa/data01f-evidence.json) and [active handoff](ACTIVE_HANDOFF.md).

DATA-01 is now a verified partial parent increment. NOTIFY-01E exact CI is closed; the next bounded NOTIFY-01 increment follows. Antigravity worktrees and the user's uncommitted apps/web/next-env.d.ts change remain untouched. Remote durability/RPO-RTO, live/deployed/provider and full-master acceptance remain open; CI verifies fixtures and does not deploy.
<!-- DATA01F_CURRENT_END -->

<!-- NOTIFY01C_DATA01C_CURRENT_START -->
## Current exact-source closure - NOTIFY-01C / DATA-01C - 2026-11-11

The exact published source commit `e4f74b45fe936296f171a86cde9469be5da39d91` passed [GitHub Actions run 42875217657](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/42875217657) with all three jobs and every required step. C is closed; its focused threshold-boundary, notification-center and retention-safety assertions are retained. Next: review Antigravity's separate `notify-01d` and `data-01d` heads against integrated main. Live/deployed/provider, remote durability and full-master acceptance remain open.
<!-- NOTIFY01C_DATA01C_CURRENT_END -->

<!-- INTEGRATION01A_CURRENT_START -->
## Current main integration: NOTIFY-01B and DATA-01B - 2026-11-10

UX-01L passed all three jobs and every required step on exact commit `dafdb93` / [run 41921508171](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/41921508171); [final receipt](qa/ux01l-final-ci-receipt.json) closes its package-time CI status. NOTIFY-01A and DATA-01A are merged and pushed on main at `607b8fb`; [run 42784451013](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/42784451013) passed all three jobs/41 steps. NOTIFY-01B and DATA-01B were reviewed and merged at `058cf27`, published with docs at `f1ba479`; [run 42810027002](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/42810027002) passed all three jobs and all 41 steps. Focused 20/20 and 11/11 checks plus API/web builds pass. Native, Compose and browser artifacts were uploaded with recorded names, sizes and digests; browser bytes/report remain uninspected because downloads were proxy403-blocked. See [current evidence](qa/integration01b-evidence.json), [prior receipt](qa/integration01a-final-ci-receipt.json) and [integration evidence](qa/integration01a-evidence.json). The OWNER-removal bypass was fixed with an HTTP regression. Local HTTP remained unaccepted due Windows media prerequisites and a pre-existing Redis service. Later Antigravity branches remain separate; UX, live/deployed and full-master work remain open.
<!-- INTEGRATION01A_CURRENT_END -->

<!-- UX01L_CURRENT_START -->
## Current UX lane: UX-01L - 2026-11-04

UX-01K is closed at exact `main` commit `44cdc01` / [run 41826622865](https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/41826622865): all three jobs and required steps, 379 unit, 50 HTTP, 67 browser, 5 recovery, 25 migrations, 44 readability samples, zero audits, all 24 Compose phases and four artifact ZIP bytes/digests/CRCs/reports verified. The imported `docs/qa/ux01k-final-ci-receipt.json` closes K's source-package pending status.

UX-01L is a bounded keyboard-focus improvement for publication preparation search details. Its production-browser regression retains saved/current content and no-publication-mutation assertions. Exact commit dafdb93/run41921508171 passed all three jobs and required steps; see docs/qa/ux01l-final-ci-receipt.json. Codex owns UX/search and main integration. NOTIFY-01A and DATA-01A are integrated on 607b8fb/run42784451013; later Antigravity branches remain separate pending review. Wider accessibility, live/deployed and full-master gates remain open.
<!-- UX01L_CURRENT_END -->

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

Read [active handoff](ACTIVE_HANDOFF.md) for concise current context and acceptance. UX-01B final81287c3/run40518599731 passed all three jobs/every required step; docs/qa/ux01b-final-ci-receipt.json closes its older pending notices. C adds draft/scene autosave and conflict recovery; see docs/DRAFT_AUTOSAVE.md and docs/qa/ux01c-evidence.json. Local focused checks pass; C requires ALL THREE jobs/every required step on its own exact final commit, paired external receipt/source ZIP. Older entries are historical. Recovery fixtures closed at P; no Q/R. Production/live/deployed/full-master gates remain open; CI does not deploy.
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

RECOVERY-01P final 2bacb67629706b472b370e0ae5481984a5240ef3/run40249061054 passed ALL THREE jobs and every required step: 376 unit, 38 HTTP, 28 browser, 5 recovery, 24 migrations, 44 readability samples, zero audits and all24 Compose phases. All four artifact ZIP bytes/digests/CRCs were verified. [P final receipt](qa/recovery01p-final-ci-receipt.json) closes P's packaged own-CI pending status; older recovery notices below are historical. Planned local/CI recovery-fixture work is closed; no Q/R is planned. Production durability/retention/RPO-RTO and deployed real-provider restore remain open separately.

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

## RECOVERY-01E physical PostgreSQL backup/WAL recovery — 2026-10-19 IST

Native pg_basebackup/pg_verifybackup and archived-WAL named-target recovery passed locally: corrupt base rejected before startup, missing WAL/nonexistent target fatal with SQL unavailable, identical-base clean retry, exact target rows, promotion and independent writes/source preservation. Local283 unit/two new guards/config/all25 protected hashes passed. Existing native-upgrade CI adds PITR execution plus sanitized artifact; all old steps/jobs and14-phase Compose remain. Own all-three-job CI is pending; predecessor a41de48/run39242635642 passed all three and is retained. See docs/POSTGRES_PHYSICAL_PITR.md. Production operations/application-schema/cross-store PITR/live/full-master acceptance remains partial; next after CI is RECOVERY-01F populated application physical restore/cross-store prerequisites.

## RECOVERY-01D private-object restore failure/retry — 2026-10-19 IST

Added controlled failure after acknowledged S3 PUT, exact partial-object inspection, app-start denial/actual absent services, ownership-scoped guarded cleanup, same-backup retry and verified startup gating. All prior verification remains; complete Compose has fourteen phases. Local281 unit/13 focused guards/configuration passed; own native/MinIO acceptance requires all THREE exact-source CI jobs. Predecessor 18f0b8f/run39237077202 passed all three and is retained in docs/qa/recovery01c-native-ci-evidence.json. See docs/PRIVATE_OBJECT_RESTORE_RECOVERY.md. Requirement/full-product acceptance remains partial; next after CI is RECOVERY-01E PITR/WAL and remaining recovery/master prerequisites audit.

## RECOVERY-01C cross-store preflight and queue recovery — 2026-10-19 IST

Added referenced-object/hash/metadata/quiescence preflight before destructive fixture actions, seven negative controls with source-preservation assertions, fresh-Redis queued AI/render and retained-output recovery, uncertain-call no replay, immutable-credit/exact-settlement checks and actual restart of all three workers. Full Compose expands to thirteen phases while every old core/native-upgrade assertion remains. Local 277 unit cases, four focused guards, actual config and provider HTTP/schema contract passed; full native/MinIO acceptance requires own ALL THREE exact-source CI jobs. Prior f99dba4/run39230879722 is retained in docs/qa/recovery01b-native-ci-evidence.json. Requirement acceptance labels remain partial. See docs/CROSS_STORE_BACKUP_QUEUE_RECOVERY.md. Next after publication/CI: RECOVERY-01D controlled object-restore failure and clean retry/start gating.

## RECOVERY-01B native populated Prisma upgrade — 2026-10-19 IST

Actual Prisma deployments at 4→7→23→24 migrations preserve populated legacy rows, immutable credits and original SQL checksums. Two actual interrupted fixture migrations verify failed-history/P3009 retry gating, explicit resolve and unchanged-file retry. Fresh local273unit and native fixture checks passed; own THREE exact-source CI jobs are required. Prior ba2d4f1/run39179489223 passed all old core/Compose restore checks. This is bounded synthetic acceptance; PITR/in-flight consistency/live/full master remain open. See `docs/NATIVE_PRISMA_UPGRADE_RECOVERY.md`. Next after publication/CI: RECOVERY-01C backup failure/quiescence and queue/cross-store consistency audit.

## RECOVERY-01A interrupted native restore — 2026-10-19 IST

Native PostgreSQL17.11 negative control retained two tables after interrupted non-atomic restore; the atomic case rolled back to zero and clean retry restored all synthetic rows. Full Compose now uses the same COPY-barrier interruption probes and final `pg_restore --single-transaction`, retaining all prior cross-store/application checks. Five fixture guards/config passed; 25 protected hashes unchanged. Require own exact-source BOTH CI jobs for current populated acceptance. Prior NATIVE-01A final060a7d1/run39177109393 passed270/38/28/5 and full Compose/five-object restore. Wider native upgrade/migration interruption, PITR/live/full-master acceptance remain open. See `docs/POSTGRES_RESTORE_INTERRUPTION.md`.

## NATIVE-01A initial complete fixture acceptance — 2026-10-19 IST

Initial source `7c624d5` passed complete Compose/native cross-store job `117820808071` (run `39176723245`): source volumes removed; native DB/five private objects restored and app records/media/access/cleanup verified. Follow-up removes inherited shell fixture overrides and corrects MinIO release metadata; four guard tests and actual conflicting-parent configuration passed. Read newer exact-source BOTH jobs before final acceptance. Core job was still running at capture. Wider interrupted restore/upgrade, PITR and full live/master acceptance remain open. See `docs/qa/native01a-initial-compose-ci-evidence.json`.

## NATIVE-01A Compose/native restore — 2026-10-19 IST

Added an isolated full-stack verifier, pinned-source MinIO build, optional trusted build-CA secret and a separate verification-only CI job. Local application images, four ownership/env/port/redaction tests and actual Compose configuration passed. Full local MinIO is network-blocked; exact published CI must prove all services, real media/SMTP and separate native PostgreSQL/private-object restore after deleting source fixture volumes. Require full-mode sanitized report and every core/Compose CI step. Quiesced fixtures do not close interrupted upgrades/restores, PITR, live/deployed acceptance or the full master. See `docs/COMPOSE_NATIVE_VERIFICATION.md` and `docs/qa/native01a-evidence.json`.

## RESEARCH-01I industry/trend context — 2026-10-19 IST

Industry insights retain source-scoped patterns, business relevance, proposed opportunities, counter-signals and assumptions under existing temporal/review/freshness gates. All six categories support structured manual interpretation. Fresh local checks: 266 unit, 38 native HTTP, 28 browser, 5 recovery, 24 migrations, 44 readability samples, populated mixed-insight/industry-empty-and-recorded-counter-signals/calendar/legacy/selection/coverage/reference restore, builds and zero dependency audits. All 25 protected hashes unchanged. Own publication/CI is read from latest Git/Actions. Broader research remains Partial; live/semantic/momentum/forecast/full acceptance remains open. See `docs/INDUSTRY_TREND_INSIGHTS.md` and `docs/qa/research01i-evidence.json`. Next after exact-source CI: NATIVE-01 disposable Compose/MinIO and native populated cross-store restore readiness audit.

## RESEARCH-01H seasonal/calendar context — 2026-10-19 IST

Optional manual seasonal insights retain event classification, cultural/business relevance, proposed opportunity, assumptions and explicit unknown or declared date/zone context. Ended inclusive local windows cannot be renewed by source review; history remains frozen. Fresh local checks: 260 unit, 37 native HTTP, 26 browser, 5 recovery, 24 migrations, 44 readability samples, populated seasonal/mixed-insight/legacy/selection/coverage/reference restore, builds and zero dependency audits. All 25 protected hashes unchanged. Own publication/CI is read from latest Git/Actions. RESEARCH-01 remains Partial; live/factual/semantic/holiday/recurrence/demand/full acceptance remains open. See `docs/SEASONAL_CALENDAR_INSIGHTS.md` and `docs/qa/research01h-evidence.json`. Next after exact-source CI: RESEARCH-01I bounded industry/trend opportunity audit.

## RESEARCH-01G audience/community insights — 2026-10-19 IST

Optional source-scoped audience/community interpretations now retain explicit missing lists and assumptions in actual provider and research/audience/community traces. Fresh local checks passed: 254 unit, 36 native HTTP, 24 production browser, 5 recovery, 24 migrations, 44 readability samples, populated mixed-insight/empty-list archive restore, builds and zero dependency audits. All 25 existing protected hashes are unchanged. Own publication/CI is read from latest Git/Actions; no future success is claimed. RESEARCH-01 remains Partial: live collection, population/frequency/sentiment and factual/semantic quality remain open. See `docs/AUDIENCE_COMMUNITY_INSIGHTS.md` and `docs/qa/research01g-evidence.json`. Next after exact-source CI: RESEARCH-01H bounded seasonal/calendar context.

## RESEARCH-01F structured competitor/search insights — 2026-10-18 UTC

Optional reviewed analyst interpretations now freeze with source fingerprints in actual provider/trace and saved source history. Tenant export and populated upgrade/archive restore retain them; old/null observations remain compatible. Fresh local checks passed: 249 unit, 35 native HTTP, 22 production browser, 5 recovery, 24 migrations, 44 readability samples, builds and zero-vulnerability audits. Source publication/own CI is read from latest Git/Actions; no future success is claimed. RESEARCH-01 remains Partial: live collection, measured demand/engagement, factual/relevance/semantic no-copy and full master acceptance remain open. See `docs/STRUCTURED_RESEARCH_INSIGHTS.md` and `docs/qa/research01f-evidence.json`. Next after exact-source CI: RESEARCH-01G structured audience/community insights.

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

## Current next action — POLICY-01G completed locally

POLICY-01G workspace YouTube policy-management UI is locally verified under Connections. Owners/admins can edit deployment-bounded metadata/visibility/disclosure settings, acknowledge changes and save the loaded revision. Conflicts preserve edits and require explicit reload; transient errors and invalid stored rules are recoverable. Navigation/workspace changes protect unsaved edits; role removal fails closed and restricted roles never load the editor. Web production build, all 12 production browser cases and a final 3-case focused/visual rerun passed against disposable services with 22 PGlite migrations. Backend/schema/dependency code is unchanged from F; no new native CI, live-provider, recovery or full master acceptance is claimed. Accumulated G/F/E/context changes remain local/unpublished.

Start RESEARCH-01 with a bounded source-backed research/evidence foundation: read MASTER_SPEC sections 18-23 and 47, define tenant-scoped research records with citations, collection/review timestamps, provenance and stale/missing-data states, then implement and verify the first ingestion/review workflow. Do not invent source metrics or claim live research from fixtures. POLICY-01 remains partial for wider semantic/multi-platform checks.

Policy-management UI is no longer pending; wider POLICY-01 remains partial. See [POLICY_01G_MANAGEMENT_UI.md](POLICY_01G_MANAGEMENT_UI.md).

## Current next action — POLICY-01F completed locally

POLICY-01F is locally verified: OWNER/ADMIN workspace YouTube policy API with monotonic revisions, deployment-bound validation and audited updates; upload preview/save and manual/scheduled dispatch bind the current workspace policy. Workspace data export and populated archive restore include the policy. Current checks: 12 focused units, 18 isolated HTTP, 1 focused production browser, 22 PGlite migrations, and 2 additional policy HTTP cases against dedicated PostgreSQL 17.11/Redis 7.4.11 fixtures with 22 native migrations. API/web production builds and populated PGlite upgrade/archive restore passed. POLICY-01 remains partial. No public push, native CI, live provider, full Compose/MinIO, native cross-store restore or full master acceptance is claimed.

Continue POLICY-01 with an owner/admin workspace-policy management form using the POLICY-01F API: show deployment bounds and current revision, require explicit review before save, handle 409 conflicts and test restricted roles/tenant access in the production browser. Broader semantic/multi-platform and live/master gaps remain tracked in the policy audit.

NATIVE-01 now has bounded dedicated native-policy execution evidence; full Compose/MinIO and native cross-store acceptance remain open. See [POLICY_01F_WORKSPACE_RULES.md](POLICY_01F_WORKSPACE_RULES.md).

## Current next action — POLICY-01E completed locally

POLICY-01E is locally verified: validated declarative YouTube metadata/visibility/disclosure rules now bind saved reviews and maintenance receipts to the rule fingerprint. Reservation rejects stale or missing reviews before inserting an attempt; the preview and browser use the same rules. Full unit/export 213/213, isolated HTTP 16/16 and focused production browser 1/1 passed; 21 fresh PGlite migrations and API/web production builds passed. No native CI, live provider, full Compose/MinIO or native cross-store recovery is claimed for this source. POLICY-01 remains partial; this increment and the retained context-recovery changes are local/unpublished.

Continue POLICY-01 from POLICY-01E: define and implement the next bounded tenant-scoped configurable-policy increment, with owner/admin authorization, optimistic revision checks and dispatch-time snapshot validation. Use the section 33/40 gap audit; do not replay earlier publication steps.

Coverage and all outstanding section 33/40 categories: [POLICY_01E_AUDIT.md](POLICY_01E_AUDIT.md).

## Current next action — 2026-10-17 context recovery

POLICY-01D application source and its closure are already public at `d165187` and `0eeaff6` respectively. Do not repeat older publication gates. POLICY-01 remains `ready_for_local_work` / partial; requirement acceptance states below are unchanged.

Continue POLICY-01 from the current implementation: audit MASTER_SPEC sections 33 and 40 against configurable platform/format/disclosure rules, select the next uncovered bounded rule, then implement and verify tenant/revision and pre-dispatch checks. Do not repeat EDITOR-01I or already-published POLICY-01C/D uploads.

See [RESUME_CONTEXT.md](RESUME_CONTEXT.md). Earlier dated "next action" and pending-release text below is historical.

<!-- POLICY01C_NATIVE_CLOSURE_START -->
## POLICY-01C dispatch-time evidence freshness publication and native CI — 2026-10-16 UTC

The approved 20-path source/config/docs/evidence payload is public on `main` at `da352cb78355ca98a985288d82ca84995018b382` (parent `d223c5b27b2a3996150e5b430bda6ab82e600a8b`, tree `71563c7c27216d0ffc3ef32233998821881b157f`). Remote verification showed exactly the approved 20 paths, zero deletions or extras, and a tree byte-for-byte identical to the frozen locally verified source.

Its own Actions run `38957638173` (#77), job `117164412489`, attempt 1 succeeded: 210/210 unit/export, 16/16 HTTP, 9/9 production browser and 5/5 recovery cases passed with zero failed/skipped/cancelled/todo; API/web builds, bounded readability, 21 fresh native PostgreSQL migrations, native Redis, populated PGlite upgrade/archive restore and both zero-vulnerability audits passed. Artifact `12071464008` is 6,189,816 bytes with digest `sha256:89d93b9e52d95c3a2210c143c9d32266ae7c4c782a36b74416a597268809ad36`; downloaded bytes matched metadata, all 124 ZIP entries passed CRC, all 210 unit receipts are unique, and all 44 bounded OCR samples plus the blank negative control passed.

POLICY-01C rechecks the live tenant/revision-bound claim review through schedule due-time eligibility, due-worker claim, attempt reservation and the durable `SUBMITTING` boundary immediately before provider work. Changed or expired evidence fails with `CLAIM_EVIDENCE_CHANGED` before provider traffic; successful submission stores only the sanitized review identity, policy/fingerprint, reviewer and dispositions. Source URLs, labels and override reasons remain excluded.

This guard validates operator-declared review age and policy/revision/fingerprint continuity only. It does not fetch evidence URLs, resolve DNS, establish source reachability or quality, verify claim truth, decide legal/platform compliance, perform a live Google upload, prove deployed production behavior, verify native PostgreSQL plus private-media restore, or complete master acceptance. POLICY-01 remains Partial. This 16-path native-CI closure/docs/evidence payload is local and unpublished pending separate approval; verified implementation is unchanged. See `docs/qa/policy01c-dispatch-freshness-evidence.json`, `docs/qa/policy01c-dispatch-freshness-native-ci-evidence.json` and `docs/qa/policy01c-dispatch-freshness-native-unit-receipts.json`.
<!-- POLICY01C_NATIVE_CLOSURE_END -->

<!-- POLICY01B_NATIVE_CLOSURE_START -->
## POLICY-01B evidence source and freshness gate publication and native CI — 2026-10-16 UTC

The approved recovered 23-path payload is public on `main` at `590a9b22e853638c0b4beae0d3bb98554a8ec5cf` (parent `d1fe69b6b0ac4af3c36f3045e4df8434bd7d7938`, tree `15af5dfff1bf0b7ea5e1a1874918b25d9875f7ca`). Remote compare showed exactly 23 approved paths, no deletion or extra path, and the remote tree matches the frozen recovered source.

Its own Actions run `38911616401` (#75), job `117008589097`, attempt 1 succeeded: 210/210 unit, 15/15 HTTP, 9/9 production browser and 5/5 recovery passed with zero failed/skipped/cancelled/todo; API/web builds, bounded readability, 21 fresh native PostgreSQL migrations, native Redis, populated PGlite upgrade/archive restore and both zero-vulnerability audits passed. Artifact `12051471346` is 6,184,174 bytes with digest `sha256:9eff37bb21c3ffdd7a5a25d96989ceb64210f8d52e3fc6e3042f7049ae7f888f`; all 124 ZIP entries passed CRC, 210 unit receipts are unique, all 44 OCR image hashes matched, and the blank negative control passed.

This gate validates source-reference syntax and operator-declared review age; it does not fetch URLs, resolve DNS or prove claim truth, source quality, legal compliance or platform compliance. Later scheduled/live dispatch freshness, deployed/live-provider acceptance, native PostgreSQL plus private-media restore and full master acceptance remain open. POLICY-01 remains Partial. This closure/docs/evidence payload is local and unpublished pending separate approval; implementation is unchanged. See `docs/qa/policy01b-evidence-source-native-ci-evidence.json`.
<!-- POLICY01B_NATIVE_CLOSURE_END -->

<!-- POLICY01A_NATIVE_CLOSURE_START -->
## POLICY-01A bounded claim evidence gate publication and native CI — 2026-10-14 UTC

The approved 25 paths are public on `main` at `45ff3f37f3b79995e7ea7f63135ff1d485792d08` with exact tree `e0451bc13b8b976c27e42cd7592cdaf2514374bc`; no extra path or deletion was published. Native Actions run `38647602608`, job `116138233284`, attempt 1 succeeded: 207/207 unit, 15/15 HTTP, 9/9 browser, 5/5 recovery, API/web builds, bounded readability, 21 native PostgreSQL migrations, native Redis, populated upgrade and both zero-vulnerability audits passed with zero failed/skipped/cancelled/todo.

Artifact `11933492847` is 6,194,977 bytes with digest `sha256:4ba67e5320992c8febdd71248602e3482c257dfa3cc0feb7f485c8847b59ead6`; all 124 entries passed CRC, 207 unit receipts are unique, 36/36 readability samples and blank negative control passed. A transient Redis image rate limit retried successfully, and the GitHub action Node deprecation warning was non-blocking. The bounded detector remains human-review support and does not prove truth, source quality or legal/platform compliance. No live provider action, deployed acceptance, native private-media restore or full master acceptance occurred; POLICY-01 remains Partial. This closure record is local pending separate publication approval. See `docs/qa/policy01-claim-native-ci-evidence.json`.
<!-- POLICY01A_NATIVE_CLOSURE_END -->


<!-- SOCIAL01_CAPTURE_NATIVE_CLOSURE_START -->
## SOCIAL-01 reconstructed capture runner publication and native CI — 2026-10-14 UTC

The freshly reconstructed runner is public at `73416a696c1d577c9d51bbb5c15d58c01169b539` (parent `fa00ecdc6a82a0d1d214e093c885693a36d1b2f7`, tree `07577386ce2f9f88c10045d54aebed240dcb7321`). Remote compare contains exactly the approved 11 paths and the complete public tree matches the locally verified source; the 361-file public manifest check passed. The missing original scratch-only commit `5825465` was not claimed as recovered, and its runner results were not reused. Fresh reconstruction passed clean install/Fontkit, Prisma generation, API build, strict runner/test typecheck and 4/4 focused tests before publication.

Its own Actions run `38600843120` (#71), job `115979380528`, attempt 1 completed successfully on that exact public commit: 205/205 unit, 14/14 HTTP, 8/8 production browser, 5/5 recovery, 20 fresh native PostgreSQL migrations, native Redis, API/web builds, bounded English readability, populated PGlite upgrade/restore and both dependency audits with zero vulnerabilities. The artifact's 205 unique unit receipts, 28 summaries and final successful cumulative summary were inspected; failed, cancelled, skipped and todo are all zero. Artifact `11914890980`, digest `sha256:b5e067202f395b00c1c0d50f03a410d877f76ce5a1a728136b839f742f10d77b`, matched downloaded bytes; all 124 ZIP entries passed CRC and all 44 bounded OCR sample hashes matched, including the passing blank negative control. This is bounded synthetic English regression evidence, not physical-device/arbitrary-content acceptance. Populated archive restore used PGlite; native PostgreSQL plus private-media backup/restore remains an acceptance gate.

The source is now recoverable from GitHub and the user does not need a downloaded ZIP to resume. This 15-file native-CI closure/docs/evidence payload is local and unpublished pending separate approval; verified implementation is unchanged. See `docs/qa/social01-deployed-readiness-capture-native-ci-evidence.json` and `docs/qa/social01-deployed-readiness-capture-native-unit-receipts.json`. No actual deployment readiness receipt, live Google grant/upload or full master acceptance occurred. SOCIAL-01 remains Partial. Next: publish this reviewed closure, capture the receipt from a real configured deployment with an authorized owner/admin session, then separately authorized live Google acceptance and full master acceptance. Earlier dated sections below are historical.
<!-- SOCIAL01_CAPTURE_NATIVE_CLOSURE_END -->

## SOCIAL-01 manual posting guidance publication and native CI — 2026-10-12 UTC

The approved 21-file manual immediate-send posting-guidance payload is public on `main` at `fc1a646f708db5590bba9b1ac5e516bcc3ce5a44` (parent `6d62e6045368c305e761779d42571c01a2c63c7d`, tree `8c8a25d51c6ae72a6b2e7d51044c75e3ee58cfe2`). Remote compare showed exactly the approved 21 paths, and the GitHub tree matched the locally verified source tree. Its own Actions run `38317432181`, job `115037307043`, attempt 1 succeeded: 199/199 unit receipts with 25 summaries and zero failed/cancelled/skipped/todo, 14/14 HTTP, 8/8 production browser, 5/5 recovery, 20 fresh native PostgreSQL migrations, API/web build, populated upgrade and production/full dependency audits with zero vulnerabilities. Browser artifact `11777514792` digest `sha256:b95d6dda317f4deb8c43673284204d50396a81d9131dcee08665e26bc402a264` was published by the workflow. No live Google grant/upload or deployed operator policy receipt occurred. Broader semantic similarity, configurable policy engine, live Google acceptance and full master acceptance remain open; SOCIAL-01 stays Partial. This later closure record is local and unpublished. See `docs/qa/social01-manual-posting-guidance-native-ci-evidence.json`. Earlier dated sections below are historical.

## SOCIAL-01 immediate-send posting guidance (local, unpublished) — 2026-10-12 UTC

The manual YouTube send flow now previews the same tenant/channel-scoped advisory cadence and normalized-title warnings as scheduled sends. A signed-in owner/admin must acknowledge the exact server snapshot before the existing typed send confirmation. The preview includes a server timestamp and expires after two minutes; reservation rechecks the reviewed metadata, same-channel events and fingerprint under the organization lock before a provider request. An active schedule for that preparation also blocks manual reservation under the lock. The browser clears acknowledgement after a send attempt or renewed review. The recommendations are workspace guidance, not YouTube limits or a platform compliance promise. Live and scheduled sending remain default off; the isolated verifier forces both off.

On the final source: clean locked install/Fontkit patch, Prisma generate, API/web production builds, 199/199 unique unit receipts with 25 summaries and zero failed/skipped/cancelled/todo, 14/14 isolated HTTP, 8/8 production browser, 5/5 recovery with 20 fresh PGlite migrations, and production/full dependency audits with zero vulnerabilities. Focused HTTP proves invalid, expired, changed and schedule-conflicting guidance stops before provider traffic; the UI browser fixture never enables live posting. The earlier focused tenant-route failure and test typo were fixed and rerun; an initial full-app log redirect lacked final lines, so a second full run captured the exact pass counts. Public `main` remains `6d62e6045368c305e761779d42571c01a2c63c7d`; this increment has no own native CI or live Google upload. Broader semantic/configurable policy checks and full master acceptance remain open; SOCIAL-01 is Partial. See `docs/qa/social01-manual-posting-guidance-evidence.json`. Earlier dated sections below are historical.

## SOCIAL-01 posting guidance publication and native CI — 2026-10-12 UTC

The user approved the exact scheduled guidance source scope and the later native-CI closure docs. Public `main` is `6d62e6045368c305e761779d42571c01a2c63c7d` (tree `8003a0774b4406cfea7db838dda7a0f21807766d`); it includes the reviewed 26-path scheduled guidance publication plus the closure docs/evidence. Its own Actions run `38254675262` succeeded on attempt 2, job `114830114374`: 199/199 unique unit receipts with 25 summaries and zero failed/skipped/cancelled/todo, 14/14 HTTP, 8/8 production browser, 5/5 recovery, 20 fresh native PostgreSQL migrations, API/web build, populated upgrade and two zero-vulnerability dependency audits. The first attempt stopped before checkout because the runner hit a public ECR Postgres-image data limit; a retry initialized services and passed. Artifact `11749738694` SHA-256 `011a23f8cd7d4dc9994b5b5f732430294aa4c2c2514a165798c360459c75bd22` matched GitHub metadata; all 124 ZIP entries passed CRC, and all 44 bounded English/busy-background OCR sample hashes matched with the blank negative control passing. Manual immediate-send guidance is now locally verified but unpublished. Broader semantic/configurable policy checks, live Google acceptance and full master acceptance remain open; SOCIAL-01 stays Partial. See `docs/qa/social01-posting-guidance-native-ci-evidence.json`. Earlier dated sections below are historical.

## SOCIAL-01 scheduled posting guidance (local, unpublished) — 2026-10-12 UTC

The scheduled YouTube upload flow now previews tenant/channel-scoped advisory warnings for close spacing, a configurable 24-hour centered volume recommendation (default two), and conservative normalized title repetition. These are workspace guidance, never platform ban limits. Owner/admin must review and acknowledge the current fingerprint before scheduling; the API re-evaluates under the organization lock, and the due worker moves changed or pre-guidance schedules to NEEDS_REVIEW before any provider call. The UI clears acknowledgment when the time changes. Manual immediate uploads, richer semantic similarity, a full configurable policy engine, live Google acceptance and broader product acceptance remain open; sending flags remain default off.

Final local checks on this source: Prisma generate/validate, API/web production builds, 199/199 unit (zero failed/skipped/cancelled/todo), 14/14 isolated HTTP, 8/8 production browser, 5/5 recovery and 20 fresh PGlite migrations; production and full dependency audits each had zero vulnerabilities. A broad browser attempt initially hit the shared test IP rate counter after HTTP cases (7 browser pass, final case timeout); the isolated verifier now resets only that fixture counter between phases, with production rate limiting still active. The complete rerun passed 8/8, and the additional legacy schedule assertion passed in a final focused HTTP rerun. No new-source native PostgreSQL CI or live provider send has occurred. See `docs/qa/social01-posting-guidance-evidence.json`. Earlier dated sections below are historical.

## SOCIAL-01 scheduler public native CI closure — 2026-10-12 UTC

The approved cumulative 25-path scheduler delta is public on `main` at `9c528961da0a4d6c5952a294cc3333a6e77d3048` (parent `641fa1378701f1ea0e9fd3d47768912a547ba82c`, tree `af402cf092c839356ac8f777907f0c0e70bc2e42`). Remote compare showed exactly the 25 approved paths, and remote tree matched the locally verified source. Its own Actions run `38245464175`, job `114798093335`, attempt 1 succeeded: 199/199 unique unit receipts with 25 summaries, zero failed/cancelled/skipped/todo, 14/14 HTTP, 8/8 production browser, 5/5 recovery, 19 fresh native PostgreSQL migrations, API/web build, populated upgrade, both dependency audits zero vulnerabilities, and bounded English readability 36/36 plus busy-background 8/8 with negative control. Browser artifact `11745713306` SHA-256 `b3291520e58b76b85799736e88dd50b6d2d557a325c477a0489a9c345d6871de` matched GitHub metadata; all 124 ZIP entries passed CRC and all 44 sample PNG SHA-256 hashes matched. No live Google grant/upload or deployed operator receipt occurred, and broad semantic/frequency checks and full master acceptance remain open. SOCIAL-01 stays Partial. This later closure record is local and unpublished; see `docs/qa/social01-scheduler-native-ci-evidence.json`. Earlier dated sections below are historical.

## SOCIAL-01 durable scheduled YouTube dispatch (local, unpublished) — 2026-10-12 UTC

A bounded scheduler now stores one tenant-scoped intent/request key and future due time in PostgreSQL. It requires the separate default-off scheduled and live flags, a current operator policy receipt, owner/admin membership, exact current render approval and review, and channel access valid past the due time. It accepts one minute to 24 hours ahead; the worker rechecks before a durable claim, uses a single provider dispatch path, and sends uncertain/crashed claims to manual review without automatic retry. Cancel is allowed before claim. UI requires the exact typed scheduling phrase and acknowledgement, and shows schedule/attempt state. The isolated verifier forces scheduled sending off. No live provider send occurred.

Local verification on this source: locked dependencies/Fontkit patch and Prisma generate/validate passed; 19 disposable PGlite migrations and focused scheduler HTTP 1/1, existing attempts HTTP 1/1, production browser policy UI 1/1, three focused policy/contract unit files 3/3, and API/web production builds passed. An initial full unit attempt in the reset runtime failed 11 font/media test files without pinned fonts/subprocess access; it was excluded. After restoring the documented Noto package and four SHA-pinned CJK fonts, final full unit passed 199/199 (zero failed/skipped/cancelled/todo). Final complete isolated verifier passed 14/14 HTTP, 8/8 production browser and 5/5 recovery against 19 fresh PGlite migrations, with scheduled live sending forced off. Native PostgreSQL CI on this source, external operator receipt, live Google upload, broader semantic/frequency checks and master acceptance remain pending. Prior native CI applies only to published commit `641fa1378701f1ea0e9fd3d47768912a547ba82c`. This source and the prior CI closure record remain unpublished; SOCIAL-01 stays Partial. See `docs/qa/social01-scheduler-evidence.json`. Earlier dated sections below are historical.

# Remaining task board — 2026-10-07.06

## SOCIAL-01 exact-video guard public native CI closure — 2026-10-12 UTC

The approved 18-path exact-video guard was published on public main at `641fa1378701f1ea0e9fd3d47768912a547ba82c` (parent `102a9e3f6700837a52e65298ce45df3fa6ebed6f`, tree `dfc0708cabd38daa31f72a3bc092641f517d85d9`). Remote tree and exact changed paths matched the rebuilt local source. Its own native Actions run `38214259597`, job `114695181678`, attempt 1 succeeded: 199/199 unique unit receipts with 25 summaries and zero failed/cancelled/skipped/todo, 14 HTTP, 8 browser, 5 recovery, 18 native PostgreSQL migrations, API/web builds, populated upgrade, 36/36 bounded English and 8/8 busy-background OCR samples with blank negative control, and both audits at zero vulnerabilities. Artifact `11731422292` SHA-256 matched GitHub metadata; all 124 ZIP entries passed CRC and all 44 OCR PNG hashes matched their report. The prior local exploratory browser failure without test fonts is excluded; native CI passed on the published source. No live Google grant/upload, deployed policy receipt, scheduler, broader semantic/frequency checks or full master acceptance occurred; SOCIAL-01 remains Partial. This later closure record is local and unpublished; earlier dated sections are historical. See `docs/qa/social01-exact-video-native-ci-evidence.json`.

## SOCIAL-01 exact video duplicate guard (reconstructed local) — 2026-10-12 UTC

Rebuilt after transient workspace reset from exact public base 102a9e3f6700837a52e65298ce45df3fa6ebed6f. The dispatcher stages the approved private video and binds its SHA-256 and byte count at reservation under the organization lock. On the same connected channel, an existing RESERVED, SUBMITTING, UNKNOWN or CONFIRMED attempt for identical bytes blocks another preparation before any provider request. The request key binds the media fingerprint and the submission transition rechecks it. Known REJECTED attempts are excluded. The default-off live flag and explicit owner/admin action remain required. Clean npm ci (273 packages, Fontkit patch), Prisma generate, API TypeScript build, and 2/2 isolated HTTP cases passed, each with 18 fresh PGlite migrations and disposable Redis 7.2.11/S3Proxy 4.1.1. The dispatch fixture proves zero extra attempts/provider calls for both confirmed and uncertain identical bytes; UNKNOWN status-only reconciliation remains available. An exploratory broad browser run had render failures with missing local test fonts and was interrupted; it does not count as passed. Full new-source native CI, live Google upload, deployed policy receipt, scheduler, broader semantic/frequency checks and master acceptance remain open. SOCIAL-01 stays Partial. See `docs/qa/social01-exact-video-guard-evidence.json`. The preceding policy native CI closure was published in 15 paths at `102a9e3f6700837a52e65298ce45df3fa6ebed6f`; older “local/unpublished” wording below describes historical snapshots.

## SOCIAL-01 policy-maintenance publication and native CI — 2026-10-11 UTC

The approved 25-file scope is public at `448be2647718ed689fd56b7f6f0829e250044f55` (parent `3ee9ed7`, exact tree `169d0448e087497d2693bcbf5705d8bf1f9a7672`). Its own native Actions run `38148069398` / job `114495510162` succeeded: 199/199 unique unit receipts with 25 summaries and zero failed/cancelled/skipped/todo, 14 HTTP, 8 browser, 5 recovery, 18 native migrations, API/web builds, populated upgrade, 36/36 bounded English plus 8/8 busy-background OCR and blank negative control, and both audits at zero vulnerabilities. Browser artifact `11706386220` SHA-256 matched metadata; ZIP CRC passed for 124 entries and all 44 OCR PNG hashes matched. No live Google upload or deployed operator policy receipt occurred. Scheduler, broader semantic/frequency checks and separately authorized live acceptance remain; SOCIAL-01 is Partial. This later closure record and sanitized receipts are local and unpublished. See `docs/qa/social01-policy-native-ci-evidence.json`. Older dated sections are historical.


## SOCIAL-01 policy maintenance and upload notice (local, unpublished) — 2026-10-11 UTC

New uploads require the default-off live flag plus an exact policy-version operator receipt with a UTC review timestamp less than seven days old. Missing, stale, future and invalid receipts block both the API route and internal dispatcher before provider traffic. Existing UNKNOWN sessions can still receive a status-only check under the enabled flag and owner/admin role when maintenance is stale; the UI separates this from new publishing. The upload screen now shows YouTube's required certification notice with desktop/mobile Terms links, and the rights checkbox is required to save review. This is an operational safeguard, not a platform compliance certificate. Clean locked install and Fontkit patch, Prisma generate, API/web production builds, 2/2 focused unit test files, 1/1 isolated HTTP scenario with 18 disposable migrations and 1/1 production browser scenario passed. An unrelated broad recovery attempt failed because this recovered checkout lacks test fonts; those results are excluded. No live Google upload or new public push occurred. SOCIAL-01 remains Partial. See `docs/qa/social01-policy-maintenance-evidence.json`. Earlier dated sections are historical.


## SOCIAL-01 guarded dispatch publication and native CI — 2026-10-11 UTC

The approved 26-file scope is public at `3ee9ed7069ce813fccb2bd30e7e8d2374ff9855d` (parent `d6e6ecf`, tree `c02f5775ae14b6083afff819cf7c93ae784f2087`). Its own native Actions run `38128508694` / job `114437792062` succeeded: 198/198 unique unit receipts with 24 summaries and zero failed/cancelled/skipped/todo, 14 HTTP, 8 browser, 5 recovery, 18 native migrations, builds, populated upgrade, 36/36 bounded English plus 8/8 busy-background OCR with blank negative control, and both dependency audits at zero vulnerabilities. Browser artifact `11698087790` SHA-256 matched GitHub metadata; ZIP CRC passed for 124 entries and all 44 OCR PNG hashes matched. No live Google grant/upload or real account processing check occurred. The deployment posting flag defaults off; scheduler, current policy maintenance and separately authorized live acceptance remain. SOCIAL-01 is Partial. This closure record and sanitized receipts are local and unpublished. See `docs/qa/social01-guarded-native-ci-evidence.json`. Older dated sections are historical.


## SOCIAL-01 guarded YouTube dispatch (local, unpublished) — 2026-10-11 UTC

Publication gate: the first GitHub blob upload for this new 26-file scope was rejected by automatic approval review before any public object/ref update. It stated that “continue” did not explicitly authorize this payload and public destination. Public `main` remains `d6e6ecf`; no alternative upload route was used. Explicit disclosure approval for this exact scope is required before retry.

Reconstructed the lost transient WIP from exact public `d6e6ecf48183f7379e07b0d64cc3bb7f0bd62cc9`. A signed-in owner/admin may explicitly submit one reviewed, exact approved video only when `YOUTUBE_LIVE_DISPATCH_ENABLED=true`; the default is false and the disposable verifier forces false. The dispatcher stages private media, records SHA-256/size, commits SUBMITTING, saves an encrypted attempt-bound resumable session before one media PUT, and retains ambiguous outcomes as UNKNOWN. An UNKNOWN saved session has a status-only empty-PUT check. The UI keeps historical UNKNOWN status visible even after preparation invalidation; no scheduler or automatic retry is wired.

On this reconstructed source: clean locked install/Fontkit patch, Prisma generate, API/web production builds, 4/4 protocol units, 3/3 isolated social-dispatch, existing attempt-ledger and preparation HTTP scenarios, each with 18 fresh disposable migrations, and 1/1 focused production browser flow with 18 migrations passed. The HTTP fixture tested roles/tenant, disabled route, single send, encrypted session, duplicate rejection, ambiguous outcome, 308 progress and receipt-only reconciliation. The browser fixture covered default-off review and historical UNKNOWN visibility. A sandbox-denied local S3 bind stopped one intermediate rerun before tests; final isolated rerun passed. No live Google account/post, full suite, native CI or public push occurred for this local delta. Public main remains `d6e6ecf`; SOCIAL-01 remains Partial. See `docs/qa/social01-guarded-dispatch-evidence.json`. Older dated sections are historical.


## SOCIAL-01 YouTube connections and upload-review UI (local) — 2026-10-10 UTC

A signed-in owner/admin can open the official YouTube OAuth start from Connections, inspect safe channel/refresh status, and explicitly revoke a grant. An approved YouTube Video now exposes an upload-review panel for its exact approved render/revision. The panel previews server-derived title/description, requires explicit channel, privacy, child-audience and realistic synthetic-media choices plus four acknowledgments, and saves an immutable 24-hour review. It reads a saved review after reload through a new tenant/approver-gated GET endpoint that omits the internal fingerprint. The panel cannot schedule, dispatch or post.

Local final checks: clean locked install with Fontkit patch, Prisma generate, API/web production builds, 17 disposable PGlite migrations, 1/1 social-attempt HTTP, 1/1 new production-browser review flow and 2/2 existing workspace browser checks. The browser fixture recorded zero publication attempts and made no Google call. The screenshot was visually inspected; the review panel was moved before the render studio and linked from the approval notice. Two intermediate browser failures were ambiguous test selectors; corrected selectors passed on final source. Full unit/recovery suites and own native CI were not run on this local UI delta. No public write or real Google operation occurred. See `docs/qa/social01-review-ui-evidence.json`.

Prior approved 28-file refresh/policy source is public at `100fba333da214ffac5683b26506860c9f2ff648` (tree `eb2efe2a4cbcc07c5b6637fe1edc1433bc23af20`), exact 318-blob tree. Its own native Actions run `38047795536` succeeded with 194 unit, 13 HTTP, 7 browser, 5 recovery and 17 migrations; both audits had zero vulnerabilities. Browser artifact SHA/CRC and 194 unique receipts/44 OCR PNG hashes were rechecked after workspace reset. This public CI does not verify the new UI. SOCIAL-01 remains Partial: policy maintenance, authenticated dispatch/read-only reconciliation, scheduler and separately authorized live post remain. See `docs/qa/social01-policy-review-native-ci-evidence.json`. Dated older sections below are historical.

## SOCIAL-01 bounded YouTube policy review (local) — 2026-10-10 UTC

A tenant- and role-gated read-only preview derives YouTube title/description from the exact approved Video preparation. A reviewer then binds an explicit private/unlisted/public choice, child-audience and realistic synthetic-media declarations, and metadata/rights/platform acknowledgments to one connection and revision. The immutable review records a versioned metadata fingerprint, actor, audit entry and 24-hour expiry. The internal SUBMITTING transition rejects missing, stale, altered or mismatched reviews and durably snapshots reviewed metadata. No sender or scheduler invokes the transition. Google's videos.insert and video-resource references (https://developers.google.com/youtube/v3/docs/videos/insert and https://developers.google.com/youtube/v3/docs/videos) were checked for supported fields and bounds; this local rule version is `youtube-videos-insert-2026-10-08`.

Final local checks: Prisma generate/validate, API TypeScript build, 17 fresh disposable PGlite migrations, 1/1 policy unit, 1/1 social attempt/policy HTTP and 1/1 existing preparation HTTP. The initial JSONB key-order hash mismatch and an intermediate misplaced import were corrected and final focused checks passed. Full unit/browser/recovery suites and native CI were not rerun for this delta. No Google grant, post or public push occurred; public `main` remains `18a4c2d`, with prior native CI applying only to that public source. SOCIAL-01 and broader POLICY-01 remain Partial: policy-review UI, current policy maintenance, semantic/frequency checks, authenticated dispatch/read-only reconciliation, scheduler and authorized live test post remain. See `docs/qa/social01-policy-review-evidence.json`; earlier dated sections are historical.

## SOCIAL-01 durable refresh boundary (local) — 2026-10-10 UTC

A refresh now commits a `refreshPendingAt` marker after rechecking the current owner/admin session and before calling Google. Pending state blocks another refresh and internal attempt reservation/submission even if the old access token has not expired. A successful response stores the encrypted token and clears the marker atomically after a second authorization check; an ambiguous provider response, local failure or process death leaves it for a fresh same-channel OAuth reconnect. No automatic retry of an uncertain old grant. A 16th migration and safe connection metadata expose this recovery state.

Clean locked install/Fontkit patch, Prisma generate/validate, final API build, 16 fresh disposable PGlite migrations, 4/4 isolated OAuth HTTP cases and 1/1 attempt-ledger HTTP case passed. The OAuth cases include a remote-success/local-failure fixture that leaves the marker, blocks retry and recovers through fresh authorization. Full unit/browser/recovery suites and native CI were not rerun for this local delta; an interrupted browser run is excluded. No live Google grant, revoke or post occurred. This source is local and unpublished; public `main` remains `18a4c2d`. SOCIAL-01 remains Partial. Next: current platform policy, authenticated dispatch and verified read-only reconciliation, scheduler, account UI and separately authorized test post. See `docs/qa/social01-refresh-boundary-evidence.json`. Earlier dated sections are historical.

## SOCIAL-01 token lifecycle public native CI closure — 2026-10-10 UTC

The approved cumulative 20 source/config/docs/evidence files were published to public `main` at `18a4c2de86e504ded867b0011a5f755dce2e8217` (parent `f191899`, tree `4892d4ec3a8b67e0161e1a34442ed042c3dc6485`). Remote comparison matched exactly 20 changed paths and the frozen local Git tree. Own Actions run `38044868624`, job `114192249500`, attempt 1 succeeded: 193/193 unit cases with 193 unique receipts and 22 summaries; 12/12 HTTP including refresh/provider-revocation and real media flow; 7/7 production browser; 5/5 recovery; 15 native migrations, API/web build, populated PGlite upgrade/archive restore, 36/36 small-screen English and 8/8 busy-background OCR with blank negative control, and both zero-vulnerability audits. The browser artifact SHA-256 matched GitHub metadata, ZIP CRC passed for 123 entries and all 44 OCR PNG hashes matched. Local broad HTTP attempts that ended without final receipts remain excluded; this own native run supplies the complete public-source application result. No live Google grant/revoke/post occurred; ambiguous refresh rotation after a remote success and local crash, current platform policy, authenticated dispatch/reconciliation, scheduler, real authorized post and broader master/device acceptance remain open. SOCIAL-01 is Partial. This CI closure record is local and unpublished. See `docs/qa/social01-token-lifecycle-native-ci-evidence.json`. Earlier dated sections below are historical.

## SOCIAL-01 token lifecycle reconstruction and verification — 2026-10-10 UTC

Public `main` was verified at `f191899` with its own native Actions run `37996256399`: 193 unit, 11 HTTP, 7 browser, 5 recovery, 15 native migrations, builds, 36+8 bounded OCR and zero-vulnerability audits. Its browser artifact checksum and 123 ZIP CRC entries match. The previous scratch checkout disappeared; the token lifecycle changes were rebuilt from this exact public base, and earlier vanished local test results are not attributed to the rebuilt bytes. The rebuilt owner/admin refresh persists encrypted rotated tokens with a safe response. Provider revoke first durably blocks local use, retains a grant after an unconfirmed remote response, and clears it only after confirmation; pending revocations block reconnect. Clean install/Fontkit patch, Prisma generate/validate, API build, two focused unit files and 3/3 isolated OAuth HTTP cases with 15 migrations passed. Full local unit suite: 193/193 passed. Full isolated HTTP suite: pending or failed; see local log. Both dependency audits report zero vulnerabilities. No live Google operation or post occurred. A remote refresh rotation followed by process crash/database failure remains an ambiguous recovery gap; no dispatch or scheduler is enabled. The new source has no own native CI until published. SOCIAL-01 remains Partial. See `docs/qa/social01-token-lifecycle-evidence.json` and `docs/qa/social01-callback-native-ci-evidence.json`. Earlier dated sections below are history.

Publication gate: Automatic publication review rejected the large docs/HANDOFF.md upload as a private handoff document without explicit approval for this SOCIAL-01 20-file payload; its diff adds four lines to the already public file. A redundant identical docs/PROJECT_STATUS.md upload was also rejected. No tree, commit or main ref update was created; public main remains f191899. Explicit disclosure approval is required before retry.

## SOCIAL-01 OAuth callback publication and native CI container pull follow-up — 2026-10-09 UTC

The user's approval for the cumulative 22 files was used to publish public `main` at `44ff798494f1d3fcf8bcb9a7c61199817e8d58d0` (parent `02f8fb1d8fc7052b249f305cfe9b7b4790a1e079`, tree `649d5c3a9622b1eae6e09a587f9a13b3cb11f217`). All 306 public blob paths, modes and Git SHAs match the reviewed local tree. Own Actions run `37994847651` failed twice before checkout: job `114038140143` timed out pulling Docker Hub `postgres:17-alpine`; rerun job `114038774711` hit the same auth timeout and unauthenticated pull limit. Build, unit, audits, upgrade and application cases were skipped in both attempts. The successful local 193 unit / 11 HTTP / 7 browser / 5 recovery / 15 PGlite migration evidence applies to the published source tree but is not native PostgreSQL CI evidence.

A local, unpublished workflow-only fix changes the PostgreSQL and Redis service image addresses to Docker Official Images on ECR Public with identical tags and health checks. Both image tags returned manifests in an initial anonymous check; a repeated Redis metadata probe later received HTTP 429, so this remains a candidate pending its own GitHub CI run. No application source, schema, dependency, test or verification step is changed by the fix. See `docs/qa/social01-ci-portability-evidence.json`. No real Google grant or post occurred; SOCIAL-01 remains Partial. Earlier sections are dated history.

## SOCIAL-01 YouTube OAuth callback local verification — 2026-10-09 UTC

The published `02f8fb1` provider contract is now wired locally to owner/admin OAuth start and session-bound, one-time callback routes. The callback exchanges a PKCE proof, checks one owned channel and stores tenant/account-bound encrypted access/refresh tokens, with a role/session recheck and safe metadata response. The isolated API fixtures cover cross-tenant/role denial, wrong session, replay/concurrency, denied grant, role demotion, provider failure, missing configuration and token/code non-disclosure. No real Google grant or post occurred; the UI and refresh/provider revocation/dispatch remain open.

Final local verification: clean locked install and Fontkit postinstall, Prisma generate/validate, API and web production builds, 193/193 unit (22 summaries; zero failed/skipped/cancelled/todo), 11/11 HTTP, 7/7 production browser, 5/5 recovery, 15 fresh PGlite migrations, populated PGlite upgrade/archive restore, and both zero-vulnerability npm audits. The first restricted-sandbox unit run failed the media subprocess test; its 10/10 isolated cases and the complete final suite passed with normal local process I/O. SHA-verified Ubuntu Noto and four pinned CJK fonts were supplied outside source. Native PostgreSQL CI on this new delta remains pending. The 15-file prior CI closure and this local increment are not published; public `main` remains `02f8fb1`. SOCIAL-01 is Partial. Details: `docs/qa/social01-oauth-callback-evidence.json`. Earlier sections are dated history.

## SOCIAL-01 YouTube OAuth contract publication and native CI — 2026-10-09 UTC

The user approved the cumulative 19 source/docs/evidence paths. Public GitHub `main` is `02f8fb1d8fc7052b249f305cfe9b7b4790a1e079` (parent `d5cd5767d9000ad4ff0b959219904f4259b6c3de`, tree `78a843edf240c6f3ee1e9385d4faa567436f4b51`); all 301 public blob paths, modes and Git SHAs matched the reviewed source. Own native Actions run `37989266829`, job `114018963643`, attempt 1 succeeded: 193/193 unit cases with 193 unique receipts and 22 summaries including final, 9/9 HTTP, 7/7 browser, 5/5 recovery, 14 fresh native migrations, API/web production builds, 36/36 bounded English OCR plus 8/8 busy-background samples and blank negative control, populated PGlite upgrade/restore and both zero-vulnerability audits. Browser artifact `11644413628` SHA-256 matched GitHub metadata; ZIP CRC passed for 123 entries and all 44 OCR sample image hashes matched the report. The published provider helper has no API start/callback route or live Google call; SOCIAL-01 remains Partial. This later CI closure record is local and unpublished. See `docs/qa/social01-oauth-contract-native-ci-evidence.json`. Dated earlier pending sections below are historical.

## SOCIAL-01 YouTube OAuth provider contract (local) — 2026-10-09 UTC

Added a fixed-endpoint provider helper for official YouTube web-server OAuth. It generates random state and S256 PKCE proof, requests offline consent for YouTube read-only identity and upload scopes, validates token exchange/refresh scopes and required offline grant, fetches exactly one owned channel, and requires a successful provider response for grant revocation. The registered callback URI is server-configured and production HTTPS only. Clean locked install and Fontkit postinstall passed; four focused contract cases and API TypeScript build passed. The helper is not called by an API route: one-time state/session binding, callback persistence, refresh rotation/revocation in the database, policy, authenticated dispatch, scheduler and any authorized live post remain open. No Google request or public publication occurred. The published `d5cd576` source retains its own 189/9/7/5 native CI evidence; that CI does not cover this local helper. See `docs/qa/social01-youtube-oauth-contract-evidence.json`. Earlier sections below are dated history.

## SOCIAL-01 attempt-ledger publication and native CI — 2026-10-09 UTC

The user approved the exact cumulative 26 source/config/docs/evidence paths. Public GitHub `main` is `d5cd5767d9000ad4ff0b959219904f4259b6c3de` (parent `78b78a9cc057d20815c67ca5af6e4c2e79a41ae0`, tree `81a96ca2550a9d3e6b163fb1b9dcec7e78d2404a`); all 296 public blob paths, modes and Git SHAs matched the verified source. Its own native Actions run `37944332517`, job `113866571278`, attempt 1 succeeded: 189/189 unit cases with 189 unique receipts and 21 summaries, 9/9 HTTP, 7/7 browser, 5/5 recovery, 14 fresh native migrations, API/web production builds, 36/36 bounded English OCR plus 8/8 busy-background crops and blank negative control, populated PGlite upgrade/restore and both zero-vulnerability audits. Browser artifact `11624520187` ZIP SHA-256 matched GitHub metadata; CRC passed for 123 entries, and all 44 OCR sample image hashes matched the report. No external provider post occurred. This later closure record is local and unpublished. SOCIAL-01 remains Partial: official OAuth/refresh/provider revocation, verified read-only reconciliation, current platform policy, authenticated dispatch, scheduler and authorized live test post remain open. See `docs/qa/social01-attempt-ledger-native-ci-evidence.json`. Dated prior pending sections below are historical.

## SOCIAL-01 local connection and attempt ledger — 2026-10-09 UTC

Added a 14th migration for tenant-scoped YouTube connection metadata/encrypted token fields and immutable publication attempts. Tokens use AES-256-GCM with per-encryption nonce and tenant/provider/account-bound associated data; only safe metadata is listed. Owner/admin local revocation blocks reserved attempts and marks in-flight attempts UNKNOWN. The internal ledger requires exact approved video/render, upload scope and known future token expiry; an attempt commits SUBMITTING before an outbound boundary, stale submissions become UNKNOWN without retry, and unresolved/confirmed duplicates for the account and content revision are blocked. No OAuth creation route, scheduler, provider sender, verified lookup, live account or post is wired. The read-only lookup evidence flag is currently an internal caller assertion; a future adapter must verify it against the provider.

Final source verification passed 189/189 unit cases (21 summaries, zero failed/skipped/cancelled/todo) and 9/9 isolated HTTP scenarios with 14 fresh migrations, real FFmpeg media exports, token unit, API/web production builds, Prisma validation and populated PGlite upgrade/archive restore. Browser/recovery suites, dependency audits and native CI were not rerun for this local delta; the prior public native CI applies only to the foundation. The first broad unit attempt lacked optional fonts; SHA-verified test fonts were restored. A sandboxed Unicode child-process failure passed with local process I/O permission. Earlier full reruns were interrupted to fix unknown expiry and are not counted. Public `main` remains `78b78a9`; this new source and the prior 14 local closure files have not been approved for public publication. SOCIAL-01 remains Partial. See `docs/qa/social01-attempt-ledger-evidence.json`. Historical sections follow.

## EDITOR-01AE + SOCIAL-01 publication and native CI — 2026-10-09 UTC

The user approved the cumulative 30 source/config/docs/evidence paths. Public GitHub `main` is `78b78a9cc057d20815c67ca5af6e4c2e79a41ae0` (parent `470da707e0feb8fa5aaf8e2a829dbd32549f20b9`, tree `70b9911ce96df9bc5cfe8183ac6ba97d5d6d8c1d`); all 288 public blob paths, modes and Git SHAs match the verified source. Own native Actions run `37912786834` job `113761672603` attempt 1 succeeded: 188/188 unit cases with 188 unique receipts and 20 summaries, 8 HTTP, 7 browser, 5 recovery, 13 migrations, API/web build, 36/36 English OCR plus 8/8 busy-background crops and blank negative control, populated PGlite upgrade/restore and both zero-vulnerability audits. Browser evidence artifact SHA-256/CRC matched and its receipts were inspected. Raw account recordings, runtime fonts and secrets were not published. This closure record is local and not in the approved 30-file scope. SOCIAL-01 remains Partial: OAuth, authorized accounts, platform policy, durable provider attempts/UNKNOWN recovery, scheduler and live test post are still open. EDITOR-01 also remains Partial for broader real-content/device/platform/language acceptance. See `docs/qa/editor01ae-social01-native-ci-evidence.json`. Older sections below are dated history.

## EDITOR-01AE busy-background title/caption contrast — 2026-10-09 UTC

A reproducible 320px OCR probe on the published Z high-detail test background read 7/8 reviewed Extra margins and Device safe English title/caption crops; the long Extra margins title failed despite human legibility. Burned text backdrops now use 85% black opacity in both FFmpeg drawtext and Indic/CJK SVG instead of 65%. The same pinned background and exact crop matrix now pass 8/8; the existing black-background readability matrix remains 36/36 with blank negative control. Text placement/timing/fonts/SRT are unchanged, and only text-bearing scene cache keys refresh. Selected renderer/placement/Hindi SVG/audio tests passed 16/16; API/web build and isolated production browser render/download/approval passed 1/1 with 12 migrations. Prototype mixed Hindi frames were visually inspected. Old Z phone videos remain the original bytes; new AE exports need their own phone/app review. This synthetic OCR gate does not establish real footage, all scripts, subjective style or physical-device readability. AE is local and unpublished; EDITOR-01 remains Partial. See `docs/qa/editor01ae-busy-readability-evidence.json`.

## EDITOR-01AB closure + AC + AD publication and own CI — 2026-10-09 UTC

The user approved the cumulative 22-file public scope. GitHub `main` now points to `470da707e0feb8fa5aaf8e2a829dbd32549f20b9` (parent `0d725bf221ae05b44d6343b5a316a04676a6dc92`, tree `dfec63b95563075557a4ae821398ebaf5ca20b65`). All 282 public blob paths, modes and Git SHAs exactly match the reviewed source. Own native Actions run `37906151524` attempt 1 succeeded: 188/188 unit cases with zero failed/cancelled/skipped/todo, 7 HTTP, 7 production-browser, 5 recovery/configuration, 12 migrations, 36/36 bounded English readability samples with blank negative control, API/web build, populated PGlite upgrade/restore and two zero-vulnerability npm audits. Browser artifact ZIP SHA-256/CRC matched metadata; 188 unique unit receipts/20 summaries and 36 OCR samples were inspected. Raw user screen recordings and runtime logs remain excluded. This follow-up closure record is local and unpublished. Subjective/real-content audio, wider device/platform/language readability, native cross-store restore, Compose/MinIO, live providers and full master acceptance remain open; EDITOR-01 stays Partial. See `docs/qa/editor01ad-native-ci-evidence.json`.

## EDITOR-01AD bounded loud-audio export QA — 2026-10-09 UTC

A full-scale synthetic narration/music mix at maximum supported music gain exceeded full scale after AAC decoding on the prior final assembly. Final assembly now disables limiter makeup gain, adds music-volume-aware output headroom and limits narration-only output. Existing scene caches stay valid; final audio is re-encoded. Real FFmpeg exported AAC peaks after the fix were 0.78931 for narration stereo, 0.52557 for loud mix stereo and 0.74327 for mono downmix; 4× stereo resampling stayed below full scale. Focused render/media/placement unit cases passed 16/16; API/web build and the isolated production browser media flow passed 1/1 with 12 migrations and real render/download/approval. The first browser attempt failed on absent optional font paths in the fresh checkout; supplying two verified local fonts made the same source pass. A restricted sandbox Unicode subprocess check also passed when run with working subprocess I/O. This synthetic peak check does not establish subjective balance, standardized true peak for all material or physical-device playback. Own native CI on AD awaits publication. Public main remains AB; cumulative AB closure + AC + AD is local and unpublished. EDITOR-01 remains Partial. See `docs/qa/editor01ad-audio-peak-evidence.json`.

## EDITOR-01AC safe initial portrait placement — 2026-10-09 UTC

New browser composer sessions now start at 9:16/720 with Device safe text placement already selected. A user can still explicitly choose Standard; the captured Reels/Shorts overlap warning appears, and choosing the Reels / Shorts preset again returns to Device safe. Previously selected Extra margins and saved render snapshots retain their explicit values. Only UI initialization and focused browser assertions changed; API/schema/renderer/legacy default serialization/dependencies are unchanged. Fresh `npm ci`, guarded Fontkit postinstall, API TypeScript and Next production builds passed. The isolated production `media.spec.ts` passed 1/1 after 12 fresh migrations and real render/download. Its first attempt stopped before tests because the clean checkout lacked API build output; the final source was rerun after build and passed. Full unit/HTTP/recovery/audits were not rerun for this UI-only delta; AB's own native CI remains prior evidence. The captured Standard failure and wider app/device/content/language acceptance remain open. AC is local and unpublished; EDITOR-01 remains Partial.

## EDITOR-01Z+AA+AB publication and own CI closure — 2026-10-09 UTC

The user explicitly approved the cumulative 28-file public scope. Published `main` at `0d725bf221ae05b44d6343b5a316a04676a6dc92` (parent `62eb9393dfc68d6b15e4f1da2dbe296c772dd5ee`, tree `6511bc0ea60af32dd2ae816b4438ebcdc4377b39`); all 279 public blob paths, modes and SHA-1s exactly match the reviewed source. Raw account screen recordings remain outside the repository. Own Actions run `37823837950` attempt 1 succeeded: 188/188 unit cases with zero failed/cancelled/skipped/todo, 7 HTTP, 7 production-browser, 5 recovery/configuration cases, 12 migrations, 36/36 bounded English readability samples, API/web build, populated PGlite upgrade/restore and both zero-vulnerability npm audits. The browser artifact ZIP digest matched GitHub metadata and CRC passed; 188 unique unit case receipts/20 summaries and the 36-sample OCR report with blank negative control were inspected. The earlier automatic approval rejection was resolved by the user's explicit approval. See `docs/qa/editor01ab-native-ci-evidence.json`. This later closure record is local and unpublished. Broader device/content/language acceptance, native cross-store restore, full Compose/MinIO, live providers and full master acceptance remain open; EDITOR-01 is Partial.

## EDITOR-01AB publication gate — 2026-10-08 UTC

The cumulative Z+AA+AB payload is exactly 28 changed paths against public Y `62eb9393dfc68d6b15e4f1da2dbe296c772dd5ee`. Public main was checked at Y. A local fast-forward commit was prepared, but Git over HTTPS has no credential. The GitHub connector's first blob creation was rejected by automatic approval review because the conversation does not contain explicit approval for this cumulative public payload. No blob, commit, ref update or public publication succeeded. The exact new 28-file public scope needs explicit user approval; local build/browser verification and device limitations recorded above remain unchanged.

## EDITOR-01AB Reels/Shorts preset selection — 2026-10-08 UTC

The composer now selects Device safe when a user actively chooses the Reels / Shorts preset from Standard placement. A previously explicit Extra margins or Device safe choice is preserved. Users can still explicitly select Standard afterward; the captured app-overlap warning remains visible. The browser test covers these transitions, production render/download, and saved render snapshot isolation. `npm run build:web` and the isolated production `media.spec.ts` (1/1, 12 fresh migrations) pass on the final source. API, renderer, schema, dependencies and previously saved render options are unchanged. Full unit/HTTP/recovery/audits were not rerun for this UI-only change. This is local and unpublished; Z+AA+AB are pending exact public-scope approval. Wider devices, actual content, app versions and language/font readability remain open; EDITOR-01 is Partial.

## EDITOR-01AA bounded real-app UI review — 2026-10-08 IST

Six user-provided WhatsApp-transcoded Android screen recordings show the exact Z portrait fixtures in YouTube Shorts and Instagram Reels viewing UI. Standard placement **fails** in both: the long lower caption overlaps account/action text, and Instagram also shows the opening title near/under account/audio UI. Extra margins and Device safe show no overlap in the sampled playback. This is one captured phone/account/UI state (386×850 transcodes); phone model, native capture size, app versions, real footage and other devices remain unverified. Only recording SHA-256, timestamps and account-free observations are in `docs/qa/editor01aa-platform-review-evidence.json`; raw account videos are not packaged. The composer now warns when Standard 9:16 is selected and recommends Device safe for new social exports, while preserving existing saved settings. API/backend/renderer/schema/dependencies are unchanged. Web production build and isolated focused browser `media.spec.ts` passed (1 case, 12 fresh migrations, real render/download); full unit/HTTP/recovery/audits were not rerun for this UI/docs increment. AA is local and unpublished; EDITOR-01 stays Partial.

Next: keep Standard overlap as a known portrait-social failure, use Device safe for new exports, and validate representative real footage/long platform descriptions on more devices. Continue ASR/audio/effects, Compose/native restore, live providers and master acceptance separately.

## EDITOR-01Z device/app review preparation — 2026-10-08 IST

Y is public and own native Actions `37811287207` succeeded at `62eb9393dfc68d6b15e4f1da2dbe296c772dd5ee`. Z's three portrait synthetic-background videos, nine decoded 320px frames and SHA-256/FFprobe manifest are locally prepared and saved under `docs/qa/editor01z-*`. Human inspection sees no sample cropping; noisy full-frame OCR on the pattern is recorded as a limitation. **Next acceptance gate:** review exact hashed videos and representative real-content variants on actual phones within target apps, with normal UI controls and long descriptions visible; save app/device/version/screenshots at each caption timestamp and fix/retest failures. No connected phone/app session is present; gate stays pending. See `docs/DEVICE_ACCEPTANCE.md`. Then continue other wider font/audio/ASR, Compose, restore and master gates independently. Z is local; no public write.

## EDITOR-01Y bounded readability QA local verification — 2026-10-08 IST

EDITOR-01X's 10-file closure is published at `e104cbea16a1e29af64f903c2511d0573397929b` (tree `c60ca91fa42b5acf29890db081f8823f5e5a8132`); its own Actions run `37772767654` passed 187 unit, 7 HTTP, 7 browser, 5 recovery, 12 migrations and both audits. EDITOR-01Y adds independent decoded-frame containment/timing checks for `device-safe-v1` beside `inset-v1`, plus a reproducible small-screen English OCR check for Standard, Extra margins and Device safe. On the clean X source, 14/14 selected unit cases pass, including 72 timed frames from 12 placement exports; 18 OCR exports yield 36/36 exact reads with a blank-frame negative control. API and web production builds pass. Four representative frames and the full 36-sample hash/readout report are in `docs/qa/editor01y-*`.

Y's 23-file source/config/docs/evidence delta is local, not published. The OCR fixture is short English text on black at rescaled frame widths; mixed Hindi frames pass containment and were visually reviewed, not Hindi OCR. Physical phones, official platform app overlays, real-world backgrounds/content and broader font/language readability remain open. No runtime renderer, schema, dependency or migration change. Earlier dated publication-pending sections below are historical. Next: publish Y only after exact approval and verify its own native CI; then continue official platform/device and wider font/readability acceptance.

## EDITOR-01X public publication and native CI closure — 2026-10-08 IST

EDITOR-01X's approved 22 source/config/docs/evidence files are published on public main at `8fdb7efce7f866a0fafa6a9541a07f77d0372447`, tree `1086591e54ce63acecb073165c4d0037cd9f4fec`, matching the locally verified source tree. Own Actions run `37769888218`, job `113286580705`, attempt 1 completed successfully. Its logs confirm 187/187 unit cases with zero failed/cancelled/skipped/todo, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, 12 migrations, API/web builds, populated PGlite upgrade/restore and both zero-vulnerability npm audits. No runtime/source/schema change is made by this later closure record; it remains local and is not yet published. Earlier X publication/CI-pending text below is historical.

Next: bounded physical-device/OCR readability and official platform UI acceptance for saved standard, inset and device-safe placement; separately track ASR/audio, custom effects, full Compose/MinIO, native cross-store restore, live providers and full master acceptance. EDITOR-01 remains Partial; passing CI is not physical-device acceptance.

## EDITOR-01X device-safe placement local verification — 2026-10-08 IST

EDITOR-01W is published and own native CI verified at public main `51ec6015e79d5176699490e9968e115ec2766d27`; all 262 public blobs matched the verified source and Actions run 37738372169 completed successfully. EDITOR-01X adds optional `textPlacement: "device-safe-v1"` for stricter social-review text boxes while preserving legacy Standard placement and existing `inset-v1` Extra margins. The placement is saved in immutable render options/history, shown in selected/saved composition guides and included in rendered-text scene cache identity; no schema, dependency, provider or migration change is introduced.

Focused local verification passed API TypeScript build, Next.js production build, both production and full npm audits with zero vulnerabilities, 13 selected unit cases (`tests/media.test.ts`, `tests/render-placement.test.ts`) under the strict unit reporter, and the selected production browser UI spec `tests/ui/media.spec.ts` with 12 fresh migrations and a real render/download path. Render-placement verification used the recovered Noto Devanagari test font and real FFmpeg frames. An earlier UI attempt failed only because this scratch runtime advertised optional fallback fonts that were not present; it is excluded from pass evidence, and the final rerun used an explicit verified fallback-font list. Full application/native X CI and public publication are pending exact approval; broader physical-device/OCR readability, official platform UI acceptance, ASR, custom effects and full master acceptance remain open.

## EDITOR-01W local verification complete — 2026-10-07 UTC

EDITOR-01W recovered from the durable WIP checkpoint and reran final verification on rebuilt dependencies. Modern fonts passed 187/187 unit cases with complete receipts; Ubuntu fonts-noto-core 20201225-2 passed the same 187/187 suite. The production build passed, isolated local application verification passed 7 HTTP, 7 production-browser and 5 recovery/configuration cases with 12 migrations, both npm audits reported zero vulnerabilities, and 30 generated control QA frames across both fontsets were reviewed with no clipping/visibility failure. Public GitHub publication and native W CI are not attempted yet and require separate explicit approval.

## EDITOR-01W recovery and verification in progress — 2026-10-07 UTC

Latest WIP: nested lookup insertion regression reproduced and corrected. Twenty-two focused cases pass on each font set; mixed CJK wrapping remains at complete joined font-unit boundaries. Fresh full/production installs, populated PGlite upgrade/archive restore and both zero-vulnerability audits pass. Historical 186-case unit run passed but source changed during execution; final 187-case suites are required. Application run passed seven HTTP checks and two browser cases, then ended without complete browser/recovery summaries; exact cause unconfirmed and no full application pass is claimed. Final verification continues. No W publication attempted.

EDITOR-01W reconstructed from the verified V durable checkpoint after the prior W scratch worktree/logs were absent in this runtime. The older dirty Q/R tree and verified V archive are preserved. Restored archive SHA-256 5960c811b93cdba456a9952db10823bf392e3dafa952353972d50bad1ffb260e; recovered 254-file manifest passed. Public main remains 96e1af064e8c6e2673c33260b157201f5ddfa3bd. No W publication is authorized or attempted.

Bounded ZWJ/ZWNJ/ZWSP/WJ policy, complete joined font units, control-aware line breaking, cmap/cache provenance and guarded CJS/ESM shaping fixes are implemented. Sinhala uses corrected USE syllable/reph/pre-base reordering; the prior 675 Sinhala and 1203 Tibetan reference strings pass on each font set. All fifteen new per-script control reference cases, wrapping/rejection and four Fontkit guards pass in each 21-case focused run. API/web production build passed. Full dual-font units/exports, application HTTP/browser/recovery, fresh installs/upgrade/audits and visual review are pending; W remains work in progress and EDITOR-01 Partial. Every script opt-in stays independently disabled by default. Initial failed probes, test syntax/mock fixes, CJK rejection ordering and the Khmer dictionary cut-before-ZWSP failure are retained as failures, not acceptance evidence.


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

## EDITOR-01S publication closure — 2026-10-07 (IST)

EDITOR-01S's approved 25-file source/config/docs/evidence payload is published and its own native CI verified. Public main 51cd7ae5cb2f3898dd3dea49d464ee156f7449a0, tree 42abf968e0c0ab64fdfe0a665afd580e3b71f3fa; all 211 public blob paths/modes/SHAs match immutable local source 54d777e19042859a0b209d42663d93cf56126dae. Actions run 37519604078 attempt 1 completed successfully at 2026-10-06T19:39:45Z. Logs confirm clean npm install with the guarded Fontkit patch, API/web production builds, 73 unit, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, 12 fresh migrations, populated PGlite upgrade/archive restore and both npm audits with zero vulnerabilities. Independent HarfBuzz checks for 19 Gujarati conjunct/matra/reph strings pass against both CJS/ESM exports and emitted outlines; six independently referenced mixed-script runs match combined positions/scales. S's 54 decoded timed frames from 18 pure/mixed-script exports across six geometries/standard-inset placement pass; HTTP verifies private Gujarati MP4/SRT downloads and same-overlay Gujarati/RTL rejection before creating a job. Active-poll recovery naturally expired a 119831ms Redis lock; its case took 128.9s with exactly one video submission and the retained provider receipt/private output/completed queue job.

Gujarati remains a separate administrator opt-in (RENDER_GUJARATI_ENABLED=false by default), with trusted complete-grapheme TTF/OTF coverage and FFmpeg librsvg required. Gujarati-free Bengali/Hindi runtime fingerprints and ordinary plain-script paths are retained. Shared API/worker preflight rejects same-overlay Arabic/Hebrew mixing before queueing, while unburned Unicode SRT and cue overrides remain supported. Dependency package records/versions/integrities, the existing Fontkit 2.0.4 guarded null-anchor patch, schema/migrations and frontend are unchanged by S. HarfBuzz/Python remains an independent test oracle, not a runtime renderer dependency. The exact CI HarfBuzz version is not logged.

Native application CI uses disposable PostgreSQL 17/Redis 7, S3Proxy, real FFmpeg and synthetic providers. Populated upgrade/archive restore is a separate PGlite check, not native PostgreSQL/private-media cross-store restore. No live/paid provider or user runtime data was used. Reference/pixel checks do not establish every Gujarati language/font case or physical-device readability. Other Indic/CJK, general bidi/language semantics, ASR, wider audio/custom effects/platform acceptance, actual Docker/complete Compose/MinIO, native cross-store restore and full master acceptance remain open.

This dated publication closure is retained locally in the portable handoff; the exact approved public payload is the tree above. Historical pending sections below describe earlier checkpoints. Next: bounded remaining other Indic/CJK/font/readability acceptance; EDITOR-01 remains partial.

## EDITOR-01S Gujarati overlay verification — 2026-10-07 (IST)

EDITOR-01S is locally verified: separate opt-in Gujarati titles/burned caption cues use trusted complete-grapheme font/script runs, including bounded Latin/Greek/Cyrillic/Devanagari/Bengali combinations. API/web production builds, 73 unit, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, 12 fresh migrations, populated PGlite upgrade/archive restore and both zero-vulnerability npm audits passed. Independent HarfBuzz 8.3.0 matches glyph order, advances, offsets and emitted outlines for 19 Gujarati conjunct/matra/reph strings in both CJS/ESM Fontkit exports; six independently referenced mixed-script runs also match combined outline positions/scales. 18 pure/mixed exports yield 54 decoded timed frames across six geometries and standard/inset placement; portrait/landscape samples were visually reviewed for visibility and clipping. Recovery naturally expired a 119914ms Redis lock; the case took 128.1s with exactly one video submission and the retained provider receipt/private output/completed queue job. The exact 25-file source/config/docs/evidence publication and its own native CI are pending.

Set RENDER_GUJARATI_ENABLED=true on API and render worker only after configuring a covering trusted single TTF/OTF and FFmpeg librsvg; default is false, independently of Hindi/Bengali. Missing complete-grapheme coverage fails before storage/cache work. Shared API/worker preflight rejects same-overlay Gujarati/Arabic/Hebrew mixing before queueing; separate overlays retain their independent directions. Controls/emoji and other unsupported scripts remain blocked for burned text. Unburned Unicode SRT and effective cue overrides are preserved; the remaining unsupported-script HTTP/SRT regression now uses Tamil. Gujarati-containing renders use fontkit-outlines-v1-gujarati-script-font-runs; Gujarati-free Bengali/Hindi and plain-script fingerprints retain their prior identities. No dependency/version/lockfile, Fontkit patch, schema/migration or frontend changes. HarfBuzz/Python is a test oracle, not a production renderer dependency. Test font bytes and raw logs are excluded from the source handoff; trusted runtime fonts remain administrator-provided.

Own S application verification used disposable serialized PGlite, native Redis 7.2.11, S3Proxy, real FFmpeg and synthetic providers; populated upgrade/archive restore separately uses PGlite. Prior R public commit acbec7b9d04ff064fafe27675d7822b3d19ca135/Actions 37516681778 remains the latest native PostgreSQL 17/Redis 7 CI evidence, scoped to R only. Reference/pixel checks do not establish every Gujarati language/font case, general bidi semantics or physical-device readability. Remaining other Indic/CJK, ASR, wider audio/custom effects/platform acceptance, actual Docker/full Compose/MinIO, native cross-store restore, live providers and full master acceptance remain open; EDITOR-01 stays Partial.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current S state.

## EDITOR-01R publication closure — 2026-10-07 (IST)

EDITOR-01R's approved 32-file source/config/docs/evidence payload is published and its own native CI verified. Public main acbec7b9d04ff064fafe27675d7822b3d19ca135, tree 7027772a44ea9b64ad0b20c14fe6012366de9ee0; all 208 public blob paths/modes/SHAs match immutable local source 5962cbfe755b26d61d28b8ab50ec6142c816b559. Actions run 37516681778 attempt 1 completed successfully at 2026-10-06T19:15:00Z. Logs confirm clean npm install with the guarded Fontkit patch, API/web production builds, 68 unit, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, 12 fresh migrations, populated PGlite upgrade/archive restore and both npm audits with zero vulnerabilities. Independent HarfBuzz checks for 12 Bengali conjunct/matra/reph strings pass against both CJS/ESM exports and emitted outlines. R's 54 decoded timed frames from 18 pure/mixed-script exports across six geometries/standard-inset placement pass; HTTP verifies private Bengali MP4/SRT downloads and same-overlay Bengali/RTL rejection before creating a job. Active-poll recovery naturally expired a 119928ms Redis lock; its case took 128.1s with exactly one video submission and the retained provider receipt/private output/completed queue job.

Bengali remains a separate administrator opt-in (RENDER_BENGALI_ENABLED=false by default), with trusted whole-grapheme TTF/OTF coverage and FFmpeg librsvg required. Bengali-free Hindi runtime fingerprints and ordinary plain-script paths are retained. The Fontkit 2.0.4 postinstall is version/hash-guarded and skips only missing GPOS mark-class attachment points. Local full and production-only clean installs were verified; native CI verifies the full clean install. Dependency package records/versions/integrities and schema/migrations are unchanged; the lockfile adds only root install-script metadata. HarfBuzz/Python remains an independent test oracle, not a runtime renderer dependency.

Native application CI uses disposable PostgreSQL 17/Redis 7, S3Proxy, real FFmpeg and synthetic providers. Populated upgrade/archive restore is a separate PGlite check, not native PostgreSQL/private-media cross-store restore. No live/paid provider or user runtime data was used. Reference/pixel checks do not establish every Bengali language/font case or physical-device readability. Other Indic/CJK, general bidi/language semantics, ASR, wider audio/custom effects/platform acceptance, actual Docker/complete Compose/MinIO, native cross-store restore and full master acceptance remain open.

This dated publication closure is retained locally in the portable handoff; the exact approved public payload is the tree above. Historical pending sections below describe earlier checkpoints. Next: bounded remaining other Indic/CJK/font/readability acceptance; EDITOR-01 remains partial.

## EDITOR-01R Bengali overlay verification — 2026-10-07 (IST)

EDITOR-01R is locally verified: separately opt-in Bengali titles/burned caption cues use trusted complete-grapheme script/font runs, with bounded Latin/Greek/Cyrillic/Devanagari combinations and shared API/worker rejection of same-overlay RTL mixing. Clean full and production-only npm installs apply the reviewed Fontkit 2.0.4 Node GPOS null-anchor patch. API/web production builds, 68 unit, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, 12 fresh migrations, populated PGlite upgrade/archive restore and both zero-vulnerability npm audits passed. Independent HarfBuzz 8.3.0 reference checks match 12 Bengali conjunct/matra/reph strings in both CJS/ESM exports and emitted outlines. 18 pure/mixed-script exports yield 54 decoded timed frames across six geometries and standard/inset placement; portrait/landscape samples were visually reviewed. Recovery naturally expired a 119945ms Redis lock; the case took 128.0s with one submission and retained private output/provider receipt. The exact 32-file source/config/docs/evidence publication and its own native CI are pending.

Set RENDER_BENGALI_ENABLED=true on API and render worker only after configuring a covering trusted single TTF/OTF and FFmpeg librsvg; default is false, independently of Hindi. Common danda punctuation alone does not require Hindi opt-in. Missing whole-grapheme coverage fails before storage/cache work; unburned Unicode SRT and cue overrides are preserved. Fontkit previously crashed on a permitted null GPOS mark anchor in কর্ম. The version/hash-guarded, idempotent postinstall skips only inapplicable type 4/5/6 attachment lookups, without invented offsets or disabled GPOS features. Both Docker install stages copy the script before npm ci; actual Docker/Compose startup is not verified. The lockfile changes only root hasInstallScript metadata; every dependency record/version/integrity is unchanged. Bengali-containing renders use fontkit-outlines-v1-bengali-script-font-runs; Bengali-free Hindi renders retain v3 and plain-script renders retain their existing identity. HarfBuzz/Python is a test oracle, not a production renderer dependency; runtime shaping still uses Fontkit and controlled outline-only SVG/FFmpeg.

Application verification here uses disposable serialized PGlite, real Redis/S3Proxy/FFmpeg and synthetic providers. Last native full CI remains the separately dated Q sharp run 37491518572 at public 3834a452011c6a942fdcd8bc0c11699305380831 (63/7/7/5); it does not verify R. No schema/migration, paid/live provider or user runtime-data change. Reference/pixel smoke checks do not establish every Bengali language/font case or physical-device legibility. Other Indic/CJK, general bidi/language semantics, ASR, wider audio/custom effects/platform acceptance, complete Compose/MinIO, native cross-store restore and full master acceptance remain open.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current R state.

## EDITOR-01Q sharp follow-up publication closure — 2026-10-06

EDITOR-01Q's approved 16-file sharp dependency-fix/evidence follow-up is published and own native CI verified. Public main 3834a452011c6a942fdcd8bc0c11699305380831, tree 9a2d9f68bb9c235dce50c106bba29272660f68f9; all 203 public blob paths/modes/SHAs match immutable local source 0c1627938a5c77bf7a210328e28c311729225822. Actions run 37491518572 attempt 1 completed successfully at 2026-10-06T16:02:41Z. Logs confirm API/web production builds, 63 unit, 7 HTTP, 7 production-browser and 5 recovery/configuration scenarios, 12 migrations, populated PGlite upgrade/archive restore and zero-vulnerability production/full npm audits. Q's 36 decoded timed mixed-script frames across 12 exports/six geometries/both placements pass on this patched source. Active-poll recovery naturally expired a 119843ms Redis lock and completed its case in 158.4s; the same provider receipt/private output/completed queue job and exactly one video submission were asserted.

Original Q commit 8c3267ac77fa6833aee1e6099cb042ff44fad345 / Actions 37488801724 passed builds and 63 unit cases, then failed production audit on sharp 0.35.4 / GHSA-wq5f-xc86-pv6w; upgrade/native application flows were skipped. That historical failure is preserved. The approved follow-up pins sharp 0.35.5 and changes only its 27 platform/prebuilt libvips package-family lock records; unrelated packages and application/schema/migration source are unchanged. Local PNG/SVG smoke checks verified sharp's bundled librsvg 2.63.2; this does not establish patching of system FFmpeg/librsvg or all deployment images.

Native application CI uses disposable PostgreSQL 17/Redis 7, S3Proxy, real FFmpeg and synthetic providers. Populated upgrade/archive restore remains a separate PGlite check, not native PostgreSQL/private-media cross-store restore. No live/paid provider or user runtime data was used. Other Indic/CJK, general bidi/language semantics, physical-device readability, ASR, wider audio/custom effects/platform acceptance, full Compose/MinIO, native cross-store restore and full master acceptance remain open.

This dated publication closure is retained locally in the portable handoff; the exact approved public payload is the tree above. Historical pending/failure sections below describe prior checkpoints. Next: bounded remaining Indic/CJK/font/readability acceptance; EDITOR-01 remains partial.

## EDITOR-01Q publication and sharp dependency follow-up — 2026-10-06

EDITOR-01Q’s approved 22-file source/docs/evidence payload is published at 8c3267ac77fa6833aee1e6099cb042ff44fad345 with matching tree 36c2de112243b98234e8845310c33cd0af200db3. Its own Actions run 37488801724 passed production builds and all 63 unit cases, including 36 mixed-script decoded frames, but failed the production audit on sharp 0.35.4 / GHSA-wq5f-xc86-pv6w. Native HTTP/browser/recovery and populated upgrade were skipped, so Q native full-suite success is not claimed. A narrow sharp 0.35.5 override/lockfile follow-up is now locally verified: clean npm ci, bundled librsvg 2.63.2 PNG/SVG decoding, both zero-vulnerability audits, API/web builds, 63 unit, 7 HTTP, 7 production-browser, 5 recovery/configuration scenarios and 12 migrations, plus populated PGlite upgrade/archive restore. The new 16-file dependency-fix/evidence follow-up awaits exact public approval and its own native CI.

The lockfile changes only sharp and its platform/prebuilt libvips package family; other locked packages, application behavior and schemas/migrations are unchanged. This patches sharp’s bundled library, not system FFmpeg/librsvg packages or every deployment image. Local application checks use disposable serialized PGlite, real Redis/S3Proxy/FFmpeg and synthetic providers. Native database/private-media restore, full Compose/MinIO, other Indic/CJK, general bidi/language semantics, physical-device readability, ASR, wider audio/custom effects/platform and master acceptance remain open. Last full native CI remains the separately dated P recovery run 37484095477.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current state.

## EDITOR-01Q mixed LTR overlays — 2026-10-06

EDITOR-01Q bounded mixed LTR overlays are locally verified. With the existing Devanagari opt-in and covering fonts, Latin/Greek/Cyrillic/Hindi titles and burned cues use separate complete-grapheme script/font runs. API and worker now share the mixed-script boundary, rejecting Hindi combined with Arabic/Hebrew in one overlay before queueing. Passed API/web production builds, 63 unit, 7 HTTP, 7 production-browser and 5 recovery/configuration scenarios, with 12 fresh migrations. Focused QA passed 36 decoded timed frames from 12 exports across six output geometries and standard/inset placement; portrait/landscape frames were visually reviewed. Q publication and own native CI are pending.

The isolated verifier uses serialized PGlite, real Redis/S3Proxy/FFmpeg and synthetic providers. Dependencies, schema/migrations, tenant/role/revision gates and ordinary non-Devanagari cache identity are unchanged. Devanagari outline runtime keys are bumped to v3. Audits and populated upgrade/archive restore were not rerun; dated P recovery Actions run 37484095477 at 981dd237c4a4d30bc7ed6b6a897c6617c09255f7 remains preceding native/full-audit evidence for P only. Bengali/other Indic/CJK, general bidirectional mixing, language semantics, physical-device legibility, ASR, broader audio/custom effects/platform acceptance, full Compose/native cross-store restore and master acceptance remain open.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current state.

## EDITOR-01P recovery-follow-up publication closure — 2026-10-06

EDITOR-01P recovery-test hardening and its approved 16-file recovery-fix/evidence payload are published and CI-verified. Public main 981dd237c4a4d30bc7ed6b6a897c6617c09255f7, tree 312e5ce9efa1f78fef47a4a06d1037beb6eebbbb; Actions run 37484095477 attempt 1 completed successfully at 2026-10-06T15:10:34Z. Logs confirm 59 unit, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, API/web builds, 12 migrations, populated PGlite upgrade/archive restore and zero-vulnerability production/full npm audits. The deterministic interrupted poll left an active Redis queue job with 119834ms lock remaining; natural expiry/recovery completed the case in 158.4s with the same provider receipt, private output, completed queue job and exactly one video submission. All 200 remote blob paths/modes/SHAs match the approved local source.

Changes are confined to isolated tests/fixtures and evidence. Production API/UI/workers, dependencies and migrations are unchanged. Native CI uses PostgreSQL/Redis, S3Proxy, real FFmpeg and synthetic providers. This test budget does not establish a production recovery SLA. Wider-script/readability and device QA, ASR, broader audio/custom effects/platform acceptance, full Compose/MinIO, native cross-store restore and master acceptance remain open.

This publication closure is retained locally in the portable handoff. The exact approved public payload is the tree above; historical pending sections below describe earlier checkpoints. Next: bounded editor wider-script/readability QA.

## EDITOR-01P recovery-test hardening — 2026-10-06

EDITOR-01P recovery-test hardening is locally verified. A test-only first-poll barrier deterministically kills the real media worker with an accepted provider receipt and active BullMQ job. After confirmed process exit, the Redis lock/active state remains untouched and expires naturally. The scenario observes 119907ms lock remaining, completes in 128.2s, and verifies the same provider ID/private asset, completed queue job and exactly one video submission. The recovery completion wait is bounded at 210s and the whole case at 300s. Passed 7 HTTP and 5 recovery/configuration cases with 12 fresh migrations. Follow-up publication and its native CI are pending.

Changes are isolated test/fixture code and evidence. Application/API/UI/worker behavior, dependencies and migrations are unchanged. Builds, unit/browser, audit and populated-upgrade suites were not rerun for this follow-up. Dated P CI run 37479269861 attempt 2 at c2936113616522db099771684226276e91976957 remains prior full-suite evidence. Current local checks use serialized PGlite, real Redis/S3Proxy/FFmpeg and synthetic providers, not native PostgreSQL or paid services. This closes the reproduced test-deadline mismatch locally; it does not establish a production recovery SLA, physical-device/live-provider or full master acceptance.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current state.

## EDITOR-01P publication closure — 2026-10-06

EDITOR-01P saved-render scene/caption review navigation and the approved 19-file source/docs/evidence payload are published and CI-verified. Public main c2936113616522db099771684226276e91976957, matching verified local source tree 1dc3dd5c2078ea93f9f7d863f48ed9791db0e6fa; Actions run 37479269861 completed successfully on 2026-10-06T14:41:45Z. Logs confirm 59 unit, 7 HTTP, 7 production-browser and 5 recovery/configuration cases, API/web builds, 12 migrations, populated upgrade and zero-vulnerability production/full npm audits. All 200 remote blob paths/modes/SHAs matched the approved local source. No live/paid provider or user runtime data was used. Physical devices, ASR, wider-script/readability, full Compose/native cross-store restore and master acceptance remain open. Initial CI attempt failed the media-worker restart recovery wait after 25s; all 7 browser cases passed. The same approved source passed the later CI attempt. An isolated Redis/BullMQ reproduction left a killed worker job active with 119993ms lock remaining, beyond the 25s assertion. This queue mechanism supports a timing-race explanation; original application failure causality remains an inference, and recovery-test hardening is prioritized. No code fix is claimed.

This closure is retained in the portable handoff; the exact approved public payload is the tree recorded above. Historical pending sections below describe earlier checkpoints.

## EDITOR-01P saved-render review navigation — 2026-10-06

EDITOR-01P saved-render scene/caption review navigation is locally verified. Scene starts and caption offsets come only from the immutable render snapshot, including stale renders. Native player seeks preserve play/pause, keyboard activation works, and half-open scene/cue highlights track playback. Buttons wait for metadata and disable on load failure; switching render IDs resets player state. Captions-off exports label SRT-only cues. API/web production builds passed; all 7 browser scenarios passed across the initial 6-case pass and corrected focused review-test rerun. Public P publication and native CI are pending.

This is a UI-only increment with no backend, schema, dependency, renderer/cache or API-contract changes. Unit, HTTP, recovery, audits and populated-upgrade suites were not rerun for P. Dated O Actions run 37473495143 at eb9c02338bc62ab38aadafd713586f4b80f35a79 remains the preceding full-suite evidence, not P verification. No live/paid provider or user runtime data was used. Physical-device playback, wider Indic/CJK/font/readability, ASR, broader audio/custom effects/platform acceptance and full master acceptance remain open.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current state.

## EDITOR-01O publication closure — 2026-10-06

EDITOR-01O responsive selected/saved composition guides and the approved 17-file source/docs payload are published and CI-verified. Public main eb9c02338bc62ab38aadafd713586f4b80f35a79, matching verified local source tree a90d05e29183ddeaa6b5be908b2d9656ae5abee8; Actions run 37473495143 completed successfully on 2026-10-06T13:51:31Z. Logs confirm 59 unit, 7 HTTP, 6 production-browser and 5 recovery/configuration cases, API/web builds, 12 migrations, populated upgrade and zero-vulnerability production/full npm audits. All 196 remote blob paths/modes/SHAs matched the approved local source. No live/paid provider or user runtime data was used. Guides are review diagrams; complete Compose/MinIO, native cross-store restore, device/font/ASR and full master acceptance remain open.

This closure is retained in the portable handoff; the exact approved public payload is the tree recorded above. Historical pending sections below describe earlier checkpoints.

## EDITOR-01O composition guides — 2026-10-06

EDITOR-01O composition guides are locally verified. The selected-export diagram follows aspect, resolution, text placement, background and burned-caption controls; saved-render guides read immutable job options independently. Extra-margin boxes reuse the renderer geometry; standard positions are explicitly approximate. API/web builds and all 6 production-browser scenarios passed on final code, including real export playback/approval/download, guide controls, saved settings after navigation and mobile overflow. Public O publication and native CI are pending.

This is a UI-only increment. Unit, HTTP, recovery, audits and populated-upgrade checks were not rerun; dated EDITOR-01N CI run 37450673612 remains the last full-suite evidence for N. Backend rendering/options/cache behavior and dependencies/migrations are unchanged. Guides are review diagrams, not actual text/frame or font-overflow preflight, and are not added to exports. No paid/live provider or user runtime data was used. Full platform/device/ASR and master acceptance remain open.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current state.

## EDITOR-01N publication closure — 2026-10-06

EDITOR-01N optional aspect-aware Extra margins and the approved 23-file source/docs payload are published and CI-verified. Public main c33dc6fd43ffed8e8ed85d78c5fa9b77972bca38, matching verified local source tree 1e404024f8f8c86d0b3a344c569552bf6711979d; Actions run 37450673612 completed successfully on 2026-10-06T10:38:56Z. Logs confirm 59 unit, 7 HTTP, 6 production-browser and 5 recovery/configuration cases, API/web builds, 12 migrations, populated upgrade and zero-vulnerability production/full npm audits. All 195 remote blob paths/modes/SHAs matched the approved local source. No live/paid provider or user runtime data was used. Product composition margins do not guarantee official platform UI exclusion; complete Compose/MinIO, native cross-store restore, wider scripts/device/ASR and full master acceptance remain open.

This publication closure is retained in the portable handoff; the exact approved public payload is the tree recorded above. Historical pending sections below describe earlier checkpoints.

## EDITOR-01N optional extra text margins — 2026-10-06

EDITOR-01N optional Extra margins text placement is locally verified. The versioned inset-v1 option uses aspect-aware title/caption boxes; portrait leaves more room on the right and bottom. Omitted placement preserves legacy options, positions and cache keys. Immutable render options and preview/history retain the selection. Changing placement rebuilds text scenes while empty scenes reuse cache. Passed 59 unit, 7 HTTP, 6 production-browser and 5 recovery/configuration cases, API/web builds and all 12 fresh migrations. The new frame matrix covers 36 decoded Latin/mixed-Hindi frames across six output geometries. N public publication and native CI are pending.

These are controlled product composition margins, not official platform UI guarantees. Font/grapheme bounds, minimum size, caption timing and SRT content remain enforced. No dependency/schema/migration change, live/paid provider or user runtime-data change. Complete Compose/MinIO, native cross-store restore, wider scripts/device QA, ASR and full master acceptance remain open. Latest M native CI is historical evidence for M only.

Historical sections below describe earlier checkpoints; this section and PROJECT_CHECKPOINT.json define the current state.

## EDITOR-01M publication closure — 2026-10-06

EDITOR-01M mixed Latin/Devanagari font runs and the approved 18-file payload are published and CI-verified. Public main eb8196e594889984651e9b93eb3ffe1bd2e195c2, matching local source tree 2504d062d94c7691d05365353d2746659c1b9f14; Actions run 37444585056 completed successfully on 2026-10-06T09:45:36Z. Logs confirm 56 unit, 7 HTTP, 6 production-browser, 5 recovery/configuration scenarios, API/web build, 12 migrations, populated upgrade and zero-vulnerability production/full npm audits. No live/paid provider or user runtime data was used. Complete Compose/MinIO, native cross-store restore, broader language/device/ASR and master acceptance remain open.

This publication closure is retained in the portable handoff. Historical pending sections below describe earlier checkpoints.


## EDITOR-01M mixed-script font runs — 2026-10-06

EDITOR-01M mixed Latin/Devanagari titles and captions are locally verified. Configured fonts can cover separate script/grapheme runs in the same overlay; complete conjuncts and combining clusters remain in one font. Glyph outlines use normalized font units and a shared baseline/line height. The Devanagari runtime fingerprint is bumped to avoid earlier cached layouts. Passed 56 unit, 7 HTTP, 6 production-browser and 5 recovery/configuration cases, API/web builds and 12 fresh migrations. Public publication and M native CI remain pending.

Scope: opt-in Latin + Devanagari + common punctuation/numbers. A grapheme that no single configured font covers fails before storage/cache work; Devanagari mixed with RTL/other scripts is rejected. Existing non-Devanagari rendering retains its path. No new dependency, schema/migration, live/paid provider or user runtime-data change. Other Indic/CJK, mixed bidirectional text, ASR, device QA and full production acceptance remain open.


## EDITOR-01L publication closure — 2026-10-06

EDITOR-01L and its approved 13-file dependency/evidence follow-up are published and CI-verified. Public main commit 2326f1290453b09306928a3155b5f508b3710349, tree 0d5d567f1cff2e06112898c96af15a89e1300cb2, Actions run 37440418977 completed success. Logs confirm 54 unit, 7 HTTP, 6 production-browser and 5 recovery/configuration cases, production builds, all 12 migrations, populated upgrade verification and zero-vulnerability production/full dependency audits. Original L run 37439306560 failed the source-map-js audit; the approved patch to 1.2.2 resolves it. No paid/live provider was used. Complete Compose/MinIO, native cross-store restore, wider scripts/device/ASR and full master acceptance remain open.

This closure record is retained locally in the portable handoff; the approved public payload is the exact tree recorded above. Historical pending/failure sections below describe earlier checkpoints.


## EDITOR-01L publication and dependency follow-up — 2026-10-06

EDITOR-01L 24-file payload is published at 924eadc0f207ed85ac9bc387c85a49d62fb50675 (tree 7a98fac4edadd4713772825bc3ad0bacf6dd045e). Actions run 37439306560 passed build and 54 unit cases, then failed production audit for source-map-js 1.2.1 (GHSA-68fv-2mgg-jv7q); upgrade/native application checks were skipped. The follow-up changes only the lockfile entry to source-map-js 1.2.2; production/full audits report zero vulnerabilities. Follow-up publication/native CI pending exact authorization.


## Current checkpoint — 2026-10-06

EDITOR-01K is published and CI-verified. EDITOR-01L adds opt-in Devanagari titles/captions using trusted Fontkit-shaped glyph outlines, rasterized through FFmpeg librsvg and composited before fades. Default remains disabled. A covering configured TTF/OTF is required for each whole overlay; Bengali/CJK, emoji and formatting controls remain blocked. Local verification: 54 unit, 7 HTTP, 6 production-browser and 5 recovery/configuration cases, API/web builds and 12 fresh migrations. L public publication and native CI are pending.

No universal Indic/CJK, arbitrary mixed-font, physical-device or ASR acceptance is claimed. The Noto Devanagari test font does not cover English letters; mixed English/Hindi requires one configured font covering the entire overlay. No dependency/schema change, paid/live provider call or user runtime-data change. Full Compose/MinIO and native restore acceptance remain open.


This board groups remaining engineering and acceptance work. The complete 161-row REQUIREMENTS_MATRIX.md and full MASTER_SPEC.md remain authoritative; a Partial label may contain additional unfinished subrequirements. Do not infer a completion percentage from these groups.

Status meanings: completed = the explicitly scoped task passed its dated checks; ready_for_local_work = useful code work can proceed without external keys, not that the task is complete; needs_execution_environment = an executable target is missing; needs_external_credentials = this live test needs configured authorization; pending_dependency = an earlier implementation/data dependency is needed.

**Next action: verify the EDITOR-01AP continuity commit on all three CI jobs/41 required steps, pair its source ZIP/external receipt, then scope full-scene CJK variation acceptance while keeping product rendering fail-closed.**
EDITOR-01K covers narration trim/padding, scene boundaries, silence, music looping/volume and audio cache/output validation. Broader Indic/CJK shaping, OCR-level readability, device/font matrix, speech alignment, custom effects and platform composition remain open. MEDIA-01D/MEDIA-LIVE-01 retain provider and live acceptance.


| ID | State | Remaining work | Done when | External requirement | Start here |
|-------------|---------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------|
| INTEGRATION-01C | completed_published_ci_verified_package_paired | PRs #14–#17 merged with tenant/revision and accessibility corrections. | Implementation ab3b21f/run #336 and final 1fcb7d1/run #339 passed three jobs/41 steps; four artifact ZIPs verified and external source/receipt paired. | Live/deployed/full-master gates remain open. | docs/qa/integration01c-evidence.json; C:/Users/shlok/Desktop/organic-marketing-os-project-files/integration01c-final-ci-receipt.json |
| DEP-01 | completed | Removed S3rver and its npm advisory chain; verified replacement S3Proxy private SDK semantics. | 2026-09-26 full/production npm audits 0; upload/range/render suites pass. Java dependencies outside npm scope. | Java 17+ and pinned installer for repeat tests. | scripts/test-storage.mjs; scripts/install_test_storage.py; docs/qa/dependency-audit-summary.json |
| NATIVE-01 | production_acceptance_pending | P exact-source all-three-job CI and all24 Compose phases verified; local fixture scope closed. | Separate production/deployed acceptance. | Real deployed environment and production operations. | docs/qa/recovery01p-final-ci-receipt.json |
| RECOVERY-01 | production_acceptance_pending | A-P local/CI recovery fixtures closed at P exact commit/run40249061054. | Durable production backup/retention/RPO-RTO and deployed real-provider restore. | Production environment and real-provider acceptance. | docs/qa/recovery01p-final-ci-receipt.json |
| AI-LIVE-01 | needs_external_credentials | Live text-model validation: Select an authorized compatible model and verify actual strategy/content/scene output, failures, rate limits and costs. | Actual provider request IDs and bounded test report; useful outputs pass schemas/human review; no unknown cost shown as zero. | Provider URL/key/model and agreed live-test spend; optional separate fallback. | packages/core/ai.ts; docs/MODEL_ROUTER.md; docs/PROVIDER_CATALOG.md |
| MODEL-01 | completed | Implemented task capability/quality/plan/cost selection, comparable fallback, Redis-backed shared health, durable route/failure metadata and no second call after an ambiguous potentially billable outcome. | 16 unit tests, API/web production builds and 10-migration upgrade/restore passed; existing credit reservation prevents unapproved calls. Native Redis 7.2.11 now passes locally; PostgreSQL/Compose remain NATIVE-01 and live quality/cost remains AI-LIVE-01. | No key needed for completed contracts; live/provider-native reconciliation still needs AI-LIVE-01. | packages/core/ai.ts; apps/api/src/worker.ts; docs/MODEL_ROUTER.md |
| AGENTS-01 | completed | Implemented explicit task DAGs covering all 18 roles, queue-time Brand Brain/Creative DNA/approved-content retrieval, durable run/step state and outputs, compliance/orchestrator critique, role-gated human approval and trace export. | 19 unit tests, API/web production builds and 11-migration populated upgrade/restore pass. Integration/browser trace and approval scenarios passed in the refreshed full harness. External research/publishing/analytics behavior remains under their own task IDs. | No key needed for completed local contracts; native/full harness remains NATIVE-01. | packages/core/agents.ts; apps/api/src/worker.ts; docs/AI_AGENTS.md |
| MEDIA-01 | ready_for_local_work | Generated images, video and voice adapters: Async provider jobs, provenance/rights, targeted regeneration, private asset integration, costs/cancel/unknown outcomes. | Fixture lifecycle and failure tests plus later live outputs in the existing render pipeline; no duplicate expensive calls. | No key for contract work; chosen providers/model entitlements and live spend for final tests. | docs/ASSETS.md; docs/VIDEO_PIPELINE.md; packages/core |
| MEDIA-01A | completed | Provider-neutral generated-media lifecycle contracts only; six new unit scenarios and API compile pass. No product/provider integration claimed. | Atomic submission/no replay, cancel confirmation, cost/rights/targeting contracts pass. | No external credentials used. | packages/core/generated-media.ts; tests/generated-media.test.ts; docs/GENERATED_MEDIA.md |
| MEDIA-01B | completed | Durable schema/store, tenant APIs, credits, worker recovery, safe private output ingestion and targeted attachment. | Additive migration and HTTP/worker/media fixture scenarios pass without cross-tenant access or duplicate paid calls. | Local first; runtime provider configuration later. | docs/GENERATED_MEDIA.md; prisma/schema.prisma; apps/api/src |
| MEDIA-01C | completed | Generated-media UI, private previews, rights/estimate consent and saved-target attachment. Live acceptance moved explicitly to MEDIA-LIVE-01. | Private generated assets render through existing pipeline with rights, usage and quality evidence. | MEDIA-01B; isolated synthetic providers used for local UI. | docs/GENERATED_MEDIA.md; apps/web/app/media-workspace.tsx |
| MEDIA-01D | needs_external_credentials | Extended media: custom voices, another provider and video references. Plan allowlists, bounded image/voice options, one-to-four ordered tenant-owned image references with separate quote, active credit guard and retained UNKNOWN output reconciliation are locally fixture-verified. | Remaining provider/reference contracts and no duplicate paid submission; later live contracts. | Provider/model choice for the remaining adapter/reference contracts; live access for authorized acceptance. | docs/GENERATED_MEDIA.md; packages/core/openai-media.ts |
| MEDIA-LIVE-01 | needs_external_credentials | Authorized live image/video/voice output, quality, billing and redirect/download acceptance. | Real provider receipts/private assets and reviewed output/cost evidence; no unapproved paid retry. | Provider key/model entitlements and approved test spend. | docs/GENERATED_MEDIA.md; docs/ACCESS_REQUIREMENTS.md |
| EDITOR-01 | partial | Advanced production editing | PR #87 timeline, history, audio, preview, revision and safety controls | Live ASR, devices, real footage, variation support and semantic asset verification remain open | docs/qa/video-studio-acceptance.md |
| EDITOR-01AF | completed_published_ci_verified_package_paired | 320px mobile video composer placement regression | Final commit 324a5f11edca60b7b6b535b4101ce24f9a4ab3b3 passed exact run 46471952440 across all three jobs and 41/41 required steps; paired source ZIP and external receipt are recorded. | Physical-device/platform acceptance remains separate. | tests/ui/media.spec.ts; docs/VIDEO_PIPELINE.md; docs/DEVICE_ACCEPTANCE.md; docs/qa/editor01af-evidence.json |
| EDITOR-01AG | completed_published_ci_verified_package_paired | Accessible storyboard scene drag reordering | Final commit 9836fba passed exact run #289 across all three jobs and 41/41 required steps (application 22, recovery 11, Compose/restore 8). Paired external source ZIP and final receipt recorded in docs/qa/editor01ag-evidence.json. Artifact metadata is recorded; bytes/reports remain uninspected. | Physical-device/platform acceptance remains separate. | apps/web/app/content-workspace.tsx; tests/ui/media.spec.ts; docs/qa/editor01ag-evidence.json |
| EDITOR-01AH | completed_published_ci_verified_package_paired | Sinhala/Indic joiner and word-break render acceptance | Final commit 336f804 passed exact run #290 across all three jobs and 41/41 required steps; paired source ZIP and external receipt are recorded in docs/qa/editor01ah-evidence.json. Artifact metadata is recorded; bytes/reports remain uninspected. | Broader language semantics and physical-device acceptance remain open. | tests/fixtures/render-controls.ts; tests/render-controls.test.ts; docs/qa/editor01ah-evidence.json |
| EDITOR-01AI | completed_published_ci_verified_package_paired | CJK variation-sequence fail-closed render acceptance | Source fix 5c29085 passed exact run #295 attempt 2; continuity 5dc4898 passed #296; final reconciled docs commit 9ef85dc passed exact run #307 (47094322587), all three jobs and 41/41 steps. Paired source ZIP and final receipt are in organic-marketing-os-project-files; artifact metadata recorded, bytes/reports uninspected. | Variation rendering intentionally unsupported; broader scripts, device/locale acceptance, live and master gates remain. | scripts/physical-worker-interruption.mjs; tests/physical-worker-interruption.test.ts; tests/render-cjk-batch.test.ts; docs/qa/editor01ai-evidence.json |
| EDITOR-01AJ | completed_published_ci_verified_package_paired | Fourteen modern Lao characters: real glyph outlines when covered; codepoint-specific fail-closed diagnostics when not covered, for titles and captions. | Published commit af9060b passed exact run #310 (47301027836), all three jobs and 41/41 required steps; external source ZIP and final receipt are paired. | No external provider or user service; use the SHA-verified test font and native CI fixtures. | packages/core/render-font.ts; tests/render-southeast-batch.test.ts; docs/qa/editor01aj-evidence.json |
| EDITOR-01AK | completed_published_ci_verified_package_paired | Fontkit Cmap format 14 variation-selector lookup prerequisite. | Implementation commit 1c788c7 passed exact run #313; final continuity commit 7a22663 passed exact run #314, all three jobs/41 steps. Source ZIP SHA-256 and external receipt are recorded in docs/qa/editor01ak-evidence.json. The renderer still rejects variation sequences. | Do not enable variation rendering until independent shaping and decoded-frame acceptance. | scripts/patch-fontkit.mjs; tests/fontkit-patch.test.ts; docs/qa/editor01ak-evidence.json |
| EDITOR-01AL | completed_published_ci_verified_package_paired | Test-only independent HarfBuzz parity for Cmap14 default and mapped alternate BMP/supplementary sequences through Fontkit CJS/ESM. | Source b03a894 passed exact run #315 and final continuity 4839562 passed exact run #316, all three jobs and 41/41 steps. Paired ZIP and receipt are recorded in docs/qa/editor01al-evidence.json. | No runtime/provider changes; CJK variation rendering remains fail-closed. | tests/fontkit-patch.test.ts; tests/fixtures/shaping-reference.py; docs/qa/editor01al-evidence.json |
| EDITOR-01AM | completed_published_ci_verified_package_paired | Test-only CJK variation-selector grapheme and line-break integrity for BMP/supplementary selectors. | Final commit b186ee5 passed exact run #318 (47412212279), all three jobs and 41/41 steps; paired ZIP/receipt are recorded in docs/qa/editor01am-evidence.json. | Variation rendering remains fail-closed; fallback, layout/cache and decoded-frame gates remain open. | tests/render-cjk-variation-linebreak.test.ts; docs/qa/editor01am-evidence.json |
| EDITOR-01AN | completed_published_ci_verified_package_paired | Missing Cmap 14 selector/base pairs return .notdef; declared default and explicit mappings remain. | Implementation 1221d85/run #319 and final continuity 3337b47/run #320 passed all three jobs/41 steps; paired external ZIP/receipt. | CJK variation rendering remains fail-closed; selector-aware layout/cache, decoded frames and broader device acceptance open. | scripts/patch-fontkit.mjs; tests/fontkit-patch.test.ts; docs/qa/editor01an-evidence.json |
| EDITOR-01AQ | completed_published_exact_ci_verified_package_receipt_paired | Decoded caption placement | Passed #357, ZIP and receipt paired | Device review open | docs/qa/editor01aq-evidence.json |
| EDITOR-01AR | completed_published_exact_ci_verified_package_receipt_paired | Timed Japanese captions and scene reuse | Passed #360, ZIP and receipt paired. | Physical devices open | docs/qa/editor01ar-evidence.json |
| EDITOR-01AS | completed_published_exact_ci_verified_package_receipt_paired | Timed Japanese captions and mapped/default glyphs | 64eb603 passed #363, all 41 steps and three jobs | ZIP and receipt paired | docs/qa/editor01as-evidence.json |
| INTEGRATION-01F | completed_published_exact_ci_verified_package_receipt_paired | ADMIN-01B, CONTENT-01B and EDITOR-01AT | 8332a2b passed #367, 41 steps across three jobs | Final ZIP and receipt paired | docs/qa/integration01f-evidence.json |
| ADMIN-01C | completed_published_exact_ci_verified_package_receipt_paired | Read-only Platform operations dashboard | beaa9f6 passed #368 across three jobs and 41 steps | Source ZIP and receipt paired | docs/qa/admin01c-evidence.json |
| MEDIA-QUEUE-RECOVERY | awaiting_exact_ci | AI Media | Queue limits and lease renewal | Check exact CI | docs/qa/media-queue-recovery-evidence.json |
| MEDIA-PLAN-RESERVATION | completed_published_exact_ci_verified_package_receipt_paired | AI Media | Plan check at reservation | Closed by #858 | docs/qa/media-plan-reservation-evidence.json |
| BRAND-COPY | completed_published_exact_ci_verified_package_receipt_paired | Content policy | Brand wording review | Closed by #857 | docs/qa/brand-copy-evidence.json |
| TIMED-CLAIMS | completed_published_exact_ci_verified_package_receipt_paired | Content policy | Timed claim checks | Closed by #856 | docs/qa/timed-claims-evidence.json |
| CALENDAR-APPROVAL-PAGE | completed_published_exact_ci_verified_package_receipt_paired | Content Calendar | Page-only render evidence | Closed by #855 | docs/qa/calendar-approval-page-evidence.json |
| MEDIA-TARGET | completed_published_exact_ci_verified_package_receipt_paired | AI Media | Unambiguous target scenes | Closed by #854 | docs/qa/media-target-evidence.json |
| MEDIA-STATUS | completed_published_exact_ci_verified_package_receipt_paired | AI Media | Worker freshness and generation estimates | Closed by #853 | docs/qa/media-status-evidence.json |
| INTEGRATION107-108 | completed_published_exact_ci_verified_package_receipt_paired | Social | Channel health and reporting coverage | Closed by #852 | docs/qa/integration107-108-evidence.json |
| ADMIN-SOCIAL-ELIGIBILITY | completed_published_exact_ci_verified_package_receipt_paired | Platform Admin | Linked and eligible accounts | Closed by #851 | docs/qa/admin-social-eligibility-evidence.json |
| INTEGRATION105-106 | completed_published_exact_ci_verified_package_receipt_paired | Publishing | Schedule timing and channel directory | Closed by #846 | docs/qa/integration105-106-evidence.json |
| STUDIO-SEEK-FOCUS | completed_published_exact_ci_verified_package_receipt_paired | Video Studio | Preview keyboard focus | Closed by #845 | docs/qa/studio-seek-focus-evidence.json |
| INTEGRATION103-104 | completed_published_exact_ci_verified_package_receipt_paired | Publishing | Social channel readiness and grant expiry | Closed by #844 | docs/qa/integration103-104-evidence.json |
| STUDIO-CAPTION-PACE | completed_published_exact_ci_verified_package_receipt_paired | Video Studio | Caption pacing | Closed by #835 | docs/qa/studio-caption-pace-evidence.json |
| INTEGRATION100-102 | completed_published_exact_ci_verified_package_receipt_paired | Workspace | Localization, Calendar and seasonal research | Closed by #830 | docs/qa/integration100-102-evidence.json |
| STUDIO-FRACTIONAL-CUES | completed_published_exact_ci_verified_package_receipt_paired | Video Studio | Fractional scene boundaries | Closed by #829 | docs/qa/studio-fractional-cues-evidence.json |
| MEDIA-ACTIONS | completed_published_exact_ci_verified_package_receipt_paired | AI Media | Cancel and attach results | Closed by #828 | docs/qa/media-actions-evidence.json |
| MEDIA-CONFIRMATION | completed_published_exact_ci_verified_package_receipt_paired | AI Media | Generation confirmation | Closed by #827 | docs/qa/media-confirmation-evidence.json |
| MEDIA-HISTORY-PAGES | completed_published_exact_ci_verified_package_receipt_paired | AI Media | History page verification | Closed by #826 | docs/qa/media-history-pages-evidence.json |
| STUDIO-PREVIEW-TIMING | completed_published_exact_ci_verified_package_receipt_paired | Video Studio | Draft caption timing | Closed by #819 | docs/qa/studio-preview-timing-evidence.json |
| STUDIO-TRANSCRIPT-DRAFTS | completed_published_exact_ci_verified_package_receipt_paired | Video Studio | Script draft integrity | Closed by #816 | docs/qa/studio-transcript-drafts-evidence.json |
| INTEGRATION-95-99 | completed_published_exact_ci_verified_package_receipt_paired | Studio, Calendar and Localization | Integrate #95 through #99 | Closed by #815 | docs/qa/integration-95-99-evidence.json |
| ADMIN-HEALTH-TOTALS | completed_published_exact_ci_verified_package_receipt_paired | Admin | Health status totals | Closed by #814 | docs/qa/admin-health-totals-evidence.json |
| ADMIN-QUEUE-SNAPSHOT | completed_published_exact_ci_verified_package_receipt_paired | Admin | Queue snapshot checks | Closed by #813 | docs/qa/admin-queue-snapshot-evidence.json |
| ADMIN-ASSET-MONTHS | completed_published_exact_ci_verified_package_receipt_paired | Admin | Monthly asset history | Closed by #812 | docs/qa/admin-asset-months-evidence.json |
| ADMIN-CREDIT-MOVEMENTS | completed_published_exact_ci_verified_package_receipt_paired | Admin | Credit movement reporting | Closed by #811 | docs/qa/admin-credit-movements-evidence.json |
| ADMIN-REVERSAL-FILTER | completed_published_exact_ci_verified_package_receipt_paired | Admin | Credit reversal filters | Closed by #810 | docs/qa/admin-reversal-filter-evidence.json |
| ADMIN-INVOICE-LINKS | completed_published_exact_ci_verified_package_receipt_paired | Admin | Invoice link checks | Closed by #809 | docs/qa/admin-invoice-links-evidence.json |
| ADMIN-PAYMENT-SOURCE | completed_published_exact_ci_verified_package_receipt_paired | Admin | Paid invoice evidence | Closed by #806 | docs/qa/admin-payment-source-evidence.json |
| ADMIN-MONTHLY-COVERAGE | completed_published_exact_ci_verified_package_receipt_paired | Admin | Monthly invoice coverage | Closed by #803 | docs/qa/admin-monthly-coverage-evidence.json |
| ADMIN-PRICE-HISTORY | completed_published_exact_ci_verified_package_receipt_paired | Admin | Monthly price history | Closed by #800 | docs/qa/admin-price-history-evidence.json |
| ADMIN-ACTIVE-PRICES | completed_published_exact_ci_verified_package_receipt_paired | Admin | Active monthly list prices | Closed by #795 | docs/qa/admin-active-prices-evidence.json |
| SCENE-ASSETS-94 | completed_published_exact_ci_verified_package_receipt_paired | Video Studio | Scene asset selection | Closed by #794 | docs/qa/scene-assets-94-evidence.json |
| ADMIN-HISTORY-PAGES | completed_published_exact_ci_verified_package_receipt_paired | Admin | Plan and reversal history pagination | Closed by #793 | docs/qa/admin-history-pages-evidence.json |
| INTEGRATION-89-93 | completed_published_exact_ci_verified_package_receipt_paired | Studio and Growth | Media history, selection and experiment recovery | Closed by #788 | docs/qa/integration-89-93-evidence.json |
| ADMIN-FAILURE-PAGES | completed_published_exact_ci_verified_package_receipt_paired | Admin | Payment and webhook failure history | Closed by #787 | docs/qa/admin-failure-pages-evidence.json |
| ADMIN-BILLING-LISTS | completed_published_exact_ci_verified_package_receipt_paired | Admin | Billing list filters | Closed by #785 | docs/qa/admin-billing-lists-evidence.json |
| ADMIN-BILLING-TIMELINE | completed_published_exact_ci_verified_package_receipt_paired | Admin | Billing timeline scope | Closed by #784 | docs/qa/admin-billing-timeline-evidence.json |
| ADMIN-PAGE-RETRY | completed_published_exact_ci_verified_package_receipt_paired | Admin | Keyboard recovery on paged reads | Closed by #783 | docs/qa/admin-page-retry-evidence.json |
| ADMIN-CREDIT-LISTS | completed_published_exact_ci_verified_package_receipt_paired | Admin | Credit list summaries | Closed by #782 | docs/qa/admin-credit-lists-evidence.json |
| ADMIN-CREDIT-DETAIL | completed_published_exact_ci_verified_package_receipt_paired | Admin | Credit reservation detail | Closed by #775 | docs/qa/admin-credit-detail-evidence.json |
| RETENTION-88 | completed_published_exact_ci_verified_package_receipt_paired | Data | Read-only retention review | Closed by #774 | docs/qa/retention-88-evidence.json |
| BILLING-LEDGER-SCOPE | completed_published_exact_ci_verified_package_receipt_paired | Billing | Credit ledger and open reservations | Closed by #769 | docs/qa/billing-ledger-scope-evidence.json |
| BILLING-INVOICE-SCOPE | completed_published_exact_ci_verified_package_receipt_paired | Billing | Workspace invoice history | Closed by #764 | docs/qa/billing-invoice-scope-evidence.json |
| ADMIN-CLOSING | completed_published_exact_ci_verified_package_receipt_paired | Admin | Subscription closing statuses | Closed by #761 | docs/qa/admin-closing-evidence.json |
| VIDEO-STUDIO-87 | completed_published_exact_ci_verified_package_receipt_paired | Editor | Video Studio integration | Closed by #758 | docs/qa/video-studio-87-evidence.json |
| MEDIA-INCIDENT | completed_published_exact_ci_verified_package_receipt_paired | Notifications | Uncertain media outcomes | Closed by #757 | docs/qa/media-incident-evidence.json |
| RENDER-INCIDENT | completed_published_exact_ci_verified_package_receipt_paired | Notifications | Interrupted render alerts | Closed by #754 | docs/qa/render-incident-evidence.json |
| WORKER-HEALTH | completed_published_exact_ci_verified_package_receipt_paired | Operations | Worker heartbeat safety | Closed by #753 | docs/qa/worker-health-evidence.json |
| GROWTH-NOTIFICATION | completed_published_exact_ci_verified_package_receipt_paired | Notifications | Accepted Growth recommendations | Closed by #752 | docs/qa/growth-notification-evidence.json |
| CALENDAR-SEEK | completed_published_exact_ci_verified_package_receipt_paired | Calendar | Bound filtered scan memory | Closed by #751 | docs/qa/calendar-seek-evidence.json |
| STORAGE-CSV | completed_published_exact_ci_verified_package_receipt_paired | Admin | Verified storage CSV | Closed by #750 | docs/qa/storage-csv-evidence.json |
| PROVIDER-OUTCOMES | completed_published_exact_ci_verified_package_receipt_paired | Admin | Chart provider outcomes | Closed by #749 | docs/qa/provider-outcomes-evidence.json |
| WEBHOOK-OUTCOMES | completed_published_exact_ci_verified_package_receipt_paired | Admin | Filter webhook attempts by outcome | Closed by #748 | docs/qa/webhook-outcomes-evidence.json |
| MONTHLY-TREND | completed_published_exact_ci_verified_package_receipt_paired | Admin | Completed month payment trend | Closed by #747 | docs/qa/monthly-trend-evidence.json |
| CALENDAR-VALIDATION | completed_published_exact_ci_verified_package_receipt_paired | Calendar | Reuse validated drafts for claim checks | Closed by #744 | docs/qa/calendar-validation-evidence.json |
| REVIEW-86 | completed_published_exact_ci_verified_package_receipt_paired | Analytics and Admin | Review age and monthly payments CSV | Closed by #743 | docs/qa/review-86-evidence.json |
| ASSETS-85 | completed_published_exact_ci_verified_package_receipt_paired | Assets and Admin | Older asset matches and price CSV | Closed by #740 | docs/qa/assets-85-evidence.json |
| PRICE-TOTALS | completed_published_exact_ci_verified_package_receipt_paired | Admin | Compare monthly list price totals | Closed by #737 | docs/qa/price-totals-evidence.json |
| PRICE-COVERAGE | completed_published_exact_ci_verified_package_receipt_paired | Admin | Explain price exclusions | Closed by #736 | docs/qa/price-coverage-evidence.json |
| ANALYTICS-84 | completed_published_exact_ci_verified_package_receipt_paired | Analytics and Admin | Review pending content and plan changes | Closed by #733 | docs/qa/analytics-84-evidence.json |
| ANALYTICS-83 | completed_published_exact_ci_verified_package_receipt_paired | Analytics and Admin | Explore groups and compare active prices | Closed by #730 | docs/qa/analytics-83-evidence.json |
| SUBSCRIPTION-PRICES | completed_published_exact_ci_verified_package_receipt_paired | Admin | Show monthly price coverage for cancellations | Closed by #727 | docs/qa/subscription-prices-evidence.json |
| OUTCOME-DETAILS | completed_published_exact_ci_verified_package_receipt_paired | Analytics | Check group rows and revision counts | Closed by #726 | docs/qa/outcome-details-evidence.json |
| ANALYTICS-82 | completed_published_exact_ci_verified_package_receipt_paired | Analytics | Compare content outcomes and inspect evidence | Closed by #725 | docs/qa/analytics-82-evidence.json |
| CAPTION-FOCUS | completed_published_exact_ci_verified_package_receipt_paired | Video Studio | Focus split and merge previews during layout | Closed by #724 | docs/qa/caption-focus-evidence.json |
| ADMIN-MONTHLY | completed_published_exact_ci_verified_package_receipt_paired | Admin | Monthly payment history by currency | Closed by #723 | docs/qa/admin-monthly-evidence.json |
| TREND-SCOPE | completed_published_exact_ci_verified_package_receipt_paired | Research | Verify trend sources and applied windows | Closed by #722 | docs/qa/trend-scope-evidence.json |
| VIDEO-8081 | completed_published_exact_ci_verified_package_receipt_paired | Video Studio | Preview navigation and timed captions | Closed by #719 | docs/qa/video-8081-evidence.json |
| GROWTH-79 | completed_published_exact_ci_verified_package_receipt_paired | Growth | Verify internal sources, audit history and recommendation evidence | Closed by #712 | docs/qa/growth-79-evidence.json |
| RESEARCH-78 | completed_published_exact_ci_verified_package_receipt_paired | Research | Protect competitor comparison, search and community reports | Closed by #707 | docs/qa/research-78-evidence.json |
| CAMPAIGN-IDEMPOTENCY | completed_published_exact_ci_verified_package_receipt_paired | Campaigns | Prevent duplicate campaign retries | Closed by #706 | docs/qa/campaign-idempotency-evidence.json |
| BRIEFS-77 | completed_published_exact_ci_verified_package_receipt_paired | Research | Verify briefs and strategy insights | Closed by #703 | docs/qa/briefs-77-evidence.json |
| RESEARCH-76 | completed_published_exact_ci_verified_package_receipt_paired | Research | Protect research reports and lineage | Closed by #700 | docs/qa/research-76-evidence.json |
| STRATEGY-75 | completed_published_exact_ci_verified_package_receipt_paired | Research | Protect strategy review | Closed by #693 | docs/qa/strategy-75-evidence.json |
| COMMAND-CENTER-74 | completed_published_exact_ci_verified_package_receipt_paired | Dashboard | Verify Command Center integration | Closed by #690 | docs/qa/command-center-74-evidence.json |
| PLATFORM-DETAIL-FILTERS | completed_published_exact_ci_verified_package_receipt_paired | Reports | Protect comparisons and payment details | Closed by #689 | docs/qa/platform-detail-filters-evidence.json |
| PLATFORM-EXPORT-FILTERS | completed_published_exact_ci_verified_package_receipt_paired | Reports | Guard Activity exports during edits | Closed by #688 | docs/qa/platform-export-filters-evidence.json |
| AI-COST-72-73 | completed_published_exact_ci_verified_package_receipt_paired | Reports | Integrate AI Cost analyst access and consistent reads | Closed by #685 | docs/qa/ai-cost-72-73-evidence.json |
| ACTIVITY-SUMMARY | completed_published_exact_ci_verified_package_receipt_paired | Reports | Protect activity summaries | Closed by #684 | docs/qa/activity-summary-evidence.json |
| ATTRIBUTION-SCOPE | completed_published_exact_ci_verified_package_receipt_paired | Reports | Validate attribution scope | Closed by #679 | docs/qa/attribution-scope-evidence.json |
| TIME-SAVED-EXPORTS | completed_published_exact_ci_verified_package_receipt_paired | Reports | Protect Time saved downloads | Closed by #678 | docs/qa/time-saved-exports-evidence.json |
| RESEARCH-71 | completed_published_exact_ci_verified_package_receipt_paired | Research | Validate export type and CSV structure | Closed by #677 | docs/qa/research-71-evidence.json |
| PUBLISHING-68-70 | completed_published_exact_ci_verified_package_receipt_paired | Publishing | Confirm policy writes and dispatch | Closed by #674 | docs/qa/publishing-68-70-evidence.json |
| CALENDAR-RETRY | completed_published_exact_ci_verified_package_receipt_paired | Campaigns | Keep unsaved assignments across retry | Closed by #669 | docs/qa/calendar-retry-evidence.json |
| CALENDAR-CAMPAIGNS | completed_published_exact_ci_verified_package_receipt_paired | Campaigns | Page calendar campaign choices | Closed by #666 | docs/qa/calendar-campaigns-evidence.json |
| CAMPAIGN-SELECTOR | completed_published_exact_ci_verified_package_receipt_paired | Campaigns | Select older campaigns | Closed by #659 | docs/qa/campaign-selector-evidence.json |
| CAMPAIGN-DIRECTORY | completed_published_exact_ci_verified_package_receipt_paired | Campaigns | Page beyond 100 campaigns | Closed by #655 | docs/qa/campaign-directory-evidence.json |
| CAMPAIGN-CREATE | completed_published_exact_ci_verified_package_receipt_paired | Campaigns | Pending submissions | Closed by #654 | docs/qa/campaign-create-evidence.json |
| CAMPAIGN-DIRECT | reverified_in_campaign_create | Campaigns | Verified campaign reads | Reverified in #654 | docs/qa/campaign-direct-evidence.json |
| CAMPAIGN-REFRESH | completed_published_exact_ci_verified_package_receipt_paired | Search | Campaign analytics refresh | Closed by #652 | docs/qa/campaign-refresh-evidence.json |
| INTEGRATION-65-67 | completed_published_exact_ci_verified_package_receipt_paired | Assets and Search | Inventory and detail access | Closed by #651 | docs/qa/integration65-67-evidence.json |
| INTEGRATION-63-64 | completed_published_exact_ci_verified_package_receipt_paired | Localization and Webhooks | Scoped audits and exports | Closed by #650 | docs/qa/integration63-64-evidence.json |
| EXPORT-ACCESS | completed_published_exact_ci_verified_package_receipt_paired | Data | Workspace and personal exports | Closed by #649 | docs/qa/export-access-evidence.json |
| REPORT-ACCESS | completed_published_exact_ci_verified_package_receipt_paired | Reports | Time saved and Activity | Closed by #638 | docs/qa/report-access-evidence.json |
| INTEGRATION-60-62 | completed_published_exact_ci_verified_package_receipt_paired | Integration | Team directory pagination, retries and accessibility | Closed by #637 | docs/qa/integration60-62-evidence.json |
| GROWTH-ATTRIBUTION-ACCESS | completed_published_exact_ci_verified_package_receipt_paired | Access | Growth and Attribution | Closed by #634 | docs/qa/growth-attribution-access-evidence.json |
| INTEGRATION-58-59 | completed_published_exact_ci_verified_package_receipt_paired | Integration | Session recovery and team filters | Closed by #629 | docs/qa/integration58-59-evidence.json |
| MEDIA-ANALYTICS-ACCESS | completed_published_exact_ci_verified_package_receipt_paired | Access | Generated Media and Analytics | Closed by #623 | docs/qa/media-analytics-access-evidence.json |
| INTEGRATION-55-57 | completed_published_exact_ci_verified_package_receipt_paired | Integration | Calendar, Assets and Notifications | Closed by #622 | docs/qa/integration55-57-evidence.json |
| BILLING-ACCESS | completed_published_exact_ci_verified_package_receipt_paired | Billing | Mixed refresh failures | Closed by #621 | docs/qa/billing-access-evidence.json |
| BILLING-SETTLEMENT | completed_published_exact_ci_verified_package_receipt_paired | Billing | Settlement reconciliation | Closed by #616 | docs/qa/billing-settlement-evidence.json |
| BILLING-FORMS | completed_published_exact_ci_verified_package_receipt_paired | Billing | Pending credit edits | Closed by #613 | docs/qa/billing-forms-evidence.json |
| ANALYTICS-5354 | completed_published_exact_ci_verified_package_receipt_paired | Analytics | Platform cohort controls | Closed by #610 | docs/qa/analytics5354-evidence.json |
| BILLING-ACTIONS | completed_published_exact_ci_verified_package_receipt_paired | Credits | Access loss during billing actions | Closed by #609 | docs/qa/billing-actions-evidence.json |
| BILLING-HISTORY | completed_published_exact_ci_verified_package_receipt_paired | Credits | Invoice and ledger pagination | Closed by #604 | docs/qa/billing-history-evidence.json |
| BILLING-RESERVATIONS | completed_published_exact_ci_verified_package_receipt_paired | Credits | Open reservation filters and pagination | Closed by #600 | docs/qa/billing-reservations-evidence.json |
| MEDIA-01F | completed_published_exact_ci_verified_package_receipt_paired | Media privacy | Public responses and export | Closed by #599 | docs/qa/media01f-evidence.json |
| SWITCH-52 | completed_published_exact_ci_verified_package_receipt_paired | Workspace | Access guards | Closed by #598 | docs/qa/switch52-evidence.json |
| ADMIN-01BF | completed_published_exact_ci_verified_package_receipt_paired | Platform Overview | Billing configuration | #597 | docs/qa/admin01bf-evidence.json |
| ADMIN-01BE | completed_published_exact_ci_verified_package_receipt_paired | Platform Billing | 31540fa passed #594 | ZIP and receipt paired | docs/qa/admin01be-evidence.json |
| ADMIN-01BD | completed_published_exact_ci_verified_package_receipt_paired | Platform Billing | 318c3b2 passed #593 | ZIP and receipt paired | docs/qa/admin01bd-evidence.json |
| ADMIN-01BC | completed_published_exact_ci_verified_package_receipt_paired | Platform Overview | 8178f64 passed #591 attempt 2 | ZIP and receipt paired | docs/qa/admin01bc-evidence.json |
| ADMIN-01BB | completed_published_exact_ci_verified_package_receipt_paired | Platform Overview | 2050dbe passed #590 | ZIP and receipt paired | docs/qa/admin01bb-evidence.json |
| ADMIN-01BA | completed_published_exact_ci_verified_package_receipt_paired | Platform Overview | 3107957 passed #589 | ZIP and receipt paired | docs/qa/admin01ba-evidence.json |
| ADMIN-01AZ | completed_published_exact_ci_verified_package_receipt_paired | Platform Operations | a51db5e passed #588 (attempt 2) | ZIP and receipt paired | docs/qa/admin01az-evidence.json |
| ADMIN-01AY | completed_published_exact_ci_verified_package_receipt_paired | Platform directory and credits | 15ef58a passed #587 | ZIP and receipt paired | docs/qa/admin01ay-evidence.json |
| ADMIN-01AX | completed_published_exact_ci_verified_package_receipt_paired | Platform Billing | 185da4c passed #586 | ZIP and receipt paired | docs/qa/admin01ax-evidence.json |
| ADMIN-01AW | completed_published_exact_ci_verified_package_receipt_paired | Platform Activity | 34c1802 passed #585 | ZIP and receipt paired | docs/qa/admin01aw-evidence.json |
| ADMIN-01AV | completed_published_exact_ci_verified_package_receipt_paired | Platform Activity | 7e96105 passed #584 | ZIP and receipt paired | docs/qa/admin01av-evidence.json |
| ADMIN-01AU | completed_published_exact_ci_verified_package_receipt_paired | Platform Operations | be1fc41 passed #581 | ZIP and receipt paired | docs/qa/admin01au-evidence.json |
| SEARCH-01J-M | completed_published_exact_ci_verified_package_receipt_paired | Workspace Search | a932226 passed #578 | ZIP and receipt paired | docs/qa/search01jm-integration-evidence.json |
| ADMIN-01AT | completed_published_exact_ci_verified_package_receipt_paired | Platform Activity | 73c9361 passed #575 | ZIP and receipt paired | docs/qa/admin01at-evidence.json |
| SEARCH-01F-I | completed_published_exact_ci_verified_package_receipt_paired | Workspace Search | 7ccb27c passed #571 | ZIP and receipt paired | docs/qa/search01fi-integration-evidence.json |
| ADMIN-01AS | completed_published_exact_ci_verified_package_receipt_paired | Platform Activity | bf46f75 passed #568 | ZIP and receipt paired | docs/qa/admin01as-evidence.json |
| ADMIN-01AR | completed_published_exact_ci_verified_package_receipt_paired | Platform Activity | 64bf534 passed #565 | ZIP and receipt paired | docs/qa/admin01ar-evidence.json |
| ADMIN-01AQ | completed_published_exact_ci_verified_package_receipt_paired | Platform Activity | c7d4fc6 passed #564 | ZIP and receipt paired | docs/qa/admin01aq-evidence.json |
| ADMIN-01AP | completed_published_exact_ci_verified_package_receipt_paired | Platform Activity | dc6ea82 passed #560 | ZIP and receipt paired | docs/qa/admin01ap-evidence.json |
| ADMIN-01AO | completed_published_exact_ci_verified_package_receipt_paired | Platform Activity | 0204e4b passed #559 | ZIP and receipt paired | docs/qa/admin01ao-evidence.json |
| ADMIN-01AN | completed_published_exact_ci_verified_package_receipt_paired | Platform operations | 7e6e06f passed #558 | ZIP and receipt paired | docs/qa/admin01an-evidence.json |
| ADMIN-01AM | completed_published_exact_ci_verified_package_receipt_paired | Platform billing | 6f985c8 passed #557 | ZIP and receipt paired | docs/qa/admin01am-evidence.json |
| SEARCH-01A-E | completed_published_exact_ci_verified_package_receipt_paired | Search integration | 51fc9f4 passed #556 | ZIP and receipt paired | docs/qa/search01ae-integration-evidence.json |
| ADMIN-01AL | completed_published_exact_ci_verified_package_receipt_paired | Event timeline | cbc2e29 passed #555 | ZIP and receipt paired | docs/qa/admin01al-evidence.json |
| ADMIN-01AK | completed_published_exact_ci_verified_package_receipt_paired | Billing history | 886ba2d passed #552 | ZIP and receipt paired | docs/qa/admin01ak-evidence.json |
| ADMIN-01AJ | completed_published_exact_ci_verified_package_receipt_paired | PR #48 and admin | d3f37ec passed #551 | ZIP and receipt paired | docs/qa/admin01aj-evidence.json |
| ADMIN-01AI | completed_published_exact_ci_verified_package_receipt_paired | Admin reporting | Payment currency breakdown | Match receipt and ZIP | docs/qa/admin01ai-evidence.json |
| SEARCH-ANALYTICS-01 | completed_published_exact_ci_verified_package_receipt_paired | PR #47 | Campaign analytics from workspace search | Match receipt and ZIP | docs/qa/campaign-search-integration-evidence.json |
| ADMIN-01AH | completed_published_exact_ci_verified_package_receipt_paired | Admin Billing | Read-only payment failure history | Match receipt and ZIP | docs/qa/admin01ah-evidence.json |
| SUPPORT-01EH | completed_published_exact_ci_verified_package_receipt_paired | PR #46 | Publication and credit support traces | Match receipt and ZIP | docs/qa/support01eh-integration-evidence.json |
| ADMIN-01AG | completed_published_exact_ci_verified_package_receipt_paired | Admin overview | Worker isolation and exact audit count | Match receipt and ZIP | docs/qa/admin01ag-evidence.json |
| WORKER-AUDIT-01 | completed_published_exact_ci_verified_package_receipt_paired | Worker failures | Transactional render and AI evidence | Match receipt and ZIP | docs/qa/worker-audit01-evidence.json |
| SUPPORT-01AD | completed_published_exact_ci_verified_package_receipt_paired | PR #45 | Job traces and safe reference copy | Match receipt and ZIP | docs/qa/support01ad-integration-evidence.json |
| DATA-01M | completed_published_exact_ci_verified_package_receipt_paired | Growth history | Workspace export and retention | Match receipt and ZIP | docs/qa/data01m-evidence.json |
| INTEGRATION-01K | completed_published_exact_ci_verified_package_receipt_paired | PRs 37-44 | Eight workspace features | Match receipt and ZIP | docs/qa/integration01k-evidence.json |
| CONTENT-01R | completed_published_exact_ci_verified_package_receipt_paired | Calendar | Keep one snapshot per request | Closed by run #517 | docs/qa/content01r-evidence.json |
| CONTENT-01Q | completed_published_exact_ci_verified_package_receipt_paired | Calendar | Detect changes between pages | Closed by run #512 | docs/qa/content01q-evidence.json |
| CONTENT-01P | completed_published_exact_ci_verified_package_receipt_paired | Calendar | Batch current render approvals | Closed by run #509 | docs/qa/content01p-evidence.json |
| CONTENT-01O | completed_published_exact_ci_verified_package_receipt_paired | Calendar | Bound publication history | Closed by run #504 | docs/qa/content01o-evidence.json |
| CONTENT-01N | completed_published_exact_ci_verified_package_receipt_paired | Calendar | Guard campaign ownership | Closed by run #497 | docs/qa/content01n-evidence.json |
| CONTENT-01M | completed_published_exact_ci_verified_package_receipt_paired | Calendar | Batch current claim reviews | Closed by run #494 | docs/qa/content01m-evidence.json |
| ADMIN-01AF | completed_published_exact_ci_verified_package_receipt_paired | Admin payments | Compare adjacent payment periods | Closed by run #492 | docs/qa/admin01af-evidence.json |
| UX-01P | completed_published_exact_ci_verified_package_receipt_paired | Workspace search | Restrict filtered SQL and check the paging boundary | Closed by run #491 | docs/qa/ux01p-evidence.json |
| UX-01O | completed_published_exact_ci_verified_package_receipt_paired | Workspace search | Validate matches and pagination before rendering | Closed by run #486 | docs/qa/ux01o-evidence.json |
| ADMIN-01AE | completed_published_exact_ci_verified_package_receipt_paired | Admin activity | Navigate adjacent UTC periods | Closed by run #483 | docs/qa/admin01ae-evidence.json |
| ADMIN-01AD | completed_published_exact_ci_verified_package_receipt_paired | Admin activity | Export daily reports with exact range counts | Closed by run #480 | docs/qa/admin01ad-evidence.json |
| ADMIN-01AC | completed_published_exact_ci_verified_package_receipt_paired | Admin reports | Recheck access and data before CSV export | Closed by run #477 | docs/qa/admin01ac-evidence.json |
| UX-01N | completed_published_exact_ci_verified_package_receipt_paired | Publication search | Verify the selected preparation before opening | Closed by run #474 | docs/qa/ux01n-evidence.json |
| UX-01M | completed_published_exact_ci_verified_package_receipt_paired | Workspace search | Protect paginated results and focus | Closed by run #469 | docs/qa/ux01m-evidence.json |
| ADMIN-01AB | completed_published_exact_ci_verified_package_receipt_paired | Provider activity | Show failure rate and coverage | Closed by run #468 | docs/qa/admin01ab-evidence.json |
| CONTENT-01L | completed_published_exact_ci_verified_package_receipt_paired | Calendar workflow verification | Confirm status without replay | Closed by run #459 | docs/qa/content01l-evidence.json |
| ANALYTICS-01G | completed_published_exact_ci_verified_package_receipt_paired | Analytics trends and CSV | Reconcile token coverage | Closed by run #458 | docs/qa/analytics01g-evidence.json |
| CONTENT-01K | completed_published_exact_ci_verified_package_receipt_paired | Calendar save verification | Check persisted values before retry | Closed by run #457 | docs/qa/content01k-evidence.json |
| CONTENT-01J | completed_published_exact_ci_verified_package_receipt_paired | Calendar pending changes | Guard navigation and workflow actions | Closed by run #448 | docs/qa/content01j-evidence.json |
| CONTENT-01I | completed_published_exact_ci_verified_package_receipt_paired | PR #35 and editor return | Content type, planning, workflow and context | Closed by run #447 | docs/qa/content01i-evidence.json |
| CONTENT-01G | completed_published_exact_ci_verified_package_receipt_paired | Calendar shortcuts | Plan draft dates and review revisions in editor | Closed by run #444 | docs/qa/content01g-evidence.json |
| INTEGRATION-01J | completed_published_exact_ci_verified_package_receipt_paired | Calendar PR #34 | CONTENT-01C through F and filter corrections | Closed by run #443 | docs/qa/integration01j-evidence.json |
| ADMIN-01AA | completed_published_exact_ci_verified_package_receipt_paired | Text AI pricing | Credit policy and provider rate coverage | Closed by run #442 | docs/qa/admin01aa-evidence.json |
| ADMIN-01Z | completed_published_exact_ci_verified_package_receipt_paired | Media configuration | Plans, edit support and invalid presets | Closed by run #439 | docs/qa/admin01z-evidence.json |
| ADMIN-01Y | completed_published_exact_ci_verified_package_receipt_paired | YouTube controls | Manual, scheduled and status checks | Closed by run #438 | docs/qa/admin01y-evidence.json |
| ADMIN-01X | completed_published_exact_ci_verified_package_receipt_paired | AI provider switches | Primary and fallback availability | Closed by run #437 | docs/qa/admin01x-evidence.json |
| ADMIN-01W | completed_published_exact_ci_verified_package_receipt_paired | Report availability | Queue navigation and refresh | Closed by run #436 | docs/qa/admin01w-evidence.json |
| ADMIN-01V | completed_published_exact_ci_verified_package_receipt_paired | Queue analytics preview | Verified admin rollout | Closed by run #435 | docs/qa/admin01v-evidence.json |
| INTEGRATION-01I | completed_published_exact_ci_verified_package_receipt_paired | Research R through T | Briefs, insights and exports | Closed by run #434 | docs/qa/integration01i-evidence.json |
| INTEGRATION-01H | completed_published_exact_ci_verified_package_receipt_paired | Research P and Q | Quality and citation traceability | Closed by run #433 | docs/qa/integration01h-evidence.json |
| INTEGRATION-01G | completed_published_exact_ci_verified_package_receipt_paired | Research K through O | Stacked PRs #29 to #31 | Closed by run #428 attempt 2 | docs/qa/integration01g-evidence.json |
| ADMIN-01U | completed_published_exact_ci_verified_package_receipt_paired | Optional queue analytics | Server flag and dated queue links | Closed by run #423 | docs/qa/admin01u-evidence.json |
| ADMIN-01T | completed_published_exact_ci_verified_package_receipt_paired | Admin analytics | Credits, failed jobs and audited users | Closed by run #420 | docs/qa/admin01t-evidence.json |
| ADMIN-01S | completed_published_exact_ci_verified_package_receipt_paired | Audit actor identity | Current account and unavailable users | Closed by run #417 | docs/qa/admin01s-evidence.json |
| ADMIN-01R | completed_published_exact_ci_verified_package_receipt_paired | User investigation | Actor audit and membership details | Closed by run #414 | docs/qa/admin01r-evidence.json |
| ADMIN-01Q | completed_published_exact_ci_verified_package_receipt_paired | Organization investigation | Scoped billing, credits, jobs and audit | Closed by run #409 | docs/qa/admin01q-evidence.json |
| ADMIN-01P | completed_published_exact_ci_verified_package_receipt_paired | Subscription plan history | Scoped applied updates with gaps | Closed by run #406 | docs/qa/admin01p-evidence.json |
| ADMIN-01O | completed_published_exact_ci_verified_package_receipt_paired | Published content | Unique items and revisions | Closed by run #405 | docs/qa/admin01o-evidence.json |
| ADMIN-01N | completed_published_exact_ci_verified_package_receipt_paired | Provider activity | Recorded attempts, jobs and cost coverage | Closed by run #404 | docs/qa/admin01n-evidence.json |
| ADMIN-01M | completed_published_exact_ci_verified_package_receipt_paired | Platform storage | Recorded sizes by media type | Closed by run #403 | docs/qa/admin01m-evidence.json |
| ADMIN-01L | completed_published_exact_ci_verified_package_receipt_paired | Subscription changes | Applied events and workspace churn | Closed by run #402 | docs/qa/admin01l-evidence.json |
| ADMIN-01K | completed_published_exact_ci_verified_package_receipt_paired | Recorded payments | Currency-specific invoice totals | Closed by run #401 | docs/qa/admin01k-evidence.json |
| DATA-01L | completed_published_exact_ci_verified_package_receipt_paired | Data governance integration | Workspace, audit and personal downloads | Closed by run #400 | docs/qa/data01l-evidence.json |
| ADMIN-01J | completed_published_exact_ci_verified_package_receipt_paired | Publishing activity | Six attempt statuses and totals | Closed by #399 | docs/qa/admin01j-evidence.json |
| MEDIA-01E | completed_published_exact_ci_verified_package_receipt_paired | Bounded response cancellation | Oversized provider responses | Closed by #386 | docs/qa/media01e-main-evidence.json |
| ADMIN-01I | completed_published_exact_ci_verified_package_receipt_paired | Daily render outcomes | Terminal jobs by UTC date | Closed by #385 | docs/qa/admin01i-evidence.json |
| ADMIN-01H | completed_published_exact_ci_verified_package_receipt_paired | Daily platform activity | Verified admin UTC chart and counts | Closed by #384 | docs/qa/admin01h-evidence.json |
| ADMIN-01G | completed_published_exact_ci_verified_package_receipt_paired | Read-only platform billing | Scoped subscriptions and invoice history | Closed by run #383 | docs/qa/admin01g-evidence.json |
| ADMIN-01F | completed_published_exact_ci_verified_package_receipt_paired | Platform totals | 6cb2a36 passed #382 across three jobs and 41 steps | Source ZIP and receipt paired | docs/qa/admin01f-evidence.json |
| ADMIN-01E | completed_published_exact_ci_verified_package_receipt_paired | Platform credit review and ledger | 9698f38 passed #378 across three jobs and 41 steps | Source ZIP and receipt paired | docs/qa/admin01e-evidence.json |
| ADMIN-01D | completed_published_exact_ci_verified_package_receipt_paired | Platform organization and user directory | e075c6f passed #373 across three jobs and 41 steps | Source ZIP and receipt paired | docs/qa/admin01d-evidence.json |
| EDITOR-01AO | completed_published_ci_verified_package_paired | Preserve distinct CJK selector layout and scene-cache identity without enabling variation rendering. | Implementation 422fb3c/run #340 and final db8403e/run #344 passed three jobs/41 steps; external ZIP/receipt paired. | Decoded frames and devices remain open; keep product render fail-closed. | packages/core/render-cache.ts; tests/render-cjk-selector-layout-cache.test.ts; docs/qa/editor01ao-evidence.json |
| EDITOR-01AP | completed_published_exact_ci_verified_package_receipt_paired | Decoded variation frames | Implementation #346 and final #348 passed, ZIP and receipt paired. | Production variations blocked | docs/qa/editor01ap-evidence.json |
| RESEARCH-01 | partial | Saved evidence and strategy lineage through J, reports, planner, scoring and traceability through Q, briefs and exports through T | Workspace evidence only | Live sources and independent factual review remain open | docs/qa/integration01i-evidence.json |
| SOCIAL-01 | partial_public | Official social OAuth and publishing: encrypted/revocable tokens, guarded dispatch, scheduler, platform variants and unknown-outcome recovery. | OAuth/refresh/revocation, guarded manual/scheduled dispatch, reviewed/configurable posting guidance and readiness endpoint are public. Capture runner reconstructed from verified public base and published at `73416a6`; own native CI run 38600843120 passed (205 unit / 14 HTTP / 8 browser / 5 recovery, 20 migrations, zero audits). Next: publish the local closure after approval, then real deployed readiness receipt, separately authorized live Google acceptance and full master acceptance. | Real configured deployment and authorized owner/admin session; official developer app/test account/callback/scopes and separately authorized live publishing. | docs/PUBLISHING.md; docs/DEPLOYMENT.md; docs/qa/social01-deployed-readiness-capture-evidence.json |
| ANALYTICS-01 | partial | Internal daily trends, AI usage coverage and CSV export | Connect authorized metrics with source and freshness evidence | SOCIAL-01 and live validation | docs/ANALYTICS.md and docs/qa/analytics01g-evidence.json |
| GROWTH-01 | partial | Experiments and controlled learning: A/B experiments, insights, recommendation history, brand overrides and governed feedback loop. | Trace recommendation to observed results/experiment; test insufficient-data and manual override behavior. | ANALYTICS-01 and AGENTS-01; adequate real history for effectiveness claims. | docs/GROWTH_ENGINE.md; docs/AI_AGENTS.md |
| BILLING-01 | needs_external_credentials | Ledger/reservations/review, plans/subscriptions, provider-neutral inbox, official Stripe SDK Checkout/Portal/signature/event mapping, durable invoice views and explicit refund/dispute/fraud/proration policy are verified locally. Remaining: real sandbox acceptance and provider-originated refund/dispute/fraud/proration evidence. | Native concurrent ledger tests and actual Stripe sandbox checkout/renewal/cancel/refund lifecycle; no real charge. | Stripe test keys/webhook secret and approved sandbox account are needed for actual lifecycle; native concurrent evidence needs a real PostgreSQL/Redis runner. | docs/BILLING.md; packages/core/billing.ts; packages/core/credits.ts; prisma/schema.prisma |
| ADMIN-01 | partial | Platform directory, totals, operations, credits, billing and daily activity | Payment comparisons and activity CSV reports. Historical revenue, revenue churn and audited management remain | Preserve role controls and immutable credits | docs/PLATFORM_ADMIN.md and docs/qa/admin01af-evidence.json |
| CONTENT-01 | ready_for_local_work | CONTENT-01A through R with consistent reads | Benchmark large workspace reads | Preserve approval and publication boundaries | docs/CONTENT_CALENDAR.md and docs/qa/content01r-evidence.json |
| NOTIFY-01 | ci_verified_integrated | Notifications, realtime status and telemetry | NOTIFY-01A through NOTIFY-01N and O are exact-source CI verified; O implementation d4681ba, continuity 463585b and final code reconciliation 071e8ea passed exact three-job CI with 41 required steps, with 35 unit and 6 browser cases locally verified. The docs closure 75f1552 also passed exact run 43932887305 across all three jobs and 41 required steps. | Closed for this bounded increment; review the next separately scoped NOTIFY-01 increment. | External delivery, durable/cross-process realtime, live/deployed/provider, remote durability/RPO-RTO and full-master acceptance remain open. | docs/NOTIFICATIONS.md; docs/NOTIFICATION_STREAM_ERROR_RECOVERY.md; docs/qa/notify01o-evidence.json |
| NOTIFY-01A | ci_verified_integrated | Durable tenant-bound in-app notifications from terminal render events (SUCCEEDED/FAILED/CANCELED): idempotent creation, authorized list/read/ack APIs, pagination, tenant isolation, role enforcement, duplicate and concurrency tests. | Branch CI and integrated main CI passed on 607b8fb/run42784451013; all three jobs and 41 steps. Native and Compose artifacts verified; browser artifact bytes uninspected. No external push/email delivery or realtime/SLO claim. | Backend only; no UX notification center, SSE/WebSocket or alert delivery. | docs/NOTIFICATIONS.md; docs/qa/notify01a-evidence.json; apps/api/src/notifications.ts |
| NOTIFY-01C | ci_verified_integrated | Integrated notification center, guarded polling/read actions and atomic low-credit/policy-review alerts; exact threshold boundary is covered. | Exact main commit `e4f74b4` / run 42875217657 passed all three jobs and every required step. | In-app only; external delivery/realtime/SLO/live acceptance remains open. | docs/NOTIFICATIONS.md; docs/qa/notify01c-final-ci-receipt.json |
| NOTIFY-01D | ci_verified_integrated | Billing/content lifecycle notifications and a tenant/role-scoped unread category summary. | Exact main commit `e6fbd33` / run 43030351133 passed all three jobs and every required step. | In-app only; external delivery/realtime/SLO/live acceptance remains open. | docs/NOTIFICATIONS.md; docs/qa/notify01d-evidence.json |
| NOTIFY-01E | ci_verified_integrated | Tenant/user-scoped notification category preferences with immutable audit updates, muted feed/summary defaults and explicit include/category overrides. | Exact main commit `121c63c` / run 43073695509 passed all three jobs and all 41 required steps: 431 unit, 77 HTTP, 68 browser, 5 recovery, 26 migrations, 44 readability, zero audits and 24 Compose phases. | In-app only; external delivery/realtime/SLO/live acceptance remains open. | docs/NOTIFICATIONS.md; docs/qa/notify01e-evidence.json |
| NOTIFY-01F | ci_verified_integrated | Accessible preference controls over the E endpoints; category checkboxes, explicit save, Back/Cancel/close discard and feed/unread refresh. | Exact final continuity commit `004aa8d` / run 43112150245 passed all three jobs and every required step: 430 unit, 77 HTTP, 68 browser, 5 recovery, 26 migrations, 44 readability, zero audits and 24 Compose phases. | External delivery/realtime/SLO, live/deployed/provider, remote durability/RPO-RTO and full-master acceptance remain open. | docs/NOTIFICATIONS.md; docs/qa/notify01f-evidence.json |
| NOTIFY-01G | ci_verified_integrated | Tenant/role-guarded SSE notification snapshots with a two-second change check, snapshot-only cursor/count payloads, 60-second connection bound and existing polling fallback. | Exact implementation commit a7c6e1c216678c36ba4ce225a4cb606dee321a49 / run 43129027400 passed all three jobs/every required step; package and external receipt are paired in the handoff. | No external delivery/realtime SLO, live/deployed/provider, remote durability/RPO-RTO or full-master acceptance is claimed. | docs/NOTIFICATIONS.md; docs/qa/notify01g-evidence.json |
| NOTIFY-01H | ci_verified_integrated | Bounded notification live-stream reconnect after transient EventSource failures with capped backoff and existing polling fallback. | Implementation 8cbfc41/run43303938997 and continuity b9178ce/run43307569387 passed all three jobs/every required step; package/receipt are paired and artifact byte/report auth gaps are recorded. | External delivery, durable/cross-process realtime, live/deployed/provider, remote durability/RPO-RTO and full-master acceptance remain open. | docs/NOTIFICATION_STREAM_RECONNECT.md; docs/qa/notify01h-evidence.json |
| NOTIFY-01I | ci_verified_integrated | Tenant-safe notification deep links acknowledge before opening supported same-workspace content/render/media/publication/billing destinations; unsafe paths fail closed and render targets are re-read through tenant-scoped API. | Exact implementation commit 1c00b201a7be10687a1f39897eb4d74f0155fa15 / run 43588517881 passed all three jobs and every required step; the portable source package and external receipt are paired, with artifact metadata recorded and the proxy/authenticated byte/report gap explicit. | External delivery, durable/cross-process realtime, live/deployed/provider, remote durability/RPO-RTO and full-master acceptance remain open. | docs/NOTIFICATION_DEEP_LINKS.md; docs/qa/notify01i-evidence.json |
| NOTIFY-01J | ci_verified_integrated | Bounded notification feed filtering and pagination | Existing list API category filter plus bounded 20-item pages, Load more, and summary-based unread badge; tenant/role/muting/read/SSE/deep-link behavior retained. Implementation 66d8782 / run 43636741527 and continuity 79323d0 / run 43639145310 passed all three jobs and 41 steps. | Closed for this bounded increment; review the next separately scoped NOTIFY-01 increment. | External delivery, durable/cross-process realtime, live/deployed/provider, remote durability/RPO-RTO and full-master acceptance remain open. | docs/NOTIFICATION_FEED_FILTERING.md; docs/qa/notify01j-evidence.json; apps/web/app/notifications-panel.tsx |
| NOTIFY-01K | ci_verified_integrated | Keyboard-safe notification center focus and dismissal | Dialog focus-on-open, explicit modal/heading semantics, Escape dismissal and bell focus restoration are implemented. Implementation 23d4f09 / run 43643899707 and continuity 0dfcd01 / run 43705123066 passed all three jobs and 41 required steps; package/receipt are paired outside the repository. | Closed for this bounded increment; review NOTIFY-01L. | External delivery, durable/cross-process realtime, live/deployed/provider, remote durability/RPO-RTO and full-master acceptance remain open. | docs/NOTIFICATION_ACCESSIBILITY.md; docs/qa/notify01k-evidence.json; apps/web/app/notifications-panel.tsx |
| NOTIFY-01L | ci_verified_integrated | Notification dialog focus containment and scroll isolation | Tab and Shift+Tab wrap within usable dialog controls; popover/feed overscroll is contained; browser regression added. Final reconciliation 3284732 / run 43712992722 passed all three jobs and 41 required steps; artifact metadata is recorded and the portable package/receipt are paired. | Review the next separately scoped NOTIFY-01 increment while preserving all prior notification assertions. | External delivery, durable/cross-process realtime, live/deployed/provider, remote durability/RPO-RTO and full-master acceptance remain open. | docs/NOTIFICATION_ACCESSIBILITY.md; docs/qa/notify01l-evidence.json; apps/web/app/notifications-panel.tsx; apps/web/app/globals.css |
| NOTIFY-01M | ci_verified_integrated | Filtered notification acknowledgement | Category-filtered Mark all as read sends the existing category query and refreshes only the selected feed; All categories preserves the workspace action. Implementation 00f97432, continuity fd1f025 and final reconciliation c47f18b passed exact runs 43752790194, 43755578622 and 43757868315 across all three jobs and 41 required steps; local 34/34 unit and 4/4 browser checks pass. | Closed for this bounded increment; review the next separately scoped NOTIFY-01 increment. | No schema/migration/provider/delivery/realtime/recovery change; production/live-provider, remote durability/RPO-RTO, deployed and full-master acceptance remain open. | docs/NOTIFICATION_FILTERED_ACKNOWLEDGEMENT.md; docs/qa/notify01m-evidence.json; apps/web/app/notifications-panel.tsx |
| NOTIFY-01N | ci_verified_integrated | Category unread state and acknowledgement retry safety | Existing summary.byCategory labels category filters; selected-feed unreadCount gates filtered read-all; failed unread acknowledgement keeps the panel open until retry succeeds. Implementation 58ef05d, continuity 3dc3a14, manifest 1055069 and final handoff 64d40ce passed exact runs 43864226369, 43865463216, 43865571801 and 43865708415 across all three jobs and 41 required steps; local 34/34 unit, 5/5 browser, API/web builds, formatting and diff checks pass. | No schema/migration/provider/delivery/realtime/recovery change; production/live-provider, remote durability/RPO-RTO, deployed and full-master acceptance remain open. | docs/NOTIFICATION_CATEGORY_ACKNOWLEDGEMENT_VISIBILITY.md; docs/qa/notify01n-evidence.json; apps/web/app/notifications-panel.tsx; tests/ui/notifications.spec.ts |
| NOTIFY-01O | ci_verified_integrated | Server-declared notification stream error recovery | Existing `notification-error` SSE events now close only the failed stream, show Reconnecting, clamp valid retry hints to the existing 1-30 second window, fall back safely for malformed hints and suppress duplicate timers; local API/web builds, 35/35 focused units and 6/6 browser cases pass with owned Redis 6391 and SMTP 1026. Implementation `d4681ba`/run `43881394742`, continuity `463585b`/run `43885421548` and final `071e8ea`/run `43891569037` passed all three jobs and 41 required steps. Superseded run `43889901466` stopped at pinned CJK-font installation; bounded retry/backoff in `scripts/install_test_cjk_fonts.py` fixed that environment failure. The final package/receipt are paired outside the repository. | No schema/migration/provider/delivery/realtime/recovery or tenant/role contract change; production/live-provider, external delivery, durable/cross-process realtime, remote durability/RPO-RTO, deployed and full-master acceptance remain open. | docs/NOTIFICATION_STREAM_ERROR_RECOVERY.md; docs/qa/notify01o-evidence.json; apps/web/app/notifications-panel.tsx; apps/web/app/notifications-stream.ts; scripts/install_test_cjk_fonts.py; scripts/verify-local.mjs; tests/notifications.test.ts; tests/ui/notifications.spec.ts |
| NOTIFY-01P | final_published_commit_ci_verified_package_paired | Text AI failure notification and exact tenant-safe job deep link | Exact final run 46417489926 on 684af7062b71067a583f843a8949e8fcf90d3e4c passed all three jobs and 41/41 required steps; package/receipt are paired outside the repository. | Production/live-provider, external delivery, remote durability/RPO-RTO, deployed and full-master acceptance remain open. | docs/NOTIFICATION_TEXT_AI_FAILURES.md; docs/qa/notify01p-evidence.json |
| DATA-01 | partial | Retention, deletion and export | Verified downloads, Growth history, personal profile and read-only retention review with CLI | Legacy caller migration, private media lifecycle, scheduled retention and deletion remain | docs/DATA_GOVERNANCE.md, docs/RETENTION_REVIEW.md and docs/qa/data01m-evidence.json |
| DATA-01A | ci_verified_integrated | Expanded NDJSON workspace export covers publication, billing, claim-review and social-connection metadata with secret stripping. Member revocation preserves financial/audit records and invalidates sessions; integrated owner guard closes branch authorization gap. | Branch CI and integrated main CI passed on 607b8fb/run42784451013; owner regression is included. Browser artifact bytes uninspected. Export does not embed private binary media; full legal erasure remains separate. | Review all later DATA branches separately against integrated main. | docs/DATA_GOVERNANCE.md; docs/qa/data01a-evidence.json; apps/api/src/operations.ts |
| DATA-01C | ci_verified_integrated | Locked tenant retention pruning with dependency-safe deletion and private-output preservation. | Exact main commit `e4f74b4` / run 42875217657 passed all three jobs and every required step. | No legal erasure, remote object reconciliation, live/deployed or full-master acceptance. | docs/DATA_GOVERNANCE.md; docs/qa/notify01c-final-ci-receipt.json |
| DATA-01D | ci_verified_integrated | Tenant audit query and tamper-evident NDJSON compliance export with bounded filtering, strict date validation and disconnect-safe temporary-file cleanup. | Exact main commit fe3c090 / run 42919208576 passed all three jobs and required steps. | No production compliance certification, remote durability or deployed acceptance. | docs/DATA_GOVERNANCE.md; docs/qa/data01f-evidence.json |
| DATA-01E | ci_verified_integrated | Tenant legal hold enable/inspect/release with immutable audit events and row-locked destructive-operation rechecks. | Exact main commit fe3c090 / run 42919208576 passed all three jobs and required steps. | No global infrastructure freeze or production regulatory certification. | docs/DATA_GOVERNANCE.md; docs/qa/data01f-evidence.json |
| DATA-01G | completed_published_exact_ci_verified_package_receipt_paired | Workspace governance | 86d2bae passed #381 across three jobs and 41 steps | Source ZIP and receipt paired | docs/qa/data01g-integration-evidence.json |
| DATA-01F | ci_verified_integrated | Bounded asset reconciliation and OWNER-only workspace erasure preserving immutable financial ledgers; all-candidate byte aggregation and transaction-safe legal-hold/in-flight guards are included. | Exact main commit fe3c090 / run 42919208576 passed all three jobs and required steps. | No remote backup durability, atomic cross-store PITR, live/deployed or full-master acceptance. | docs/DATA_GOVERNANCE.md; docs/qa/data01f-evidence.json |
| UX-01 | partial | Single-table filtered search and verified preparation details with keyboard recovery | Wider search domains, large-tenant performance, nested workspaces, other editors and accessibility remain. | Research authorization remains explicit. | docs/WORKSPACE_SEARCH_FOCUS.md and docs/qa/ux01p-evidence.json |
| POLICY-01 | ready_for_local_work | G owner/admin policy-management UI is locally verified (12 production browser cases); E/F rule engine/API and dispatch checks are retained. Semantic quality and platform policy gates: A bounded claim/evidence gate, evidence freshness, dispatch recheck and POLICY-01D official-source provenance are verified as dated records state. Broader semantics, brand/IP, other platforms and live acceptance remain. | Trace checks to evidence; unsupported claims blocked/escalated; policy/source freshness and override audit demonstrated. | Local contracts first; authoritative platform/source data and live pipeline for final tests. | docs/POLICY_ENGINE.md; docs/MASTER_SPEC.md sections 33–40 and 140 |
| CLOUD-01 | needs_execution_environment | Staging, real mail/storage and deployment: Private service identities, TLS/proxy, real SMTP delivery, private cloud bucket behavior, resource bounds and rollback operations. | Deployed-origin auth/tenant/upload/render/email checks plus operational evidence; restricted bucket and tested restore plan. | Authorized staging runner/host, private bucket, SMTP sender and domain/DNS as required. | docs/DEPLOYMENT.md; docs/SECURITY.md |
| SECURITY-01 | pending_dependency | SECURITY-01A tenant-scoped active-session listing/revocation is integrated on ab3b21f/run #336. Production auth/CSRF/CSP/parser/abuse/dependency review, concurrency/load and incident readiness remain. | Actionable reviewed findings and fixes; native load/latency/resource results on authorized test targets. | Implemented target features and authorized isolated/staging infrastructure; no paid scanner inherently required. | docs/SECURITY.md; docs/qa/security01a-evidence.json |
| A11Y-01 | automated_integrated_ci_verified_manual_gates_open | Full accessibility and device/media QA: Keyboard/focus/screen-reader/contrast/error-state audit, device/browser/font/language/media matrix. | Recorded accessibility/manual/browser results and fixes; existing responsive screenshots alone do not close this task. | Local tools and authorized test devices/environments as needed. | docs/DESIGN_SYSTEM.md; docs/TEST_STRATEGY.md; tests/ui |
| A11Y-01B | automated_ci_verified_manual_gates_open | Asset-library video/audio and storyboard preview names; asset editor immediate Escape/reopen focus race fixed. | Final b2c22a7/run #327 passed all three jobs/41 steps, 449 unit and 78 browser cases; four artifact ZIP hashes/CRCs and reports verified; paired external source ZIP/receipt. | Real assistive-tech, physical-device and deployed acceptance open. | apps/web/app/media-workspace.tsx; apps/web/app/content-workspace.tsx; tests/ui/media.spec.ts; docs/qa/a11y01b-evidence.json |
| MASTER-01 | pending_dependency | Full master acceptance and production decision: Understand → research → strategize → create → review → publish → measure → learn → improve, including billing/admin/recovery. | Every relevant subrequirement linked to actual code/test/live evidence; missing gates stay open until verified. | All applicable engineering tasks plus native/live/staging acceptance. | docs/MASTER_SPEC.md sections 149–161; docs/DEFINITION_OF_DONE.md |

## Checkpoint update rule

Keep these IDs stable. Split a large task into child IDs when implementing it, and record active work, exact next action, changed paths and test evidence in PROJECT_CHECKPOINT.json and SESSION_LOG.md. A configured endpoint, passing build, mocked response or future plan cannot close a native/live acceptance gate. Do not delete uncompleted requirements when reorganizing tasks.

Published EDITOR-01G to public `main` as `d9a205799e69725bd4642014f8aaeeea710e1b3f`;
tree `79c3d129f6c824e12163ef66b22c705d1ecfc0c3` matched all 187 local blob paths,
modes and SHAs. Actions run `37277131959` completed successfully.

Previous GitHub publication: EDITOR-01F commit `72b796d6d93ae5f5da475e3c33d021858131df1e`, tree `97e227fa6352de563f6e3d018704960f8e34264d`, Actions run `37228966502`.

Earlier GitHub publication: EDITOR-01E application commit `06e5da96ec4e811b0a95510247db25c3d54ac669` passed Actions run `37207895511`. Remote tree `092b502cca399cfe732d9743202f310b0c80d994` matched 185/185 local blob paths, modes and SHAs.
<!-- POLICY01D_NATIVE_CLOSURE_START -->
## POLICY-01D official YouTube source provenance publication and native CI — 2026-10-17 UTC

The approved 23-path source/config/docs/evidence/checkpoint payload is public on `main` at `d1651879dee580eed48c108f84bd24a7f3d242e5` (parent `972ca69b79809c47db1f12597931a3e965c57f31`, tree `3d85ca8f6d2c9fbeba5747a62060f3fa88e144e8`). Remote compare showed exactly 23 approved paths with no deletion or extra path, and the public tree matches the frozen locally verified tree.

Its own Actions run `39020625965` (#79), job `117361538915`, attempt 1 succeeded: 211/211 unit/export, 16/16 HTTP, 9/9 production browser and 5/5 recovery cases passed with zero failed/skipped/cancelled/todo; API/web builds, 21 fresh native PostgreSQL migrations, native Redis, populated upgrade/archive restore, 44 bounded English readability samples plus blank negative control, and both zero-vulnerability audits passed. Artifact `12097176336` is 6,192,778 bytes with digest `sha256:b329c1b12065453ab5fe42016a16c7ac51a4d0fb86e907a33d4a10111bfcd5e4`; downloaded bytes matched metadata, all 124 ZIP entries passed CRC, and all 211 unit receipts are unique.

POLICY-01D binds approval, manual/scheduled dispatch and readiness receipts to the maintained official YouTube source-manifest fingerprint `3959c5d7738b34e9e8c7b2bcf9193460dffc06f47f787782ae06a67575f8debf`. It fails closed on missing or mismatched version, fingerprint or review time. It does not fetch or hash remote page bodies, prove that every platform rule is complete, perform a live Google upload, prove deployed behavior, verify native PostgreSQL plus private-media restore, or complete master acceptance. POLICY-01 remains Partial. GitHub's Node-action/setup-java/Ubuntu migration notices and Redis/DEP0169 advisories were non-failing maintenance warnings; every workflow step passed. This 16-path closure payload is locally verified and unpublished pending separate approval; implementation is unchanged. See `docs/qa/policy01d-platform-policy-provenance-evidence.json`, `docs/qa/policy01d-platform-policy-provenance-native-ci-evidence.json` and `docs/qa/policy01d-platform-policy-provenance-native-unit-receipts.json`.
<!-- POLICY01D_NATIVE_CLOSURE_END -->

<!-- NOTIFY01G_CURRENT_START -->
## Current: NOTIFY-01G bounded notification live updates - 2026-11-12

NOTIFY-01G adds an optional tenant- and role-guarded Server-Sent Events snapshot stream. It emits only a change cursor plus total/unread counts, checks the existing muted/user/broadcast scope every two seconds and closes after 60 seconds. The notification panel refetches its guarded list when a snapshot changes, retains the existing 60-second polling fallback and exposes live/connecting/fallback state. Existing notification creation, read/unread actions, category muting, explicit preference saves, tenant/revision/security checks and migrations are preserved.

Exact implementation commit `a7c6e1c216678c36ba4ce225a4cb606dee321a49` / run `43129027400` (https://github.com/shlokagrawal13/organic-marketing-os/actions/runs/43129027400) passed all three CI jobs and every required step: 431 unit, 78 HTTP, 68 browser, 5 recovery, 26 migrations, 44 readability samples (36 standard plus 8 busy), zero production/full audit vulnerabilities and 24 Compose phases. The first G run's single browser routing failure was fixed by routing EventSource through the `/api` rewrite; the fresh run above is the acceptance run. Uploaded artifact names, sizes and SHA-256 digests are recorded in `docs/qa/notify01g-evidence.json`; artifact bytes/reports remain uninspected because the download path is proxy403-blocked, while upload digests and CI logs were verified.

The portable source package is `C:/Users/shlok/Desktop/organic-marketing-os-project-files/organic-marketing-os-notify01g-final.zip` and the paired external receipt is `C:/Users/shlok/Desktop/organic-marketing-os-project-files/notify01g-final-ci-receipt.json`. CI verifies owned fixtures and does not deploy. This bounded increment does not add email, SMS, mobile push, cross-process fan-out, durable replay or a realtime delivery SLO; production/live-provider, remote durability/RPO-RTO, deployed and full-master acceptance remain open. Preserve real services, credentials, volumes, Antigravity worktrees and the uncommitted `apps/web/next-env.d.ts`.
<!-- NOTIFY01G_CURRENT_END -->

