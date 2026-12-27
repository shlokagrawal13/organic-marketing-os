# Workspace Operational Alerts (`ALERTS-01A` – `ALERTS-01B`)

Workspace Alerts, Operations and AI status use the same worker heartbeat rules as Platform Operations. Timestamps must be positive epoch milliseconds written as decimal digits. A heartbeat expires at 30 seconds. Clock skew up to 60 seconds ahead is tolerated. Invalid timestamps cannot suppress a backlog warning.

Implements Master Specification **Section 122 (`ALERTS`)** inside `NotificationsModule` (`apps/api/src/notifications.ts`, `apps/api/src/alerts.ts`) and `NotificationsPanel` (`apps/web/app/notifications-panel.tsx`, `apps/web/app/workspace-alerts.tsx`).

## Eight Canonical Operational Signals

`GET /api/workspaces/:organizationId/alerts` evaluates up to `[1, 168]` lookback hours (default `24`) across:

1. **Publishing failed (`PUBLISHING_FAILED`)**: Failed/blocked/uncertain `PublicationAttempt`s and `PublicationSchedule`s requiring operator review.
2. **Provider unavailable (`PROVIDER_UNAVAILABLE`)**: Open Redis AI provider circuit breakers (`RedisProviderHealthStore`) and connected channels needing OAuth reconnect (`refreshPendingAt` or expired refresh grant).
3. **Credits low (`CREDITS_LOW`, financially restricted)**: Compares `CreditAccount.available` against `CREDITS_LOW_THRESHOLD` and counts `REVIEW` reservations.
4. **Payment failed (`PAYMENT_FAILED`, financially restricted)**: Unhealthy `BillingSubscription` states (`past_due`, `unpaid`, `incomplete_expired`), failed webhook `BillingEvent`s, and unpaid/past-due `BillingInvoice`s.
5. **Rendering stuck (`RENDERING_STUCK`)**: Running `RenderJob`s exceeding the 60s heartbeat timeout (`STALE_JOB_HEARTBEAT_MS`), stale queued renders (>5m), and recent failed renders.
6. **Analytics sync status (`ANALYTICS_SYNC_FAILED`)**: Explicitly reports `UNAVAILABLE` because external asynchronous analytics ingestion (`Section 119`) is not yet connected.
7. **Unusual API spend (`UNUSUAL_API_SPEND`, financially restricted)**: Independently compares 24h `AIUsage.estimatedCostUsd` and `MediaGeneration.actualCostUsd` against their prior 7-day daily baselines (`>= 2x` and `>= $0.25` delta), keeping unknown costs distinct from `$0.00` and never mixing estimates with actual settlement charges.
8. **System health problem (`SYSTEM_HEALTH_PROBLEM`)**: Verifies PostgreSQL, Redis, and worker heartbeats (`worker:heartbeat`, `render:heartbeat`, `media-generation:heartbeat`) correlated against queued/running backlog counts.

## Access Control & Security

- Enforces `TenantGuard` (`401` unauthenticated, `404` non-member) and `NOTIFICATION_ROLES` (`403` `CLIENT`).
- Restricts `CREDITS_LOW`, `PAYMENT_FAILED`, and `UNUSUAL_API_SPEND` (`state: "RESTRICTED"`, zero financial amounts) for non-financial roles (`EDITOR`, `CREATOR`) while allowing `OWNER`, `ADMIN`, and `ANALYST`.
- Filters sensitive secrets (`findForbiddenAlertFields`), uses CWE-1236 formula-safe UTF-8 CSV export (`workspace-alerts.csv`), and preserves all existing Notification Center SSE, focus containment, Escape restoration, and unread acknowledgement invariants.
