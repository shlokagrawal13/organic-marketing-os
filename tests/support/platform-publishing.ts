import { randomUUID } from "node:crypto";
import { db } from "./http";

export async function seedPublishingActivity(
  organizationId: string,
  createdBy: string,
) {
  const content = await db.contentItem.create({
    data: {
      organizationId,
      title: "Publishing test",
      platform: "YOUTUBE",
      format: "SHORT",
      hook: "test",
      body: "test",
      createdBy,
    },
  });
  const connection = await db.socialConnection.create({
    data: {
      organizationId,
      provider: "YOUTUBE",
      externalAccountId: randomUUID(),
      accountLabel: "Private fixture",
      scopes: ["upload"],
      accessTokenCiphertext: "fixture-private",
    },
  });
  const common = {
    organizationId,
    contentId: content.id,
    contentRevision: 1,
    requestHash: "fixture",
  };
  // Distinct attempts for the same revision. Include both edges of the UTC range.
  const attempts = [
    ["REJECTED", "2016-01-01T00:00:00Z"],
    ["CONFIRMED", "2016-01-01T12:00:00Z"],
    ["UNKNOWN", "2016-01-03T23:59:59.999Z"],
    ["RESERVED", "2016-01-03T01:00:00Z"],
    ["SUBMITTING", "2016-01-01T01:00:00Z"],
    ["BLOCKED", "2016-01-03T02:00:00Z"],
    ["REJECTED", "2016-01-04T00:00:00Z"],
    ["CONFIRMED", "2015-12-31T23:59:59.999Z"],
  ] as const;
  const rows = attempts.map(([status, date]) => ({
    ...common,
    id: randomUUID(),
    intentId: randomUUID(),
    requestKey: randomUUID(),
    connectionId: connection.id,
    status,
    createdAt: new Date(date),
    completedAt:
      status === "SUBMITTING" || status === "RESERVED"
        ? null
        : new Date("2016-01-05T00:00:00Z"),
    providerRequestId: "private-fixture",
  }));
  await db.publicationIntent.createMany({
    data: rows.map((row) => ({
      ...common,
      id: row.intentId,
      createdAt: row.createdAt,
      requestKey: randomUUID(),
      platform: "YOUTUBE",
      snapshot: {},
      createdBy,
    })),
  });
  await db.publicationAttempt.createMany({ data: rows });
  return {
    unknownId: rows[2].id,
    async cleanup() {
      await db.publicationAttempt.deleteMany({
        where: { organizationId, connectionId: connection.id },
      });
      await db.contentItem.delete({ where: { id: content.id } });
      await db.socialConnection.delete({ where: { id: connection.id } });
    },
  };
}
