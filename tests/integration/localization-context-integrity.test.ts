import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

after(async () => {
  if (orgIds.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

test("Batch A HTTP: localization endpoints return authoritative server settingsRevision, scope headers, opaque requestId echo, and ignore spoofed client headers", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Loc Ctx HTTP Alpha", timezone: "Asia/Kolkata" },
  });
  const other = await db.organization.create({
    data: { name: "Loc Ctx HTTP Other", timezone: "UTC" },
  });
  orgIds.push(org.id, other.id);

  const owner = await actor(org.id, "OWNER");
  const analyst = await actor(org.id, "ANALYST");
  const outsider = await actor(other.id, "OWNER");
  userIds.push(owner.id, analyst.id, outsider.id);

  // Update settings once so settingsRevision === 1 (non-zero!)
  const patch = await owner.call(`/workspaces/${org.id}`, "PATCH", {
    name: "Loc Ctx HTTP Alpha v2",
    timezone: "Europe/London",
    expectedRevision: 0,
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.body.settingsRevision, 1);

  const reqId = "ctx-opaque-0001";
  const spoofHeaders = {
    ...owner.headers,
    "X-Localization-Request-Id": reqId,
    // Client-supplied spoof headers must NEVER be trusted
    "X-Localization-Role": "CLIENT",
    "X-Localization-Settings-Revision": "99",
    "X-Localization-Actor-Id": "spoofed-actor",
  };

  // Audit
  const auditRes = await fetch(
    `${base}/workspaces/${org.id}/localization/audit?targetLocale=UK_EN`,
    { headers: spoofHeaders },
  );
  assert.equal(auditRes.status, 200);
  assert.equal(auditRes.headers.get("x-localization-organization-id"), org.id);
  assert.equal(auditRes.headers.get("x-localization-settings-revision"), "1");
  assert.equal(auditRes.headers.get("x-localization-actor-id"), owner.id);
  assert.equal(auditRes.headers.get("x-localization-role"), "OWNER");
  assert.equal(auditRes.headers.get("x-localization-target-locale"), "UK_EN");
  assert.equal(auditRes.headers.get("x-localization-request-id"), reqId);
  const auditBody = await auditRes.json();
  assert.equal(auditBody.settingsRevision, 1);
  assert.equal(auditBody.workspaceTimezone, "Europe/London");

  // Malformed request ID header is not echoed
  const badReqIdRes = await fetch(
    `${base}/workspaces/${org.id}/localization/audit`,
    {
      headers: {
        ...owner.headers,
        "X-Localization-Request-Id": "bad id with spaces & draft=secret",
      },
    },
  );
  assert.equal(badReqIdRes.status, 200);
  assert.equal(badReqIdRes.headers.get("x-localization-request-id"), null);

  // Check
  const checkRes = await fetch(
    `${base}/workspaces/${org.id}/localization/check`,
    {
      method: "POST",
      headers: {
        ...analyst.headers,
        "Content-Type": "application/json",
        "X-Localization-Request-Id": "ctx-opaque-0002",
        "X-Localization-Role": "OWNER",
      },
      body: JSON.stringify({
        targetLocale: "UK_EN",
        platform: "YouTube",
        title: "Readonly context check",
      }),
    },
  );
  assert.equal(checkRes.status, 200);
  assert.equal(checkRes.headers.get("x-localization-organization-id"), org.id);
  assert.equal(checkRes.headers.get("x-localization-settings-revision"), "1");
  assert.equal(checkRes.headers.get("x-localization-actor-id"), analyst.id);
  assert.equal(checkRes.headers.get("x-localization-role"), "ANALYST");
  assert.equal(checkRes.headers.get("x-localization-target-locale"), "UK_EN");
  assert.equal(
    checkRes.headers.get("x-localization-request-id"),
    "ctx-opaque-0002",
  );
  const checkBody = await checkRes.json();
  assert.equal(checkBody.settingsRevision, 1);
  assert.equal(checkBody.evaluation.platform, "YouTube");

  // Export CSV + JSON headers match authoritative server state
  const csvRes = await fetch(
    `${base}/workspaces/${org.id}/localization/export?format=csv&targetLocale=UK_EN`,
    {
      headers: {
        ...owner.headers,
        "X-Localization-Request-Id": "ctx-opaque-0003",
      },
    },
  );
  assert.equal(csvRes.status, 200);
  assert.equal(csvRes.headers.get("x-localization-organization-id"), org.id);
  assert.equal(csvRes.headers.get("x-localization-settings-revision"), "1");
  assert.equal(csvRes.headers.get("x-localization-actor-id"), owner.id);
  assert.equal(csvRes.headers.get("x-localization-role"), "OWNER");
  assert.equal(csvRes.headers.get("x-localization-target-locale"), "UK_EN");
  assert.equal(
    csvRes.headers.get("x-localization-request-id"),
    "ctx-opaque-0003",
  );
  const csvBytes = Buffer.from(await csvRes.arrayBuffer());
  assert.deepEqual([...csvBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);

  // Cross-tenant stays 404
  const crossRes = await fetch(
    `${base}/workspaces/${org.id}/localization/audit`,
    { headers: outsider.headers },
  );
  assert.equal(crossRes.status, 404);
});
