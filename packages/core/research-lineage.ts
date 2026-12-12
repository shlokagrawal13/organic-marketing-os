import { z } from "zod";
import {
  researchCategories,
  researchEvidenceState,
  researchTemporalScopes,
} from "./research";
import {
  readResearchSnapshot,
  researchContextVersion,
  resolveResearchContext,
  type ResearchCandidate,
  type ResearchContext,
  type ResearchEvidence,
} from "./research-context";
import {
  reviewStrategyReferences,
  type StrategyRecommendation,
} from "./strategy-references";

export const DEFAULT_STRATEGY_LINEAGE_TAKE = 10;
export const MAX_STRATEGY_LINEAGE_TAKE = 50;
export const MAX_STRATEGY_LINEAGE_SCAN = 100;

export const STRATEGY_AGENT_RUN_STATES = [
  "RUNNING",
  "AWAITING_REVIEW",
  "APPROVED",
  "REJECTED",
  "FAILED",
] as const;

export type StrategyAgentRunState = (typeof STRATEGY_AGENT_RUN_STATES)[number];

export const strategyLineageNotice =
  "Lineage reflects server-captured research snapshots, lexical excerpt checks, and live observation freshness or revision drift as of checkedAt. It does not establish factual truth, source reachability, relevance, or live-model quality, and it does not retroactively alter historical human approvals.";

/** Fields that must never leak into read-only strategy lineage responses. */
export const FORBIDDEN_STRATEGY_LINEAGE_FIELDS = new Set([
  "runToken",
  "brandContext",
  "frozenContext",
  "passwordHash",
  "tokenHash",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "requestHash",
  "requestKey",
  "uploadSessionCiphertext",
  "outputKey",
  "thumbnailKey",
  "captionsKey",
  "creativeDna",
  "approvedContent",
]);

const optionalStrictBoolean = z
  .enum(["true", "false"])
  .transform((value) => value === "true")
  .optional();

export const strategyLineageQuerySchema = z
  .object({
    agentState: z.enum(STRATEGY_AGENT_RUN_STATES).optional(),
    staleOnly: optionalStrictBoolean,
    cursor: z.string().uuid().optional(),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_STRATEGY_LINEAGE_TAKE)
      .default(DEFAULT_STRATEGY_LINEAGE_TAKE),
  })
  .strict();

export type StrategyLineageQuery = z.infer<typeof strategyLineageQuerySchema>;

export type CapturedResearchSourceStatus =
  | "CURRENT"
  | "STALE_EXPIRED"
  | "REVISED_SINCE_CAPTURE"
  | "WITHDRAWN_OR_UNAUTHORIZED"
  | "HISTORICAL_SCOPE"
  | "UNREVIEWED"
  | "MODIFIED_OR_INVALID"
  | "MISSING_OR_DELETED";

export type LiveResearchContextState =
  | "CURRENT"
  | "HAS_STALE_OR_CHANGED_SOURCES"
  | "ASSUMPTION_ONLY"
  | "NO_CAPTURED_EVIDENCE"
  | "LEGACY_NOT_CAPTURED"
  | "INVALID_SNAPSHOT";

export type ExtractedResearchState = {
  contextStatus:
    | "AVAILABLE"
    | "NO_ELIGIBLE_EVIDENCE"
    | "LEGACY_NOT_CAPTURED"
    | "INVALID_SNAPSHOT";
  capturedAt: string | null;
  selection: ResearchContext["selection"];
  coverage: ResearchContext["coverage"];
  evidence: ResearchEvidence[];
  workerExcluded: ResearchContext["excluded"];
};

export function truncateCodePoints(value: string, maxCodePoints: number) {
  const points = Array.from(value.trim());
  if (points.length <= maxCodePoints) return points.join("");
  return `${points.slice(0, maxCodePoints).join("")}...`;
}

/**
 * Extracts validated server-captured evidence without trusting tampered snapshots
 * or allowing post-capture edits to overwrite historical context.
 */
