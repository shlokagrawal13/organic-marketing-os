# Platform administration

Workspace Alerts, Operations and AI status use the same worker heartbeat rules as Platform Operations. Timestamps must be positive epoch milliseconds written as decimal digits. A heartbeat expires at 30 seconds. Clock skew up to 60 seconds ahead is tolerated. Invalid timestamps cannot suppress a backlog warning.

Read this alongside [`docs/PRODUCT_OPERATIONS_GUIDE.md`](PRODUCT_OPERATIONS_GUIDE.md) and [`docs/BILLING.md`](BILLING.md).

## Reading queue depth and storage coverage

Database counts and oldest job dates for Health come from one repeatable-read snapshot. Worker heartbeats and provider checks are separate observations. The browser verifies the applied window, queue totals, stalled counts and oldest creation dates before enabling queue links. A mismatched report is hidden until a successful retry.

With queue reporting enabled, Health adds the three database counts using exact integer arithmetic. Each meter compares one queue with the total still queued among jobs created in the selected UTC dates. Open its button to inspect the matching jobs. An empty selection has a zero total and no shares. An unavailable report omits the total. A retry keeps the original creation date, so this snapshot cannot establish waiting time or historical backlog.

In Storage, expand **Size coverage** to compare measured references with all references of each type across workspaces. A recorded zero-byte file counts as measured. A group with only missing sizes shows zero coverage. A group with no references has no denominator and no meter. The table still compares known bytes. Shared objects can be counted more than once and untracked versions are absent.

## Text AI routing policy

In Overview, read **AI providers** to see the configured quality tier, allowed plans and capabilities of each text route. For example, a route that allows Growth but lacks the scene capability cannot handle scene jobs for Growth. Task requirements, request caps and current provider health can further restrict selection. Use Activity to investigate recorded attempts.

The view reads the existing platform health response. It shows pricing completeness and keeps provider rates private. Invalid policy lists prevent the health report from displaying misleading access information. Live connectivity and the configuration of a separate worker still need independent verification.

## Text AI request caps

Overview reads the API instance's routing configuration using the same parser as the text job worker. Free, Starter, Growth and Self-hosted each use their plan override when nonempty, otherwise the global setting. A missing or empty global value means no configured cap. A valid zero is shown explicitly. Negative or nonfinite settings show an invalid state without exposing their raw values. Invalid overrides do not fall back to the global cap.

The router checks the estimated maximum cost of each candidate against the applicable USD cap. A candidate with no estimate cannot pass a configured cap. This is a read-only configuration report. It cannot verify a separate worker's environment, establish actual spend or enforce a cumulative budget.

## Render feature flags

On Overview, expand **Render feature flags** to see the API instance's current settings for the outline scripts registered in `packages/core/render-scripts.ts`. Refresh reads them again independently of the date range. Only the exact string `true` enables a script. Unset, empty and `false` mean disabled. Other values are invalid and remain disabled. Older API responses without this report show settings unavailable.

The verified platform admin endpoint returns only script names and status codes. This view cannot change configuration or establish that fonts, language selection, shaping and render workers are ready. Existing text and variation selector checks still apply.

## Audit prefixes and job filters

Action prefix is a case-sensitive literal prefix. Underscores, percent signs and backslashes match those characters in the recorded action. Counts, cursor lookup and page reads use the same escaped predicate. For example, the underscore in `data.legal_hold` matches only an underscore.

Before displaying an audit or job page, the UI checks organization, UTC dates, newest-first order and page boundaries. Audit rows must match the actor and action filters. Job rows must belong to the selected queue and match the status and stalled filters. A mismatch hides the page and offers retry. Health summaries are independent of those record filters.

## Directory and credit review pages

Before display, directory pages check the requested page size and the current verification or erasure filter. Credit pages check the selected organization, UTC creation dates, descending creation time and the active view's filters. Reservation state and readiness apply to reviews. Entry kind and source apply to the ledger.

Both views reject duplicate IDs, repeated anchors and continuations that do not identify the last row of a full page. The UI requests 20 records. The directory API continues to support other valid page sizes. Retry re-reads the same scope. These display checks supplement the API's access controls. No credit entry or reservation is modified.

## Billing history pagination

The admin UI checks each page before display. Invoice and subscription pages have at most 20 records, and plan changes have at most 10. A continuation requires a full page. Creation times and plan observation times must run newest first, with ties allowed. Invoice and subscription IDs must be unique within the page.

Billing lists reject a continuation that points back to any cursor on the current path. When the response includes row IDs, a previous cursor cannot reappear as a row either. Plan changes omit record IDs, so only their continuation can be checked against earlier cursors. Retry repeats the same request. Previous shortens the path and Refresh starts over. These checks cannot detect every change between separately fetched pages.

## Authority Model

Platform overview and operations endpoints reuse `PlatformGuard` from `apps/api/src/credits.ts` behind global `AuthGuard`:

- An authenticated session (`mos_session` cookie) is required (`401 Unauthorized` otherwise).
- `req.userId` must appear in `PLATFORM_ADMIN_USER_IDS`.
- The user record in PostgreSQL must have a non-null `verifiedAt` timestamp.
- A verified allowlisted account can use the platform endpoints even without workspace membership. Other callers, including workspace owners and administrators without platform authority and unverified allowlisted accounts, receive `403 Forbidden`.

## Read-Only Overview Endpoints

All `ADMIN-01A` endpoints live under `/api/platform/overview` and accept HTTP `GET` only (`POST`, `PATCH`, and `DELETE` are unrouted and perform no state changes).

1. `GET /api/platform/overview/summary`
   - Aggregate platform counts across organizations, erased workspaces, organizations under active legal hold (`data.legal_hold.enabled` newer than `data.legal_hold.released`), users, verified/unverified accounts, active memberships, billing subscriptions, credit balances, and AI/render/media job totals.
2. `GET /api/platform/overview/organizations`
   - Cursor-paginated (`cursor` UUID, `take` `1..100`, default `25`) ordered deterministically by `(createdAt desc, id desc)`.
   - Supports `search` (case-insensitive organization name substring, max 120 chars) and `erased` (`true` or `false`). Unknown query parameters or invalid bounds return `400 Bad Request`.
   - Returns safe metadata, erasure and legal-hold flags, resource counts, credit balance summary, and plan/status subscription metadata without provider customer/subscription IDs.
3. `GET /api/platform/overview/organizations/:organizationId`
   - Validates UUID (`400 Bad Request`) and existence (`404 Not Found`).
   - Returns detailed read-only organization overview metadata, legal hold timestamp metadata, `pendingInvitationCount`, `memberListTruncated`, and bounded member summaries (up to 100 members).
4. `GET /api/platform/overview/users`
   - Cursor-paginated (`cursor` UUID, `take` `1..100`, default `25`) ordered deterministically by `(createdAt desc, id desc)`.
   - Supports `search` (name or email case-insensitive substring) and `verified` (`true` or `false`).
   - Exposes verification flags, `platformAdminConfigured` / `platformAdminEligible` state, `membershipCount`, and bounded workspace membership previews (up to 25 memberships per row).
5. `GET /api/platform/overview/users/:userId`
   - Validates UUID (`400 Bad Request`) and existence (`404 Not Found`).
   - Returns user overview metadata, bounded workspace memberships (up to 100), and `activeSessionCount`.

## Sensitive-Field Redaction & Tenant Privacy

`packages/core/platform-admin.ts` enforces strict allowlist DTO projections (`sanitizePlatformOrganizationSummary`, `sanitizePlatformOrganizationDetail`, `sanitizePlatformUserSummary`, `sanitizePlatformUserDetail`) backed by explicit Prisma `select` projections. The overview layer never reads or emits:

- `User.passwordHash`, `Session` rows/hashes, `AuthToken` rows/hashes
- `Invitation` email addresses or `tokenHash`
- `SocialConnection` external account IDs, labels, or OAuth token ciphertexts (`accessTokenCiphertext`, `refreshTokenCiphertext`)
- `BillingSubscription` / `BillingInvoice` provider identifiers (`provider`, `externalCustomerId`, `externalSubscriptionId`, `externalInvoiceId`, `hostedInvoiceUrl`, `invoicePdfUrl`, `lastEventId`)
- Workspace creative or private data (`BrandBrain`, `ResearchRecord`, `ContentItem` hooks/bodies/scenes, `AIJob` prompts, `RenderJob` snapshots/keys, or raw `AuditLog.detail` text)

## Current Limitations (`ADMIN-01A` Scope)

