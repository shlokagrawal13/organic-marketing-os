import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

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

function createArchivedAsset(organizationId: string, createdBy: string) {
  return db.asset.create({
    data: {
      organizationId,
      createdBy,
      archivedAt: new Date("2026-12-01T00:00:00.000Z"),
      name: `asset-${randomUUID().slice(0, 8)}.png`,
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 128,
      sha256: randomUUID(),
      objectKey: `${organizationId}/archived/${randomUUID()}.png`,
    },
  });
}

function createExpiredInvitation(organizationId: string) {
  return db.invitation.create({
    data: {
      organizationId,
      email: `expired-${randomUUID().slice(0, 8)}@example.test`,
      role: "CREATOR",
      tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() - 86_400_000),
    },
  });
}

test("Fallback regression: role loss between preview and execute blocks both retention-review and reconcile-archived-assets cleanly", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Role Loss Governance Regression" },
  });
  orgs.push(org.id);

  const promotedAdmin = await actor(org.id, "ADMIN");
  const removedAdmin = await actor(org.id, "ADMIN");
  users.push(promotedAdmin.id, removedAdmin.id);

  const expiredInvite = await createExpiredInvitation(org.id);
  const archivedAsset = await createArchivedAsset(org.id, promotedAdmin.id);

  const retentionRoute = `/workspaces/${org.id}/operations/retention-review`;
  const reconcileRoute = `/workspaces/${org.id}/operations/reconcile-archived-assets`;

  const retentionPreview = await promotedAdmin.call(retentionRoute, "POST", {
    dryRun: true,
  });
  assert.equal(retentionPreview.status, 201);
  const retentionHash = (retentionPreview.body as { previewHash: string })
    .previewHash;

  const reconcilePreview = await removedAdmin.call(reconcileRoute, "POST", {
    dryRun: true,
  });
  assert.equal(reconcilePreview.status, 201);
  const reconcileHash = (reconcilePreview.body as { previewHash: string })
    .previewHash;

  // Downgrade first admin to EDITOR and delete second admin's membership before execution
  await db.membership.update({
    where: {
      userId_organizationId: {
        userId: promotedAdmin.id,
        organizationId: org.id,
      },
    },
    data: { role: "EDITOR" },
  });
  await db.membership.delete({
    where: {
      userId_organizationId: {
        userId: removedAdmin.id,
        organizationId: org.id,
      },
    },
  });

  const deniedRetention = await promotedAdmin.call(retentionRoute, "POST", {
    dryRun: false,
    previewHash: retentionHash,
  });
  assert.equal(deniedRetention.status, 403);

  const deniedReconcile = await removedAdmin.call(reconcileRoute, "POST", {
    dryRun: false,
    previewHash: reconcileHash,
  });
  assert.equal(deniedReconcile.status, 404);

  assert.ok(
    await db.invitation.findUnique({ where: { id: expiredInvite.id } }),
    "Expired invitation must remain untouched after role downgrade",
  );
  assert.ok(
    await db.asset.findUnique({ where: { id: archivedAsset.id } }),
    "Archived asset must remain untouched after membership removal",
  );
  assert.equal(
    await db.auditLog.count({
      where: {
        organizationId: org.id,
        action: { in: ["retention.pruned", "data.assets.reconciled"] },
      },
    }),
    0,
  );
});