export function extractStrategyResearchState(
  input: {
    organizationId: string;
    brandContext: unknown;
    frozenContext: unknown;
  },
  now = new Date(),
): ExtractedResearchState {
  const brand = (
    input.frozenContext as { brand?: { research?: unknown } } | null | undefined
  )?.brand;
  const frozenResearch = brand?.research;
  const snapshotRaw = (
    input.brandContext as { researchSnapshot?: unknown } | null | undefined
  )?.researchSnapshot;

  if (frozenResearch && typeof frozenResearch === "object") {
    const ctx = frozenResearch as Partial<ResearchContext>;
    if (ctx.version !== researchContextVersion) {
      return {
        contextStatus: "INVALID_SNAPSHOT",
        capturedAt: null,
        selection: null,
        coverage: null,
        evidence: [],
        workerExcluded: [],
      };
    }

    if (ctx.reason === "LEGACY_NOT_CAPTURED") {
      return {
        contextStatus: "LEGACY_NOT_CAPTURED",
        capturedAt: null,
        selection: null,
        coverage: null,
        evidence: [],
        workerExcluded: [],
      };
    }

    if (ctx.reason === "INVALID_SNAPSHOT") {
      return {
        contextStatus: "INVALID_SNAPSHOT",
        capturedAt: null,
        selection: null,
        coverage: null,
        evidence: [],
        workerExcluded: [],
      };
    }

    const evidenceArray = Array.isArray(ctx.evidence) ? ctx.evidence : [];
    const capturedAt =
      typeof ctx.capturedAt === "string" ? ctx.capturedAt : null;

    if (!capturedAt) {
      return {
        contextStatus: "INVALID_SNAPSHOT",
        capturedAt: null,
        selection: null,
        coverage: null,
        evidence: [],
        workerExcluded: [],
      };
    }

    // Validate captured sources without re-checking coverage counts because worker
    // execution may have excluded individual stale/changed items into `excluded[]`.
    const validatedEvidenceSnapshot = readResearchSnapshot(
      {
        version: researchContextVersion,
        organizationId: input.organizationId,
        capturedAt,
        evidence: evidenceArray,
        ...(ctx.selection ? { selection: ctx.selection } : {}),
      },
      input.organizationId,
    );

    if (!validatedEvidenceSnapshot) {
      return {
        contextStatus: "INVALID_SNAPSHOT",
        capturedAt: null,
        selection: null,
        coverage: null,
        evidence: [],
        workerExcluded: [],
      };
    }

    if (new Date(validatedEvidenceSnapshot.capturedAt) > now) {
      return {
        contextStatus: "INVALID_SNAPSHOT",
        capturedAt: null,
        selection: null,
        coverage: null,
        evidence: [],
        workerExcluded: [],
      };
    }

    const queueSnapshot = snapshotRaw
      ? readResearchSnapshot(snapshotRaw, input.organizationId)
      : null;

    // Merge worker-retained evidence and any queue-captured evidence removed at execution
    // so reviewers see both live-context sources and worker-omitted sources without leakage.
    const byId = new Map<string, ResearchEvidence>();
    for (const item of validatedEvidenceSnapshot.evidence) {
      byId.set(item.id, item);
    }
    if (queueSnapshot) {
      for (const item of queueSnapshot.evidence) {
        if (!byId.has(item.id)) byId.set(item.id, item);
      }
    }

    const workerExcluded = Array.isArray(ctx.excluded)
      ? ctx.excluded.filter(
          (entry): entry is ResearchContext["excluded"][number] =>
            Boolean(entry) &&
            typeof entry.id === "string" &&
            (entry.reason === "STALE" ||
              entry.reason === "CHANGED_OR_UNAVAILABLE"),
        )
      : [];

    const combinedEvidence = Array.from(byId.values());
    return {
      contextStatus:
        validatedEvidenceSnapshot.evidence.length > 0
          ? "AVAILABLE"
          : "NO_ELIGIBLE_EVIDENCE",
      capturedAt,
      selection: validatedEvidenceSnapshot.selection ?? null,
      coverage: ctx.coverage ?? null,
      evidence: combinedEvidence,
      workerExcluded,
    };
  }

  if (snapshotRaw != null) {
    const queueSnapshot = readResearchSnapshot(
      snapshotRaw,
      input.organizationId,
    );
    if (!queueSnapshot || new Date(queueSnapshot.capturedAt) > now) {
      return {
        contextStatus: "INVALID_SNAPSHOT",
        capturedAt: null,
        selection: null,
        coverage: null,
        evidence: [],
        workerExcluded: [],
      };
    }
    return {
      contextStatus:
        queueSnapshot.evidence.length > 0
          ? "AVAILABLE"
          : "NO_ELIGIBLE_EVIDENCE",
      capturedAt: queueSnapshot.capturedAt,
      selection: queueSnapshot.selection ?? null,
      coverage: null,
      evidence: queueSnapshot.evidence,
      workerExcluded: [],
    };
  }

  return {
    contextStatus: "LEGACY_NOT_CAPTURED",
    capturedAt: null,
    selection: null,
    coverage: null,
    evidence: [],
    workerExcluded: [],
  };
}