- The overview helps administrators investigate an account. Role changes, suspension, plan changes and feature controls remain open.
- Overview reads leave the workspace `AuditLog` unchanged. Platform read access relies on HTTP request logging.

## Platform Operations, Queues & Redacted Audit Overview (`ADMIN-01B`)

Bounded **`ADMIN-01B`** read-only platform operations slice registered in `PlatformAdminModule` under `/api/platform/operations` behind `AuthGuard` and `PlatformGuard`:

- `GET /api/platform/operations/health`
  - Reports PostgreSQL/Redis readiness, live worker heartbeats (`worker:heartbeat`, `render:heartbeat`, `media-generation:heartbeat`, 30-second freshness window), configured AI provider roles/models with `RedisProviderHealthStore` circuit health (explicitly setting `liveProvidersVerified: false` without exposing secrets or provider URLs), cross-tenant queue totals and stale/stuck job counts (`60`-second heartbeat cutoff across `AIJob`, `RenderJob`, and `MediaGeneration`), `PublicationSchedule`/`PublicationAttempt` counts, open `CreditReservation` backlog (`RESERVED`/`REVIEW`), `BillingSubscription`/`BillingEvent` counts, `AuditLog` counts, and PostgreSQL-grouped `AIUsage` spend totals & `(aiProvider, model, qualityTier)` breakdown within optional ISO-8601 timezone-offset `startDate`/`endDate` bounds.
- `GET /api/platform/operations/jobs`
  - Cursor-paginated (`cursor` UUID, `take` `1..100` defaulting to `25`) operational inspector across `domain` ∈ `ai | renders | media | publications | reservations` with domain-checked `status` filters, `onlyStuck=true` filtering for `ai`/`renders`/`media`, optional `organizationId` filtering (`404 Not Found` if missing), and empty-page isolation for missing or cross-filter cursors.
- `GET /api/platform/operations/audit`
  - Cursor-paginated cross-tenant `AuditLog` metadata inspector filterable by `organizationId` (`404` on unknown org), `actorId`, `action` prefix, and `startDate`/`endDate`.
- Sensitive-field redaction (`packages/core/platform-operations.ts` + `findForbiddenPlatformOpsFields`): omits prompts, hooks, bodies, inputs, outputs, render snapshots, storage object keys, run tokens, request hashes/keys, OAuth/upload ciphertexts, external Stripe IDs, webhook payloads, raw job error text, and raw `AuditLog.detail` text/JSON (`hasError` / `hasDetail` booleans only).
- Read-only endpoints reject `POST`/`PATCH`/`DELETE` (`404`) and write zero `AuditLog` entries; ADMIN-01C adds the read-only operations view. Management actions remain separate. QA evidence is recorded in `docs/qa/admin01b-evidence.json`.

### Integrated behavior in INTEGRATION-01F

A cursor must match the requested domain and all active filters, including dates, status and stale-only selection for jobs, and actor and action filters for audit records. A mismatched cursor returns an empty page with no next cursor. Counts still describe the filtered set. Out-of-range heartbeat timestamps return an unavailable reading. If any AI usage entry in a group lacks a price, its model and the overall spend return a null estimatedCostUsd and report unpricedEvents. A known zero stays zero. See docs/qa/integration01f-evidence.json.

## ADMIN-01C platform operations dashboard

Open **Platform operations** from the sidebar or the first workspace setup screen. The entry appears only for a verified account after a positive `GET /api/platform/access` decision. The navigation entry is independent of the workspace role. The separate **Workspace health** view stays tenant-scoped.

- **Overview** shows worker heartbeats and database and Redis readiness at check time. Queue, usage and audit counts cover the selected UTC dates. Credits currently held and current subscription totals always span all dates. Provider records describe stored attempts and cooldowns. Live connectivity remains unverified.
- **Jobs** includes five domains. Select a queue, failure count or stalled count from Overview. A stalled filter only applies to eligible active states. A new domain resets incompatible filters.
- **Audit log** accepts an organization UUID, actor UUID and action prefix. Record details include IDs for support. Raw audit details, prompts, storage keys, credentials and job errors stay hidden.
- **From** and **Through** include the entire UTC day. The selected period applies to the overview, job queues and audit log. Directory views use independent filters. The queue and audit lists display 20 rows per page. Changing filters or refreshing discards the cursor chain. Retry repeats the failed page.

The API checks the verified allowlist on every operations request and sets private, no-store cache headers for platform routes. A 401 or 403 clears the entire panel. The UI stores no operational data in browser storage. The API remains read-only. The isolated browser harness supplies one random test user ID to its API process only and creates that account during the test. See docs/qa/admin01c-evidence.json.

## ADMIN-01D organization and user directory

Under **Platform operations**, open **Organizations** or **Users**. Both views use the existing guarded overview endpoints. A verified, allowlisted administrator can also open them from workspace setup without joining a workspace.

- Search organization names or user names and email addresses. Search ignores case and trims surrounding spaces. A percent sign, underscore or backslash matches the actual character. The limit is 120 characters.
- Filter organizations by erasure and users by email verification. Each page contains up to 20 records. Changing a filter or refreshing closes the open record and restarts pagination. Refresh keeps the filters. Switching directories clears them.
- Activate a row by mouse or keyboard to load its details. Only one row opens at a time. Organization details show legal hold, plan, credits, resource counts, pending invitation count and member roles. User details show verification, platform eligibility, active session count and workspace memberships. When there are more than 100 entries the screen shows how many are visible.
- A page change moves keyboard focus to the results. Typing in search retains focus. Retry repeats the failed request. A missing record can be checked again by refreshing. A denied or expired session removes all visible platform data.

The client keeps only fields it uses, rejects a detail with the wrong ID and ignores obsolete reads. Browser storage does not retain directory results. Session tokens, password hashes, payment provider identifiers, invitation addresses and audit payloads remain private. No account, membership, credit or billing write is part of the directory. See docs/qa/admin01d-evidence.json.

## Credit review

Open **Platform operations** and choose **Credit review**. Reservations initially show work in REVIEW. Select Ready or Blocked to narrow this queue. Totals cover all states for the chosen organization and inclusive UTC dates. The count beside Reservations reflects the additional filters. Ready describes the current job state and grants no permission to spend or release credits.

Expand a row for the latest state, account balance, work status, provider outcome, cost and recorded decisions. Unknown and zero have different meanings. AI estimates require a price for every usage event. A provider outcome may still be unknown even when a price exists. Refresh after any external change.

The Ledger view keeps the organization and dates and applies its own source and entry kind filters. Net changes cover all matching entries across pages. Each balance belongs to its own organization immediately after that entry. Only the reservation's own reserve and settlement operations appear in its history. Admin and billing operation keys take precedence over reference prefixes.

The guarded GET routes are `/api/platform/credits/reservations`, `/api/platform/credits/reservations/:id` and `/api/platform/credits/entries`. Lists request 20 records at a time. Detail includes at most 50 ledger entries and the latest 20 resolution audits. These reads omit free-text reasons, raw references, provider errors and transaction keys. Existing adjustment and resolution tools are separate.

## ADMIN-01F platform totals

Choose **Platform operations / Totals** to see the latest figures across all dates. The UTC time shows when the API generated the response. Use **Refresh** to request a new one. The dates in Overview do not restrict these figures.

Organizations include erased workspaces. Active memberships count relationships, so one person can contribute several memberships. Active subscriptions include trials. Available and reserved credits are separate balances. Job totals include every recorded status.

Open verified users, unverified users or erased organizations to see the corresponding directory filter. Opening a job queue clears the previous date, organization and status filters. The destination button receives focus. The legal hold number is a count only.

The view uses the existing guarded GET summary endpoint. It discards unknown fields, rejects inconsistent totals and shows Retry when a response cannot be used. A denied request closes the platform panel. The view has no write actions.

## ADMIN-01BF billing configuration

In Overview, **Billing configuration** shows the Stripe mode on the current API instance. A local override label means the Stripe client targets a loopback address. The separate signed test webhook is configured when its secret meets the same minimum length as the signature verifier. An empty value disables that test webhook. A nonempty short value is invalid.

This read-only panel uses the Stripe startup parser without constructing a client. Invalid Stripe configuration still prevents API startup. The report handles invalid settings if configuration changes in a running instance. An older API with no report shows unavailable. No key, signing secret, price identifier, address or raw configuration error is included. Check provider connectivity, delivery and settlement separately.

## ADMIN-01BE invoice processing history

