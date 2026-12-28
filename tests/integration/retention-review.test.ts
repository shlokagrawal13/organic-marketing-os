import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

const FORBIDDEN_KEYS = new Set([
  "reason",
  "caseReference",
  "releaseReason",
  "actorId",
  "entityId",
  "previewHash",
  "lastReleaseId",
  "reconciledBy",
  "prunedBy",
  "enabledBy",
  "releasedBy",
  "priorHoldId",
  "detail",
  "passwordHash",
  "tokenHash",
  "objectKey",
  "outputKey",
  "thumbnailKey",
  "captionsKey",
  "requestKey",
  "requestHash",
]);

function findForbiddenKeys(value: unknown, path = "$"): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      hits.push(...findForbiddenKeys(item, `${path}[${idx}]`));
    });
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const next = `${path}.${k}`;
      if (FORBIDDEN_KEYS.has(k)) hits.push(next);
      hits.push(...findForbiddenKeys(v, next));
    }
  }
  return hits;
}

function createExpiredInvitation(organizationId: string, label: string) {
  return db.invitation.create({
    data: {
      organizationId,
      email: `${label}-${randomUUID().slice(0, 8)}@example.test`,
      role: "CREATOR",
      tokenHash: `tok-${randomUUID()}`,
      expiresAt: new Date(Date.now() - 86_400_000),
    },
  });
}

function createArchivedAsset(
  organizationId: string,
  createdBy: string,
  bytes = 512,
  archivedAt = new Date("2026-12-01T00:00:00.000Z"),
) {
  return db.asset.create({
    data: {
      organizationId,
      createdBy,
      archivedAt,
      name: `arch-${randomUUID().slice(0, 8)}.png`,
      kind: "IMAGE",
      mimeType: "image/png",
      bytes,
      sha256: randomUUID(),
      objectKey: `${organizationId}/archived/${randomUUID()}.png`,
    },
  });
}

async function fetchRaw(
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; headers: Headers; body: string }> {
  const res = await fetch(`${base}${path}`, { headers });
  const body = await res.text();
  return { status: res.status, headers: res.headers, body };
}