export function classifyLiveResearchSource(
  captured: ResearchEvidence,
  liveRow: ResearchCandidate | undefined,
  organizationId: string,
  now = new Date(),
): {
  liveStatus: CapturedResearchSourceStatus;
  isLiveCurrent: boolean;
  liveRevision: number | null;
  liveReason: string;
} {
  if (!liveRow || liveRow.organizationId !== organizationId) {
    return {
      liveStatus: "MISSING_OR_DELETED",
      isLiveCurrent: false,
      liveRevision: null,
      liveReason: "Source record is missing or no longer in this workspace.",
    };
  }

  if (
    liveRow.reviewStatus === "REJECTED" ||
    !liveRow.authorizedSource ||
    liveRow.provenance !== "MANUAL"
  ) {
    return {
      liveStatus: "WITHDRAWN_OR_UNAUTHORIZED",
      isLiveCurrent: false,
      liveRevision: liveRow.revision,
      liveReason:
        "Source acceptance was rejected, unauthorized, or no longer uses manual provenance.",
    };
  }

  const liveState = researchEvidenceState(
    liveRow as Parameters<typeof researchEvidenceState>[0],
    now,
  );

  if (
    now.getTime() >= new Date(captured.expiresAt).getTime() ||
    liveRow.temporalScope === "EXPIRED" ||
    liveState.freshness === "STALE"
  ) {
    return {
      liveStatus: "STALE_EXPIRED",
      isLiveCurrent: false,
      liveRevision: liveRow.revision,
      liveReason: liveState.freshnessReason,
    };
  }

  if (liveRow.temporalScope === "HISTORICAL") {
    return {
      liveStatus: "HISTORICAL_SCOPE",
      isLiveCurrent: false,
      liveRevision: liveRow.revision,
      liveReason:
        "Source is classified as historical context and cannot support current strategy evidence.",
    };
  }

  if (liveRow.revision !== captured.revision) {
    return {
      liveStatus: "REVISED_SINCE_CAPTURE",
      isLiveCurrent: false,
      liveRevision: liveRow.revision,
      liveReason:
        liveRow.reviewStatus === "ACCEPTED"
          ? "Source was updated to a newer accepted revision after capture."
          : "Source was edited after capture and awaits fresh review.",
    };
  }

  if (liveRow.reviewStatus !== "ACCEPTED") {
    return {
      liveStatus: "UNREVIEWED",
      isLiveCurrent: false,
      liveRevision: liveRow.revision,
      liveReason: "Source acceptance was cleared and is awaiting review.",
    };
  }

  // Re-verify full fingerprint/insight compatibility via resolveResearchContext without
  // mutating or exposing live copy if a subtle modification or corrupt insight exists.
  const revalidated = resolveResearchContext(
    {
      version: researchContextVersion,
      organizationId,
      capturedAt: captured.reviewedAt,
      evidence: [captured],
    },
    organizationId,
    [liveRow],
    now,
  );

  if (revalidated.evidence.length !== 1) {
    return {
      liveStatus: "MODIFIED_OR_INVALID",
      isLiveCurrent: false,
      liveRevision: liveRow.revision,
      liveReason:
        "Live source payload or structured insight no longer matches the captured fingerprint.",
    };
  }

  return {
    liveStatus: "CURRENT",
    isLiveCurrent: true,
    liveRevision: liveRow.revision,
    liveReason:
      "Source matches the captured revision, fingerprint, acceptance, and observation freshness as of checkedAt.",
  };
}

