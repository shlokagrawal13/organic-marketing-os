import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  ALERT_SIGNAL_IDS,
  findForbiddenAlertFields,
} from "../../packages/core/alerts";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

after(async () => {
  try {
    if (createdOrgIds.length > 0) {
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
  } finally {
    await db.$disconnect();
  }
});

test("ALERTS-01B: alerts endpoint enforces auth, roles, tenant isolation, validation, financial redaction, and secret exclusion", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Alerts HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Alerts HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const creator = await actor(orgAlpha.id, "CREATOR");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    analyst.id,
    creator.id,
    clientRole.id,
    betaOwner.id,
  );

  const endpoint = `/workspaces/${orgAlpha.id}/alerts`;
  assert.equal((await fetch(`${base}${endpoint}`)).status, 401);
  assert.equal((await betaOwner.call(endpoint)).status, 404);
  assert.equal((await clientRole.call(endpoint)).status, 403);

  // Validation rejects lookbackHours outside [1, 168]
  assert.equal((await owner.call(`${endpoint}?lookbackHours=0`)).status, 400);
  assert.equal((await owner.call(`${endpoint}?lookbackHours=999`)).status, 400);

  await db.creditAccount.create({
    data: { organizationId: orgAlpha.id, available: 4, reserved: 0 },
  });

  const ownerRes = await owner.call(`${endpoint}?lookbackHours=48`);
  assert.equal(ownerRes.status, 200);
  const ownerBody = ownerRes.body as Record<string, any>;
  assert.equal(ownerBody.alerts.length, ALERT_SIGNAL_IDS.length);
  assert.equal(ownerBody.includeFinancial, true);
  assert.deepEqual(findForbiddenAlertFields(ownerBody), []);
  const creditsAlert = ownerBody.alerts.find(
    (a: any) => a.id === "CREDITS_LOW",
  );
  assert.equal(creditsAlert.state, "ACTIVE");
  assert.equal(creditsAlert.count, 4);

  const analystRes = await analyst.call(endpoint);
  assert.equal(analystRes.status, 200);
  assert.equal((analystRes.body as Record<string, any>).includeFinancial, true);

  // CREATOR cannot view financial alerts/balances
  const creatorRes = await creator.call(endpoint);
  assert.equal(creatorRes.status, 200);
  const creatorBody = creatorRes.body as Record<string, any>;
  assert.equal(creatorBody.includeFinancial, false);
  assert.equal(creatorBody.summary.restrictedCount, 3);
  const restrictedCredits = creatorBody.alerts.find(
    (a: any) => a.id === "CREDITS_LOW",
  );
  assert.equal(restrictedCredits.state, "RESTRICTED");
  assert.equal(restrictedCredits.count, null);
  assert.equal(restrictedCredits.details.availableCredits, undefined);
  assert.ok(randomUUID());
});