In Billing, open Invoice history, expand Invoice details and select **View event timeline**. The newest recorded processing attempt comes first. Failed attempts can precede a successful retry. A missing history can mean attempts were never recorded. These records describe application processing and cannot establish cash settlement or a refund.

The read-only webhook-attempts endpoint accepts the internal invoice ID with its organization ID. It rejects a simultaneous event ID. In one repeatable-read transaction the API resolves the invoice, checks that the linked invoice.paid event belongs to the same organization and provider, then confines cursor lookup and attempts to that event. Invalid links return a generic error. The existing invoice list omits provider references, URLs and event payloads. The browser checks the invoice and organization on each result, including empty pages, and rejects unexpected event types or mixed event IDs.

## ADMIN-01BD credit reversal page totals

In Billing, choose an organization and open **Credit reversals**. Each page reports how many events matched the credit ledger. The two subtotals count only verified product credits removed for refunds and expiry. When no events match, amounts stay hidden. When some match, zero for a category means no verified removal in that category on this page. Check excluded events individually. A missing amount can indicate incomplete or inconsistent evidence.

Changing pages recomputes both subtotals. Changing organizations clears the old result. The browser rejects unexpected tenant IDs, invalid cursor boundaries, duplicate events and rows outside descending receipt time and ID order. The figures cover the visible page only. Use the payment provider for cash refund confirmation.

## ADMIN-01AM product credit reversals

Under Billing, select an organization and expand **Credit reversals**. The read-only panel shows applied refund and expiry events across all dates. Each event opens its recorded processing timeline. An unavailable match means the amount cannot be verified. Never interpret it as zero, or treat a product credit adjustment as confirmation of a cash refund.

Credit reversal and plan history responses echo the applied `take` (default 20) and include `cursor` only when supplied. The Admin UI requests 10 rows and checks both values before displaying any page, including empty results. Retry repeats the same read.

GET /api/platform/billing/credit-reversals requires verified platform access and an organization UUID. The endpoint reads only processed, applied events from the signed test adapter. Stripe does not currently map these types. Event receipt time and internal ID determine descending order. The cursor must belong to the same filtered scope. The API bounds pages to 50 rows and the panel requests 10.

One repeatable-read snapshot matches the normalized event identity, provider timestamp, type and tenant against the stored row, then checks the exact operation key, negative available delta, zero reserved delta, absent actor and reference on the same organization's adjustment. The API withholds provider IDs, keys, raw payloads, references and errors. It relies on signature verification at ingestion. It cannot reverify raw signatures or initiate refunds.

## ADMIN-01AL event timeline

Use **View event timeline** on a current failure or a recorded attempt. The panel loads ten attempts at a time, most recently recorded first. Close it with the same button. Changing organization clears the panel. An empty view can mean an older event has no recorded attempts or its assignment has changed.

The optional eventId UUID on GET /api/platform/billing/webhook-attempts narrows both the cursor lookup and results inside the existing snapshot. The browser checks every returned event ID against the selected record. The timeline is read-only and cannot trigger retries or confirm settlement.

## ADMIN-01AK processing history

Open **Unassigned webhook history** under Billing or enter an organization ID to review that organization's history. Each processing outcome shows the internal event ID, kind and recording time. Failed means processing failed. Ignored means processing completed without applying the event. Applied indicates an internal change. Verify settlement separately.

The platform-only GET /api/platform/billing/webhook-attempts endpoint uses the same organization and page size parameters as webhook failures. A repeatable-read snapshot binds the cursor and attempts to the event's current organization. A successful retry may move the entire history from unassigned to assigned. Refresh after a scope change. Results use descending insertion sequence, independent of the invoice date filter.

Migration 29 starts an empty history. Processed outcomes commit with the billing transaction. After rollback the failure record commits with the guarded failure update. Invalid signatures, conflicting payloads and already processed replays are excluded. A database outage or process interruption can leave a gap. No attempt data is reconstructed. Only recorded outcomes are shown, with no raw errors, external identifiers or provider calls.

## ADMIN-01AJ billing webhook processing failures

Under Billing, expand Unassigned webhook failures to see failed events without a recorded organization. Enter an organization ID to switch to failures assigned to that organization. The list spans all dates, independent of subscription and invoice status filters. A webhook processing failure alone cannot establish a payment outcome.

GET /api/platform/billing/webhook-failures requires platform access. Omitting organizationId selects only unassigned records. The optional cursor must reference a still-failed event in the same scope. Results follow receipt time and internal ID descending, with take from 1 to 50 and ten entries per UI page. The response contains only allowlisted event types, receipt times and internal IDs. Unknown types appear as other. Payloads, external IDs and error messages stay private. There is no retry or billing mutation action.

Only current FAILED inbox rows are visible. Successfully reprocessed events leave this list. Earlier attempts and requests rejected before insertion cannot be reconstructed from the current inbox.

## ADMIN-01AH payment failure history

In Platform operations, open Billing and enter an organization ID or use View billing from Organizations. Expand Payment failures to see events even when no subscription or invoice is listed. The panel covers all dates regardless of the status and creation filters on the main list. Each event shows its internal ID, the provider's reported time and the time the system received it. Multiple failures can refer to the same invoice. A later successful payment may exist.

GET /api/platform/billing/payment-failures requires platform access and an organizationId. It returns only processed, applied invoice.payment_failed events for that organization, ordered by receivedAt and then internal ID descending. The API accepts take from 1 to 50 (default 20) and an optional matching cursor. The UI requests ten at a time. Provider IDs, payloads and failure messages stay private. This read does not change credits or contact a payment provider.

## ADMIN-01G billing investigation

Open **Platform operations** and select **Billing**. Subscriptions shows the current record per organization. Expand a row to inspect period dates and the cancellation flag. **View invoices** opens the organization's invoice history and clears date and status restrictions. Switching manually between views keeps the organization and dates and resets status.

Filters apply to the record creation date in UTC, including the whole end day. A subscription may have changed since it was created. The stored record does not reconstruct past plan changes. Invoice history covers recorded invoices only. A failed payment notification may exist without an invoice record.

Each amount uses the stored minor units. USD values are in cents. Unknown means no amount was recorded. The display preserves zero. A status outside the recognized set appears as Other. There are no payment, adjustment or refund actions.

The GET endpoints `/api/platform/billing/subscriptions` and `/api/platform/billing/invoices` require the verified platform allowlist. The dashboard requests 20 rows. The API accepts 1 to 50. Both sort by creation time and ID descending, reject cursors outside the current filters and return private, non-cacheable responses. Invoice links, provider IDs, event bodies and errors are excluded from the projection. An expired session or lost access closes the panel.

## ADMIN-01H daily activity

Verified platform administrators can open Activity in Platform operations to compare new users, organizations and content items across 1 to 90 UTC days. The table gives exact counts alongside bars on a common scale. Select the last 7, 30 or 90 days or apply a custom range. The caption identifies the applied dates while editing. Today is partial. A day with no matching rows shows zero.

GET /api/platform/overview/activity requires start and end as inclusive YYYY-MM-DD dates through today. One SQL statement groups stored records by UTC creation date, including content drafts. The response contains counts only. Deleting rows can change earlier totals. These counts do not measure active users, publication or retention.

## ADMIN-01I daily render outcomes

Verified platform administrators can select Render outcomes in Activity to compare succeeded, failed and canceled jobs by UTC completion day. The chart preserves the selected dates and lists jobs missing completion times separately. Each stored job contributes once. A failed job followed by a successful retry contributes one failure and one success, even when both belong to the same content item. Queued and running jobs are excluded.

GET /api/platform/overview/render-activity accepts the same 1 to 90 inclusive UTC days as activity. The undatedAllTime count covers all stored terminal jobs with no completion time, regardless of the selected dates. The chart never substitutes creation time. Deleted jobs can change historical counts.

## ADMIN-01J publishing activity

Verified platform admins can open Activity and select Publishing to see current attempt statuses by UTC creation day. Outcomes and unresolved attempts have separate charts and range totals. Outcomes show confirmed, rejected and blocked attempts. Unresolved attempts show reserved, submitting and unknown. Unknown means a post may already exist. This view never dispatches or retries an upload.

GET /api/platform/overview/publishing-activity accepts the existing inclusive 1 to 90 day range. Like workspace analytics, each stored PublicationAttempt counts once by createdAt. A later confirmation replaces the unknown status on the original day. A retry with a new attempt counts separately. Schedules without attempts do not count. A confirmation does not establish public visibility or a unique content count.

