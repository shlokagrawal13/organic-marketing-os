import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

after(async () => {
  if (orgIds.length) {
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

test("RESEARCH-01O HTTP: groups recurring questions/objections/needs with FAQ links, keeps people count null, scrubs personal details, isolates non-comparable rows & foreign tenants", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Audience QA Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Audience QA Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const endpointA = `/workspaces/${orgA.id}/research/audience-community-qa`;

  assert.equal((await fetch(`${base}${endpointA}`)).status, 401);
  assert.equal((await ownerB.call(endpointA)).status, 404);
  for (const qs of [
    "category=SEARCH",
    "signal=INVALID",
    "observedFrom=2026-02-30",
    "observedFrom=2026-12-15&observedTo=2026-12-01",
    "unknown=1",
  ]) {
    assert.equal((await ownerA.call(`${endpointA}?${qs}`)).status, 400, qs);
  }

  const recentObs = new Date(Date.now() - 2 * 86400000);
  const oldObs = new Date(Date.now() - 40 * 86400000);

  for (const data of [
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Community Question With Personal Details",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary:
        "Thread note with personal handle @private_user and phone +1 650-555-0144.",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Discord help",
        signal: "QUESTION",
        topic: "Export verification",
        observation:
          "How do reviewers sign off exports? Email qa.lead@private.org",
        proposedResponse: "Document export sign-off steps without user emails.",
        assumptions: "Recurring question across two messages.",
      },
      sourceUrl: "https://example.org/community-qa#m1",
      sourceLabel: "Community Q&A (@host_mod)",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Reviewed question.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Audience Segment Need & Question",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "Marketing lead needs verifiable audit trails.",
      insight: {
        kind: "AUDIENCE",
        segment: "Compliance Editors",
        observedNeed: "Verifiable evidence trails before approval",
        interests: ["Audit trails"],
        questions: ["How do reviewers sign off exports?"],
        painPoints: ["Manual spreadsheet tracking"],
        proposedResponse: "Show live revision history on detail pane.",
        assumptions: "Synthesized from customer onboarding interviews.",
      },
      sourceUrl: "https://example.org/community-qa#m2",
      sourceLabel: "Audience Interview Digest",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Verified interview digest.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Community Setup Objection",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Teams raise concern over review bottlenecks.",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Founder roundtables",
        signal: "OBJECTION",
        topic: "Review latency",
        observation: "Concern that two reviewers slow urgent announcements.",
        proposedResponse: "Clarify EDITOR and ADMIN delegation permissions.",
        assumptions: "Objection pattern across Q4 threads.",
      },
      sourceUrl: "https://example.org/objections",
      sourceLabel: "Roundtable Summary",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Verified roundtable note.",
    },
    // Isolated non-comparable items
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Unreviewed Community Note",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Not accepted yet.",
      sourceUrl: "https://example.org/unrev-comm",
      sourceLabel: "Pending Community",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Stale 40-day Audience Note",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "Past 30 days.",
      sourceUrl: "https://example.org/stale-aud",
      sourceLabel: "Old Survey",
      observedAt: oldObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: oldObs,
      reviewedBy: ownerA.id,
      reviewNote: "Old review.",
    },
    // Foreign tenant entry
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "Foreign Tenant Secret Q&A",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "Confidential Org B insight.",
      sourceUrl: "https://example.org/org-b-aud",
      sourceLabel: "Org B",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerB.id,
      reviewNote: "Org B.",
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  const res = await clientA.call(`${endpointA}?market=us`);
  assert.equal(res.status, 200);
  const body = res.body as Record<string, any>;

  assert.equal(body.summary.reviewedObservationCount, 3);
  assert.equal(body.summary.distinctSourceCount, 2);
  assert.equal(body.summary.uniquePeopleCount, null);
  assert.equal(body.summary.peopleCountStatus, "NOT_MEASURED");
  assert.equal(body.summary.isolatedCount, 2);
  assert.ok(body.summary.redactedPersonalTokenCount >= 2);
  assert.equal(body.recurringObjections.length, 1);
  assert.equal(body.recurringNeeds.length, 2);
  assert.ok(body.faqIdeas.length >= 3);

  const rawText = JSON.stringify(body);
  assert.equal(rawText.includes("qa.lead@private.org"), false);
  assert.equal(rawText.includes("@host_mod"), false);
  assert.equal(rawText.includes(ownerA.id), false);
  assert.equal(rawText.includes("Foreign Tenant Secret Q&A"), false);

  // Filter by signal=OBJECTION via Analyst
  const objRes = await analystA.call(`${endpointA}?signal=OBJECTION`);
  assert.equal(objRes.status, 200);
  const objBody = objRes.body as Record<string, any>;
  assert.equal(objBody.recurringObjections.length, 1);
  assert.equal(objBody.recurringQuestions.length, 0);

  // URL path/query/encoded/credential PII scrubbing regression via HTTP
  const orgUrlScrub = await db.organization.create({
    data: { name: "Audience QA URL Scrub Org" },
  });
  orgIds.push(orgUrlScrub.id);
  const urlActor = await actor(orgUrlScrub.id, "OWNER");
  userIds.push(urlActor.id);

  for (const data of [
    {
      organizationId: orgUrlScrub.id,
      createdBy: urlActor.id,
      title: "URL Email Param Question",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Inline ref https://example.org/post?email=demo@example.org#m2",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Support forum",
        signal: "QUESTION",
        topic: "Scrubbed evidence links",
        observation: "How should links remove sensitive params?",
        proposedResponse: "Project safe HTTPS URLs without query tokens.",
        assumptions: "Regression test record.",
      },
      sourceUrl: "https://example.org/post?email=demo@example.org&topic=faq",
      sourceLabel: "Post with email param",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: urlActor.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgUrlScrub.id,
      createdBy: urlActor.id,
      title: "URL Profile Handle Unstructured",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "Handle in path must be scrubbed.",
      insight: null,
      sourceUrl: "https://example.org/profile/@demo_user",
      sourceLabel: "Profile post (@demo_user)",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: urlActor.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgUrlScrub.id,
      createdBy: urlActor.id,
      title: "URL Encoded And Token Param Unreviewed",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Sensitive token and %40 handle must not appear.",
      insight: null,
      sourceUrl:
        "https://user:secret@example.org/post?token=dummy&q=ok&user_email=demo%40example.org",
      sourceLabel: null,
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  const scrubRes = await urlActor.call(
    `/workspaces/${orgUrlScrub.id}/research/audience-community-qa`,
  );
  assert.equal(scrubRes.status, 200);
  const scrubJson = JSON.stringify(scrubRes.body);
  for (const leaked of [
    "demo@example.org",
    "demo%40example.org",
    "@demo_user",
    "token=dummy",
    "user:secret",
  ]) {
    assert.equal(
      scrubJson.includes(leaked),
      false,
      `Expected HTTP payload to scrub ${leaked}`,
    );
  }
  const scrubBody = scrubRes.body as Record<string, any>;
  assert.equal(
    scrubBody.recurringQuestions[0]?.evidenceRefs[0]?.sourceUrl,
    "https://example.org/post?topic=faq",
  );
  assert.equal(
    scrubBody.unstructuredAccepted[0]?.sourceUrl,
    "https://example.org/profile/redacted-handle",
  );
  assert.equal(
    scrubBody.isolated.unreviewedOrRejected[0]?.sourceUrl,
    "https://example.org/post?q=ok",
  );
  assert.equal(scrubBody.summary.distinctSourceCount, 2);
  assert.ok(scrubBody.summary.redactedPersonalTokenCount >= 6);
});
