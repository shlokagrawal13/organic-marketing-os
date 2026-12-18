import type { Prisma } from "@prisma/client";

type Job = { id: string; organizationId: string; actorId: string };
type Claim = { runToken: string } | { runToken: string | null; cutoff: Date };

// The caller owns the transaction, including notifications and credit settlement.
// Only the worker that wins the RUNNING -> FAILED transition may emit evidence.
export async function failWorkerJob(
  tx: Prisma.TransactionClient,
  kind: "render" | "ai",
  job: Job,
  claim: Claim,
  error: string,
) {
  const stale = "cutoff" in claim;
  const where = {
    id: job.id,
    organizationId: job.organizationId,
    actorId: job.actorId,
    status: "RUNNING" as const,
    runToken: claim.runToken,
    ...(stale
      ? {
          OR: [
            { heartbeatAt: { lt: claim.cutoff } },
            { heartbeatAt: null, startedAt: { lt: claim.cutoff } },
          ],
        }
      : {}),
  };
  const data = { status: "FAILED" as const, error, completedAt: new Date() };
  const changed =
    kind === "render"
      ? await tx.renderJob.updateMany({
          where,
          data: {
            ...data,
            stage: stale ? "Worker interrupted" : "Render failed",
          },
        })
      : await tx.aIJob.updateMany({ where, data });
  if (changed.count) {
    await tx.auditLog.create({
      data: {
        organizationId: job.organizationId,
        actorId: job.actorId,
        entityId: job.id,
        action: kind === "render" ? "render.failed" : "ai.failed",
        detail: { source: stale ? "stale_heartbeat" : "worker" },
      },
    });
  }
  return changed;
}