## ADMIN-01K recorded payments

Verified platform admins can compare recorded paid invoices and amounts in one currency across up to 90 UTC days. Activity shows exact minor units and counts incomplete records separately. Open Activity, select Payments and apply a three-letter currency code. USD is the initial selection. Each column has a separate scale. The heading shows the applied currency while editing.

GET /api/platform/overview/payment-activity accepts inclusive start and end through today and one uppercase three-letter currency. The verified platform guard and private cache policy apply. A single query groups current PAID invoice rows by stored UTC creation day. Zero amounts count. Other valid currency rows are counted separately from incomplete rows with missing or malformed codes or missing amounts. Codes are normalized by case without a currency registry or conversion. Missing days show zero. Totals must remain safe integers.

### ADMIN-01AW payment averages

Payments shows how many UTC days have at least one included paid invoice and the mean amount per included invoice for the selected currency. A recorded zero counts as an invoice. Days with no included invoices contribute neither amount nor count. Other currencies and incomplete records remain excluded.

Divide the sum of the daily minor-unit amounts by the sum of daily invoice counts to reproduce the average from CSV. The comparison subtracts the exact fractions before rounding to hundredths of a minor unit. A nonzero difference that rounds to zero keeps its direction. A period with no included invoices has no average and cannot produce a change.

The invoice records lack a settlement timestamp and refund ledger. The current subscription and plan do not provide historical prices, discounts, quantities and billing intervals for each day. This view cannot establish net revenue or historical MRR.

## ADMIN-01L subscription changes

Verified platform admins can see scheduled cancellations, withdrawals and ended subscriptions by UTC provider event date. The churn summary counts workspaces active at the start and canceled at the end, using known states from applied billing events. Open Activity and select Cancellations. GET /api/platform/overview/cancellation-activity accepts inclusive start and end dates covering 1 to 90 UTC days through today. The response contains private aggregates only.

The query takes the last processed, applied subscription event before the range for each workspace and orders later changes by provider time and event ID. Scheduled counts a new period-end flag. Withdrawn counts a cleared flag while the subscription continues. Ended counts entry into CANCELED, including a cancellation delivered as a status update. Repeat states do not count. A cancellation or schedule without prior history and an unreadable state count as unclassified.

### ADMIN-01AV opening cohort outcomes

For workspaces active at the start, the report separates ACTIVE at close (including reactivations), CANCELED, other recognized states and unreadable closing states. Unreadable closings are counted once per workspace. Unclassified changes count events, so the two figures may differ. Neither past-due nor paused workspaces count as canceled or active at close.

The existing API field `activeAtStart` and CSV column `cohort_active_at_start` remain the eligible denominator. Add `unknownAtEnd` (CSV `cohort_unknown_at_end`) to recover the full known opening count. The new `activeAtEnd` (CSV `cohort_active_at_end`) measures the active subset of that opening cohort. Both fields are required for comparisons and export. Refresh the client and API together.

The denominator includes workspaces with an ACTIVE opening state and known closing state. Only CANCELED at close counts in the numerator. Reactivation can remove a workspace from that numerator even when the daily table still includes an ending. An empty denominator displays unavailable. Trials and other non-active opening states are excluded from the cohort. Late events or missing history can change these metrics. They do not establish revenue churn, individual customer counts or historical MRR.

## ADMIN-01M recorded storage

Verified platform administrators can review retained media references, recorded bytes and missing sizes for seven groups under Platform operations > Storage. Physical bucket usage remains unverified. GET /api/platform/overview/storage takes no query parameters and returns private aggregates in a single SQL snapshot. It exposes no identifiers or storage keys.

Active and archived assets and scene cache rows contribute recorded sizes. Render output references count whenever an output key remains, including on failed jobs. An output size with no key is ignored. Thumbnail, caption and unattached staged generation references lack a recorded size. Attached generated media counts through its asset. Null and negative sizes are unknown. A recorded zero remains zero. Exact byte sums travel as decimal strings.

The view counts references without deduplicating physical objects. It does not read S3, calculate billing or estimate reclaimable space. It excludes untracked objects and historic object versions. Refresh repeats the guarded read.

## ADMIN-01N provider activity

Verified platform administrators can inspect text AI attempts and media jobs in Activity > Providers. Unknown outcomes and missing costs remain explicit. Only safe provider labels and aggregate results are returned. GET /api/platform/overview/provider-activity accepts start and end dates covering 1 to 90 inclusive UTC days through today. The read requires a verified platform administrator. It never calls a provider.

Each stored AIUsage record counts as one attempt on its creation date, including fallback and retry attempts. Primary and fallback are routing slots whose configured vendor can change. Unknown outcomes take precedence over success or failure. Text costs are estimates.

Media counts jobs created in the period by current outcome. Jobs still queued, submitting, pending or awaiting output processing count as in progress. Canceled and uncertain jobs are separate. Only actualCostUsd contributes to media costs. A job may have failed before submission. These counts cannot establish a vendor outage.

A missing, negative or nonfinite cost makes the group total unknown. Recorded zero remains zero. Other text and media provider labels are grouped separately. No raw model, request ID, URL, error, configuration or tenant identifier is returned. Today is partial and status changes can revise historical counts.

## ADMIN-01O distinct published content

Verified platform admins can open Activity > Published content to compare distinct content items, revisions and confirmed attempts by UTC completion date. The full range counts each item and revision once across days. GET /api/platform/overview/published-activity returns private aggregate counts for 1 to 90 inclusive UTC days through today. Publishing retains its separate attempt creation date chart.

Only confirmed attempts with a recorded completion time qualify. The attempt, intent, content and connection must share a workspace. The intent must agree with the content ID and revision. Positive historical revisions through the current revision count even after edits. A repeated confirmation increases the attempt count but does not add a new item or revision. Empty days have zero counts. Reconciliation can move a confirmation into the day it completed. These figures cannot establish current provider visibility or unique external posts.

## ADMIN-01P subscription plan history

Verified platform admins can open Plan history under Billing > Subscriptions. Applied updates show the first recorded plan, changes and gaps using current catalog names. Provider identifiers and payloads stay private.

GET /api/platform/billing/plan-history requires organizationId and accepts take from 1 to 50 and an optional internal event cursor. The UI loads ten rows at a time across all dates. The newest observations come first. Only processed, applied subscription.upserted events count. Provider timestamps and tied event IDs follow the billing writer order. Status updates with unchanged plan IDs collapse. Cancellation events carry no plan and are omitted. A first observation does not establish a signup date.

A missing catalog entry or inconsistent payload breaks the sequence. The next known plan starts a new sequence. No events means history is unavailable. Absent events cannot be detected. The current catalog names do not establish historical prices or upgrade direction.

## ADMIN-01Q organization investigation shortcuts

Verified platform admins can open billing, credit review, text AI jobs and audit records directly from organization details. Each view starts with the selected organization and all dates.

Open Organizations and expand the target record. View billing opens current subscriptions. Review credits starts with reservations awaiting review. View text AI jobs starts with the text queue and allows changing queues. View audit log starts with all actors and actions. Each shortcut uses the ID of the loaded detail and moves keyboard focus to the destination tab.

Refresh keeps the active filters. Reset filters removes the organization and returns to the view defaults across organizations. Opening another tab directly does not carry the organization with it. The shortcuts use existing guarded reads and grant no new permissions. Loss of platform access clears the panel.

## ADMIN-01R user audit and membership investigation

Verified platform admins can open all-date audit records for a user and inspect individual organizations from workspace memberships. Responses with a different actor or organization are rejected.

Expand a user under Users. View user audit log selects the user ID as actor across organizations and dates. It covers actions by that account. Reset filters clears the actor. Organization details fetches one workspace by membership organization ID. Opening another membership cancels the previous read. Refresh closes the expanded rows. Missing organizations can be retried, and loss of authority clears the dashboard. These shortcuts only use existing platform reads.

## ADMIN-01S audit actor identity

Verified platform admins can inspect current user identity from an audit event. Non-user actors and unavailable accounts remain explicit. The audit event and its withheld details stay unchanged.

In Audit log, select Actor details to fetch the current account through the existing guarded user endpoint. The preview shows the matching ID, name, email and verification state. These reflect the account at lookup time. No identity snapshot is inferred for the event date. Only UUID actors trigger a request. A missing account leaves the event in place. Switching records, filters or pages clears the preview. A 401 or 403 clears the dashboard. No audit payload, membership or session data is displayed in the preview.

