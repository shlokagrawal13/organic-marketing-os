import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  captureResearchSnapshot,
  resolveResearchContext,
  strategyResearchPanelSchema,
  type ResearchCandidate,
} from "../packages/core/research-context";
import { reviewStrategyReferences } from "../packages/core/strategy-references";
import {
  buildStrategyRecommendationModel,
  extractWorkspaceIdFromBase,
  getStrategyTraceErrorMessage,
  isStrategyReviewAccessLossStatus,
  parseAndProjectStrategyTrace,
  sanitizeEvidenceHttpsUrl,
} from "../apps/web/app/strategy-review-helpers";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "99999999-9999-4999-8999-999999999999";
const JOB_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_JOB_ID = "88888888-8888-4888-8888-888888888888";

function makeTrace(overrides?: Record<string, unknown>) {
  const now = new Date("2026-12-24T10:00:00.000Z");
  const sourceId = randomUUID();
  const row: ResearchCandidate = {
    id: sourceId,
    organizationId: ORG_ID,
    revision: 2,
    title: "日本語 & हिन्दी source",
    category: "AUDIENCE",
    temporalScope: "CURRENT",
    summary: "Synthetic manual observation: audience asked for clear examples.",
    sourceUrl: "https://public.org/evidence",
    sourceLabel: "Synthetic source",
    observedAt: new Date(now.getTime() - 120_000),
    collectedAt: new Date(now.getTime() - 90_000),
    reviewedAt: new Date(now.getTime() - 60_000),
    market: "India",
    language: "English",
    provenance: "MANUAL",
    reviewStatus: "ACCEPTED",
    authorizedSource: true,
    insight: {
      kind: "AUDIENCE",
      segment: "Creators",
      observedNeed: "Clear examples",
      interests: [],
      questions: ["Where to begin?"],
      painPoints: [],
      proposedResponse: "Publish a quick guide",
      assumptions: "Single synthetic observation.",
    },
  };
  const snapshot = captureResearchSnapshot(ORG_ID, [row], now);
  const research = resolveResearchContext(snapshot, ORG_ID, [row], now);
  return {
    now,
    row,
    research,
    trace: {
      id: randomUUID(),
      organizationId: ORG_ID,
      jobId: JOB_ID,
      steps: [{ id: "step-1", usage: { providerRequestId: "SECRET_REQ" } }],
      frozenContext: {
        brand: { name: "SECRET_BRAND_PROFILE", research },
      },
      ...overrides,
    },
  };
}

test("capture counts include excluded sources while availability uses only surviving evidence", () => {
  const { row, now, trace } = makeTrace();
  const snapshot = captureResearchSnapshot(ORG_ID, [row], now);
  const research = resolveResearchContext(snapshot, ORG_ID, [], now);
  const frozenContext = strategyResearchPanelSchema.parse({
    brand: { research, profile: "PRIVATE" },
    input: { prompt: "PRIVATE" },
  });
  assert.ok(!JSON.stringify(frozenContext).includes("PRIVATE"));
  const scope = { organizationId: ORG_ID, jobId: JOB_ID };
  const result = parseAndProjectStrategyTrace(
    { ...trace, frozenContext },
    scope,
  );
  assert.equal(result.excludedCount, 1);
  assert.equal(result.coverage?.capture.captured, 1);
  assert.equal(result.evidence.length, 0);
  assert.throws(() =>
    parseAndProjectStrategyTrace(
      {
        ...trace,
        frozenContext: { brand: { research: { ...research, excluded: [] } } },
      },
      scope,
    ),
  );
});

test("error mapping, workspace extraction, and URL checks fail closed", () => {
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/${ORG_ID}`), ORG_ID);
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/${ORG_ID}/ai`), null);
  assert.equal(extractWorkspaceIdFromBase("/workspaces/../bad"), null);

  assert.equal(isStrategyReviewAccessLossStatus(401), true);
  assert.equal(isStrategyReviewAccessLossStatus(403), true);
  assert.equal(isStrategyReviewAccessLossStatus(404), true);
  assert.equal(isStrategyReviewAccessLossStatus(503), false);
  assert.match(getStrategyTraceErrorMessage(401), /Session expired/i);
  assert.match(getStrategyTraceErrorMessage(403), /do not have access/i);
  assert.match(getStrategyTraceErrorMessage(404), /no longer available/i);
  assert.match(getStrategyTraceErrorMessage(500), /Could not load/i);

  assert.equal(
    sanitizeEvidenceHttpsUrl("https://public.org/path"),
    "https://public.org/path",
  );
  for (const badUrl of [
    "http://public.org/path",
    "javascript:alert(1)",
    "https://user:pass@public.org/path",
    "https://public.org:8443/path",
    "https://127.0.0.1/path",
    "https://localhost/path",
    "https://public.org/path#frag",
    "",
    123,
  ]) {
    assert.equal(sanitizeEvidenceHttpsUrl(badUrl), null);
  }
});