test("Fallback regression: cross-workspace batches reject foreign previewHashes and preserve neighbor workspace records", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Cross Tenant Batch A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Cross Tenant Batch B" },
  });
  orgs.push(orgA.id, orgB.id);

  // Same user owns both workspaces to verify workspace binding even for shared actors
  const multiOwner = await actor(orgA.id, "OWNER");
  users.push(multiOwner.id);
  await db.membership.create({
    data: { userId: multiOwner.id, organizationId: orgB.id, role: "OWNER" },
  });

  const inviteA = await createExpiredInvitation(orgA.id);
  const inviteB = await createExpiredInvitation(orgB.id);
  const assetA = await createArchivedAsset(orgA.id, multiOwner.id);
  const assetB = await createArchivedAsset(orgB.id, multiOwner.id);

  await db.creditReservation.createMany({
    data: [
      {
        organizationId: orgA.id,
        reference: `ai:${randomUUID()}`,
        credits: 5,
        state: "RESERVED",
      },
      {
        organizationId: orgB.id,
        reference: `media:${randomUUID()}`,
        credits: 3,
        state: "RESERVED",
      },
    ],
  });

  const retPrevA = await multiOwner.call(
    `/workspaces/${orgA.id}/operations/retention-review`,
    "POST",
    { dryRun: true },
  );
  const recPrevA = await multiOwner.call(
    `/workspaces/${orgA.id}/operations/reconcile-archived-assets`,
    "POST",
    { dryRun: true },
  );
  assert.equal(retPrevA.status, 201);
  assert.equal(recPrevA.status, 201);

  const hashRetA = (retPrevA.body as { previewHash: string }).previewHash;
  const hashRecA = (recPrevA.body as { previewHash: string }).previewHash;

  // Replay Org A previewHashes against Org B -> rejected with 409 Conflict
  const crossRet = await multiOwner.call(
    `/workspaces/${orgB.id}/operations/retention-review`,
    "POST",
    { dryRun: false, previewHash: hashRetA },
  );
  const crossRec = await multiOwner.call(
    `/workspaces/${orgB.id}/operations/reconcile-archived-assets`,
    "POST",
    { dryRun: false, previewHash: hashRecA },
  );
  assert.equal(crossRet.status, 409);
  assert.equal(crossRec.status, 409);

  // Execute valid batches in Org A only
  const applyRetA = await multiOwner.call(
    `/workspaces/${orgA.id}/operations/retention-review`,
    "POST",
    { dryRun: false, previewHash: hashRetA },
  );
  const applyRecA = await multiOwner.call(
    `/workspaces/${orgA.id}/operations/reconcile-archived-assets`,
    "POST",
    { dryRun: false, previewHash: hashRecA },
  );
  assert.equal(applyRetA.status, 201);
  assert.equal(applyRecA.status, 201);

  assert.equal(
    await db.invitation.findUnique({ where: { id: inviteA.id } }),
    null,
  );
  assert.equal(await db.asset.findUnique({ where: { id: assetA.id } }), null);
  assert.ok(
    await db.invitation.findUnique({ where: { id: inviteB.id } }),
    "Org B invitation must remain untouched after Org A execution",
  );
  assert.ok(
    await db.asset.findUnique({ where: { id: assetB.id } }),
    "Org B archived asset must remain untouched after Org A execution",
  );
  assert.equal(
    await db.creditReservation.count({ where: { organizationId: orgA.id } }),
    1,
    "Org A financial reservations must remain intact after retention cleanup",
  );
  assert.equal(
    await db.creditReservation.count({ where: { organizationId: orgB.id } }),
    1,
  );
});

test("Fallback regression: newly attached RenderInput, MediaGeneration.assetId, RenderJob musicAssetId, and RenderJob snapshot references block stale batch and protect assets", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "New Asset Reference Regression" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const renderInputAsset = await createArchivedAsset(org.id, owner.id);
  const generatedOutputAsset = await createArchivedAsset(org.id, owner.id);
  const renderMusicAsset = await createArchivedAsset(org.id, owner.id);
  const renderSnapshotAsset = await createArchivedAsset(org.id, owner.id);
  const freeAsset = await createArchivedAsset(org.id, owner.id);

  const route = `/workspaces/${org.id}/operations/reconcile-archived-assets`;
  const initialPreview = await owner.call(route, "POST", { dryRun: true });
  assert.equal(initialPreview.status, 201);
  const initialHash = (initialPreview.body as { previewHash: string })
    .previewHash;
  assert.equal(
    (initialPreview.body as { totalCandidates: number }).totalCandidates,
    5,
  );

  // Attach newly created RenderInput, MediaGeneration.assetId, RenderJob.options.musicAssetId, and RenderJob.snapshot.scenes
  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "Render reference draft",
      platform: "YOUTUBE",
      format: "VIDEO",
      scenes: [],
    },
  });
  const renderJob = await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: `ref-job-${randomUUID()}`,
      requestHash: randomUUID(),
      snapshot: { scenes: [{ audioAssetId: renderSnapshotAsset.id }] },
      options: { musicAssetId: renderMusicAsset.id },
      totalScenes: 1,
      status: "QUEUED",
    },
  });
  await db.renderInput.create({
    data: {
      renderId: renderJob.id,
      assetId: renderInputAsset.id,
    },
  });
  await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      assetId: generatedOutputAsset.id,
      requestKey: `gen-${randomUUID()}`,
      requestHash: randomUUID(),
      configuration: {},
      request: { prompt: "output asset link" },
      state: "SUCCEEDED",
      quotedCredits: 1,
      quotedCostUsd: 0.05,
    },
  });

  // Note: RenderInput triggers exclusion AND previewHash invalidates cleanly
  const staleExecute = await owner.call(route, "POST", {
    dryRun: false,
    previewHash: initialHash,
  });
  assert.equal(staleExecute.status, 409);

  const refreshed = await owner.call(route, "POST", { dryRun: true });
  assert.equal(refreshed.status, 201);
  const refreshedBody = refreshed.body as {
    previewHash: string;
    candidates: Array<{ id: string }>;
  };
  assert.deepEqual(
    refreshedBody.candidates.map((c) => c.id),
    [freeAsset.id],
  );

  const applied = await owner.call(route, "POST", {
    dryRun: false,
    previewHash: refreshedBody.previewHash,
  });
  assert.equal(applied.status, 201);
  assert.equal(await db.asset.count({ where: { organizationId: org.id } }), 4);
  assert.equal(
    await db.asset.findUnique({ where: { id: freeAsset.id } }),
    null,
  );
  for (const protectedId of [
    renderInputAsset.id,
    generatedOutputAsset.id,
    renderMusicAsset.id,
    renderSnapshotAsset.id,
  ]) {
    assert.ok(
      await db.asset.findUnique({ where: { id: protectedId } }),
      `Protected asset ${protectedId} must survive reconciliation`,
    );
  }
});