## ADMIN-01T credit usage, failed jobs and audited users

Platform Activity now charts settled credit consumption and releases, failed jobs by creation date and distinct users with audit actions. The figures come from guarded aggregate reads for up to 90 UTC days.

The endpoints under GET /api/platform/overview require platform access and start and end dates. Each includes empty days and excludes future dates.

- credit-activity sums consumed and released amounts from immutable settlement entries. Consumption is the amount removed from reserved less the portion returned to available. Granted and Removed show grants and negative adjustments separately in daily rows, period comparisons and CSV totals. Removed includes manual reductions, expiry and refund adjustments. It does not measure cash refunds. Open holds are excluded. A contradictory ledger movement blocks the report to avoid silently offsetting a valid entry.
- failure-activity groups text AI, media and render jobs currently marked FAILED by creation date. Job retries share a row. Recovery may revise older counts. Publishing attempts remain separate.
- user-activity counts current user IDs found on audit events. The range total deduplicates across UTC days and workspaces. This measures recorded actions only. It cannot measure visits without events. Deleted users and system labels are excluded.

## ADMIN-01AO audited user comparison

In Activity, choose Audited users and apply dates. Compare previous period loads the immediately preceding range with the same number of UTC days. Each request checks platform access and counts distinct current accounts across workspaces. An account active on both days counts once in the period. Change subtracts the previous count from the applied count. Zero is a valid result. The difference cannot identify returning users or count visits.

The two periods load separately. Refresh or a change in applied dates closes the comparison. A failed prior read can be retried. Loss of access clears both reports. The CSV still covers only the applied dates.

## ADMIN-01AP published content and failed job comparisons

In Activity, choose Published content or Failed jobs and select Compare previous period. The previous range ends the day before the applied range and spans the same number of UTC days. The published report uses distinct item and revision totals across each range. Repeated confirmations count separately by completion date. Failed jobs count by creation date and current state for text AI, media and renders. Recovery may revise past counts.

Change subtracts the previous count from the applied count. The reports load separately. An unavailable comparison can be retried. Access denial clears both reports. Refresh and applied date changes close the comparison. CSV retains only applied dates. Validation rejects unsafe aggregate counts before display, including publishing outcomes and subscription cancellations.

## ADMIN-01AQ records, credits and provider cost comparisons

In Platform Activity, select New records, Credit usage or Providers and choose Compare previous period. The dates cover equal adjacent UTC periods. Content counts new records including manual drafts. Credits measure settled consumption and releases. The prior read checks platform access again. The CSV still covers applied dates only.

Provider rows match by routing group across both periods. Text amounts are estimates and media amounts use reported costs in USD. A missing group displays No records. Missing prices display Unknown. Only two known amounts yield a difference, including explicit zero. Groups may change vendors between periods. These comparisons cannot establish provider invoices.

## ADMIN-01AR churn and publishing comparisons

Open Activity and select Cancellations or Publishing. Compare previous period uses an adjacent UTC range of equal length. Each guarded report loads independently and exports still cover only applied dates.

Cancellations compares scheduled, withdrawn and ended subscriptions alongside the opening cohort, cancellations at close and unclassified changes. Churn uses the eligible workspaces in each period. A change from 50% to 25% displays as -25 percentage points. A period with no eligible workspaces has no rate and prevents a change calculation.

Publishing compares attempts by creation date. Outcomes include confirmed, rejected and blocked attempts. The unresolved view includes reserved, submitting and unknown attempts. Switching views closes the previous comparison. Later confirmations may revise earlier totals. These counts do not establish public visibility.

## ADMIN-01AS render outcome comparisons

In Activity, select Render outcomes and Compare previous period. The previous range has the same number of UTC days and ends immediately before the applied range. Each column counts finished jobs by completion time, including retries. Jobs missing a completion time appear separately as an all-time count. They never enter either period or the change column.

CSV retains the applied dates and separate undated count. Unsafe totals block display or export to prevent rounding errors.

## ADMIN-01AT provider failure comparisons

In Activity, select Providers and Compare previous period. Each provider group shows failure counts, resolved counts and failure rates alongside its cost. The report uses the same authorized date ranges and response for both comparisons. Text attempts and media jobs remain separate. Routing slots may change providers.

Resolved outcomes include successes and failures. Canceled, unknown and in-progress jobs stay outside the denominator. Missing groups show No records. A group without resolved outcomes has no failure rate. A zero rate requires at least one success and no failures. Rate changes use percentage points and require a rate in both periods. Cost availability never controls failure comparisons. CSV covers the applied period only.

## ADMIN-01U optional queue analytics

A default-off server flag enables queued job counts and oldest creation times on Platform Overview. Verified admins can open the selected queue with its date range and queued status preserved.

Set PLATFORM_QUEUE_AGE_ENABLED to exactly true on the API process and restart it to enable the report. Unset, false and unrecognized values keep it off. The existing platform guard and role checks always apply. With the flag off, GET /api/platform/operations/health omits queueAge and the existing overview stays available.

The report uses the same database groupings and creation dates as the text AI, video render and media job counts. Empty queues have no oldest timestamp. A retry retains its original job creation time. The data cannot measure time spent waiting in Redis or establish worker latency. Existing queue and billing behavior is unchanged. The disposable browser harness enables the flag and the separate HTTP scenario verifies the disabled contract.

## Queue report preview

To test the queue report with selected verified platform admins, set PLATFORM_QUEUE_AGE_PREVIEW_IDS to their comma-separated user UUIDs before enabling PLATFORM_QUEUE_AGE_ENABLED=true. Restart the API after changing these settings. A missing or empty list preserves access for all verified platform admins when enabled. A malformed nonempty list disables the report for everyone. Spaces around UUIDs and uppercase UUIDs are accepted. Empty entries and wildcards are invalid. Set the master switch to false to disable the report.

The API uses the authenticated viewer ID after checking platform access. Preview membership grants no platform authority. It controls visibility of the entire queue report across organizations. The ID list stays on the server.

## Report availability

Platform Overview displays the queue age report when the validated health response contains it, including when all three counts are zero. If the report is absent, direct links open the existing queued job lists with both dates preserved. The screen does not disclose the rollout list or infer why a report is unavailable. Refresh updates the view. Losing platform access clears the report and fallback links.

## Text AI route controls

Set AI_PRIMARY_ENABLED or AI_FALLBACK_ENABLED to false to remove a route from selection. An omitted switch preserves existing configured routes. Only the exact value true enables an explicitly set switch. Blank or malformed values disable that route. A key, model and URL are still required. Plan, capability, cost, priority and cooldown checks still apply. With both routes absent, new requests return HTTP 503 before job creation or reservation. Existing idempotent replays retain their original behavior.

Drain work before changing production configuration. Apply the same configuration to the API and text worker and restart both. The worker reads its route set at startup. Changing the API alone cannot cancel active requests or update an existing worker. Platform Overview shows API configuration only. It does not probe live providers or establish worker configuration parity. Media and publishing have separate controls.

## YouTube publishing controls

The read-only Platform Overview displays API settings for manual uploads, scheduling and existing upload status checks. Only the exact value true enables a switch. YOUTUBE_LIVE_DISPATCH_ENABLED permits status checks on existing unknown uploads. New uploads additionally require current platform policy maintenance. Scheduling also needs YOUTUBE_SCHEDULED_DISPATCH_ENABLED. Malformed switches fail closed. Refresh to see current policy eligibility.

These indicators do not verify scheduler configuration, credentials or live connectivity. Workspace roles, current approvals, revision checks, connection state and duplicate protection still apply. The report makes no provider calls and cannot start an upload. Policy timestamps, fingerprints and environment values are omitted.

## Media generation settings

The read-only Platform Overview checks image, video and voice independently using the same configuration validator as generation. Each valid kind lists its allowed plans. Image editing requires a supported image model and separate valid pricing. An incomplete edit price invalidates the image preset. A malformed switch, missing key, missing model or rejected preset does not expose raw values or exception details. Whitespace-only keys and model names are treated as missing.

The report makes no paid calls. Configured means that the API accepts the preset. Workspace plan and role checks, rights confirmation, storage, worker readiness, credits and provider connectivity still matter.

## Text AI credit settings

Platform Overview reads the policy used for new strategy, content and scene jobs. Credits mode shows the reservation amount per task and the low balance alert threshold. A zero threshold means the balance must reach zero. Self-hosted mode labels the configured amounts inactive and hides the alert threshold. Provider costs may still apply.

