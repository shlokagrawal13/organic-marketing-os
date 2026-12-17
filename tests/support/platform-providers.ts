import { randomUUID } from "node:crypto";
import { db } from "./http";

export async function seedProviderActivity(
  organizationId: string,
  other: string,
  actorId: string,
) {
  const secret = "private-" + randomUUID();
  const first = new Date("2011-02-01T00:00:00Z");
  const last = new Date("2011-02-03T23:59:59.999Z");
  const outside = new Date("2011-02-04T00:00:00Z");
  const job = await db.aIJob.create({
    data: {
      organizationId,
      actorId,
      task: "content",
      requestKey: randomUUID(),
      input: { secret },
      status: "SUCCEEDED",
    },
  });
  const usage = {
    organizationId,
    jobId: job.id,
    provider: "primary",
    model: secret,
    providerRequestId: secret,
    latencyMs: 123,
    success: false,
    createdAt: first,
  };
  await db.aIUsage.createMany({
    data: [
      { ...usage, estimatedCostUsd: 0.25 },
      { ...usage, unknownOutcome: true, retryCount: 1, estimatedCostUsd: null },
      {
        ...usage,
        provider: "fallback",
        fallback: true,
        success: true,
        estimatedCostUsd: 0,
        createdAt: last,
      },
      { ...usage, provider: secret, success: true, estimatedCostUsd: 0.000001 },
      { ...usage, createdAt: outside, estimatedCostUsd: 10 },
    ],
  });
  const media = {
    organizationId: other,
    actorId,
    requestHash: secret,
    request: { secret },
    configuration: { provider: "openai", baseUrl: secret },
    // Keep these historical report fixtures out of the live fixture worker queue.
    nextAttemptAt: new Date("2100-01-01T00:00:00Z"),
    quotedCostUsd: 99,
    quotedCredits: 1,
    createdAt: last,
  };
  const missingId = randomUUID();
  await db.mediaGeneration.createMany({
    data: [
      {
        ...media,
        requestKey: randomUUID(),
        state: "SUCCEEDED",
        actualCostUsd: 0.1,
      },
      {
        ...media,
        requestKey: randomUUID(),
        state: "FAILED",
        actualCostUsd: 0.2,
      },
      {
        ...media,
        requestKey: randomUUID(),
        state: "CANCELED",
        actualCostUsd: 0,
      },
      {
        ...media,
        requestKey: randomUUID(),
        state: "UNKNOWN",
        actualCostUsd: 0,
      },
      {
        ...media,
        requestKey: randomUUID(),
        state: "PENDING",
        id: missingId,
        actualCostUsd: null,
      },
      {
        ...media,
        requestKey: randomUUID(),
        state: "QUEUED",
        configuration: { provider: secret },
        actualCostUsd: null,
      },
      {
        ...media,
        requestKey: randomUUID(),
        state: "FAILED",
        createdAt: outside,
      },
    ],
  });
  return { secret, missingId };
}