after(async () => {
  if (orgs.length) {
    await db.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.renderInput.deleteMany({
      where: { render: { organizationId: { in: orgs } } },
    });
    await db.renderJob.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.publicationAttempt.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.publicationSchedule.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.publicationPolicyReview.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.publicationIntent.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.socialConnection.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.contentVersion.deleteMany({
      where: { content: { organizationId: { in: orgs } } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.asset.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.invitation.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.creditReservation.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.creditEntry.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.creditAccount.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.membership.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length) {
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

test("Retention review status: RBAC, tenant isolation, batch vs total counts, archived-asset exclusions, optional review interval, zero side effects", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({ data: { name: "Ret Review A" } });
  const orgB = await db.organization.create({ data: { name: "Ret Review B" } });
  orgs.push(orgA.id, orgB.id);

  const ownerA = await actor(orgA.id, "OWNER");
  const adminA = await actor(orgA.id, "ADMIN");
  const editorA = await actor(orgA.id, "EDITOR");
  const analystA = await actor(orgA.id, "ANALYST");
  const clientA = await actor(orgA.id, "CLIENT");
  const ownerB = await actor(orgB.id, "OWNER");
  users.push(
    ownerA.id,
    adminA.id,
    editorA.id,
    analystA.id,
    clientA.id,
    ownerB.id,
  );

  // 105 expired invitations (> batch limit 100) to prove total vs batch distinction
  await db.invitation.createMany({
    data: Array.from({ length: 105 }, (_, i) => ({
      organizationId: orgA.id,
      email: `bulk-exp-${i}-${randomUUID().slice(0, 6)}@example.test`,
      role: "CREATOR",
      tokenHash: `bulk-${randomUUID()}`,
      expiresAt: new Date(Date.now() - (i + 10) * 60_000),
    })),
  });
  // 1 unexpired invitation must be excluded
  await db.invitation.create({
    data: {
      organizationId: orgA.id,
      email: `future-${randomUUID().slice(0, 6)}@example.test`,
      role: "CREATOR",
      tokenHash: `fut-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });

  // 1 free archived asset + 1 referenced archived asset (must be excluded!)
  const freeAsset = await createArchivedAsset(orgA.id, ownerA.id, 1024);
  const referencedAsset = await createArchivedAsset(orgA.id, ownerA.id, 4096);
  const activeAsset = await db.asset.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      archivedAt: null,
      name: "active.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 2048,
      sha256: randomUUID(),
      objectKey: `${orgA.id}/active/${randomUUID()}.png`,
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Holds archived ref",
      platform: "YOUTUBE",
      format: "VIDEO",
      scenes: [{ visualAssetId: referencedAsset.id }],
    },
  });

  // Org B data must never appear in Org A status
  await createExpiredInvitation(orgB.id, "orgb");
  await createArchivedAsset(orgB.id, ownerB.id, 9999);

  // Stale render without output (eligible) vs with output (protected)
  const content = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Render holder",
      platform: "YOUTUBE",
      format: "VIDEO",
      scenes: [],
    },
  });
  const oldAt = new Date(Date.now() - 48 * 3600_000);
  await db.renderJob.createMany({
    data: [
      {
        organizationId: orgA.id,
        contentId: content.id,
        contentRevision: 1,
        actorId: ownerA.id,
        requestKey: `r-free-${randomUUID()}`,
        requestHash: randomUUID(),
        snapshot: { scenes: [] },
        options: {},
        totalScenes: 0,
        status: "FAILED",
        createdAt: oldAt,
      },
      {
        organizationId: orgA.id,
        contentId: content.id,
        contentRevision: 1,
        actorId: ownerA.id,
        requestKey: `r-keep-${randomUUID()}`,
        requestHash: randomUUID(),
        snapshot: { scenes: [] },
        options: {},
        totalScenes: 0,
        status: "FAILED",
        createdAt: oldAt,
        outputKey: `${orgA.id}/renders/keep.mp4`,
      },
    ],
  });

  const statusPath = `/workspaces/${orgA.id}/operations/retention-review/status`;
  // Auth / RBAC / tenant checks
  const unauth = await fetchRaw(statusPath, {
    "X-Requested-With": "MarketingOS",
  });
  assert.equal(unauth.status, 401);
  for (const denied of [editorA, analystA, clientA]) {
    assert.equal((await denied.call(statusPath)).status, 403);
  }
  assert.equal((await ownerB.call(statusPath)).status, 404);

  const auditCountBefore = await db.auditLog.count({
    where: { organizationId: orgA.id },
  });
  const invCountBefore = await db.invitation.count({
    where: { organizationId: orgA.id },
  });
  const assetCountBefore = await db.asset.count({
    where: { organizationId: orgA.id },
  });

  // Two consecutive read-only checks (OWNER then ADMIN) -> zero DB writes
  const res1 = await ownerA.call(statusPath);
  const res2 = await adminA.call(`${statusPath}?reviewIntervalDays=30`);
  assert.equal(res1.status, 200);
  assert.equal(res2.status, 200);

  const body1 = res1.body as any;
  assert.equal(body1.organizationId, orgA.id);
  assert.equal(body1.readOnly, true);
  assert.equal(body1.automatedSchedulingActive, false);
  assert.equal(body1.legalHold.state, "inactive");
  assert.equal(body1.legalHold.active, false);
  assert.equal(body1.legalHold.blocksDestructiveCleanup, false);
  assert.equal(body1.categories.expiredInvitations.totalCount, 105);
  assert.equal(body1.categories.expiredInvitations.batchEligibleCount, 100);
  assert.equal(body1.categories.expiredInvitations.batchLimit, 100);
  assert.equal(body1.categories.expiredInvitations.hasMoreThanBatch, true);
  assert.equal(body1.categories.staleRenders.totalCount, 1);
  assert.equal(
    body1.categories.staleRenders.excludesRowsWithPrivateObjects,
    true,
  );
  assert.equal(body1.archivedAssets.totalCandidates, 1);
  assert.equal(body1.archivedAssets.totalEstimatedBytes, freeAsset.bytes);
  assert.equal(body1.archivedAssets.removesStoredObjects, false);
  assert.equal(body1.reviewSchedule.configured, false);
  assert.equal(body1.reviewSchedule.dueStatus, "not_configured");
  assert.equal(body1.reviewSchedule.nextReviewDueAt, null);
  assert.equal(body1.dbTrackedStorage.assetsCount, 3);
  assert.equal(
    body1.dbTrackedStorage.assetBytes,
    freeAsset.bytes + referencedAsset.bytes + activeAsset.bytes,
  );
  assert.deepEqual(findForbiddenKeys(body1), []);

  // With explicit operator-supplied interval and no recorded cleanup -> due_unknown_history
  const body2 = res2.body as any;
  assert.equal(body2.reviewSchedule.configured, true);
  assert.equal(body2.reviewSchedule.reviewIntervalDays, 30);
  assert.equal(body2.reviewSchedule.dueStatus, "due_unknown_history");
  assert.equal(body2.reviewSchedule.basis, "operator_supplied_interval_only");
  assert.equal(body2.reviewSchedule.automatedSchedulingActive, false);
  assert.deepEqual(findForbiddenKeys(body2), []);

  // Invalid reviewIntervalDays rejected with 400
  assert.equal(
    (await ownerA.call(`${statusPath}?reviewIntervalDays=0`)).status,
    400,
  );
  assert.equal(
    (await ownerA.call(`${statusPath}?reviewIntervalDays=9999`)).status,
    400,
  );
  assert.equal(
    (await ownerA.call(`${statusPath}?reviewIntervalDays=abc`)).status,
    400,
  );

  // Active legal hold updates status safely without leaking reason/caseReference/actorId
  const holdEnable = await ownerA.call(
    `/workspaces/${orgA.id}/operations/legal-hold`,
    "POST",
    {
      reason: "CONFIDENTIAL-HOLD-REASON-MARKER",
      caseReference: "CONFIDENTIAL-CASE-999",
    },
  );
  assert.equal(holdEnable.status, 201);
  const heldStatus = await ownerA.call(statusPath);
  assert.equal(heldStatus.status, 200);
  const heldRaw = JSON.stringify(heldStatus.body);
  assert.equal((heldStatus.body as any).legalHold.state, "active");
  assert.equal((heldStatus.body as any).legalHold.active, true);
  assert.equal((heldStatus.body as any).legalHold.hasCaseReference, true);
  assert.equal(
    (heldStatus.body as any).legalHold.blocksDestructiveCleanup,
    true,
  );
  assert.ok(!heldRaw.includes("CONFIDENTIAL-HOLD-REASON-MARKER"));
  assert.ok(!heldRaw.includes("CONFIDENTIAL-CASE-999"));
  assert.ok(!heldRaw.includes(ownerA.id));
  assert.deepEqual(findForbiddenKeys(heldStatus.body), []);

  // Confirm two initial status checks wrote zero DB rows (only hold enable added 1)
  assert.equal(
    await db.auditLog.count({ where: { organizationId: orgA.id } }),
    auditCountBefore + 1,
  );
  assert.equal(
    await db.invitation.count({ where: { organizationId: orgA.id } }),
    invCountBefore,
  );
  assert.equal(
    await db.asset.count({ where: { organizationId: orgA.id } }),
    assetCountBefore,
  );
});

test("Retention review history: allowlist projection, legacy vs scoped reconciliation, malformed detail, deleted actor, tied timestamps, cursor tampering, concurrent inserts", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({ data: { name: "Ret Hist A" } });
  const orgB = await db.organization.create({ data: { name: "Ret Hist B" } });
  orgs.push(orgA.id, orgB.id);

  const ownerA = await actor(orgA.id, "OWNER");
  const deletedUserId = randomUUID();
  const ownerB = await actor(orgB.id, "OWNER");
  users.push(ownerA.id, ownerB.id);

  const tiedTime = new Date("2026-12-10T12:00:00.000Z");
  await db.auditLog.createMany({
    data: [
      {
        organizationId: orgA.id,
        actorId: ownerA.id,
        action: "retention.pruned",
        entityId: orgA.id,
        createdAt: tiedTime,
        detail: {
          expiredInvitations: 3,
          invalidatedIntents: 1,
          canceledSchedules: 2,
          staleRenders: 4,
          total: 10,
          prunedBy: ownerA.id,
          secretExtra: "MUST-NOT-LEAK-PRUNE",
        },
      },
      {
        organizationId: orgA.id,
        actorId: deletedUserId,
        action: "data.assets.reconciled",
        entityId: orgA.id,
        createdAt: tiedTime,
        detail: {
          scope: "archived-unreferenced",
          prunedCount: 2,
          estimatedBytes: 4096,
          previewHash: "a".repeat(64),
        },
      },
      {
        organizationId: orgA.id,
        actorId: ownerA.id,
        action: "data.assets.reconciled",
        entityId: orgA.id,
        createdAt: new Date("2026-12-09T12:00:00.000Z"),
        detail: {
          prunedCount: 5,
          estimatedBytes: 8192,
          reconciledBy: ownerA.id,
        },
      },
      {
        organizationId: orgA.id,
        actorId: ownerA.id,
        action: "data.legal_hold.enabled",
        entityId: orgA.id,
        createdAt: new Date("2026-12-08T12:00:00.000Z"),
        detail: {
          reason: "PRIVATE-LEGAL-REASON",
          caseReference: "CASE-PRIVATE-77",
          enabledBy: ownerA.id,
        },
      },
      {
        organizationId: orgA.id,
        actorId: ownerA.id,
        action: "retention.pruned",
        entityId: orgA.id,
        createdAt: new Date("2026-12-07T12:00:00.000Z"),
        detail: "corrupted-legacy-string-detail",
      },
      // Non-retention audit event must NEVER appear in retention history
      {
        organizationId: orgA.id,
        actorId: ownerA.id,
        action: "team.invited",
        entityId: orgA.id,
        createdAt: new Date("2026-12-11T12:00:00.000Z"),
        detail: { email: "private-invite@example.test" },
      },
      // Foreign org retention event must NEVER appear in orgA
      {
        organizationId: orgB.id,
        actorId: ownerB.id,
        action: "retention.pruned",
        entityId: orgB.id,
        createdAt: new Date("2026-12-11T13:00:00.000Z"),
        detail: { total: 999 },
      },
    ],
  });

  const histPath = `/workspaces/${orgA.id}/operations/retention-review/history`;
  const page1 = await ownerA.call(`${histPath}?take=2`);
  assert.equal(page1.status, 200);
  const p1 = page1.body as any;
  assert.equal(p1.organizationId, orgA.id);
  assert.equal(p1.totalCount, 5);
  assert.equal(p1.items.length, 2);
  assert.ok(typeof p1.nextCursor === "string" && p1.nextCursor.includes("."));
  assert.deepEqual(findForbiddenKeys(p1), []);

  const rawP1 = JSON.stringify(p1);
  for (const leak of [
    "MUST-NOT-LEAK-PRUNE",
    "PRIVATE-LEGAL-REASON",
    "CASE-PRIVATE-77",
    "private-invite@example.test",
    "a".repeat(64),
    ownerA.id,
    deletedUserId,
    "corrupted-legacy-string-detail",
  ]) {
    assert.ok(!rawP1.includes(leak), `History leaked sensitive value: ${leak}`);
  }

  // Concurrent insert newer than page 1 cursor must NOT duplicate or skip tied items
  await db.auditLog.create({
    data: {
      organizationId: orgA.id,
      actorId: ownerA.id,
      action: "data.legal_hold.released",
      entityId: orgA.id,
      createdAt: new Date("2026-12-15T12:00:00.000Z"),
      detail: {
        releaseReason: "SECRET-RELEASE-REASON",
        releasedBy: ownerA.id,
        priorHoldId: randomUUID(),
      },
    },
  });

  const collected = [...p1.items];
  let cursor = p1.nextCursor as string | null;
  while (cursor) {
    const next = await ownerA.call(
      `${histPath}?take=2&cursor=${encodeURIComponent(cursor)}`,
    );
    assert.equal(next.status, 200);
    const nb = next.body as any;
    assert.deepEqual(findForbiddenKeys(nb), []);
    collected.push(...nb.items);
    cursor = nb.nextCursor;
  }

  assert.equal(collected.length, 5);
  assert.equal(new Set(collected.map((i) => i.id)).size, 5);

  const deletedActorRow = collected.find(
    (i) =>
      i.action === "data.assets.reconciled" &&
      i.reconciliationScope === "archived_unreferenced",
  );
  assert.ok(deletedActorRow);
  assert.equal(deletedActorRow.actorStatus, "deleted");
  assert.equal(deletedActorRow.prunedCount, 2);
  assert.equal(deletedActorRow.estimatedBytes, 4096);
  assert.equal(deletedActorRow.removesStoredObjects, false);

  const legacyReconcileRow = collected.find(
    (i) =>
      i.action === "data.assets.reconciled" &&
      i.reconciliationScope === "legacy_unscoped",
  );
  assert.ok(legacyReconcileRow);
  assert.equal(legacyReconcileRow.actorStatus, "present");

  const malformedRow = collected.find((i) => i.dataQuality === "malformed");
  assert.ok(malformedRow);
  assert.equal(malformedRow.action, "retention.pruned");
  assert.equal(malformedRow.counts.total, null);

  // Tampered / cross-org / cross-filter cursor rejected with 400
  assert.equal(
    (await ownerA.call(`${histPath}?cursor=tampered.cursor`)).status,
    400,
  );
  assert.equal(
    (
      await ownerA.call(
        `${histPath}?action=retention.pruned&cursor=${encodeURIComponent(p1.nextCursor)}`,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await ownerB.call(
        `/workspaces/${orgB.id}/operations/retention-review/history?cursor=${encodeURIComponent(p1.nextCursor)}`,
      )
    ).status,
    400,
  );

  // Invalid action filter / reversed dates / over-limit take rejected
  assert.equal(
    (await ownerA.call(`${histPath}?action=team.invited`)).status,
    400,
  );
  assert.equal(
    (
      await ownerA.call(
        `${histPath}?startDate=2026-12-10T00:00:00.000Z&endDate=2026-12-01T00:00:00.000Z`,
      )
    ).status,
    400,
  );
  assert.equal((await ownerA.call(`${histPath}?take=999`)).status, 400);

  // Status reflects latest scoped vs legacy reconcile history & interval due status
  const st = await ownerA.call(
    `/workspaces/${orgA.id}/operations/retention-review/status?reviewIntervalDays=1`,
  );
  assert.equal(st.status, 200);
  const stb = st.body as any;
  assert.equal(stb.hasLegacyAssetReconcileHistory, true);
  assert.equal(stb.latestRetentionPrune.counts.total, 10);
  assert.equal(
    stb.latestAssetReconcile.reconciliationScope,
    "archived_unreferenced",
  );
  assert.equal(stb.reviewSchedule.dueStatus, "overdue");
});

test("Retention review report: NDJSON manifest, allowlist, SHA-256 verification, filters, RBAC, and zero DB writes", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Ret Report Org" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  const editor = await actor(org.id, "EDITOR");
  users.push(owner.id, editor.id);

  await db.auditLog.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      action: "retention.pruned",
      entityId: org.id,
      detail: {
        expiredInvitations: 2,
        invalidatedIntents: 0,
        canceledSchedules: 1,
        staleRenders: 0,
        total: 3,
        prunedBy: owner.id,
      },
    },
  });

  const reportPath = `/workspaces/${org.id}/operations/retention-review/report?reviewIntervalDays=14&action=retention.pruned`;
  assert.equal((await fetchRaw(reportPath, editor.headers)).status, 403);

  const countBefore = await db.auditLog.count({
    where: { organizationId: org.id },
  });
  const r1 = await fetchRaw(reportPath, owner.headers);
  const r2 = await fetchRaw(reportPath, owner.headers);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.match(
    r1.headers.get("content-type") ?? "",
    /^application\/x-ndjson;\s*charset=utf-8$/i,
  );
  assert.equal(r1.headers.get("cache-control"), "private, no-store");
  assert.equal(
    await db.auditLog.count({ where: { organizationId: org.id } }),
    countBefore,
    "Consecutive read-only reports must write zero audit records",
  );

  const lines = r1.body.trimEnd().split("\n");
  assert.equal(lines.length, 4); // manifest + status + 1 historyEvent + complete
  const manifest = JSON.parse(lines[0]!);
  assert.equal(manifest.type, "manifest");
  assert.equal(manifest.format, "retention-review-ndjson");
  assert.equal(manifest.organizationId, org.id);
  assert.equal(manifest.readOnly, true);
  assert.equal(manifest.automatedSchedulingActive, false);
  assert.equal(manifest.includesRawAuditDetails, false);
  assert.equal(manifest.deletesStoredObjects, false);
  assert.equal(manifest.filters.action, "retention.pruned");
  assert.equal(manifest.filters.reviewIntervalDays, 14);

  const statusLine = JSON.parse(lines[1]!);
  assert.equal(statusLine.type, "status");
  assert.deepEqual(findForbiddenKeys(statusLine.data), []);

  const eventLine = JSON.parse(lines[2]!);
  assert.equal(eventLine.type, "historyEvent");
  assert.deepEqual(findForbiddenKeys(eventLine.data), []);
  assert.ok(!r1.body.includes(owner.id));

  const complete = JSON.parse(lines[3]!);
  assert.equal(complete.type, "complete");
  assert.equal(complete.data.count, 1);
  assert.equal(complete.data.truncated, false);
  assert.equal(complete.data.totalMatchingCount, 1);
  const expectedDigest = createHash("sha256")
    .update(lines.slice(0, -1).join("\n") + "\n")
    .digest("hex");
  assert.equal(complete.data.sha256, expectedDigest);
});

test("Retention review history benchmark: 5,000 synthetic audit rows with tied timestamps paginate deterministically", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Ret Benchmark Org" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const baseTs = Date.parse("2026-12-01T00:00:00.000Z");
  // Insert 5,000 audit rows: 250 retention events interleaved with 4,750 unrelated rows
  await db.auditLog.createMany({
    data: Array.from({ length: 5000 }, (_, i) => {
      const isRetention = i % 20 === 0;
      return {
        organizationId: org.id,
        actorId: owner.id,
        action: isRetention
          ? i % 40 === 0
            ? "retention.pruned"
            : "data.assets.reconciled"
          : "content.updated",
        entityId: org.id,
        // Deliberately introduce groups of 5 tied timestamps
        createdAt: new Date(baseTs + Math.floor(i / 5) * 1000),
        detail: isRetention
          ? {
              total: 1,
              prunedCount: 1,
              estimatedBytes: 100,
              scope: "archived-unreferenced",
            }
          : { seq: i },
      };
    }),
  });

  const histPath = `/workspaces/${org.id}/operations/retention-review/history`;
  const t1 = performance.now();
  const p1 = await owner.call(`${histPath}?take=50`);
  const page1Ms = Number((performance.now() - t1).toFixed(1));
  assert.equal(p1.status, 200);
  const b1 = p1.body as any;
  assert.equal(b1.totalCount, 250);
  assert.equal(b1.items.length, 50);

  const t2 = performance.now();
  const p2 = await owner.call(
    `${histPath}?take=50&cursor=${encodeURIComponent(b1.nextCursor)}`,
  );
  const page2Ms = Number((performance.now() - t2).toFixed(1));
  assert.equal(p2.status, 200);
  const b2 = p2.body as any;
  assert.equal(b2.items.length, 50);

  const p1Ids = new Set(b1.items.map((r: { id: string }) => r.id));
  for (const row of b2.items) {
    assert.ok(!p1Ids.has(row.id), "Page 2 must not overlap page 1");
  }

  console.log(
    JSON.stringify({
      benchmark: "retention-review-history",
      totalAuditRows: 5000,
      matchingRetentionRows: 250,
      pageSize: 50,
      page1Ms,
      page2Ms,
    }),
  );
});

test("Retention review parity: read-only GET status matches untouched POST dry-run previews across boundaries, active holds, cross-tenant refs, retained outputs, schedules with attempts, and >100 archived assets", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Retention Parity A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Retention Parity B" },
  });
  orgs.push(orgA.id, orgB.id);

  const ownerA = await actor(orgA.id, "OWNER");
  const ownerB = await actor(orgB.id, "OWNER");
  users.push(ownerA.id, ownerB.id);

  const nowMs = Date.now();
  // Invitations: 1 clearly expired, 1 well in the future
  await db.invitation.createMany({
    data: [
      {
        organizationId: orgA.id,
        email: `exp-${randomUUID().slice(0, 6)}@example.test`,
        role: "CREATOR",
        tokenHash: `t-${randomUUID()}`,
        expiresAt: new Date(nowMs - 60_000),
      },
      {
        organizationId: orgA.id,
        email: `fut-${randomUUID().slice(0, 6)}@example.test`,
        role: "CREATOR",
        tokenHash: `t-${randomUUID()}`,
        expiresAt: new Date(nowMs + 60_000),
      },
    ],
  });

  const contentA = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Parity draft A",
      platform: "YOUTUBE",
      format: "VIDEO",
      scenes: [],
    },
  });
  const connA = await db.socialConnection.create({
    data: {
      organizationId: orgA.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-${randomUUID().slice(0, 8)}`,
      accountLabel: "Parity Channel",
      scopes: ["upload"],
      accessTokenCiphertext: "dummy-enc",
    },
  });

  // Intents: 1 eligible INVALIDATED without children, 1 CANCELED with a schedule
  await db.publicationIntent.create({
    data: {
      organizationId: orgA.id,
      contentId: contentA.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: {},
      requestKey: `rk-${randomUUID()}`,
      requestHash: randomUUID(),
      status: "INVALIDATED",
      createdBy: ownerA.id,
    },
  });
  const intentWithSched = await db.publicationIntent.create({
    data: {
      organizationId: orgA.id,
      contentId: contentA.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: {},
      requestKey: `rk-${randomUUID()}`,
      requestHash: randomUUID(),
      status: "CANCELED",
      createdBy: ownerA.id,
    },
  });
  const intentForAttempt = await db.publicationIntent.create({
    data: {
      organizationId: orgA.id,
      contentId: contentA.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: {},
      requestKey: `rk-${randomUUID()}`,
      requestHash: randomUUID(),
      status: "CANCELED",
      createdBy: ownerA.id,
    },
  });
  const attempt = await db.publicationAttempt.create({
    data: {
      organizationId: orgA.id,
      intentId: intentForAttempt.id,
      connectionId: connA.id,
      contentId: contentA.id,
      contentRevision: 1,
      requestKey: `ak-${randomUUID()}`,
      requestHash: randomUUID(),
      status: "BLOCKED",
    },
  });
  // Schedules: 1 eligible CANCELED without attemptId, 1 protected CANCELED WITH attemptId
  await db.publicationSchedule.createMany({
    data: [
      {
        organizationId: orgA.id,
        intentId: intentWithSched.id,
        connectionId: connA.id,
        actorId: ownerA.id,
        requestKey: `sk-${randomUUID()}`,
        dueAt: new Date(nowMs - 60_000),
        status: "CANCELED",
        attemptId: null,
      },
      {
        organizationId: orgA.id,
        intentId: intentForAttempt.id,
        connectionId: connA.id,
        actorId: ownerA.id,
        requestKey: `sk-${randomUUID()}`,
        dueAt: new Date(nowMs - 60_000),
        status: "CANCELED",
        attemptId: attempt.id,
      },
    ],
  });

  // Renders: 1 stale scratch FAILED (>24h), 1 just inside 24h window (23h55m), 3 retained outputs (outputKey / thumbnailKey / captionsKey)
  const makeRender = (overrides: Record<string, unknown>) => ({
    organizationId: orgA.id,
    contentId: contentA.id,
    contentRevision: 1,
    actorId: ownerA.id,
    requestKey: `rj-${randomUUID()}`,
    requestHash: randomUUID(),
    snapshot: { scenes: [] },
    options: {},
    totalScenes: 0,
    status: "FAILED" as const,
    ...overrides,
  });
  await db.renderJob.createMany({
    data: [
      makeRender({ createdAt: new Date(nowMs - (24 * 3600_000 + 60_000)) }),
      makeRender({ createdAt: new Date(nowMs - (24 * 3600_000 - 300_000)) }),
      makeRender({
        createdAt: new Date(nowMs - 48 * 3600_000),
        outputKey: `${orgA.id}/o.mp4`,
      }),
      makeRender({
        createdAt: new Date(nowMs - 48 * 3600_000),
        thumbnailKey: `${orgA.id}/t.jpg`,
      }),
      makeRender({
        createdAt: new Date(nowMs - 48 * 3600_000),
        captionsKey: `${orgA.id}/c.srt`,
      }),
    ],
  });

  // 103 archived unreferenced assets (beyond 100 batch size)
  const firstAsset = await createArchivedAsset(
    orgA.id,
    ownerA.id,
    300,
    new Date("2026-11-01T00:00:00.000Z"),
  );
  await db.asset.createMany({
    data: Array.from({ length: 102 }, (_, i) => ({
      organizationId: orgA.id,
      createdBy: ownerA.id,
      archivedAt: new Date(Date.parse("2026-11-02T00:00:00.000Z") + i * 1000),
      name: `bulk-arch-${i}.png`,
      kind: "IMAGE" as const,
      mimeType: "image/png",
      bytes: 100 + i,
      sha256: randomUUID(),
      objectKey: `${orgA.id}/bulk/${randomUUID()}.png`,
    })),
  });

  // Cross-tenant reference: Org B content references Org A's firstAsset ID — must NOT hide it from Org A
  await db.contentItem.create({
    data: {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "Cross-tenant ref probe",
      platform: "YOUTUBE",
      format: "VIDEO",
      scenes: [{ visualAssetId: firstAsset.id }],
    },
  });

  const [getRes, retPost, recPost] = await Promise.all([
    ownerA.call(`/workspaces/${orgA.id}/operations/retention-review/status`),
    ownerA.call(`/workspaces/${orgA.id}/operations/retention-review`, "POST", {
      dryRun: true,
    }),
    ownerA.call(
      `/workspaces/${orgA.id}/operations/reconcile-archived-assets`,
      "POST",
      { dryRun: true },
    ),
  ]);
  assert.equal(getRes.status, 200);
  assert.equal(retPost.status, 201);
  assert.equal(recPost.status, 201);

  const st = getRes.body as any;
  const ret = retPost.body as any;
  const rec = recPost.body as any;

  assert.deepEqual(
    {
      expiredInvitations: st.categories.expiredInvitations.batchEligibleCount,
      invalidatedIntents: st.categories.invalidatedIntents.batchEligibleCount,
      canceledSchedules: st.categories.canceledSchedules.batchEligibleCount,
      staleRenders: st.categories.staleRenders.batchEligibleCount,
    },
    {
      expiredInvitations: ret.candidates.expiredInvitations,
      invalidatedIntents: ret.candidates.invalidatedIntents,
      canceledSchedules: ret.candidates.canceledSchedules,
      staleRenders: ret.candidates.staleRenders,
    },
  );
  assert.equal(st.categories.expiredInvitations.totalCount, 1);
  assert.equal(st.categories.invalidatedIntents.totalCount, 1);
  assert.equal(st.categories.canceledSchedules.totalCount, 1);
  assert.equal(st.categories.staleRenders.totalCount, 1);

  assert.equal(st.archivedAssets.totalCandidates, 103);
  assert.equal(st.archivedAssets.batchCandidates, 100);
  assert.equal(st.archivedAssets.hasMoreThanBatch, true);
  assert.equal(st.archivedAssets.batchCandidates, rec.totalCandidates);
  assert.equal(st.archivedAssets.batchEstimatedBytes, rec.estimatedBytes);
  assert.ok(st.archivedAssets.totalEstimatedBytes > rec.estimatedBytes);
  assert.equal(
    st.archivedAssets.totalEstimatedBytes,
    300 + (102 * (100 + 201)) / 2,
  );
  assert.equal(
    st.archivedAssets.batchEstimatedBytes,
    300 + (99 * (100 + 198)) / 2,
  );

  // Active legal hold: POST returns 423 while read-only GET still reports state=active + exact counts
  const hold = await ownerA.call(
    `/workspaces/${orgA.id}/operations/legal-hold`,
    "POST",
    { reason: "Parity check freeze" },
  );
  assert.equal(hold.status, 201);
  const [heldGet, heldRetPost, heldRecPost] = await Promise.all([
    ownerA.call(`/workspaces/${orgA.id}/operations/retention-review/status`),
    ownerA.call(`/workspaces/${orgA.id}/operations/retention-review`, "POST", {
      dryRun: true,
    }),
    ownerA.call(
      `/workspaces/${orgA.id}/operations/reconcile-archived-assets`,
      "POST",
      { dryRun: true },
    ),
  ]);
  assert.equal(heldGet.status, 200);
  assert.equal((heldGet.body as any).legalHold.state, "active");
  assert.equal((heldGet.body as any).legalHold.blocksDestructiveCleanup, true);
  assert.equal((heldGet.body as any).archivedAssets.totalCandidates, 103);
  assert.equal(heldRetPost.status, 423);
  assert.equal(heldRecPost.status, 423);
});