test("Fallback regression: legal hold transitions invalidate archived previewHash via lastReleaseId and new retention eligibility invalidates small batches", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Hold Release & Retention Drift Regression" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const holdRoute = `/workspaces/${org.id}/operations/legal-hold`;
  const recRoute = `/workspaces/${org.id}/operations/reconcile-archived-assets`;
  const retRoute = `/workspaces/${org.id}/operations/retention-review`;

  const archived = await createArchivedAsset(org.id, owner.id);
  const initialInvite = await createExpiredInvitation(org.id);

  const preHoldRec = await owner.call(recRoute, "POST", { dryRun: true });
  const preDriftRet = await owner.call(retRoute, "POST", { dryRun: true });
  assert.equal(preHoldRec.status, 201);
  assert.equal(preDriftRet.status, 201);

  const recHash = (preHoldRec.body as { previewHash: string }).previewHash;
  const retHash = (preDriftRet.body as { previewHash: string }).previewHash;

  // Hold enable -> 423 Locked -> Hold release -> 409 Conflict because lastReleaseId changed
  const holdEnabled = await owner.call(holdRoute, "POST", {
    reason: "Freeze during lease review",
  });
  assert.equal(holdEnabled.status, 201);
  const holdId = (holdEnabled.body as { hold: { id: string } }).hold.id;

  const lockedRec = await owner.call(recRoute, "POST", {
    dryRun: false,
    previewHash: recHash,
  });
  assert.equal(lockedRec.status, 423);

  const released = await owner.call(holdRoute, "DELETE", {
    releaseReason: "Review cleared",
    expectedHoldId: holdId,
  });
  assert.equal(released.status, 200);

  const postReleaseStaleRec = await owner.call(recRoute, "POST", {
    dryRun: false,
    previewHash: recHash,
  });
  assert.equal(postReleaseStaleRec.status, 409);
  assert.ok(await db.asset.findUnique({ where: { id: archived.id } }));

  // Newly added expired invitation also invalidates retention preview after hold release
  const addedInvite = await createExpiredInvitation(org.id);
  const staleRet = await owner.call(retRoute, "POST", {
    dryRun: false,
    previewHash: retHash,
  });
  assert.equal(staleRet.status, 409);

  // Re-preview includes both expired invitations and succeeds cleanly
  const freshRet = await owner.call(retRoute, "POST", { dryRun: true });
  assert.equal(freshRet.status, 201);
  assert.equal(
    (freshRet.body as { candidates: { total: number } }).candidates.total,
    2,
  );
  const freshRetApply = await owner.call(retRoute, "POST", {
    dryRun: false,
    previewHash: (freshRet.body as { previewHash: string }).previewHash,
  });
  assert.equal(freshRetApply.status, 201);
  assert.equal(
    await db.invitation.findUnique({ where: { id: initialInvite.id } }),
    null,
  );
  assert.equal(
    await db.invitation.findUnique({ where: { id: addedInvite.id } }),
    null,
  );
});