Each configured text provider reports whether both token rates are present or which rate is missing. Explicit zero counts as configured. The response omits raw rates. Coverage does not verify live prices, provider availability or token usage. Refresh reads the current API settings without changing jobs, reservations or ledger entries.

## Provider failure rates

Under Activity, select Providers. The failure rate divides failures by the sum of successes and failures for the selected UTC range. Coverage shows that sum out of all records, including uncertain outcomes, cancellations and unfinished jobs. Without a success or failure the rate is unavailable. Nonzero rates below 0.1% and incomplete rates above 99.9% use bounds to avoid implying an exact zero or 100%.

Text AI counts attempts including retries. Media counts jobs in their current state. These observations do not measure uptime or establish a failure cause. The view uses the existing restricted aggregate response and makes no provider calls.

## ADMIN-01AC activity CSV exports

Open Activity and choose Payments or Providers. Apply the dates and payment currency first. Export CSV reads the applied filters again through the verified platform endpoint. A changed report requires refresh. A denied read clears access. Navigating away, applying new filters or refreshing cancels a pending download. No report is generated from a failed or unverified read.

Payment rows use UTC recording dates, paid invoice counts and minor units for one currency. Exclusion columns count incomplete invoices and other currencies separately. Provider rows count text attempts and media jobs separately. Text estimates and reported media costs have separate USD columns. A blank cost is unavailable or inapplicable. Zero is preserved. The exports contain no customer details, provider configuration or free text. They cannot establish settlement, refunds, net revenue or historical MRR.

## ADMIN-01AD daily activity downloads

Use Export CSV after applying a date range. The additional reports cover new records, audited users, credits, failed jobs, render outcomes, cancellations, publishing attempts and published content. Each file includes one day row per UTC date followed by a range row. Use the range row directly. Adding it to the daily counts would double count activity. The server supplies distinct counts of users, items and revisions for the full range.

Publishing outcomes and unresolved attempts use separate files matching the selected view. Switching views cancels the previous export. Cancellation reports include the starting cohort, cancellations at the end and unclassified changes only on the range row. Undated render completions are marked separately as all-time exclusions. Payment and provider files keep their earlier formats. All downloads require a matching fresh authorized read.

## ADMIN-01AE activity period navigation

Use Previous period or Next period to load the adjacent UTC dates for the same metric and applied currency. A seven-day report moves by seven days. A month boundary does not change the width. The next full period must end by today. Today may be incomplete. Apply dates or choose Discard date edits to unlock navigation after editing. Changing periods replaces the report and cancels any pending export.

## ADMIN-01AI recorded payments by currency

In Activity > Payments, choose Show all currencies to see the paid invoice count and sum in minor units for each recorded code over the applied UTC dates. Select another code to open its daily report and keep the same dates. The focused currency input reflects the selection. The existing CSV and comparison still cover one currency at a time.

GET /api/platform/overview/payment-currencies uses PlatformGuard and accepts only start and end for 1 to 90 UTC days. The query groups the same eligible invoices as payment-activity. Three ASCII letters are normalized to uppercase. Unknown amounts, negative amounts and malformed currencies are excluded. Zero counts as a recorded amount. The codes are recorded labels without exchange rates or currency validation against an external registry. No combined monetary total is calculated.

The breakdown is a separate read. If the selected amount, selected count or total eligible count differs from the daily report, refresh is required. Concurrent changes that leave those values unchanged are not detected. Settlement, refunds and net revenue require separate evidence.

## ADMIN-01AF recorded payment comparison

Open Payments and choose Compare previous period. This reads the immediately preceding UTC dates of the same length in the applied currency. Change subtracts the previous count or amount from the applied one. Other currencies and incomplete records remain separate. A failed comparison can be retried. Access denial clears the platform view. Changing applied filters or refreshing closes the comparison.

The periods are separate reads. Today may be incomplete and backfilled records may change. CSV still covers only the applied range. Neither settlement dates nor refunds are available, so this comparison cannot measure net revenue or recurring revenue.

---

## Job Trace Investigation (`SUPPORT-01A`..`SUPPORT-01H`)

Verified platform administrators can inspect a single job trace from existing **Jobs** and **Audit log** views (or via **Investigate job by ID**) across all five job domains (`renders`, `ai`, `media`, `publications`, and `reservations`) using safe internal identifiers without duplicating existing lists or adding write actions.

### Endpoint & Authorization

- `GET /api/platform/operations/trace?kind=<renders|ai|media|publications|reservations>&organizationId=<uuid>&jobId=<uuid>&auditCursor=<uuid>&auditTake=<1..50>`
- Protected by global `AuthGuard` and `PlatformGuard` (`PLATFORM_ADMIN_USER_IDS` allowlist plus verified email `verifiedAt != null`) with `Cache-Control: private, no-store` response headers.
- Strict Zod query validation rejects unsupported `kind` values (`billing`, `credit`, etc.), non-UUID `organizationId`/`jobId`/`auditCursor`, out-of-range `auditTake`, duplicate parameters, or unknown fields (`400 Bad Request`).
- Lookups are strictly scoped to `(kind, organizationId, jobId)`. Missing organizations, cross-tenant `jobId` lookups, and cross-kind UUID lookups return `404` without falling back across tenants or job tables.

### Supported Explicit Evidence & Correlation Rules

All correlated records require explicit ID/foreign-key references **and** matching `organizationId`. Correlation never infers links from timestamp proximity, titles, or actor identity.

