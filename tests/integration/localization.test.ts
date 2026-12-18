import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  LOCALIZATION_ANALYSIS_BASIS,
  LOCALIZATION_CSV_HEADERS,
  findForbiddenLocalizationFields,
} from "../../packages/core/localization";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

after(async () => {
  if (createdOrgIds.length > 0) {
    await db.researchRecord.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.brandBrain.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.contentItem.deleteMany({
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

test("LOCALIZATION-01A-C: HTTP API enforces auth/roles/tenants, Brand+Seasonal grounding, read-only adaptation check, and CWE-1236 BOM CSV export", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Loc HTTP Alpha", timezone: "Asia/Kolkata" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Loc HTTP Beta", timezone: "America/New_York" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const editor = await actor(orgAlpha.id, "EDITOR");
  const creator = await actor(orgAlpha.id, "CREATOR");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    editor.id,
    creator.id,
    analyst.id,
    clientRole.id,
    betaOwner.id,
  );

  await db.brandBrain.create({
    data: {
      organizationId: orgAlpha.id,
      profile: {
        name: "Alpha Studio",
        market: "India",
        languages: "English, Hinglish",
      },
      creativeDna: {
        humor: "Playful chai-break humor",
        ctaStyle: "Comment GUIDE",
      },
    },
  });

  await db.researchRecord.create({
    data: {
      organizationId: orgAlpha.id,
      title: "Monsoon Skin Surge",
      category: "SEASONAL",
      temporalScope: "CURRENT",
      summary: "Humidity-proof skincare angle",
      market: "India",
      language: "English",
      authorizedSource: true,
      createdBy: owner.id,
      reviewStatus: "ACCEPTED",
      reviewedBy: owner.id,
      reviewedAt: new Date(),
      reviewNote: "Verified seasonal fixture",
    },
  });

  await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      title: "=CMD('calc') Monsoon Café 🚀 हिंदी",
      platform: "Instagram",
      format: "Video",
      status: "DRAFT",
      hook: "Get yours for $25!",
      body: "Enter zip code at 9am PST",
      cta: "",
      scenes: [],
      createdBy: owner.id,
    },
  });

  await db.contentItem.create({
    data: {
      organizationId: orgBeta.id,
      title: "Beta Private Draft",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      hook: "Beta secret hook",
      body: "Beta secret",
      cta: "Beta",
      scenes: [],
      createdBy: betaOwner.id,
    },
  });

  // 1. Auth, cross-tenant 404, CLIENT 403
  for (const req of [
    {
      path: `/workspaces/${orgAlpha.id}/localization/audit`,
      method: "GET" as const,
    },
    {
      path: `/workspaces/${orgAlpha.id}/localization/export?format=csv`,
      method: "GET" as const,
    },
    {
      path: `/workspaces/${orgAlpha.id}/localization/check`,
      method: "POST" as const,
      body: { targetLocale: "IN_EN_HINGLISH", title: "Test draft" },
    },
  ]) {
    assert.equal(
      (
        await fetch(`${base}${req.path}`, {
          method: req.method,
          headers: {
            "X-Requested-With": "MarketingOS",
            ...(req.body ? { "Content-Type": "application/json" } : {}),
          },
          ...(req.body ? { body: JSON.stringify(req.body) } : {}),
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fetch(`${base}${req.path}`, {
          method: req.method,
          headers: {
            cookie: "mos_session=invalid",
            "X-Requested-With": "MarketingOS",
            ...(req.body ? { "Content-Type": "application/json" } : {}),
          },
          ...(req.body ? { body: JSON.stringify(req.body) } : {}),
        })
      ).status,
      401,
    );
    assert.equal(
      (await betaOwner.call(req.path, req.method, req.body)).status,
      404,
    );
    assert.equal(
      (await clientRole.call(req.path, req.method, req.body)).status,
      403,
    );
  }

  for (const staff of [owner, editor, creator, analyst]) {
    const res = await staff.call(
      `/workspaces/${orgAlpha.id}/localization/audit`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.analysisBasis, LOCALIZATION_ANALYSIS_BASIS);
    assert.deepEqual(findForbiddenLocalizationFields(res.body), []);
  }

  // Strict validation (400)
  for (const bad of [
    `/workspaces/${orgAlpha.id}/localization/audit?targetLocale=FR_FR`,
    `/workspaces/${orgAlpha.id}/localization/audit?extra=1`,
    `/workspaces/${orgAlpha.id}/localization/export?format=xml`,
  ]) {
    assert.equal((await owner.call(bad)).status, 400);
  }
  assert.equal(
    (
      await owner.call(
        `/workspaces/${orgAlpha.id}/localization/check`,
        "POST",
        {
          targetLocale: "IN_EN_HINGLISH",
        },
      )
    ).status,
    400,
  );

  // 2. Audit results + cross-tenant exclusion
  const auditRes = await owner.call(
    `/workspaces/${orgAlpha.id}/localization/audit`,
  );
  assert.equal(auditRes.status, 200);
  assert.equal(auditRes.body.targetLocale, "IN_EN_HINGLISH");
  assert.equal(auditRes.body.summary.currencyMismatchCount, 1);
  assert.equal(auditRes.body.summary.timezoneMismatchCount, 1);
  assert.equal(auditRes.body.summary.terminologyFlagCount, 1);
  assert.equal(auditRes.body.summary.missingCtaCount, 1);
  assert.equal(auditRes.body.summary.matchingSeasonalRecordsCount, 1);
  assert.equal(
    JSON.stringify(auditRes.body).includes("Beta Private Draft"),
    false,
  );

  // 3. Check endpoint returns 200 and does NOT persist drafts
  const checkRes = await creator.call(
    `/workspaces/${orgAlpha.id}/localization/check`,
    "POST",
    {
      targetLocale: "UK_EN",
      platform: "Instagram",
      title: "UK Check",
      hook: "Order now with $10 off",
      body: "Enter zip code before PST deadline",
      cta: "Drop a comment",
    },
  );
  assert.equal(checkRes.status, 200);
  assert.equal(
    checkRes.body.evaluation.detectedForeignCurrencies[0],
    "USD ($)",
  );
  assert.equal(
    await db.contentItem.count({ where: { organizationId: orgAlpha.id } }),
    1,
  );

  // 4. BOM CSV export + headers + AuditLog
  const csvRes = await fetch(
    `${base}/workspaces/${orgAlpha.id}/localization/export?format=csv&targetLocale=IN_EN_HINGLISH`,
    { headers: owner.headers },
  );
  assert.equal(csvRes.status, 200);
  assert.equal(csvRes.headers.get("cache-control"), "private, no-store");
  assert.equal(csvRes.headers.get("x-content-type-options"), "nosniff");
  const rawBytes = Buffer.from(await csvRes.arrayBuffer());
  assert.deepEqual([...rawBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const csvText = rawBytes.subarray(3).toString("utf8");
  assert.ok(csvText.includes(LOCALIZATION_CSV_HEADERS.join(",")));
  assert.ok(csvText.includes("'=CMD('calc') Monsoon Café 🚀 हिंदी"));

  const audits = await db.auditLog.findMany({
    where: { organizationId: orgAlpha.id, action: "localization.exported" },
  });
  assert.equal(audits.length, 1);

  // 5. Older locale-relevant seasonal record behind >100 unrelated US/COMPETITOR records still found cleanly on HTTP /check
  const orgDelta = await db.organization.create({
    data: { name: "Loc Relevance HTTP Org", timezone: "Asia/Kolkata" },
  });
  createdOrgIds.push(orgDelta.id);
  const deltaOwner = await actor(orgDelta.id, "OWNER");
  createdUserIds.push(deltaOwner.id);

  await db.researchRecord.create({
    data: {
      organizationId: orgDelta.id,
      title: "Legacy India Summer Care Trend",
      category: "SEASONAL",
      temporalScope: "CURRENT",
      summary: "Older relevant India research",
      market: "India",
      language: "English",
      observedAt: new Date("2025-05-01T00:00:00.000Z"),
      authorizedSource: true,
      createdBy: deltaOwner.id,
      reviewStatus: "ACCEPTED",
      reviewedBy: deltaOwner.id,
      reviewedAt: new Date(),
      reviewNote: "Verified seasonal fixture",
    },
  });
  const manyUnrelated = Array.from({ length: 110 }, (_, idx) => ({
    organizationId: orgDelta.id,
    title: `Unrelated US Research ${idx}`,
    category: "SEASONAL" as const,
    temporalScope: "CURRENT" as const,
    summary: "US seasonal",
    market: "United States",
    language: "English",
    observedAt: new Date(Date.UTC(2026, 11, 1 + (idx % 15))),
    authorizedSource: true,
    createdBy: deltaOwner.id,
    reviewStatus: "ACCEPTED" as const,
    reviewedBy: deltaOwner.id,
    reviewedAt: new Date(),
    reviewNote: "Verified seasonal fixture",
  }));
  await db.researchRecord.createMany({ data: manyUnrelated });

  const relRes = await deltaOwner.call(
    `/workspaces/${orgDelta.id}/localization/check`,
    "POST",
    {
      targetLocale: "IN_EN_HINGLISH",
      platform: "Instagram",
      title: "Hydration Guide",
      hook: "₹499 serum guide",
      body: "Join live at 6pm IST",
      cta: "DM NOW",
    },
  );
  assert.equal(relRes.status, 200);
  assert.equal(relRes.body.coverage.complete, true);
  assert.equal(relRes.body.coverage.totalRelevantSeasonal, 1);
  assert.ok(
    relRes.body.evaluation.recommendations
      .join(" ")
      .includes("Legacy India Summer Care Trend"),
  );
});