export function buildStrategyLineageRecord(
  input: {
    organizationId: string;
    jobId: string;
    jobStatus: string;
    createdAt: Date;
    completedAt: Date | null;
    brandContext: unknown;
    output: unknown;
    agentRun: {
      id: string;
      state: StrategyAgentRunState;
      graphVersion: string;
      frozenContext: unknown;
      finalReview: unknown;
      reviewedAt: Date | null;
    } | null;
    liveRowsById: Map<string, ResearchCandidate>;
  },
  now = new Date(),
) {
  const checkedAt = now.toISOString();
  const extracted = extractStrategyResearchState(
    {
      organizationId: input.organizationId,
      brandContext: input.brandContext,
      frozenContext: input.agentRun?.frozenContext,
    },
    now,
  );

  const workerExcludedMap = new Map(
    extracted.workerExcluded.map((entry) => [entry.id, entry.reason]),
  );

  const capturedSources = extracted.evidence.map((captured) => {
    const liveRow = input.liveRowsById.get(captured.id);
    const live = classifyLiveResearchSource(
      captured,
      liveRow,
      input.organizationId,
      now,
    );
    const workerExclusionReason = workerExcludedMap.get(captured.id) ?? null;

    return {
      sourceId: captured.id,
      capturedRevision: captured.revision,
      title: captured.title,
      category: captured.category,
      temporalScope: captured.temporalScope,
      sourceLabel: captured.sourceLabel,
      sourceUrl: captured.sourceUrl,
      market: captured.market,
      language: captured.language,
      observedAt: captured.observedAt,
      expiresAt: captured.expiresAt,
      fingerprint: captured.fingerprint,
      excludedAtExecution: workerExclusionReason !== null,
      executionExclusionReason: workerExclusionReason,
      liveStatus: live.liveStatus,
      isLiveCurrent: live.isLiveCurrent,
      liveRevision: live.liveRevision,
      liveReason: live.liveReason,
    };
  });

  const capturedById = new Map(
    capturedSources.map((source) => [source.sourceId, source]),
  );

  const outputObj = (input.output ?? {}) as {
    recommendations?: StrategyRecommendation[];
  };
  const recomputedCitationReview = reviewStrategyReferences(
    outputObj,
    {
      version: researchContextVersion,
      capturedAt: extracted.capturedAt,
      checkedAt,
      status: extracted.evidence.length > 0 ? "AVAILABLE" : "MISSING",
      reason:
        extracted.contextStatus === "AVAILABLE"
          ? "CAPTURED"
          : extracted.contextStatus,
      selection: extracted.selection,
      coverage: extracted.coverage,
      // Use capture-time validity baseline first so lexical/revision reference lineage is
      // distinct from subsequent live expiration drift flagged via `liveStatus`.
      evidence: extracted.evidence.filter(
        (item) => !workerExcludedMap.has(item.id),
      ),
      excluded: extracted.workerExcluded,
      policy: "",
    },
    input.organizationId,
    extracted.capturedAt ? new Date(extracted.capturedAt) : now,
  );

  const rawHistoricalCitation = (
    input.agentRun?.finalReview as
      | {
          citationReview?: {
            recommendations?: Array<{
              id?: string;
              status?: string;
              issues?: string[];
            }>;
          };
        }
      | null
      | undefined
  )?.citationReview;

  const rawRecommendations = Array.isArray(outputObj.recommendations)
    ? outputObj.recommendations
    : [];

  const recommendations = recomputedCitationReview.recommendations.map(
    (checked) => {
      const rawRec = rawRecommendations.find((item) => item?.id === checked.id);
      const histRec = rawHistoricalCitation?.recommendations?.find(
        (item) => item?.id === checked.id,
      );
      const rawRefs = Array.isArray(rawRec?.sourceRefs)
        ? rawRec.sourceRefs
        : [];
      const basis: "RESEARCH" | "ASSUMPTION" =
        rawRec?.basis === "ASSUMPTION" ? "ASSUMPTION" : "RESEARCH";

      const references = rawRefs.map((ref) => {
        const snapshotSource = capturedById.get(ref.sourceId);
        const matchedRef = checked.references.find(
          (item) => item.sourceId === ref.sourceId,
        );
        const revisionMatched = Boolean(
          snapshotSource && snapshotSource.capturedRevision === ref.revision,
        );
        const excerptMatched = Boolean(matchedRef);
        const isLiveCurrent = Boolean(
          snapshotSource &&
          !snapshotSource.excludedAtExecution &&
          revisionMatched &&
          excerptMatched &&
          snapshotSource.isLiveCurrent,
        );

        return {
          sourceId: ref.sourceId,
          citedRevision: ref.revision,
          capturedRevision: snapshotSource?.capturedRevision ?? null,
          revisionMatched,
          excerptMatched,
          quotedExcerpt: excerptMatched
            ? truncateCodePoints(ref.quote, 300)
            : null,
          sourceLabel: snapshotSource?.sourceLabel ?? null,
          sourceUrl: snapshotSource?.sourceUrl ?? null,
          excludedAtExecution: snapshotSource?.excludedAtExecution ?? false,
          liveStatus:
            snapshotSource?.liveStatus ?? ("MISSING_OR_DELETED" as const),
          isLiveCurrent,
        };
      });

      const hasBlockedIssue = checked.issues.length > 0;
      const hasDriftedRef = references.some((ref) => !ref.isLiveCurrent);
      const liveLineageStatus:
        | "CURRENT_VERIFIED_REFS"
        | "STALE_OR_DRIFTED_REFS"
        | "ASSUMPTION_NO_SOURCES"
        | "BLOCKED_REFERENCES" = hasBlockedIssue
        ? "BLOCKED_REFERENCES"
        : basis === "ASSUMPTION"
          ? "ASSUMPTION_NO_SOURCES"
          : hasDriftedRef
            ? "STALE_OR_DRIFTED_REFS"
            : "CURRENT_VERIFIED_REFS";

      return {
        id: checked.id,
        recommendationSummary: rawRec?.recommendation
          ? truncateCodePoints(rawRec.recommendation, 240)
          : "",
        basis,
        assumption: rawRec?.assumption
          ? truncateCodePoints(rawRec.assumption, 400)
          : "",
        historicalCitationStatus: histRec?.status ?? null,
        snapshotCheckStatus: checked.status,
        issues: checked.issues,
        liveLineageStatus,
        references,
      };
    },
  );

  const staleExpiredCount = capturedSources.filter(
    (s) => s.liveStatus === "STALE_EXPIRED",
  ).length;
  const revisedCount = capturedSources.filter(
    (s) => s.liveStatus === "REVISED_SINCE_CAPTURE",
  ).length;
  const rejectedOrUnreviewedCount = capturedSources.filter(
    (s) =>
      s.liveStatus === "WITHDRAWN_OR_UNAUTHORIZED" ||
      s.liveStatus === "UNREVIEWED" ||
      s.liveStatus === "HISTORICAL_SCOPE" ||
      s.liveStatus === "MODIFIED_OR_INVALID",
  ).length;
  const missingSourceCount = capturedSources.filter(
    (s) => s.liveStatus === "MISSING_OR_DELETED",
  ).length;
  const currentSourceCount = capturedSources.filter(
    (s) => s.isLiveCurrent && !s.excludedAtExecution,
  ).length;

  const citedSourceIds = new Set(
    recommendations.flatMap((rec) => rec.references.map((ref) => ref.sourceId)),
  );
  const hasStaleOrChangedCitedSources = recommendations.some(
    (rec) =>
      rec.liveLineageStatus === "STALE_OR_DRIFTED_REFS" ||
      rec.references.some((ref) => !ref.isLiveCurrent),
  );
  const hasStaleOrChangedSources =
    capturedSources.some((s) => !s.isLiveCurrent || s.excludedAtExecution) ||
    hasStaleOrChangedCitedSources;

  const researchBackedCount = recommendations.filter(
    (rec) => rec.basis === "RESEARCH",
  ).length;
  const assumptionBackedCount = recommendations.filter(
    (rec) => rec.basis === "ASSUMPTION",
  ).length;
  const blockedRecommendationCount = recommendations.filter(
    (rec) => rec.liveLineageStatus === "BLOCKED_REFERENCES",
  ).length;
  const driftedRecommendationCount = recommendations.filter(
    (rec) => rec.liveLineageStatus === "STALE_OR_DRIFTED_REFS",
  ).length;

  let liveContextState: LiveResearchContextState;
  if (extracted.contextStatus === "INVALID_SNAPSHOT") {
    liveContextState = "INVALID_SNAPSHOT";
  } else if (extracted.contextStatus === "LEGACY_NOT_CAPTURED") {
    liveContextState = "LEGACY_NOT_CAPTURED";
  } else if (
    recommendations.length > 0 &&
    researchBackedCount === 0 &&
    assumptionBackedCount === recommendations.length &&
    extracted.evidence.length === 0
  ) {
    liveContextState = "ASSUMPTION_ONLY";
  } else if (extracted.evidence.length === 0) {
    liveContextState = "NO_CAPTURED_EVIDENCE";
  } else if (hasStaleOrChangedSources) {
    liveContextState = "HAS_STALE_OR_CHANGED_SOURCES";
  } else {
    liveContextState = "CURRENT";
  }

  const staleSummary = {
    contextStatus: extracted.contextStatus,
    liveContextState,
    hasStaleOrChangedSources,
    hasStaleOrChangedCitedSources,
    capturedSourceCount: capturedSources.length,
    citedSourceCount: citedSourceIds.size,
    currentSourceCount,
    staleExpiredCount,
    revisedCount,
    rejectedOrUnreviewedCount,
    missingSourceCount,
    workerExcludedCount: extracted.workerExcluded.length,
    recommendationCount: recommendations.length,
    researchBackedCount,
    assumptionBackedCount,
    blockedRecommendationCount,
    driftedRecommendationCount,
    pointInTimeApprovalPreserved: input.agentRun?.state === "APPROVED",
  };

  return {
    jobId: input.jobId,
    jobStatus: input.jobStatus,
    agentRunId: input.agentRun?.id ?? null,
    agentRunState: input.agentRun?.state ?? null,
    graphVersion: input.agentRun?.graphVersion ?? null,
    reviewedAt: input.agentRun?.reviewedAt?.toISOString() ?? null,
    sourceApprovalRevalidatedAt:
      typeof (
        input.agentRun?.finalReview as
          { sourceApprovalRevalidatedAt?: unknown } | null | undefined
      )?.sourceApprovalRevalidatedAt === "string"
        ? (
            input.agentRun?.finalReview as {
              sourceApprovalRevalidatedAt: string;
            }
          ).sourceApprovalRevalidatedAt
        : null,
    capturedAt: extracted.capturedAt,
    checkedAt,
    selection: extracted.selection,
    coverage: extracted.coverage,
    staleSummary,
    capturedSources,
    workerExcluded: extracted.workerExcluded,
    recommendations,
    createdAt: input.createdAt.toISOString(),
    completedAt: input.completedAt?.toISOString() ?? null,
  };
}

/** Walks serialized lineage responses to verify no internal context or credentials leak. */
export function findForbiddenStrategyLineageFields(
  value: unknown,
  prefix = "",
): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) =>
      findForbiddenStrategyLineageFields(entry, `${prefix}[${index}]`),
    );
  }
  if (!value || typeof value !== "object") return [];

  const found: string[] = [];
  for (const [key, nested] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (FORBIDDEN_STRATEGY_LINEAGE_FIELDS.has(key)) {
      found.push(path);
      continue;
    }
    found.push(...findForbiddenStrategyLineageFields(nested, path));
  }
  return found;
}

export const SUPPORTED_RESEARCH_CATEGORIES_COUNT = researchCategories.length;
export const SUPPORTED_TEMPORAL_SCOPES_COUNT = researchTemporalScopes.length;