| Job kind       | Correlated records verified inside `organizationId`                                                                                                                                                                                                                 | Correlated `AuditLog` filter                                                                                                                                                                                                                                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renders`      | `RenderJob`, owned `ContentItem` + exact `ContentVersion` for `contentRevision`, owned `RenderInput` -> `Asset` rows, and `PublicationIntent` + `PublicationAttempt` matching `organizationId`, `renderId`, `contentId`, and `contentRevision`                      | `action` starting with `render.` on `entityId = jobId`, plus `render.retried` in the same org where `detail.previousRenderId = jobId` (`retry_source`)                                                                                                                                                                                                                              |
| `ai`           | `AIJob`, owned `AIUsage` rows, owned `AIAgentRun` + `AIAgentStep[]`, and owned `CreditReservation` (excluding `media:` source mismatch) + `CreditEntry[]`                                                                                                           | `action` starting with `ai.` (excluding `ai.agent_run.*`) on `entityId = jobId`, `ai.agent_run.*` on owned `agentRun.id`, and `credits.review_resolved` on owned `creditReservation.id`                                                                                                                                                                                             |
| `media`        | `MediaGeneration`, owned output `Asset` (`assetId`), and owned `CreditReservation` (excluding `ai:` source mismatch) + `CreditEntry[]`                                                                                                                              | `action` starting with `media_generation.` on `entityId = jobId`, plus `credits.review_resolved` on owned `creditReservation.id`                                                                                                                                                                                                                                                    |
| `publications` | `PublicationAttempt`, independently validated `PublicationIntent`, `SocialConnection`, historical `ContentVersion` + current `ContentItem` (marked read-only reference, never substituted), `PublicationPolicyReview`, `PublicationSchedule`, and owned `RenderJob` | Traceable `PublicationAttempt` events (`publication.attempt_reserved`, `submission_boundary`, `upload_session_saved`, `confirmed`, `rejected`, `unknown`, `blocked`, `interrupted`) on `entityId = jobId`, plus `publication.prepared`/`canceled`/`youtube_policy_reviewed` on verified `intent.id`, and `publication.scheduled`/`schedule_*` on verified unambiguous `schedule.id` |
| `reservations` | `CreditReservation`, verified unambiguous single writer-matched `AIJob` (`ai:<id>`) or `MediaGeneration` (`media:<id>`), `CreditAccount` balance summary, and strict `CreditEntry` (`reserve:<id>` / `settle:<id>` matching `reference` & `kind`)                   | `credits.review_resolved` on `entityId = reservation.id` (excluding `credits.adjusted` whose `entityId` is `CreditEntry.id`), plus scoped `ai.*` or `media_generation.*` events on the verified unambiguous linked job ID                                                                                                                                                           |

### List Projection Ownership & Audit Resolution Boundaries (`SUPPORT-01E`..`G`)

- **`listJobs("publications")` hardening**: Batch-validates `intent.organizationId`, `intent.contentId`, `intent.contentRevision`, and owned `ContentItem` rows; foreign or mismatched `intentId`, `contentId`, and derived `platform` values are withheld as `null`.
- Reservation list and trace links require a single job in the same workspace and an exact AI or media reference. Both withhold ambiguous or mismatched IDs. Render and publication content summaries also withhold foreign campaign IDs.
- **Single-target Audit Log UI wiring**: **Inspect trace** appears on `AuditLog` entries only when `action` + `entityId` resolve unambiguously to one trace target (`publication.prepared`, `publication.canceled`, `publication.youtube_policy_reviewed` targeting `PublicationIntent.id`, `publication.scheduled` / `schedule_*` targeting `PublicationSchedule.id`, `ai.agent_run.*` targeting `AIAgentRun.id`, and `credits.adjusted` targeting `CreditEntry.id` remain non-traceable from the log).

### Redaction & Missing/Partial History Labeling

- Raw errors (`error`), prompts, request/output payloads (`input`, `output`, `snapshot`, `options`, `request`, `configuration`, `brandContext`, `frozenContext`, `finalReview`, `reviewNote`, `inputContext`), storage object keys (`objectKey`, `outputKey`, `thumbnailKey`, `captionsKey`), provider secrets/tokens/URLs (`providerJobId`, `providerRequestId`, `providerPostId`, `runToken`, `routingMetadata`, `uploadSessionCiphertext`), free-form ledger `reason` and raw `reference`, and raw `AuditLog.detail` payloads are never returned.
- Arbitrary strings in `RenderJob.stage`, `AIUsage.failureCode`, and `PublicationAttempt.outcomeCode` are allowlisted/sanitized before serialization.
- Chronological audit pagination uses `(createdAt asc, id asc)` keyset cursors (`take <= 50`). Invalid UUID cursors return `400`; UUID cursors belonging to another organization, another job, or a colliding kind return empty items with `cursorInvalidOrOutOfScope: true` and a gap notice.
- Missing linked entities, excluded foreign/ambiguous links, superseded revisions (`content_revision_superseded` without substituting current content), missing worker terminal audit entries (`missing_terminal_audit`), unknown AI/media outcomes (`actual_cost_unknown`, `provider_outcome_or_cost_incomplete`), `UNKNOWN` publication outcomes (`publication_outcome_unknown`), unresolved reservations on terminal jobs (`pending_reservation_terminal_job`), ledger delta/reference inconsistencies (`credit_ledger_inconsistent`), and empty/pruned audit histories (`missing_audit_history`) are explicitly labeled under `correlation.evidenceStatus` (`complete | partial | missing`) and `correlation.gaps`.

### Support Reference Copy (`SUPPORT-01D` & `SUPPORT-01G`)

- The **Copy support reference** button constructs an allowlisted single-line `MOS-SUPPORT-REF v1` identifier string strictly on explicit user click (`kind`, `organizationId`, `jobId`, safe status, evidence completeness, error-recorded boolean, trace timestamp, plus `contentId`/`rev` for renders, sanitized `task` for text AI, `cost`/`attached_rev` for media, verified `intent`/`content`/`rev`/`outcome` for publications, or `source`/`credits`/`consumed` plus verified unambiguous `linked_kind`/`linked_job` for reservations).
- Workspace names, actor IDs, emails, raw errors, prompts, ledger `reason` text, object keys, excluded foreign/ambiguous IDs, and external URLs are excluded.
- No automatic clipboard writes or remote sharing occur; switching trace targets, retrying, closing, or `401`/`403` revocation immediately clears any active trace and previous support-reference confirmation/state; denied clipboard permissions show an accessible alert with the allowlisted fallback text.

### Remaining Gaps & Boundaries (`SUPPORT-01A`..`H`)

- WORKER-AUDIT-01 records new render and text AI failures. Earlier gaps remain visible as missing_terminal_audit.
- Pruned historical records (`AuditLog`, `ContentVersion`) and deleted/superseded historical content snapshots cannot be reconstructed once deleted and are surfaced explicitly as `missing`/`partial` history gaps without substituting current content.
- Live external provider status (`UNKNOWN` upload outcomes, unconfirmed AI token usage, actual media cost reporting), physical hardware assistive-technology verification, and production operational monitoring remain open outside isolated disposable CI fixtures.

### PR #45 integration checks

A missing or foreign render content link yields a null content ID. The support reference then omits content and revision. Publication rows require an owned content relation and matching revision. Media asset and credit IDs come from validated records. Usage step IDs must belong to the agent run for the exact workspace and job. See [integration evidence](qa/support01ad-integration-evidence.json).

## Text AI job limits

Platform Overview shows the effective daily cap and the combined queued and running cap per workspace. All text jobs created since midnight UTC count toward the daily cap, including failed jobs. Pending jobs also count across day boundaries. The panel reports configuration only. It cannot change policy or estimate remaining capacity.

The API shares the same limits with the submission path. Missing configuration uses 50 per day. An explicit zero disables submissions. Invalid configuration shows zero and blocks new requests with HTTP 503 before reservation. Existing request keys can still replay. The workspace status reports the effective daily number without exposing raw settings.

## Monthly payment history

In Activity → Payments, apply the dates and currency and select **Show monthly history**. This separate table spans up to 12 calendar months ending on the selected UTC end date, newest first. The daily start date and the daily CSV do not change the monthly window. Editing either date or the currency closes the table. Reopen it after applying or discarding edits.

The platform-only GET /api/platform/overview/monthly-payments accepts end (YYYY-MM-DD through today) and currency (three uppercase letters). The query includes the end day. A month ending mid-period includes only recordings through that day. Each row counts paid invoices by UTC creation date and sums valid nonnegative amounts for that currency in minor units. A zero payment counts as an invoice. Other currencies and incomplete rows are counted separately. No invoice, customer or provider identifiers are returned. These figures do not account for refunds, settlement dates or recurring revenue churn.

## Opening subscription prices

In Activity, choose Cancellations and apply a UTC range. Show opening prices reads GET /api/platform/overview/opening-prices using the same start and end dates and platform guard. Editing dates closes the panel. The report uses its own read of applied, processed events.

The latest event before the start must show ACTIVE. The latest through the end must have a known status. For each currency the panel sums opening list prices for those workspaces, then shows the portion belonging to workspaces canceled at close. Reactivated workspaces are excluded from that portion. A zero denominator has no percentage.

The Stripe mapper captures one flat licensed monthly unit in integer minor units. Earlier events are unchanged. Unpriced workspaces appear separately, including unsupported pricing and absent snapshots. The amounts exclude discounts, tax and later plan changes. Use this to inspect exposure at list prices. It does not establish realized revenue, full MRR or net revenue churn.

### Price changes for active workspaces

The same opening-prices response includes movement by opening currency. The report compares the last applied price before the start with the last applied price through the end. A workspace must be active on both dates. A reactivation in between still qualifies. Counts and gross increases and decreases include only pairs with two recorded prices in the same currency. The displayed net change subtracts decreases from increases in minor units. Cancellations are accounted for separately. A price difference alone cannot establish a change in plan tier or collected revenue.

## Comparing plans

In Activity, open Cancellations and show opening prices. Each opening currency group compares workspaces active just before the first UTC day and at the end of the last day. A reactivated workspace can qualify. Only matching Stripe subscription IDs with a known Starter or Growth plan at both endpoints contribute to the plan comparison. Other active pairs appear as unclassified. The API returns aggregate counts only.

A plan change can occur at the same price. A price change can occur on the same plan. These endpoint comparisons do not measure collected revenue or count intervening changes.

For workspaces active at both dates, each price pair counts once. A missing or invalid price at either date excludes the pair. Two valid prices in different currencies count separately, without conversion. Only same-currency pairs contribute to the net change, including valid zero prices. The report hides net change when no prices can be compared.

### Comparable monthly totals

The two totals cover exactly the same active workspaces with valid prices in the same currency at both endpoints. The report subtracts the opening total from the closing total and divides by the comparable opening total for percentage change. Cancellations and unmatched prices do not enter this denominator. If the opening total is zero, the amounts remain visible and the percentage is unavailable. With no comparable pairs, both totals are null. These are recorded monthly list prices in minor units, independent of payments collected.

### Export price CSV

The opening price report groups workspaces active at the start by their last known status at the end of the selected UTC dates. The row total includes active, canceled, past due, unpaid, paused and trialing workspaces. Unknown closing states remain outside this report. See the cancellation report for unknown counts.

The price CSV keeps the first 21 columns in order and appends past_due_at_close, unpaid_at_close, paused_at_close, trialing_at_close and other_status_opening_minor. The last column sums opening monthly list prices for those four groups in the row currency. For example, a workspace that opened at 2500 USD minor units and ended paused contributes 2500 to that column and zero to cancellations. These amounts describe opening prices only. They do not measure overdue payments or lost revenue.

Under Activity → Cancellations, apply the dates and show opening prices. Export price CSV downloads one row per opening currency for that UTC range. Blank currency and amount cells indicate unavailable evidence. A recorded zero stays zero. Gross price increases and decreases are separate positive magnitudes in minor units. Subtract decreases from increases for the net change. The download rechecks platform access and requires the same displayed values. Refresh if the report changed. The daily cancellation CSV remains separate.

### Export monthly CSV

Open monthly history in Payments and select Export monthly CSV. The file lists up to twelve UTC months, newest first. Each row includes the applied report end date, currency, paid invoice count, amount in minor units, and counts excluded for other currencies and incomplete data. The last month may be partial. Editing dates or currency closes history and cancels pending verification. If the data changes, refresh before exporting. The daily export remains separate.

## Recorded payment trends

Open Activity, select Payments and show monthly history. The bars compare amounts within the applied currency against the largest amount shown, including a partial month. The text compares the two most recent complete UTC calendar months by invoice count and amount in minor units. A month ending today is still open until the next UTC day. If fewer than two complete months are available, the comparison is unavailable.

The start date of the daily report does not limit this history. Other currencies and incomplete records stay in separate columns. These invoice movements do not establish recurring revenue, refunds or net revenue. The monthly CSV retains its original columns and includes partial rows through the applied end date.

## Filter webhook processing history

In Billing, open the organization's webhook history or the unassigned history. Select Failed, Applied or Ignored to limit the list across all dates. Changing the outcome returns to the first page and closes any open timeline. Open an event to review all its recorded attempts, including retries with other outcomes. A failed attempt can belong to an event that subsequently succeeded.

The optional outcome filter on GET /api/platform/billing/webhook-attempts accepts FAILED, APPLIED or IGNORED. The API applies it to both the cursor and rows within the existing organization and event scope. Filtered pages echo the outcome even when empty. Unfiltered pages retain the existing response shape.

## Provider outcomes by workload

Open Activity and select Providers. Failure rate uses failed attempts or jobs divided by successful and failed records together. Resolution rate divides those successful and failed records by the entire workload. Both bars run from zero to 100 percent and include counts in text. No resolved records means the failure rate is unavailable.

Text attempts include retries across routing slots. Media jobs use their current state. Each workload sums counts before computing rates so a small provider group cannot distort the result. Unknown outcomes, cancellations and jobs in progress stay visible outside the failure denominator. The chart uses the existing validated date range response without a live provider request.

## Export a storage snapshot

In Storage, choose Export storage CSV. A new read checks platform access and compares every category with the visible report. If counts or sizes changed, refresh the report and review it before exporting again.

The CSV lists all seven categories, total references, measured references, missing sizes and known bytes. An empty category has zero bytes. A nonempty category with no measured references has a blank byte count. Sizes for partially measured categories sum only the known values. Import known_bytes as text for exact large integers. Shared objects can appear under multiple references. The file contains no object paths or individual workspace records.

## Reservation detail integrity

The detail endpoint reads the hold, matching ledger and resolution audits in a read-only repeatable-read transaction. A linked job, usage record or media generation from another organization prevents display. Each history row includes organizationId and reservationId. The client checks those IDs against the selected reservation and checks ledger order, source and deltas. A rejected response offers a fresh read. No balance or history is changed.

## Credit list summaries

Each reservation or ledger page includes appliedFilters from the validated query. The API reads the organization, cursor, totals and rows in one read-only repeatable-read transaction per request. A new page can reflect later activity. Queue counts include all states for the selected organization and UTC range. State and review readiness narrow the list count. Ledger totals include every matching entry across pages. The browser reconciles net changes against rows only when the first page contains the entire result. Mismatches, including those on empty pages, offer a read-only retry.

## Keyboard recovery on paged reads

Platform pages keep Retry and Previous page outside the error announcement. Retry focuses the persistent results group before reloading the same cursor. A denied platform read removes the panel and its controls. The credit ledger browser test covers a temporary failure followed by successful keyboard retry and subsequent loss of verified access.

## Billing event history

Webhook attempt pages return the requested event ID and cursor when supplied. Invoice lookups keep the invoice ID as their filter. The client checks the response against the request even when no attempts are listed. A mismatch offers a read-only retry and cannot trigger webhook processing.

## Invoice and subscription filters

Both lists return appliedFilters with the validated workspace, dates, status, page size and cursor when supplied. The browser checks all fields before showing records or empty states. The API validates the cursor and reads rows in the same read-only snapshot for each request. Pages fetched separately may reflect changes between requests.

## Payment and webhook failure pages

Each request checks the cursor against the selected workspace and event type or status in the same read-only snapshot as the returned rows. Unassigned webhook failures keep a null workspace. The browser verifies the requested cursor even for an empty page. A mismatched response offers a read-only retry without processing a payment or webhook.

### Active monthly list prices

Activity → Cancellations → Show active prices uses GET /api/platform/overview/active-prices?end=YYYY-MM-DD. The report uses the latest applied, processed subscription event per workspace through the selected UTC date, including workspaces that joined after the start date. Today is partial. An ACTIVE subscription scheduled to cancel remains active until its state changes.

Each currency has a separate subtotal in minor units. A recorded zero is included. Missing, unsupported and invalid Stripe prices and other providers count as unpriced. A later cancellation or missing price never inherits a previous price. The CSV checks fresh access and report equality before downloading. Its UNPRICED row has a blank amount.

This is recorded monthly list value. Discounts, tax, fees, refunds, collections and unobserved subscriptions are outside this report. Do not use it as net MRR or recognized revenue.

### Monthly list price history

Activity → Cancellations → Show monthly prices reads GET /api/platform/overview/price-history?end=YYYY-MM-DD. It uses up to twelve UTC month ends, with the last month cut off at the selected end date. The start filter does not truncate this series. Each workspace contributes its last observed applied subscription state at each cutoff. An update at midnight belongs to the new day. All periods share one database statement.

The screen lists newest first. The CSV lists oldest first with a separate UNPRICED count and blank amount each month. Each currency is independent. Differences can reflect new or canceled subscriptions, currency changes or missing prices. Do not interpret the difference as a change in collected revenue.

### Monthly payment coverage

The monthly history includes the partial final month in its totals. Only the comparison skips that month. Included invoices, other currencies and incomplete records account for all paid invoices in the displayed recording window. The average divides the total in the selected currency by its included invoice count, including zero amounts. An empty selection has no average. These amounts do not establish net revenue.

### Paid invoice evidence

Payment Activity, monthly history and the currency breakdown include amounts only for paid invoices linked to a processed, applied `invoice.paid` event with the same workspace and provider. A missing or mismatched event counts once as incomplete in daily and monthly reports, even for a different currency. It contributes no amount to charts or exports. The invoice creation time still sets the recording date. Provider event time does not establish settlement. This read leaves stored invoices, credits and events unchanged.

### Invoice link checks

The invoice list retains records with incomplete payment links for investigation. It suppresses the paid amount and event timeline for these rows. The API checks the event and any linked subscription within the same read snapshot. A linked subscription must belong to the invoice workspace. A missing optional link is allowed. A later subscription replacement does not invalidate older invoices. The browser receives a boolean result without the linked identifiers. Payment reports count a mismatched subscription as incomplete.

### Filter credit reversals

Select Reversal type to see refund adjustments, expired credits or both for one workspace. Changing the selection resets the page and closes open timelines. The optional kind query accepts credits.refunded or credits.expired. A cursor must refer to an event in the selected scope. The browser checks the returned filter even for an empty page. Totals cover matching ledger entries on the current page only. These are product credits from the signed test integration. They do not confirm a cash refund.

### Retained assets by creation month

In Storage choose Assets through (UTC) and Show asset history. The report groups current Asset references by original UTC creation month for up to twelve months through that date. The archived column uses current status and is a subset of each total. Deletion removes a record from the report. The chart cannot reconstruct past bucket usage or historical balances. Renders, cache, sidecars and staged outputs stay in the separate storage snapshot. The export rechecks access and the entire displayed report before download. Import known_bytes as text to preserve integer precision.

Health checks the totals for publication attempts, schedules, credit reservations, subscriptions and billing events against their status counts before display. Subscription totals and open credit amounts describe current state. The date filter applies to reservation creation and event receipt.
