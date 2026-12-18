CREATE TABLE "BillingAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sequence" SERIAL NOT NULL UNIQUE,
    "eventId" TEXT NOT NULL REFERENCES "BillingEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "outcome" TEXT NOT NULL CHECK ("outcome" IN ('APPLIED', 'IGNORED', 'FAILED')),
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "BillingAttempt_eventId_sequence_idx" ON "BillingAttempt"("eventId", "sequence");
