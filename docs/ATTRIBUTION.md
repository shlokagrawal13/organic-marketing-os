# Marketing Attribution & CRM Readiness (`ATTRIBUTION-01A` – `ATTRIBUTION-01C`)

Implements Master Specification **Section 48 (`ATTRIBUTION`)** inside the workspace **Performance & usage** domain (`AnalyticsModule` / `AnalyticsPanel`).

## Scope & Funnel Pipeline

Where verified PostgreSQL records exist, attribution models the eight canonical marketing funnel stages:

1. **Content (`AVAILABLE_INTERNAL`)**: Counts confirmed `PublicationAttempt` records (`status = 'CONFIRMED'` and non-null `completedAt`) alongside in-scope `ContentItem` totals, `APPROVED` items, `SUCCEEDED` `RenderJob`s, and `PREPARED` `PublicationIntent`s. Scheduled items (`PublicationSchedule`) are never counted as confirmed publications.
2. **Engagement (`UNAVAILABLE`)**: External views, likes, comments, shares, saves, and watch time remain `null` (`NO_EXTERNAL_METRICS_SYNC`).
3. **Profile Visit (`UNAVAILABLE`)**: Account/channel profile visits remain `null` (`NO_EXTERNAL_METRICS_SYNC`).
4. **Website (`UNAVAILABLE`)**: Outbound clicks and sessions remain `null` (`NO_WEB_TRACKING_CONNECTED`). Internal destination-link & UTM readiness is audited separately without claiming click counts.
5. **Lead (`UNAVAILABLE`)**: Captured CRM leads remain `null` (`NO_CRM_INTEGRATION_CONNECTED`).
6. **CRM (`UNAVAILABLE`)**: Opportunity qualification remains `null` (`NO_CRM_INTEGRATION_CONNECTED`).
7. **Conversion (`UNAVAILABLE`)**: Closed-won conversions remain `null` (`NO_CRM_INTEGRATION_CONNECTED`).
8. **Revenue (`UNAVAILABLE`)**: Attributed customer revenue remains `null` (`NO_CRM_INTEGRATION_CONNECTED`). Workspace SaaS subscription invoices (`BillingInvoice`) are strictly separated and never surfaced as marketing revenue.

## Endpoints (`/api/workspaces/:organizationId/analytics/attribution`)

All routes enforce `TenantGuard` (`401` unauthenticated, `404` non-member/cross-tenant) and `ANALYTICS_ROLES` (`OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST`; `CLIENT` receives `403`):

- `GET /overview`: PostgreSQL aggregated internal stage totals, eight-stage funnel projection, bounded full-scope UTM readiness summary (`MAX_ATTRIBUTION_SCAN_ITEMS = 5000` with explicit `coverage` truncation disclosure), and versioned CRM integration contract.
- `GET /items`: Tenant-checked cursor-paginated (`1..100`) per-content readiness audit (`ALL`, `READY`, `PARTIAL`, `MISSING_UTM`, `NO_DESTINATION_URL`). Foreign or missing cursors return an empty page cleanly.
- `GET /crm-contract`: Read-only future CRM integration specification (`HUBSPOT`, `SALESFORCE`, `PIPEDRIVE`, `WEBHOOK_CRM`), stage mapping, causal timestamp invariants (`occurredAt >= publishedAt`), currency isolation rules, and PII exclusion guarantees.
- `POST /utm-preview`: Stateless HTTPS destination validator & canonical UTM link generator (`404` on foreign `contentId` / `campaignId`, `400` on non-HTTPS, embedded credentials, localhost/private SSRF targets, or sensitive PII query params).

## Security, Privacy & Export Guarantees

- Raw destination query params containing `email`, `phone`, `token`, `secret`, `auth`, `password`, or `signature` and `/@handle` path segments are redacted before projection; private/loopback/metadata IP URLs are rejected.
- CSV exports (`workspace-attribution-report.csv`) use UTF-8 BOM, RFC-4180 quoting, CWE-1236 spreadsheet formula neutralization, and completeness metadata; in-flight exports abort automatically on scope change, role loss, or panel unmount.
- Live external web tracking, platform analytics ingestion, CRM OAuth/webhooks, and customer revenue attribution remain explicitly open pending external connectors.

## Access loss

Attribution refresh and export wait for both access checks before reporting temporary failures. A denial clears the parent Performance view. Pagination and UTM preview use the same denial rules. A 401 shows the session notice.
