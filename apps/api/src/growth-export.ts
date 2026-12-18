import type { Prisma } from "@prisma/client";

// Keep every page in the caller's repeatable-read transaction and byte budget.
export async function exportGrowth(
  tx: Prisma.TransactionClient,
  organizationId: string,
  write: (type: string, data: unknown) => Promise<void>,
) {
  const own = { organizationId };
  const child = { ...own, experiment: { is: own } };
  async function stream<T extends { id: string }>(
    type: string,
    fetchPage: (page: {
      orderBy: { id: "asc" };
      take: number;
      cursor?: { id: string };
      skip?: number;
    }) => Promise<T[]>,
    project: (row: T) => unknown = (row) => row,
  ) {
    let cursor: string | undefined;
    while (true) {
      const rows = await fetchPage({
        orderBy: { id: "asc" },
        take: 100,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const row of rows) {
        const data = project(row);
        if (data !== null) await write(type, data);
      }
      // Advance over rejected records too.
      if (rows.length < 100) return;
      cursor = rows[rows.length - 1].id;
    }
  }
  await stream("growthExperiment", (page) =>
    tx.growthExperiment.findMany({
      ...page,
      where: own,
      select: {
        id: true,
        organizationId: true,
        revision: true,
        title: true,
        type: true,
        status: true,
        hypothesis: true,
        objective: true,
        primaryMetric: true,
        metricKind: true,
        secondaryMetrics: true,
        platform: true,
        windowStart: true,
        windowEnd: true,
        minimumSamplePerVariant: true,
        confidenceLevel: true,
        minimumLiftAbsolute: true,
        notes: true,
        createdBy: true,
        activatedAt: true,
        pausedAt: true,
        completedAt: true,
        archivedAt: true,
        canceledAt: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  );
  await stream("growthVariant", (page) =>
    tx.growthVariant.findMany({
      ...page,
      where: child,
      select: {
        id: true,
        organizationId: true,
        experimentId: true,
        label: true,
        key: true,
        isControl: true,
        summary: true,
        sortOrder: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  );
  await stream(
    "growthObservation",
    (page) =>
      tx.growthObservation.findMany({
        ...page,
        where: { ...child, variant: { is: own } },
        select: {
          id: true,
          organizationId: true,
          experimentId: true,
          variantId: true,
          metricKey: true,
          provenance: true,
          numerator: true,
          denominator: true,
          value: true,
          sampleSize: true,
          windowStart: true,
          windowEnd: true,
          observedAt: true,
          sourceLabel: true,
          isPartial: true,
          notes: true,
          recordedBy: true,
          createdAt: true,
          variant: { select: { experimentId: true } },
        },
      }),
    ({ variant, ...row }) => {
      // Independent foreign keys do not guarantee that the variant belongs to this experiment.
      return variant.experimentId === row.experimentId
        ? { ...row, verified: false }
        : null;
    },
  );
  await stream("growthRecommendation", (page) =>
    tx.growthRecommendation.findMany({
      ...page,
      where: child,
      select: {
        id: true,
        organizationId: true,
        experimentId: true,
        revision: true,
        title: true,
        summary: true,
        target: true,
        status: true,
        proposedRule: true,
        evidenceSummary: true,
        requiresBrandApproval: true,
        brandChangeApproved: true,
        overrideValue: true,
        decisionNote: true,
        decidedBy: true,
        decidedAt: true,
        createdBy: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  );
}
