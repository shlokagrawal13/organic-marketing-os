# Billing and credits — 0.6.1

The app has a real product-credit ledger, AI reservation lifecycle, database-backed subscriptions and durable invoice views. Version 0.6 added an official Stripe SDK adapter for hosted Checkout, Customer Portal and signed subscription/invoice webhooks. The 0.6.1 local increment adds `BillingInvoice`, invoice list/detail APIs, invoice visibility in Credits & usage and explicit refund/dispute/fraud/proration policy. The contract is locally verified against isolated fixtures and direct PGlite processing; no real Stripe account, card, charge or sandbox lifecycle was used.

## Modes and pricing

`BILLING_MODE=self_hosted` is the default and preserves existing installations: AI jobs use the configured provider directly, with no product-credit requirement. `BILLING_MODE=credits` requires an accepted quote and sufficient available credits before a new text job is saved. Configure the API and text worker consistently. Existing jobs retain their stored reservation; changing mode or prices does not change that reservation.

`AI_STRATEGY_CREDITS`, `AI_CONTENT_CREDITS` and `AI_SCENE_CREDITS` default to 5, 3 and 1 whole credits. Each must be 1–10000. The UI shows the quote before generation. The API requires `maxCredits` at least the current price; a missing/stale allowance returns 409 without starting work. Exact request-key replays return the original job and do not reserve again.

When the immutable ledger crosses from above to at-or-below `CREDITS_LOW_THRESHOLD`, or from exactly the threshold to below it, the same database transaction creates one tenant-scoped `CREDITS_LOW` in-app notification. The default threshold is 20 credits; set `CREDITS_LOW_THRESHOLD=0` to alert only when a positive balance reaches zero. The alert is workspace-wide, deduplicated by workspace, threshold and resulting balance, and does not send email or push delivery.

One successful saved AI result consumes its stored quote, including configured fallback attempts. Credits are product units, not dollars or a cap on the provider account's bill. The existing daily-job and pending-job quotas still apply. Uploaded-media rendering is not charged product credits in this increment.

## Accounting and failure behavior

| Event                                                                  | Credit behavior                                                                               |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Authorized grant or correction                                         | Append GRANT or ADJUSTMENT; require a reason and unique operation key                         |
| New accepted credit-mode AI job                                        | Reserve available credits in the same transaction as the job                                  |
| Insufficient credits                                                   | Reject the transaction; no saved job or provider call                                         |
| Cancel while QUEUED                                                    | Release the reservation atomically with cancellation                                          |
| Successful saved result                                                | Consume the original quote once, atomically with job success                                  |
| Failure before any provider attempt                                    | Release the reservation                                                                       |
| Invalid output, failed attempted call or stale interrupted RUNNING job | Retain credits in REVIEW; do not assume the provider charged zero                             |
| Operator resolves REVIEW                                               | Consume 0 through the reserved amount and release the remainder; append a reasoned settlement |

`CreditAccount` is a cached balance/revision. `CreditEntry` is the append-only record of available/reserved deltas and resulting balances. `CreditReservation` retains the quote and RESERVED/REVIEW/SETTLED/RELEASED state. Shared organization row locks serialize accounting. Unique operation keys and sequences reject duplicates/conflicts. A database trigger rejects UPDATE and DELETE on ledger rows. Corrections require new entries; this is not tamper resistance against a database superuser.

## Administration and visibility

Only authenticated users whose IDs the deployment operator configured in `PLATFORM_ADMIN_USER_IDS`, and whose email is verified, may grant/adjust or resolve review. Tenant OWNER/ADMIN membership does not confer platform authority. Every adjustment/resolution is audited. An ordinary signup cannot select platform authority. Keep this allowlist restricted; full platform account management and MFA remain separate work.

