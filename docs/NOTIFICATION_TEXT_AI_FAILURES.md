# NOTIFY-01P text AI generation failure notification

## Contract

When a worker transaction wins the transition of a strategy, content or scene AI job to FAILED, it writes one durable AI text generation failed notification in that same transaction. Both the normal processing failure path and stale-heartbeat recovery path use the existing notification table. The event key is text-ai:<job-id>:failed; the notification belongs to the job actor and links to the exact job within its organization. The unique key and conditional terminal update prevent duplicate alerts after retries or competing worker recovery. Canceled and successful jobs do not produce this event. Media generation retains its separate existing event.

The body uses the worker's existing bounded failure message. Control characters are compacted and the detail is capped at 500 characters; provider exception text and credentials are not copied into the event. Notification data contains only the job id, task, failed status and the bounded worker message.

## Tenant-bound retrieval and navigation

GET /workspaces/:organizationId/ai/jobs/:id validates the job id and queries by both id and the guard-selected organization. It returns the existing public job projection used by the recent-jobs list, excluding run tokens and stored brand context. Unknown, invalid and cross-tenant IDs use the existing 404/400 behavior.

The notification resolver accepts only the relative same-workspace /ai/jobs/:id route. The workspace opens Create with AI and fetches the exact job through the new endpoint. It pins an older target outside the 50-row recent list, retains the target through polling refreshes, reveals an exact scene job even though ordinary history hides scene jobs, and scrolls to the card.

## Verification and limits

Local API/web production builds, 35/35 notification unit tests, 12/12 focused notification HTTP cases and 7/7 focused browser cases pass. Exact worker recovery verification is pending. There is no schema migration, provider call, external delivery or deployment change.

Publication is held because the current exact Next.js pin 16.4.2 is affected by two moderate advisories. Both production and full npm audit report one vulnerability and recommend next@16.4.6, outside the exact pin. Resolve this only through the approved security-upgrade workflow, then rerun local gates and all three GitHub Actions jobs on the exact published commit.
