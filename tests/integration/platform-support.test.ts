import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { digest, hashPassword, token } from "../../packages/core/security";
import { reserveCredits, settleCredits } from "../../packages/core/credits";
import {
  findForbiddenSupportTraceFields,
  parsePlatformSupportTrace,
} from "../../packages/core/platform-support";

const createdUserIds: string[] = [];
const createdOrgIds: string[] = [];
let apiProcess: ChildProcess | null = null;

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate local port.")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(apiRoot: string, proc: ChildProcess) {
  for (let i = 0; i < 60; i += 1) {
    if (proc.exitCode !== null) {
      throw new Error(
        `Isolated platform support API exited early with ${proc.exitCode}.`,
      );
    }
    try {
      const response = await fetch(`${apiRoot}/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for isolated platform support API.");
}

async function createSessionActor(options: {
  name: string;
  email: string;
  password: string;
  verifiedAt?: Date | null;
  organizationId?: string;
  role?: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT";
}) {
  const user = await db.user.create({
    data: {
      name: options.name,
      email: options.email,
      passwordHash: await hashPassword(options.password),
      verifiedAt:
        options.verifiedAt === undefined ? new Date() : options.verifiedAt,
    },
  });
  createdUserIds.push(user.id);
  if (options.organizationId) {
    await db.membership.create({
      data: {
        userId: user.id,
        organizationId: options.organizationId,
        role: options.role || "OWNER",
      },
    });
  }
  const rawToken = token();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: digest(rawToken),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  return {
    id: user.id,
    email: user.email,
    cookie: `mos_session=${rawToken}`,
  };
}

async function httpCall(apiRoot: string, cookie: string | null, path: string) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Requested-With": "MarketingOS",
  };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${apiRoot}${path}`, { method: "GET", headers });
  return {
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    raw: await response.text(),
    get json() {
      return JSON.parse(this.raw);
    },
  };
}

after(async () => {
  if (apiProcess && apiProcess.exitCode === null) {
    const done = new Promise((resolve) => apiProcess!.once("close", resolve));
    apiProcess.kill("SIGTERM");
    const force = setTimeout(() => {
      if (apiProcess && apiProcess.exitCode === null)
        apiProcess.kill("SIGKILL");
    }, 3000);
    await done;
    clearTimeout(force);
  }
  if (createdOrgIds.length > 0) {
    await db.publicationSchedule.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.publicationAttempt.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.publicationPolicyReview.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.publicationIntent.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.socialConnection.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.renderJob.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.aIJob.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.creditReservation.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.creditAccount.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.organization.deleteMany({
      where: { id: { in: createdOrgIds } },
    });
  }
  if (createdUserIds.length > 0) {
    await db.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await db.$disconnect();
});

test("SUPPORT-01A HTTP integration enforces PlatformGuard, strict query validation, tenant boundaries, and secret redaction", async () => {
  await resetFixtureRateBudget();
  const marker = token().slice(0, 8);
  const passwordFixture = `SupportPass-${marker}-123456`;
  const secretValue = `support-http-secret-${marker}`;

  const unverifiedPlatformUser = await createSessionActor({
    name: `Support Unverified ${marker}`,
    email: `support-unverified-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: null,
  });

  const verifiedPlatformUser = await createSessionActor({
    name: `Support Verified ${marker}`,
    email: `support-verified-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: new Date(),
  });

  const orgA = await db.organization.create({
    data: { name: `SupportOrgA-${marker}`, timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: `SupportOrgB-${marker}`, timezone: "UTC" },
  });
  createdOrgIds.push(orgA.id, orgB.id);

  const ownerActor = await createSessionActor({
    name: `Workspace Owner ${marker}`,
    email: `support-owner-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: new Date(),
    organizationId: orgA.id,
    role: "OWNER",
  });
  const adminActor = await createSessionActor({
    name: `Workspace Admin ${marker}`,
    email: `support-admin-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: new Date(),
    organizationId: orgA.id,
    role: "ADMIN",
  });

  const port = await findFreePort();
  const apiRoot = `http://127.0.0.1:${port}/api`;
  apiProcess = spawn(process.execPath, ["dist/apps/api/src/main.js"], {
    env: {
      ...process.env,
      API_PORT: String(port),
      PLATFORM_ADMIN_USER_IDS: `${unverifiedPlatformUser.id},${verifiedPlatformUser.id}`,
    },
    stdio: "ignore",
  });
  await waitForHealth(apiRoot, apiProcess);

  const aiJob = await db.aIJob.create({
    data: {
      organizationId: orgA.id,
      actorId: ownerActor.id,
      requestKey: randomUUID(),
      task: "content",
      input: { prompt: secretValue },
      status: "FAILED",
      attempts: 1,
      error: `Provider failure ${secretValue}`,
      runToken: secretValue,
    },
  });
  await db.auditLog.create({
    data: {
      organizationId: orgA.id,
      actorId: ownerActor.id,
      action: "ai.queued",
      entityId: aiJob.id,
      detail: { prompt: secretValue },
    },
  });

  const validPath = `/platform/operations/trace?kind=ai&organizationId=${orgA.id}&jobId=${aiJob.id}`;

  assert.equal((await httpCall(apiRoot, null, validPath)).status, 401);
  assert.equal(
    (await httpCall(apiRoot, ownerActor.cookie, validPath)).status,
    403,
  );
  assert.equal(
    (await httpCall(apiRoot, adminActor.cookie, validPath)).status,
    403,
  );
  assert.equal(
    (await httpCall(apiRoot, unverifiedPlatformUser.cookie, validPath)).status,
    403,
  );

  for (const badPath of [
    `/platform/operations/trace`,
    `/platform/operations/trace?kind=billing&organizationId=${orgA.id}&jobId=${aiJob.id}`,
    `/platform/operations/trace?kind=ai&organizationId=bad&jobId=${aiJob.id}`,
    `/platform/operations/trace?kind=ai&organizationId=${orgA.id}&jobId=bad`,
    `/platform/operations/trace?kind=ai&organizationId=${orgA.id}&jobId=${aiJob.id}&auditTake=51`,
    `/platform/operations/trace?kind=ai&organizationId=${orgA.id}&jobId=${aiJob.id}&auditCursor=bad`,
    `/platform/operations/trace?kind=ai&organizationId=${orgA.id}&jobId=${aiJob.id}&extra=1`,
  ]) {
    assert.equal(
      (await httpCall(apiRoot, verifiedPlatformUser.cookie, badPath)).status,
      400,
      `Expected 400 for ${badPath}`,
    );
  }

  for (const notFoundPath of [
    `/platform/operations/trace?kind=ai&organizationId=${orgB.id}&jobId=${aiJob.id}`,
    `/platform/operations/trace?kind=renders&organizationId=${orgA.id}&jobId=${aiJob.id}`,
    `/platform/operations/trace?kind=publications&organizationId=${orgA.id}&jobId=${aiJob.id}`,
    `/platform/operations/trace?kind=ai&organizationId=${randomUUID()}&jobId=${aiJob.id}`,
  ]) {
    assert.equal(
      (await httpCall(apiRoot, verifiedPlatformUser.cookie, notFoundPath))
        .status,
      404,
      `Expected 404 for ${notFoundPath}`,
    );
  }

  const okRes = await httpCall(apiRoot, verifiedPlatformUser.cookie, validPath);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.cacheControl, "private, no-store");
  const parsed = parsePlatformSupportTrace(okRes.json);
  assert.equal(parsed.target.jobId, aiJob.id);
  assert.equal(parsed.auditTrail.items.length, 1);
  assert.equal(parsed.auditTrail.items[0].action, "ai.queued");
  assert.deepEqual(findForbiddenSupportTraceFields(parsed), []);
  assert.equal(okRes.raw.includes(secretValue), false);

  // Bounded HTTP pagination + foreign/wrong-kind cursor handling + same-ID collision isolation
  const collidingId = randomUUID();
  await db.aIJob.create({
    data: {
      id: collidingId,
      organizationId: orgA.id,
      actorId: ownerActor.id,
      requestKey: randomUUID(),
      task: "content",
      input: { prompt: secretValue },
      status: "FAILED",
      attempts: 1,
      error: `https://secret-http.example.invalid/?token=${secretValue}`,
    },
  });
  await db.mediaGeneration.create({
    data: {
      id: collidingId,
      organizationId: orgA.id,
      actorId: ownerActor.id,
      requestKey: randomUUID(),
      requestHash: "http-media-hash",
      request: { kind: "image", prompt: secretValue, sourceAssetIds: [] },
      configuration: { secretValue },
      state: "FAILED",
      quotedCostUsd: 0.1,
      quotedCredits: 2,
      actualCostUsd: null,
      error: secretValue,
    },
  });
  const a1 = await db.auditLog.create({
    data: {
      organizationId: orgA.id,
      actorId: ownerActor.id,
      action: "ai.queued",
      entityId: collidingId,
      createdAt: new Date("2026-12-13T01:00:00.000Z"),
    },
  });
  const a2 = await db.auditLog.create({
    data: {
      organizationId: orgA.id,
      actorId: ownerActor.id,
      action: "ai.failed",
      entityId: collidingId,
      createdAt: new Date("2026-12-13T01:01:00.000Z"),
    },
  });
  const collidingMediaAudit = await db.auditLog.create({
    data: {
      organizationId: orgA.id,
      actorId: ownerActor.id,
      action: "media_generation.failed",
      entityId: collidingId,
      createdAt: new Date("2026-12-13T01:02:00.000Z"),
    },
  });

  const aiPage1Res = await httpCall(
    apiRoot,
    verifiedPlatformUser.cookie,
    `/platform/operations/trace?kind=ai&organizationId=${orgA.id}&jobId=${collidingId}&auditTake=1`,
  );
  assert.equal(aiPage1Res.status, 200);
  const aiPage1 = parsePlatformSupportTrace(aiPage1Res.json);
  assert.deepEqual(
    aiPage1.auditTrail.items.map((x) => x.id),
    [a1.id],
  );
  assert.equal(aiPage1.auditTrail.hasMore, true);

  const aiPage2Res = await httpCall(
    apiRoot,
    verifiedPlatformUser.cookie,
    `/platform/operations/trace?kind=ai&organizationId=${orgA.id}&jobId=${collidingId}&auditTake=1&auditCursor=${aiPage1.auditTrail.nextCursor}`,
  );
  assert.equal(aiPage2Res.status, 200);
  const aiPage2 = parsePlatformSupportTrace(aiPage2Res.json);
  assert.deepEqual(
    aiPage2.auditTrail.items.map((x) => x.id),
    [a2.id],
  );
  assert.equal(aiPage2.auditTrail.hasMore, false);

  const badCursorRes = await httpCall(
    apiRoot,
    verifiedPlatformUser.cookie,
    `/platform/operations/trace?kind=ai&organizationId=${orgA.id}&jobId=${collidingId}&auditCursor=${collidingMediaAudit.id}`,
  );
  assert.equal(badCursorRes.status, 200);
  const badCursorParsed = parsePlatformSupportTrace(badCursorRes.json);
  assert.equal(badCursorParsed.auditTrail.cursorInvalidOrOutOfScope, true);
  assert.deepEqual(badCursorParsed.auditTrail.items, []);
  assert.equal(badCursorParsed.auditTrail.nextCursor, null);
  assert.equal(badCursorRes.raw.includes(secretValue), false);

  // SUPPORT-01E HTTP publication attempt trace & secret/tenant isolation
  const pubContent = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      title: `HTTP Pub ${secretValue}`,
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
      createdBy: ownerActor.id,
    },
  });
  const pubConn = await db.socialConnection.create({
    data: {
      organizationId: orgA.id,
      provider: "YOUTUBE",
      externalAccountId: `UC_HTTP_${secretValue}`,
      accountLabel: `HTTP Channel ${secretValue}`,
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: secretValue,
    },
  });
  const pubIntent = await db.publicationIntent.create({
    data: {
      organizationId: orgA.id,
      contentId: pubContent.id,
      contentRevision: 1,
      platform: "YouTube",
      snapshot: { secret: secretValue },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      createdBy: ownerActor.id,
    },
  });
  const pubAttempt = await db.publicationAttempt.create({
    data: {
      organizationId: orgA.id,
      intentId: pubIntent.id,
      connectionId: pubConn.id,
      contentId: pubContent.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "REJECTED",
      outcomeCode: "QUOTA_EXCEEDED",
      providerRequestId: `prov_req_${secretValue}`,
      providerPostId: `prov_post_${secretValue}`,
      uploadSessionCiphertext: secretValue,
      policySnapshot: { secret: secretValue },
    },
  });
  await db.auditLog.createMany({
    data: [
      {
        organizationId: orgA.id,
        actorId: ownerActor.id,
        action: "publication.prepared",
        entityId: pubIntent.id,
      },
      {
        organizationId: orgA.id,
        actorId: ownerActor.id,
        action: "publication.rejected",
        entityId: pubAttempt.id,
      },
    ],
  });
  const pubPath = `/platform/operations/trace?kind=publications&organizationId=${orgA.id}&jobId=${pubAttempt.id}`;
  assert.equal(
    (await httpCall(apiRoot, ownerActor.cookie, pubPath)).status,
    403,
  );
  assert.equal(
    (
      await httpCall(
        apiRoot,
        verifiedPlatformUser.cookie,
        `/platform/operations/trace?kind=publications&organizationId=${orgB.id}&jobId=${pubAttempt.id}`,
      )
    ).status,
    404,
  );
  const pubRes = await httpCall(apiRoot, verifiedPlatformUser.cookie, pubPath);
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.cacheControl, "private, no-store");
  const parsedPub = parsePlatformSupportTrace(pubRes.json);
  assert.equal(parsedPub.target.kind, "publications");
  assert.equal(parsedPub.auditTrail.totalCount, 2);
  assert.deepEqual(findForbiddenSupportTraceFields(parsedPub), []);
  assert.equal(pubRes.raw.includes(secretValue), false);

  // SUPPORT-01F: Credit reservation HTTP trace, strict isolation, exclusion of cross-org links, and redaction
  // Separate orgs omitted from createdOrgIds so immutable CreditEntry rows never collide with after() teardown.
  const resOrgA = await db.organization.create({
    data: { name: `SupportResOrgA-${marker}`, timezone: "UTC" },
  });
  const resOrgB = await db.organization.create({
    data: { name: `SupportResOrgB-${marker}`, timezone: "UTC" },
  });
  await db.creditAccount.create({
    data: {
      organizationId: resOrgA.id,
      available: 500,
      reserved: 0,
      revision: 1,
    },
  });
  const resAiJob = await db.aIJob.create({
    data: {
      organizationId: resOrgA.id,
      actorId: ownerActor.id,
      requestKey: `rh_${marker}`,
      task: "strategy",
      input: { secret: secretValue },
      status: "FAILED",
      attempts: 1,
      error: `Credit fail ${secretValue}`,
    },
  });
  const resForeignAi = await db.aIJob.create({
    data: {
      organizationId: resOrgB.id,
      actorId: ownerActor.id,
      requestKey: `rfh_${marker}`,
      task: "content",
      input: {},
      status: "FAILED",
    },
  });
  const resRecord = await db.$transaction(async (tx) => {
    const reserved = await reserveCredits(
      tx,
      resOrgA.id,
      `ai:${resAiJob.id}`,
      5,
      ownerActor.id,
    );
    await tx.aIJob.update({
      where: { id: resAiJob.id },
      data: { creditReservationId: reserved.id },
    });
    return reserved;
  });
  const resCrossForeign = await db.creditReservation.create({
    data: {
      organizationId: resOrgA.id,
      reference: `ai:${resForeignAi.id}`,
      credits: 3,
      state: "REVIEW",
    },
  });
  await db.aIJob.update({
    where: { id: resForeignAi.id },
    data: { creditReservationId: resCrossForeign.id },
  });

  const resPath = `/platform/operations/trace?kind=reservations&organizationId=${resOrgA.id}&jobId=${resRecord.id}`;
  assert.equal((await httpCall(apiRoot, null, resPath)).status, 401);
  assert.equal(
    (await httpCall(apiRoot, ownerActor.cookie, resPath)).status,
    403,
  );
  assert.equal(
    (
      await httpCall(
        apiRoot,
        verifiedPlatformUser.cookie,
        `/platform/operations/trace?kind=reservations&organizationId=${resOrgB.id}&jobId=${resRecord.id}`,
      )
    ).status,
    404,
  );
  const resRes = await httpCall(apiRoot, verifiedPlatformUser.cookie, resPath);
  assert.equal(resRes.status, 200);
  assert.equal(resRes.cacheControl, "private, no-store");
  const parsedRes = parsePlatformSupportTrace(resRes.json);
  if (
    parsedRes.job.kind !== "reservations" ||
    parsedRes.related.kind !== "reservations"
  ) {
    assert.fail();
  }
  assert.equal(parsedRes.target.kind, "reservations");
  assert.equal(parsedRes.related.linkedJob?.id, resAiJob.id);
  assert.equal(parsedRes.related.hasReserveEntry, true);
  assert.deepEqual(findForbiddenSupportTraceFields(parsedRes), []);
  assert.equal(resRes.raw.includes(secretValue), false);

  const resCrossPath = `/platform/operations/trace?kind=reservations&organizationId=${resOrgA.id}&jobId=${resCrossForeign.id}`;
  const resCrossHttp = await httpCall(
    apiRoot,
    verifiedPlatformUser.cookie,
    resCrossPath,
  );
  assert.equal(resCrossHttp.status, 200);
  const parsedCrossRes = parsePlatformSupportTrace(resCrossHttp.json);
  if (parsedCrossRes.related.kind !== "reservations") assert.fail();
  assert.equal(parsedCrossRes.related.linkedJob, null);
  assert.equal(parsedCrossRes.related.foreignOrMismatchedJobExcludedCount, 1);
  assert.equal(resCrossHttp.raw.includes(resForeignAi.id), false);

  const settledMediaJob = await db.mediaGeneration.create({
    data: {
      organizationId: resOrgA.id,
      actorId: ownerActor.id,
      requestKey: `mk_${marker}`,
      requestHash: `mh_${marker}`,
      request: {
        kind: "video",
        prompt: `Media secret ${secretValue}`,
        sourceAssetIds: [],
      },
      configuration: { secret: secretValue },
      quotedCredits: 8,
      quotedCostUsd: 0.2,
      actualCostUsd: null,
      state: "SUCCEEDED",
    },
  });
  const settledRes = await db.$transaction(async (tx) => {
    const reserved = await reserveCredits(
      tx,
      resOrgA.id,
      `media:${settledMediaJob.id}`,
      8,
      ownerActor.id,
    );
    await tx.mediaGeneration.update({
      where: { id: settledMediaJob.id },
      data: { creditReservationId: reserved.id },
    });
    return settleCredits(
      tx,
      resOrgA.id,
      reserved.id,
      8,
      `Settled HTTP media secret ${secretValue}`,
      ownerActor.id,
    );
  });
  const settledHttp = await httpCall(
    apiRoot,
    verifiedPlatformUser.cookie,
    `/platform/operations/trace?kind=reservations&organizationId=${resOrgA.id}&jobId=${settledRes.id}`,
  );
  assert.equal(settledHttp.status, 200);
  const parsedSettled = parsePlatformSupportTrace(settledHttp.json);
  if (
    parsedSettled.job.kind !== "reservations" ||
    parsedSettled.related.kind !== "reservations"
  ) {
    assert.fail();
  }
  assert.equal(parsedSettled.job.state, "SETTLED");
  assert.equal(parsedSettled.related.hasReserveEntry, true);
  assert.equal(parsedSettled.related.hasSettlementEntry, true);
  assert.equal(parsedSettled.related.linkedJob?.kind, "media");
  assert.equal(parsedSettled.related.linkedJob?.id, settledMediaJob.id);
  assert.equal(settledHttp.raw.includes(secretValue), false);

  // Role/verification revocation takes effect immediately on the next trace read
  await db.user.update({
    where: { id: verifiedPlatformUser.id },
    data: { verifiedAt: null },
  });
  const afterRevokeRes = await httpCall(
    apiRoot,
    verifiedPlatformUser.cookie,
    validPath,
  );
  assert.equal(afterRevokeRes.status, 403);
});