Credits & usage shows actual available/reserved balances, open reservations and paginated history. OWNER/ADMIN have the UI; OWNER/ADMIN/ANALYST can read credit API routes. An authorized platform administrator who also has workspace access sees the adjustment/review forms; cross-workspace platform operations are available through the guarded API. No purchased plan or fake payment balance is shown. The summary lists the 100 newest open reservations. Use Load older reservations or filter all open holds by status. Refresh credits returns to the newest unfiltered page. GET /api/workspaces/:organizationId/credits/reservations accepts optional state (RESERVED or REVIEW) and before (the previous nextReservationBefore UUID). The cursor must belong to the workspace. Results use descending creation time and ID. Each page reflects current state, so refresh after changes. Ledger pages use a positive 32-bit sequence in before. Invoice pages use the previous nextCursor UUID in cursor. The API checks workspace ownership and orders by descending periodEnd, createdAt and id. The older before date and nextBefore field remain available for strict date cutoffs. Use cursor alone for complete pagination through equal period endings. Refresh starts again at the latest records. Temporary failures keep the current rows and page position. Access denial clears billing data. Platform operators can also inspect cross-workspace reservation triage queues (`GET /api/platform/credits/reservations`), single-reservation settlement readiness (`GET /api/platform/credits/reservations/:id`), and cross-workspace redacted credit ledger history (`GET /api/platform/credits/entries`). The read-only [Credit review view](PLATFORM_ADMIN.md#credit-review) in Platform operations uses these three endpoints.

Workspace export includes balances, ledger and reservation records while omitting operation keys/request hashes. Financial foreign keys prevent deleting a workspace that retains ledger data. Account deletion, financial retention and anonymization policy must be designed before enabling erasure; do not disable the immutable trigger as a cleanup shortcut.

## Plans, entitlements and signed billing events

The eighth migration adds `BillingPlan`, `BillingSubscription` and `BillingEvent`. Free, Starter and Growth plan records are seeded as configuration data; the active subscription stores the workspace entitlement source and current billing period. `GET /api/workspaces/:organizationId/billing` returns the current plan/entitlements to OWNER, ADMIN and ANALYST members without exposing provider identifiers.

`POST /api/billing/webhooks/test` is public only at the session layer and is protected by a raw-body HMAC. Set a random `BILLING_WEBHOOK_SECRET` of at least 32 characters. Send Unix seconds in `X-MOS-Billing-Timestamp` and lowercase/uppercase hex HMAC-SHA256 in `X-MOS-Billing-Signature`, calculated over `<timestamp>.<exact raw JSON body>`. Timestamps outside five minutes, malformed headers and wrong signatures return 401. This endpoint is a deterministic integration contract, not a claim of Stripe compatibility.

The inbox stores provider event ID, exact payload hash, source timestamp, processing state and workspace. An exact replay returns the stored result; the same event ID with a changed payload returns 409. Processing locks the event row. Subscription changes compare source timestamp and event ID, so a late older event is recorded but cannot overwrite newer state. A signed `invoice.paid` event grants the plan's database-configured monthly credits once and only for an ACTIVE/TRIALING subscription. Signed `credits.refunded` and `credits.expired` events append negative corrections; they never rewrite ledger rows or make balances negative. Insufficient unused credits leaves the event failed for operator review instead of silently changing reserved/spent usage.

Supported test event types are `subscription.upserted`, `subscription.canceled`, `invoice.paid`, `credits.refunded` and `credits.expired`. Entitlement changes come from processed signed events, never a browser success redirect. `invoice.paid` may include `externalInvoiceId`, `status`, `currency`, `amountDue`, `amountPaid`, `hostedInvoiceUrl` and `invoicePdfUrl`; these values are stored for workspace invoice views and do not by themselves change entitlements beyond the verified paid-invoice event.

## Stripe Checkout, Portal and webhook mapping

Stripe is off by default. `STRIPE_MODE=test` accepts only `sk_test_` keys and test-mode webhook events; `live` accepts only `sk_live_` keys and live events. Both enabled modes require `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_STARTER` and `STRIPE_PRICE_GROWTH`. Price IDs must be distinct. Invalid or partial configuration refuses API startup. The optional API-base override exists only for loopback development tests and is rejected in production.

OWNER/ADMIN members can request idempotent hosted sessions with UUID request keys. Checkout sends one configured recurring price, workspace/plan metadata, the signed-in email or bound Stripe customer, and server-owned success/cancel URLs. Active Stripe subscriptions must be changed through Portal. Returned redirects are accepted only from `checkout.stripe.com` or `billing.stripe.com`. The UI shows plan actions only when configured.

`POST /api/billing/webhooks/stripe` uses the official raw-body Stripe signature verifier with a five-minute tolerance and rejects test/live mismatches. `customer.subscription.created`, `.updated` and `.deleted` map into the durable ordered subscription inbox; exactly one configured plan price is required. `invoice.paid` maps to the existing one-time monthly grant and persists invoice metadata such as amount, currency, period and hosted invoice/PDF URLs when Stripe supplies them. Events without this product's workspace metadata are acknowledged as ignored. Webhook state—not Checkout redirect state—controls entitlements and credits.

`GET /api/workspaces/:organizationId/billing/invoices` returns the latest verified invoices for OWNER, ADMIN and ANALYST members. `GET /api/workspaces/:organizationId/billing/invoices/:invoiceId` returns a tenant-scoped invoice detail with its source billing event and subscription snapshot. The Credits & usage UI lists invoice periods, status, granted credits, paid amount when known and provider invoice/PDF links when available.

Refund/dispute/fraud/proration policy is explicit but deliberately conservative:

| Area           | Current behavior                                                                                                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Refunds        | Money refunds are initiated in the payment provider. The app only reverses unused product credits after a signed refund event; insufficient unused credits fail for operator review.                                     |
| Disputes       | Disputed or chargeback payments do not rewrite ledger history. Access changes require signed subscription events, and disputed credits should be reversed through signed provider or platform adjustments.               |
| Fraud warnings | Fraud warnings pause operational trust for the account until an operator reviews the provider record. No automatic credit grant is made from a browser redirect or unsigned notice.                                      |
| Proration      | Plan changes are made through the billing portal. The payment provider owns currency proration; Organic Marketing OS applies entitlements and monthly credits only from verified subscription and paid-invoice webhooks. |

Actual Stripe sandbox/live acceptance, provider-originated refund/dispute/fraud event mapping and real money movement remain open. The provider-neutral signed test endpoint remains for deterministic contract tests and refund/expiry ledger behavior.

## Verification and limits

Local HTTP checks cover duplicate concurrent grants, changed-key conflicts, platform/tenant boundaries, quote rejection, reservation/settlement/cancellation, insufficient-credit contention, review resolution, invalid/stale provider-neutral and Stripe signatures, event replay/payload conflict, out-of-order subscriptions, one-time monthly grants and idempotent refund/expiry reversals. The Stripe fixture additionally inspects Checkout/Portal form fields, tenant metadata, role denial, idempotency keys, customer binding and paid-invoice mapping. The 0.6.1 direct PGlite verification applied all nine migrations, processed subscription and invoice events idempotently, persisted one invoice and verified the monthly credit grant. Worker SIGKILL recovery preserves an unknown outcome in REVIEW without another accepted provider call. Direct PGlite SQL tests reject ledger edits/deletes and retain immutability after restore. Native Prisma-trigger and locking checks remain a CI gate; PGlite's socket bridge is not native PostgreSQL concurrency evidence.

Next BILLING-01 gate: authorized Stripe sandbox Checkout/renewal/cancel/refund lifecycle plus provider-originated dispute/fraud/proration evidence. Never grant entitlement solely from a frontend success redirect.

## Platform billing investigation

Verified platform administrators can inspect current subscriptions and recorded invoices in [Platform operations](PLATFORM_ADMIN.md#admin-01g-billing-investigation). These read-only routes omit hosted payment links and provider identifiers. Workspace invoice permissions and all credit and payment flows are unchanged.

## AI cost baseline & unit economics (AI-COST-01A-C)

`packages/core/ai-cost-baseline.ts`, `apps/api/src/ai-cost-baseline.ts`, and `apps/web/app/ai-cost-baseline-panel.tsx` measure real recorded provider usage and compare per-video costs against the Master Spec Section 53 INR planning benchmarks (`10-25 INR` simple 20-30s, `25-60 INR` normal 30-60s with optimization target `30-40 INR/video` from `40-60 INR/video`, `60-120 INR` high-quality 30-60s, and `120-250+ INR` premium/heavy):

- **Role & tenant boundary**: `GET /api/workspaces/:organizationId/ai-cost-baseline/overview` and `GET /api/workspaces/:organizationId/ai-cost-baseline/export` are restricted to `OWNER`, `ADMIN`, and `ANALYST` (`EDITOR`, `CREATOR`, and `CLIENT` receive `403`, cross-tenant callers receive `404`). Prompts, raw model outputs, `runToken`, `providerRequestId`, `routingMetadata`, `brandContext`, and object keys are redacted.
- **No hidden costs**: Failed and `UNKNOWN` text AI attempts (`AIUsage`) and `FAILED`/`UNKNOWN` media generation jobs (`MediaGeneration`) stay included in summary totals and model route breakdowns. Unpriced events keep cost as `null` (`UNKNOWN` / `PARTIAL`) rather than `$0.00`, and estimated text costs stay separated from settled media charges (`MediaGeneration.actualCostUsd`) and quoted estimates (`quotedCostUsd`). Attempt-level failures (`!success || unknownOutcome`) and successful retry attempts belonging to `FAILED` parent `AIJob` rows (`parentJobFailedAttempts`) are reported separately so dollar and count totals remain 1:1.
- **Per-video attribution, SQL window totals, and safe windows**: Reused/uploaded renders (`NONE` media charges) and incomplete source scans keep `measuredMediaActualPerVideoInr` as `null` (`INSUFFICIENT_OR_PARTIAL_TELEMETRY`) rather than claiming ₹0/video target compliance, while `workspaceSpendPerSucceededRenderInr` reports raw aggregate media spend divided by renders separately. Unattributed media jobs group under `UNATTRIBUTED_KIND_GROUP` unless `MediaGeneration.configuration` records verified provider/model fields. When summary source scan limits are reached, SQL full-window aggregates preserve accurate `summary` and `byModel` totals while setting `coverage.complete=false`. The Credits UI freezes UTC 30-day window bounds across overview pagination and CSV/JSON exports and aborts in-flight exports cleanly on filter changes, access loss, or unmount.
- **Benchmark FX & exports**: INR displays use `AI_COST_INR_PER_USD` (default `85` INR/USD planning benchmark) with explicit disclosure that real settled invoices may differ. Exports support JSON and CWE-1236 UTF-8 BOM (`0xEF 0xBB 0xBF`) CSV with `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, and an `ai_cost_baseline.exported` `AuditLog` entry.

## Billing action access changes

Denied checkout, portal, credit adjustment and reservation review actions clear the credit view and private drafts on 401, 403 or 404. Temporary failures preserve retry keys where supported. Late results cannot redirect or refresh an abandoned view. Leaving the view does not cancel an accepted server operation. Check the ledger before retrying an uncertain adjustment.

## Pending credit forms

The amount, reason, consumption and review evidence fields are disabled while Credits is busy. Transient failures restore editing with all four values intact. In the mounted view, adjustment retries reuse the original amount, trimmed reason and key. After a failed submission, starting a different adjustment requires a successful history refresh and explicit restart. A platform downgrade clears admin drafts. Leaving the page does not cancel a server operation.

## Settlement reconciliation

After an uncertain reservation review, the same submission can be retried. Changed values require a successful credits refresh first. After a confirmed adjustment or settlement, stale balances and write controls stay hidden if history cannot be refreshed. Refresh only reads data. An isolated HTTP replay produced one settlement entry and one audit record.

## Mixed refresh failures

A billing 503 previously masked a later credit history 403 and left both balances and the adjustment draft visible in an isolated browser reproduction. The parallel reads now reject access loss immediately and report temporary errors only after sibling reads finish. A successful retry starts with an empty adjustment draft.

## Workspace invoice history

Invoice list responses include the authorized organizationId on the page and each item. The cursor echoes the requested invoice ID or null on the first page. nextCursor and nextBefore describe the last returned row when more records exist. The client rejects wrong scopes, inconsistent continuation markers, invalid rows and repeated IDs before updating the table. An invalid continuation leaves previously verified rows available for a read-only retry. Access denial clears billing data.

Workspace list and detail reads suppress unsupported invoice destinations. The web client checks again before rendering links and sends no referrer. The current allowlist covers HTTPS on invoice.stripe.com, pay.stripe.com and files.stripe.com without credentials or custom ports. Other hosts require review before adding support. A missing hosted link can fall back to a validated PDF, then to the provider reference. These display checks do not modify provider events, stored invoices or credits.

## Credit history and open reservations

The workspace ledger echoes organizationId and the requested sequence in before. Open reservations include organizationId, reservationState and reservationBefore, including null values for the initial unfiltered summary. Existing page sizes and continuation fields are unchanged.

Credits validates each page against the workspace, request position and selected state before displaying it. Ledger sequence numbers must decrease. Open holds use descending creation time with descending ID for ties. A hold that settles between reads can still anchor the next page. Duplicate IDs and inconsistent continuation markers invalidate the whole incoming page. Temporary failures leave the previous page available for retry. Access denial clears the protected view. These checks do not change ledger entries or settle holds.
