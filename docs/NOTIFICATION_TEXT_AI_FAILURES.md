# NOTIFY-01P text AI generation failure notification

## Contract

When a worker transaction wins the transition of a strategy, content or scene AI job to FAILED, it writes one durable AI text generation failed notification in that same transaction. Both the normal processing failure path and stale-heartbeat recovery path use the existing notification table. The event key is text-ai:<job-id>:failed; the notification belongs to the job actor and links to the exact job within its organization. The unique key and conditional terminal update prevent duplicate alerts after retries or competing worker recovery. Canceled and successful jobs do not produce this event. Media generation retains its separate existing event.

The body uses the worker's existing bounded failure message. Control characters are compacted and the detail is capped at 500 characters; provider exception text and credentials are not copied into the event. Notification data contains only the job id, task, failed status and the bounded worker message.

## Tenant-bound retrieval and navigation

GET /workspaces/:organizationId/ai/jobs/:id validates the job id and queries by both id and the guard-selected organization. It returns the existing public job projection used by the recent-jobs list, excluding run tokens and stored brand context. Unknown, invalid and cross-tenant IDs use the existing 404/400 behavior.

The notification resolver accepts only the relative same-workspace /ai/jobs/:id route. The workspace opens Create with AI and fetches the exact job through the new endpoint. It pins an older target outside the 50-row recent list, retains the target through polling refreshes, reveals an exact scene job even though ordinary history hides scene jobs, and scrolls to the card.

## Verification and limits

Local API/web production builds, 35/35 notification unit tests, 12/12 focused notification HTTP cases and 7/7 focused browser cases pass. Exact source commit 7f2ac0bbe4586fd5e12428b5f7c4974a06f4b498 passed run 46410378156 across all three jobs and 41 required steps, including the changed worker recovery assertion and 74 browser cases. There is no schema migration, provider call, external delivery or deployment change.

Local and source CI security gates are resolved: Next.js is pinned to 16.4.6 and Prisma 6.19.3 overrides vulnerable effect with 3.22.5 under @prisma/config; clean npm ci and both npm audits report zero vulnerabilities. The full Windows unit run had 124 environment-dependent failures (fonts, FFmpeg/librsvg and Python renderer), while the complete exact Linux CI suite passed. The official package handoff check passed for 744 files/no drift. The docs closure commit still needs exact three-job CI before the paired source ZIP and receipt are created.