test("parseAndProjectStrategyTrace enforces exact org/job identity, strips private fields, preserves legacy/server-invalid states, and rejects malformed payloads", () => {
  const { research, trace } = makeTrace();
  const projected = parseAndProjectStrategyTrace(trace, {
    organizationId: ORG_ID,
    jobId: JOB_ID,
  });
  assert.equal(projected.kind, "CAPTURED");
  assert.equal(projected.evidence.length, 1);
  // Private trace fields MUST NOT be carried into projected state
  const serialized = JSON.stringify(projected);
  assert.ok(!serialized.includes("SECRET_REQ"));
  assert.ok(!serialized.includes("SECRET_BRAND_PROFILE"));
  assert.ok(!serialized.includes("fingerprint"));
  assert.ok(!serialized.includes("Synthetic manual observation:"));

  // Genuine legacy job without frozen research
  const legacy = parseAndProjectStrategyTrace(
    { organizationId: ORG_ID, jobId: JOB_ID, frozenContext: { brand: {} } },
    { organizationId: ORG_ID, jobId: JOB_ID },
  );
  assert.equal(legacy.kind, "LEGACY_MISSING");
  assert.equal(legacy.evidence.length, 0);

  // Genuine server-reported INVALID_SNAPSHOT stays distinct from malformed 200
  const invalidSnap = parseAndProjectStrategyTrace(
    {
      organizationId: ORG_ID,
      jobId: JOB_ID,
      frozenContext: {
        brand: {
          research: {
            version: "manual-strategy-evidence-2026-10-18",
            capturedAt: null,
            checkedAt: "2026-12-24T10:00:00.000Z",
            status: "MISSING",
            reason: "INVALID_SNAPSHOT",
            selection: null,
            coverage: null,
            evidence: [],
            excluded: [],
            policy: "Policy",
          },
        },
      },
    },
    { organizationId: ORG_ID, jobId: JOB_ID },
  );
  assert.equal(invalidSnap.kind, "INVALID_SNAPSHOT");

  // Malformed / wrong-identity / inconsistent coverage cases must throw
  const badCases: unknown[] = [
    null,
    [],
    { ...trace, organizationId: OTHER_ORG_ID },
    { ...trace, jobId: OTHER_JOB_ID },
    {
      ...trace,
      frozenContext: {
        brand: {
          research: {
            ...research,
            evidence: [
              { ...research.evidence[0], sourceUrl: "javascript:alert(1)" },
            ],
          },
        },
      },
    },
    {
      ...trace,
      frozenContext: {
        brand: {
          research: {
            ...research,
            evidence: [{ ...research.evidence[0], revision: 0 }],
          },
        },
      },
    },
    {
      ...trace,
      frozenContext: {
        brand: {
          research: {
            ...research,
            evidence: [
              { ...research.evidence[0], insight: { kind: "SEARCH" } },
            ],
          },
        },
      },
    },
    {
      ...trace,
      frozenContext: {
        brand: {
          research: {
            ...research,
            coverage: {
              ...research.coverage!,
              capture: { ...research.coverage!.capture, examined: 99 },
            },
          },
        },
      },
    },
    {
      ...trace,
      frozenContext: {
        brand: {
          research: {
            ...research,
            coverage: {
              ...research.coverage!,
              availableByCategory: [{ category: "AUDIENCE", sources: 9 }],
            },
          },
        },
      },
    },
    {
      ...trace,
      frozenContext: {
        brand: {
          research: {
            ...research,
            evidence: [{ ...research.evidence[0], observedAt: "bad-date" }],
          },
        },
      },
    },
    {
      ...trace,
      frozenContext: {
        brand: {
          research: {
            ...research,
            status: "AVAILABLE",
            evidence: [],
          },
        },
      },
    },
  ];
  for (const bad of badCases) {
    assert.throws(() =>
      parseAndProjectStrategyTrace(bad, {
        organizationId: ORG_ID,
        jobId: JOB_ID,
      }),
    );
  }
});