test("ALERTS-01B-SEC: HTTP spend alerts pin future upper bounds, track mixed/null prices, preserve complete stream spikes, and enforce financial RBAC", async () => {
  await resetFixtureRateBudget();

  const orgMixed = await db.organization.create({
    data: { name: "Alerts HTTP Mixed Org" },
  });
  const orgIndependent = await db.organization.create({
    data: { name: "Alerts HTTP Indep Spike Org" },
  });
  createdOrgIds.push(orgMixed.id, orgIndependent.id);

  const ownerMixed = await actor(orgMixed.id, "OWNER");
  const editorMixed = await actor(orgMixed.id, "EDITOR");
  const analystInd = await actor(orgIndependent.id, "ANALYST");
  const creatorInd = await actor(orgIndependent.id, "CREATOR");
  createdUserIds.push(
    ownerMixed.id,
    editorMixed.id,
    analystInd.id,
    creatorInd.id,
  );

  const nowMs = Date.now();
  // Future row (+1h) must be excluded; nullable MediaGeneration & null baseline AI keep state UNAVAILABLE
  const futJob = randomUUID();
  const baseNullJob = randomUUID();
  await db.aIJob.createMany({
    data: [
      {
        id: futJob,
        organizationId: orgMixed.id,
        actorId: ownerMixed.id,
        task: "SCRIPT",
        input: {},
        requestKey: `http-fut-${randomUUID()}`,
        status: "SUCCEEDED",
        createdAt: new Date(nowMs + 60 * 60 * 1000),
      },
      {
        id: baseNullJob,
        organizationId: orgMixed.id,
        actorId: ownerMixed.id,
        task: "SCRIPT",
        input: {},
        requestKey: `http-bn-${randomUUID()}`,
        status: "SUCCEEDED",
        createdAt: new Date(nowMs - 2 * 24 * 60 * 60 * 1000),
      },
    ],
  });
  await db.aIUsage.createMany({
    data: [
      {
        organizationId: orgMixed.id,
        jobId: futJob,
        provider: "openai",
        model: "gpt-4.1",
        qualityTier: "standard",
        estimatedCostUsd: 500,
        latencyMs: 100,
        success: true,
        createdAt: new Date(nowMs + 60 * 60 * 1000),
      },
      {
        organizationId: orgMixed.id,
        jobId: baseNullJob,
        provider: "openai",
        model: "gpt-4.1",
        qualityTier: "standard",
        estimatedCostUsd: null,
        latencyMs: 100,
        success: true,
        createdAt: new Date(nowMs - 2 * 24 * 60 * 60 * 1000),
      },
    ],
  });
  await db.mediaGeneration.createMany({
    data: [
      {
        organizationId: orgMixed.id,
        actorId: ownerMixed.id,
        requestKey: `http-mg-1-${randomUUID()}`,
        requestHash: "h-m1",
        request: { kind: "image" },
        configuration: {},
        state: "SUCCEEDED",
        quotedCostUsd: 1.5,
        actualCostUsd: null,
        quotedCredits: 1,
        createdAt: new Date(nowMs - 30 * 60 * 1000),
      },
      {
        organizationId: orgMixed.id,
        actorId: ownerMixed.id,
        requestKey: `http-mg-fut-${randomUUID()}`,
        requestHash: "h-m2",
        request: { kind: "image" },
        configuration: {},
        state: "SUCCEEDED",
        quotedCostUsd: 250,
        actualCostUsd: 250,
        quotedCredits: 5,
        createdAt: new Date(nowMs + 60 * 60 * 1000),
      },
    ],
  });

  const mixedRes = await ownerMixed.call(`/workspaces/${orgMixed.id}/alerts`);
  assert.equal(mixedRes.status, 200);
  const mixedSpend = (mixedRes.body as Record<string, any>).alerts.find(
    (a: any) => a.id === "UNUSUAL_API_SPEND",
  );
  assert.equal(mixedSpend.state, "UNAVAILABLE");
  assert.equal(mixedSpend.details.recentAiEvents24h, 0);
  assert.equal(mixedSpend.details.recentMediaEvents24h, 1);
  assert.equal(mixedSpend.details.recentMediaPricedEvents24h, 0);
  assert.equal(mixedSpend.details.baseline7dAiCoverage, "UNAVAILABLE");
  assert.equal(mixedSpend.details.recentMediaCoverage, "UNAVAILABLE");

  // EDITOR cannot see coverage or financial numbers
  const editorRes = await editorMixed.call(`/workspaces/${orgMixed.id}/alerts`);
  assert.equal(editorRes.status, 200);
  const editorSpend = (editorRes.body as Record<string, any>).alerts.find(
    (a: any) => a.id === "UNUSUAL_API_SPEND",
  );
  assert.equal(editorSpend.state, "RESTRICTED");
  assert.equal(editorSpend.count, null);
  assert.deepEqual(editorSpend.details, { restricted: true });

  // Independently complete Media spike preserved even with partial AI on ANALYST role, hidden from CREATOR
  const aiGapJob = randomUUID();
  await db.aIJob.create({
    data: {
      id: aiGapJob,
      organizationId: orgIndependent.id,
      actorId: analystInd.id,
      task: "SCRIPT",
      input: {},
      requestKey: `http-gap-${randomUUID()}`,
      status: "SUCCEEDED",
      createdAt: new Date(nowMs - 30 * 60 * 1000),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: orgIndependent.id,
      jobId: aiGapJob,
      provider: "openai",
      model: "gpt-4.1",
      qualityTier: "standard",
      estimatedCostUsd: null,
      latencyMs: 100,
      success: true,
      createdAt: new Date(nowMs - 30 * 60 * 1000),
    },
  });
  await db.mediaGeneration.createMany({
    data: [
      {
        organizationId: orgIndependent.id,
        actorId: analystInd.id,
        requestKey: `http-ind-r-${randomUUID()}`,
        requestHash: "h-ir",
        request: { kind: "image" },
        configuration: {},
        state: "SUCCEEDED",
        quotedCostUsd: 3.0,
        actualCostUsd: 3.0,
        quotedCredits: 2,
        createdAt: new Date(nowMs - 30 * 60 * 1000),
      },
      {
        organizationId: orgIndependent.id,
        actorId: analystInd.id,
        requestKey: `http-ind-b-${randomUUID()}`,
        requestHash: "h-ib",
        request: { kind: "image" },
        configuration: {},
        state: "SUCCEEDED",
        quotedCostUsd: 7.0,
        actualCostUsd: 7.0,
        quotedCredits: 2,
        createdAt: new Date(nowMs - 3 * 24 * 60 * 60 * 1000),
      },
    ],
  });

  const analystRes = await analystInd.call(
    `/workspaces/${orgIndependent.id}/alerts`,
  );
  assert.equal(analystRes.status, 200);
  const analystSpend = (analystRes.body as Record<string, any>).alerts.find(
    (a: any) => a.id === "UNUSUAL_API_SPEND",
  );
  assert.equal(analystSpend.state, "ACTIVE");
  assert.equal(analystSpend.details.mediaBaselineRatio, 3);
  assert.equal(analystSpend.details.recentAiCoverage, "UNAVAILABLE");

  const creatorRes = await creatorInd.call(
    `/workspaces/${orgIndependent.id}/alerts`,
  );
  assert.equal(creatorRes.status, 200);
  const creatorSpend = (creatorRes.body as Record<string, any>).alerts.find(
    (a: any) => a.id === "UNUSUAL_API_SPEND",
  );
  assert.equal(creatorSpend.state, "RESTRICTED");
  assert.deepEqual(creatorSpend.details, { restricted: true });
});
