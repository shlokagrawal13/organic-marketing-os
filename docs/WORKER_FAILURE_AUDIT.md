# Worker failure audit

Render and text AI workers record render.failed or ai.failed in the transaction that marks the job failed. Only the current run can write the event. Audit detail identifies worker failure or stale heartbeat without storing the error or payload.

This supersedes the missing failure-event limitation in the original SUPPORT-01A through D handoff for new failures. Existing render cancellation and successful completion paths remain unchanged. There is no historical backfill.

The update checks the job, organization, actor, RUNNING state and run token. Stale recovery also rechecks the 60-second cutoff, using start time only when heartbeat is absent. The render dispatcher selects at most 50 stale candidates per pass. A lost claim produces no event. Transaction rollback removes both the failure and the event. The existing AI credit review, notification and agent updates remain in their original transaction.

The event identifies the original job actor and exact job ID. The only detail field is source, either worker or stale_heartbeat. No provider calls, payment operations or migrations were added.
