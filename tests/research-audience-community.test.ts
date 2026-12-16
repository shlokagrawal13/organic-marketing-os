import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  buildAudienceCommunityReport,
  researchAudienceCommunityQuerySchema,
  scrubPersonalDetails,
} from "../packages/core/research-audience-community";

function makeAcRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-16T12:00:00.000Z");
  return {
    organizationId: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    title: "Audience & community observation",
    category: "COMMUNITY",
    temporalScope: "CURRENT",
    summary: "Recurring question summarized from forum feedback.",
    insight: {
      kind: "COMMUNITY",
      channelContext: "Customer user group",
      signal: "QUESTION",
      topic: "Approval workflow gates",
      observation: "How do teams audit evidence revisions before scheduling?",
      proposedResponse: "Publish step-by-step revision audit checklist.",
      assumptions: "Summary of manual observations across public threads.",
    },
    sourceUrl: "https://example.org/forum-thread",
    sourceLabel: "User Group Thread",
    observedAt: new Date("2026-12-12T10:00:00.000Z"),
    market: "US",
    language: "English",
    authorizedSource: true,
    provenance: "MANUAL",
    collectedAt: now,
    updatedAt: now,
    reviewStatus: "ACCEPTED",
    reviewedAt: now,
    reviewedBy: "22222222-2222-4222-8222-222222222222",
    reviewNote: "Verified public thread summary.",
    ...overrides,
  };
}

test("scrubPersonalDetails hides emails, phones, and @handles while preserving calendar dates", () => {
  const scrubbed = scrubPersonalDetails(
    "Contact alice@example.com or @alice_ops on +1 415-555-0199 before 2026-12-30.",
  );
  assert.equal(scrubbed.redactedCount, 3);
  assert.equal(scrubbed.cleaned.includes("alice@example.com"), false);
  assert.equal(scrubbed.cleaned.includes("@alice_ops"), false);
  assert.equal(scrubbed.cleaned.includes("555-0199"), false);
  assert.equal(scrubbed.cleaned.includes("2026-12-30"), true);
});

test("researchAudienceCommunityQuerySchema validates strict enums and calendar dates", () => {
  assert.ok(researchAudienceCommunityQuerySchema.safeParse({}).success);
  assert.ok(
    researchAudienceCommunityQuerySchema.safeParse({
      category: "COMMUNITY",
      signal: "OBJECTION",
      observedFrom: "2026-12-01",
      observedTo: "2026-12-16",
    }).success,
  );
  for (const invalid of [
    { category: "INDUSTRY" },
    { signal: "NOT_A_SIGNAL" },
    { observedFrom: "2026-02-30" },
    { observedFrom: "2026-12-15", observedTo: "2026-12-01" },
    { extra: "unexpected" },
  ]) {
    assert.equal(
      researchAudienceCommunityQuerySchema.safeParse(invalid).success,
      false,
    );
  }
});

test("buildAudienceCommunityReport groups questions/objections/needs, keeps people count null, omits actor IDs, and scrubs personal details", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");

  const report = buildAudienceCommunityReport({
    filters: {
      category: null,
      signal: null,
      topic: null,
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now,
    totalWorkspaceRecords: 7,
    totalCategoryRecords: 7,
    totalSqlMatches: 7,
    scanWindowTruncated: false,
    rows: [
      // Two records sharing the same normalized question + same canonical URL
      makeAcRow({
        id: "ac-q1",
        createdBy: "secret-creator-uuid-1",
        reviewedBy: "secret-reviewer-uuid-1",
        sourceUrl: "https://example.org/forum-thread#c1",
        insight: {
          kind: "COMMUNITY",
          channelContext: "Community Q&A",
          signal: "QUESTION",
          topic: "Revision audit",
          observation:
            "Can teams export source revisions? Ask @bob_member or bob@company.org",
          proposedResponse: "Include revision export examples.",
          assumptions: "Two excerpts from community posts.",
        },
      }),
      makeAcRow({
        id: "ac-q2",
        category: "AUDIENCE",
        sourceUrl: "https://example.org/forum-thread#c2",
        insight: {
          kind: "AUDIENCE",
          segment: "Operations Managers",
          observedNeed: "Predictable multi-tenant compliance sign-off",
          interests: ["Audit logs"],
          questions: [
            "Can teams export source revisions? Ask @bob_member or bob@company.org",
          ],
          painPoints: ["Scattered spreadsheets during audits"],
          proposedResponse: "Offer workspace export docs.",
          assumptions: "Ops interview synthesis.",
        },
      }),
      makeAcRow({
        id: "ac-obj",
        insight: {
          kind: "COMMUNITY",
          channelContext: "Forum objections",
          signal: "OBJECTION",
          topic: "Manual evidence entry",
          observation:
            "Teams worry manual source dates take too long to verify.",
          proposedResponse: "Highlight pre-filled date helpers.",
          assumptions: "Objection summary note.",
        },
      }),
      // Isolated
      makeAcRow({
        id: "ac-unrev",
        reviewStatus: "UNREVIEWED",
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
      }),
      makeAcRow({
        id: "ac-hist",
        temporalScope: "HISTORICAL",
      }),
      makeAcRow({
        id: "ac-stale",
        observedAt: new Date("2026-11-01T10:00:00.000Z"),
      }),
      makeAcRow({
        id: "ac-cred-url",
        sourceUrl: "https://user:pass@example.org/private",
      }),
    ],
  });

  assert.equal(report.summary.reviewedObservationCount, 3);
  assert.equal(report.summary.uniquePeopleCount, null);
  assert.equal(report.summary.peopleCountStatus, "NOT_MEASURED");
  assert.equal(report.recurringQuestions.length, 1);
  assert.equal(report.recurringQuestions[0]?.observationCount, 2);
  assert.equal(report.recurringQuestions[0]?.distinctSourceCount, 1);
  assert.equal(report.recurringQuestions[0]?.uniquePeopleCount, null);
  assert.equal(report.recurringObjections.length, 1);
  assert.equal(report.recurringNeeds.length, 2);
  assert.equal(report.summary.isolatedCount, 4);

  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes("bob@company.org"), false);
  assert.equal(serialized.includes("@bob_member"), false);
  assert.equal(serialized.includes("user:pass"), false);
  assert.equal(serialized.includes("secret-creator-uuid-1"), false);
  assert.equal(serialized.includes("secret-reviewer-uuid-1"), false);
  assert.ok(report.summary.redactedPersonalTokenCount >= 2);
});
