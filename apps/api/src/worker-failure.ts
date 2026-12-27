import type { Prisma } from "@prisma/client";
import { createRenderNotification } from "./notification-events";

type Job = { id: string; organizationId: string; actorId: string };
type Claim = { runToken: string } | { runToken: string | null; cutoff: Date };

// The caller owns the transaction, including any credit settlement.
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
    // An expired render has no live processor to send the terminal event.
    // Keep the existing event key and never forward raw diagnostic text.
    if (stale && kind === "render") {
      await createRenderNotification(tx, {
        organizationId: job.organizationId,
        renderId: job.id,
        actorId: job.actorId,
        status: "FAILED",
        error:
          "The render worker was interrupted. Review the render before retrying.",
      });
    }
  }
  return changed;
}
