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