test("buildStrategyRecommendationModel handles valid matched/assumption, legacy missing, duplicates, mismatches, unsafe URLs, and contradictory review flags", () => {
  const { now, row, research } = makeTrace();
  const output = {
    recommendations: [
      {
        id: "r1",
        recommendation: "Use clear examples",
        basis: "RESEARCH" as const,
        sourceRefs: [
          {
            sourceId: row.id,
            revision: 2,
            quote: "audience asked for clear examples",
          },
        ],
        assumption: "Single observation",
      },
      {
        id: "r2",
        recommendation: "Test weekly cadence",
        basis: "ASSUMPTION" as const,
        sourceRefs: [],
        assumption: "No cadence evidence supplied; run test.",
      },
    ],
  };
  const validReview = {
    citationReview: reviewStrategyReferences(output, research, ORG_ID, now),
  };

  const ok = buildStrategyRecommendationModel(output, validReview);
  assert.equal(ok.bannerKind, "NONE");
  assert.equal(ok.items[0]?.displayStatus, "MATCHED_REFERENCES");
  assert.equal(ok.items[0]?.references.length, 1);
  assert.equal(ok.items[1]?.displayStatus, "ASSUMPTION");

  // Legacy missing review
  const legacy = buildStrategyRecommendationModel(output, null);
  assert.equal(legacy.bannerKind, "MISSING");
  assert.equal(legacy.items[0]?.displayStatus, "UNCHECKED");

  // Duplicate review entry cannot hide BLOCKED status behind a first MATCHED row
  const dupBlocked = buildStrategyRecommendationModel(output, {
    citationReview: {
      ...validReview.citationReview,
      recommendations: [
        validReview.citationReview.recommendations[0]!,
        {
          index: 0,
          id: "r1",
          status: "BLOCKED",
          issues: ["REVISION_MISMATCH"],
          references: [],
        },
        validReview.citationReview.recommendations[1]!,
      ],
    },
  });
  assert.equal(dupBlocked.bannerKind, "BLOCKED");
  assert.equal(dupBlocked.items[0]?.displayStatus, "BLOCKED");

  // Unsafe URL reference is stripped and downgraded to BLOCKED
  const unsafe = buildStrategyRecommendationModel(output, {
    citationReview: {
      ...validReview.citationReview,
      recommendations: [
        {
          ...validReview.citationReview.recommendations[0]!,
          references: [
            {
              ...validReview.citationReview.recommendations[0]!.references[0]!,
              sourceUrl: "javascript:alert(1)",
            },
          ],
        },
        validReview.citationReview.recommendations[1]!,
      ],
    },
  });
  assert.equal(unsafe.bannerKind, "BLOCKED");
  assert.equal(unsafe.items[0]?.displayStatus, "BLOCKED");
  assert.equal(unsafe.items[0]?.references.length, 0);

  // Mismatched index stays UNCHECKED and blocks banner
  const mismatched = buildStrategyRecommendationModel(output, {
    citationReview: {
      ...validReview.citationReview,
      recommendations: [
        { ...validReview.citationReview.recommendations[0]!, index: 5 },
        validReview.citationReview.recommendations[1]!,
      ],
    },
  });
  assert.equal(mismatched.bannerKind, "BLOCKED");
  assert.equal(mismatched.items[0]?.displayStatus, "UNCHECKED");

  // Contradictory passed=true with status=BLOCKED blocks
  const contradictory = buildStrategyRecommendationModel(output, {
    citationReview: {
      ...validReview.citationReview,
      status: "BLOCKED",
      passed: true,
    },
  });
  assert.equal(contradictory.bannerKind, "BLOCKED");

  // Duplicate sourceId inside references blocks and deduplicates
  const dupRef = buildStrategyRecommendationModel(output, {
    citationReview: {
      ...validReview.citationReview,
      recommendations: [
        {
          ...validReview.citationReview.recommendations[0]!,
          references: [
            validReview.citationReview.recommendations[0]!.references[0]!,
            validReview.citationReview.recommendations[0]!.references[0]!,
          ],
        },
        validReview.citationReview.recommendations[1]!,
      ],
    },
  });
  assert.equal(dupRef.bannerKind, "BLOCKED");
  assert.equal(dupRef.items[0]?.displayStatus, "BLOCKED");
  assert.ok(dupRef.items[0]?.issues.includes("DUPLICATE_REFERENCE"));
  assert.equal(dupRef.items[0]?.references.length, 1);

  // Orphan review row beyond output length blocks without trusting unmatched entry
  const orphanRow = buildStrategyRecommendationModel(output, {
    citationReview: {
      ...validReview.citationReview,
      recommendations: [
        ...validReview.citationReview.recommendations,
        {
          index: 5,
          id: "orphan",
          status: "MATCHED_REFERENCES",
          issues: [],
          references: [],
        },
      ],
    },
  });
  assert.equal(orphanRow.bannerKind, "BLOCKED");
  assert.ok(orphanRow.topLevelIssues.includes("INVALID_REVIEW_RECORD"));

  // Non-string issue entry inside row.issues blocks instead of dropping silently
  const nonStringIssue = buildStrategyRecommendationModel(output, {
    citationReview: {
      ...validReview.citationReview,
      recommendations: [
        {
          ...validReview.citationReview.recommendations[0]!,
          issues: [123],
        },
        validReview.citationReview.recommendations[1]!,
      ],
    },
  });
  assert.equal(nonStringIssue.bannerKind, "BLOCKED");
  assert.equal(nonStringIssue.items[0]?.displayStatus, "BLOCKED");
  assert.ok(nonStringIssue.items[0]?.issues.includes("INVALID_REFERENCE"));

  // Partial legacy output (non-array recommendations) shows blocked malformed state
  const malformedRecs = buildStrategyRecommendationModel(
    { recommendations: "not-an-array" },
    validReview,
  );
  assert.equal(malformedRecs.bannerKind, "BLOCKED");
  assert.equal(malformedRecs.malformedOutput, true);
});
