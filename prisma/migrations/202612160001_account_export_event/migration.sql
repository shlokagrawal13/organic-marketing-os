CREATE TABLE "AccountExportEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AccountExportEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AccountExportEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AccountExportEvent_userId_createdAt_idx" ON "AccountExportEvent"("userId", "createdAt");
