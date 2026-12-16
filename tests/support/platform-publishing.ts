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
    rows,
    contentId: content.id,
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

export async function seedPublishedActivity(
  org: string,
  other: string,
  actor: string,
) {
  const a = await seedPublishingActivity(org, actor);
  const b = await seedPublishingActivity(other, actor);
  const first = new Date("2016-02-01T00:00:00Z");
  const last = new Date("2016-02-03T23:59:59.999Z");
  await db.contentItem.update({
    where: { id: a.contentId },
    data: { revision: 3 },
  });
  // Repeated confirmations for revision 1 span two days. Revision 2 is
  // historical too. Attempt 4 (zero-based) deliberately mismatches its intent.
  for (const [index, completedAt] of [
    first,
    first,
    last,
    last,
    last,
    null,
    new Date("2016-02-04T00:00:00Z"),
  ].entries()) {
    const row = a.rows[index];
    const contentRevision = index === 3 || index === 4 ? 2 : 1;
    if (index === 3)
      await db.publicationIntent.update({
        where: { id: row.intentId },
        data: { contentRevision },
      });
    await db.publicationAttempt.update({
      where: { id: row.id },
      data: { status: "CONFIRMED", completedAt, contentRevision },
    });
  }
  await db.publicationAttempt.update({
    where: { id: b.rows[0].id },
    data: { status: "CONFIRMED", completedAt: last },
  });
  await db.publicationAttempt.update({
    where: { id: b.rows[1].id },
    data: {
      status: "CONFIRMED",
      completedAt: last,
      connectionId: a.rows[0].connectionId,
    },
  });
  await db.publicationAttempt.update({
    where: { id: b.rows[2].id },
    data: { status: "UNKNOWN", completedAt: first },
  });
  return {
    unknownId: b.rows[2].id,
    async cleanup() {
      await db.publicationAttempt.delete({ where: { id: b.rows[1].id } });
      await b.cleanup();
      await a.cleanup();
    },
  };
}
