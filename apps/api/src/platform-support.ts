import {
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Query,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Db, parse } from "./common";
import { PlatformGuard } from "./credits";
import {
  classifyCreditReservationSource,
  evaluateCreditReservationResolution,
  roundCreditUsd,
  type PlatformCreditEntryKind,
  type PlatformCreditReservationSource,
  type PlatformCreditReservationState,
} from "../../../packages/core/platform-credits";
import {
  auditDetailPresent,
  isJobHeartbeatStale,
  STALE_JOB_HEARTBEAT_MS,
} from "../../../packages/core/platform-operations";
import {
  MAX_PLATFORM_SUPPORT_RELATED_ITEMS,
  PUBLICATION_ATTEMPT_TRACEABLE_AUDIT_ACTIONS,
  PUBLICATION_INTENT_AUDIT_ACTIONS,
  PUBLICATION_SCHEDULE_AUDIT_ACTIONS,
  SUPPORT_TRACE_WITHHELD_FIELDS,
  platformSupportTraceQuerySchema,
  sanitizeRenderStage,
  sanitizeSafeCode,
  type PlatformSupportGap,
  type PlatformSupportGapCode,
  type PlatformSupportJobKind,
  type PlatformSupportTrace,
} from "../../../packages/core/platform-support";

const AUDIT_TRACE_SELECT = {
  id: true,
  organizationId: true,
  actorId: true,
  action: true,
  entityId: true,
  detail: true,
  createdAt: true,
} as const;

const CREDIT_RESERVATION_SELECT = {
  id: true,
  organizationId: true,
  reference: true,
  state: true,
  credits: true,
  consumed: true,
  createdAt: true,
  resolvedAt: true,
} as const;

const CREDIT_ENTRY_SELECT = {
  id: true,
  kind: true,
  sequence: true,
  availableDelta: true,
  reservedDelta: true,
  availableAfter: true,
  reservedAfter: true,
  actorId: true,
  createdAt: true,
} as const;

const ASSET_SUMMARY_SELECT = {
  id: true,
  kind: true,
  mimeType: true,
  bytes: true,
  width: true,
  height: true,
  duration: true,
  archivedAt: true,
  createdBy: true,
  createdAt: true,
} as const;

function addGap(
  gaps: PlatformSupportGap[],
  seen: Set<PlatformSupportGapCode>,
  gap: PlatformSupportGap,
) {
  if (seen.has(gap.code)) return;
  seen.add(gap.code);
  gaps.push(gap);
}

@Injectable()
export class PlatformSupportService {
  constructor(private db: Db) {}

  private async loadOwnedCreditEvidence(
    kind: "ai" | "media",
    organizationId: string,
    creditReservationId: string | null,
  ) {
    if (!creditReservationId) {
      return {
        reservation: null,
        missingOrForeign: false,
        entriesTotalCount: 0,
        entriesTruncated: false,
        entries: [],
      };
    }

    const row = await this.db.creditReservation.findFirst({
      where: { id: creditReservationId, organizationId },
      select: CREDIT_RESERVATION_SELECT,
    });

    if (!row) {
      return {
        reservation: null,
        missingOrForeign: true,
        entriesTotalCount: 0,
        entriesTruncated: false,
        entries: [],
      };
    }

    const source = classifyCreditReservationSource(
      row.reference,
    ) as PlatformCreditReservationSource;
    const oppositeSource = kind === "ai" ? "media" : "ai";
    if (source === oppositeSource) {
      return {
        reservation: null,
        missingOrForeign: true,
        entriesTotalCount: 0,
        entriesTruncated: false,
        entries: [],
      };
    }

    const entryWhere: Prisma.CreditEntryWhereInput = {
      organizationId,
      reference: row.reference,
      operationKey: {
        in: [`reserve:${row.id}`, `settle:${row.id}`],
      },
    };

    const [entriesTotalCount, entryRows] = await Promise.all([
      this.db.creditEntry.count({ where: entryWhere }),
      this.db.creditEntry.findMany({
        where: entryWhere,
        orderBy: [{ sequence: "asc" }, { id: "asc" }],
        take: MAX_PLATFORM_SUPPORT_RELATED_ITEMS + 1,
        select: CREDIT_ENTRY_SELECT,
      }),
    ]);

    const entriesTruncated =
      entryRows.length > MAX_PLATFORM_SUPPORT_RELATED_ITEMS ||
      entriesTotalCount > MAX_PLATFORM_SUPPORT_RELATED_ITEMS;
    const boundedEntries = entryRows.slice(
      0,
      MAX_PLATFORM_SUPPORT_RELATED_ITEMS,
    );

    return {
      reservation: {
        id: row.id,
        state: row.state as PlatformCreditReservationState,
        credits: row.credits,
        consumed: row.consumed,
        referenceSource: source,
        createdAt: row.createdAt.toISOString(),
        resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      },
      missingOrForeign: false,
      entriesTotalCount,
      entriesTruncated,
      entries: boundedEntries.map((entry) => ({
        id: entry.id,
        kind: entry.kind as PlatformCreditEntryKind,
        sequence: entry.sequence,
        availableDelta: entry.availableDelta,
        reservedDelta: entry.reservedDelta,
        availableAfter: entry.availableAfter,
        reservedAfter: entry.reservedAfter,
        actorId: entry.actorId ?? null,
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }

  private async queryAuditTrail(params: {
    kind: PlatformSupportJobKind;
    organizationId: string;
    jobId: string;
    where: Prisma.AuditLogWhereInput;
    terminalActions: readonly string[];
    agentRunId?: string;
    creditReservationId?: string;
    publicationIntentId?: string;
    publicationScheduleId?: string;
    auditCursor?: string;
    auditTake: number;
  }) {
    const cursorOwned =
      !params.auditCursor ||
      Boolean(
        await this.db.auditLog.findFirst({
          where: {
            AND: [params.where, { id: params.auditCursor }],
          },
          select: { id: true },
        }),
      );

    const cursorInvalidOrOutOfScope = Boolean(
      params.auditCursor && !cursorOwned,
    );

    const [totalCount, terminalHit, rows] = await Promise.all([
      this.db.auditLog.count({ where: params.where }),
      params.terminalActions.length
        ? this.db.auditLog.findFirst({
            where: {
              AND: [
                params.where,
                { action: { in: [...params.terminalActions] } },
              ],
            },
            select: { id: true },
          })
        : Promise.resolve(null),
      cursorOwned
        ? this.db.auditLog.findMany({
            where: params.where,
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: params.auditTake + 1,
            ...(params.auditCursor
              ? { cursor: { id: params.auditCursor }, skip: 1 }
              : {}),
            select: AUDIT_TRACE_SELECT,
          })
        : Promise.resolve([]),
    ]);

    const hasMore = rows.length > params.auditTake;
    const pageRows = hasMore ? rows.slice(0, params.auditTake) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    return {
      hasTerminalAudit: Boolean(terminalHit),
      auditTrail: {
        readOnly: true as const,
        totalCount,
        take: params.auditTake,
        nextCursor,
        hasMore,
        cursorInvalidOrOutOfScope,
        items: pageRows.map((row) => {
          const linkType =
            params.creditReservationId &&
            row.entityId === params.creditReservationId &&
            row.action === "credits.review_resolved"
              ? ("credit_reservation" as const)
              : params.agentRunId &&
                  row.entityId === params.agentRunId &&
                  row.action.startsWith("ai.agent_run.")
                ? ("agent_run" as const)
                : params.publicationIntentId &&
                    row.entityId === params.publicationIntentId &&
                    (
                      PUBLICATION_INTENT_AUDIT_ACTIONS as readonly string[]
                    ).includes(row.action)
                  ? ("publication_intent" as const)
                  : params.publicationScheduleId &&
                      row.entityId === params.publicationScheduleId &&
                      (
                        PUBLICATION_SCHEDULE_AUDIT_ACTIONS as readonly string[]
                      ).includes(row.action)
                    ? ("publication_schedule" as const)
                    : params.kind === "renders" &&
                        row.action === "render.retried" &&
                        row.entityId !== params.jobId
                      ? ("retry_source" as const)
                      : ("job" as const);

          return {
            id: row.id,
            organizationId: row.organizationId,
            action: row.action,
            actorId: row.actorId,
            entityId: row.entityId,
            linkType,
            hasDetail: auditDetailPresent(row.detail),
            createdAt: row.createdAt.toISOString(),
          };
        }),
      },
    };
  }

  async getJobTrace(
    rawQuery: Record<string, unknown>,
  ): Promise<PlatformSupportTrace> {
    const query = parse(platformSupportTraceQuerySchema, rawQuery);

    const organization = await this.db.organization.findUnique({
      where: { id: query.organizationId },
      select: { id: true, name: true },
    });
    if (!organization) {
      throw new NotFoundException("Organization not found.");
    }

    const now = new Date();
    const cutoff = new Date(now.getTime() - STALE_JOB_HEARTBEAT_MS);
    const gaps: PlatformSupportGap[] = [];
    const seenGaps = new Set<PlatformSupportGapCode>();

    if (query.kind === "renders") {
      const row = await this.db.renderJob.findFirst({
        where: { id: query.jobId, organizationId: organization.id },
        select: {
          id: true,
          organizationId: true,
          contentId: true,
          contentRevision: true,
          actorId: true,
          status: true,
          progress: true,
          stage: true,
          totalScenes: true,
          reusedScenes: true,
          outputBytes: true,
          width: true,
          height: true,
          duration: true,
          error: true,
          outputKey: true,
          thumbnailKey: true,
          captionsKey: true,
          heartbeatAt: true,
          startedAt: true,
          completedAt: true,
          approvedAt: true,
          approvedBy: true,
          createdAt: true,
        },
      });
      if (!row) {
        throw new NotFoundException("Job not found in this organization.");
      }

      const content = await this.db.contentItem.findFirst({
        where: { id: row.contentId, organizationId: organization.id },
        select: {
          id: true,
          organizationId: true,
          status: true,
          revision: true,
          platform: true,
          format: true,
          campaign: { select: { id: true, organizationId: true } },
          approvedAt: true,
          approvedBy: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      const contentMissingOrForeign = !content;

      const [
        contentVersion,
        rawInputCount,
        ownedInputCount,
        ownedInputRows,
        ownedPubCount,
        mismatchedPubIntentsCount,
        pubRows,
      ] = await Promise.all([
        content
          ? this.db.contentVersion.findFirst({
              where: {
                contentId: content.id,
                revision: row.contentRevision,
                content: { organizationId: organization.id },
              },
              select: {
                id: true,
                contentId: true,
                revision: true,
                actorId: true,
                createdAt: true,
              },
            })
          : Promise.resolve(null),
        this.db.renderInput.count({ where: { renderId: row.id } }),
        this.db.renderInput.count({
          where: {
            renderId: row.id,
            render: { organizationId: organization.id },
            asset: { organizationId: organization.id },
          },
        }),
        this.db.renderInput.findMany({
          where: {
            renderId: row.id,
            render: { organizationId: organization.id },
            asset: { organizationId: organization.id },
          },
          orderBy: { assetId: "asc" },
          take: MAX_PLATFORM_SUPPORT_RELATED_ITEMS + 1,
          select: {
            asset: { select: ASSET_SUMMARY_SELECT },
          },
        }),
        this.db.publicationIntent.count({
          where: {
            organizationId: organization.id,
            renderId: row.id,
            contentId: row.contentId,
            content: { is: { organizationId: organization.id } },
            contentRevision: row.contentRevision,
          },
        }),
        this.db.publicationIntent.count({
          where: {
            renderId: row.id,
            OR: [
              { organizationId: { not: organization.id } },
              { contentId: { not: row.contentId } },
              { contentRevision: { not: row.contentRevision } },
            ],
          },
        }),
        this.db.publicationIntent.findMany({
          where: {
            organizationId: organization.id,
            renderId: row.id,
            contentId: row.contentId,
            content: { is: { organizationId: organization.id } },
            contentRevision: row.contentRevision,
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: MAX_PLATFORM_SUPPORT_RELATED_ITEMS + 1,
          select: {
            id: true,
            platform: true,
            status: true,
            contentId: true,
            contentRevision: true,
            createdAt: true,
            invalidatedAt: true,
            canceledAt: true,
            attempt: {
              select: {
                id: true,
                organizationId: true,
                contentId: true,
                contentRevision: true,
                status: true,
                version: true,
                outcomeCode: true,
                mediaBytes: true,
                startedAt: true,
                completedAt: true,
                createdAt: true,
              },
            },
          },
        }),
      ]);

      const inputsTruncated =
        ownedInputRows.length > MAX_PLATFORM_SUPPORT_RELATED_ITEMS ||
        ownedInputCount > MAX_PLATFORM_SUPPORT_RELATED_ITEMS;
      const foreignInputExcludedCount = Math.max(
        0,
        rawInputCount - ownedInputCount,
      );
      const boundedInputs = ownedInputRows.slice(
        0,
        MAX_PLATFORM_SUPPORT_RELATED_ITEMS,
      );

      let mismatchedPublicationCount = mismatchedPubIntentsCount;
      const publicationsTruncated =
        pubRows.length > MAX_PLATFORM_SUPPORT_RELATED_ITEMS ||
        ownedPubCount > MAX_PLATFORM_SUPPORT_RELATED_ITEMS;
      const boundedPubs = pubRows
        .slice(0, MAX_PLATFORM_SUPPORT_RELATED_ITEMS)
        .map((intent) => {
          const validAttempt =
            intent.attempt &&
            intent.attempt.organizationId === organization.id &&
            intent.attempt.contentId === row.contentId &&
            intent.attempt.contentRevision === row.contentRevision
              ? {
                  id: intent.attempt.id,
                  status: intent.attempt.status,
                  version: intent.attempt.version,
                  outcomeCode: sanitizeSafeCode(intent.attempt.outcomeCode),
                  mediaBytes: intent.attempt.mediaBytes,
                  startedAt: intent.attempt.startedAt
                    ? intent.attempt.startedAt.toISOString()
                    : null,
                  completedAt: intent.attempt.completedAt
                    ? intent.attempt.completedAt.toISOString()
                    : null,
                  createdAt: intent.attempt.createdAt.toISOString(),
                }
              : null;
          if (intent.attempt && !validAttempt) {
            mismatchedPublicationCount += 1;
          }
          return {
            intentId: intent.id,
            platform: intent.platform,
            status: intent.status,
            contentId: intent.contentId,
            contentRevision: intent.contentRevision,
            createdAt: intent.createdAt.toISOString(),
            invalidatedAt: intent.invalidatedAt
              ? intent.invalidatedAt.toISOString()
              : null,
            canceledAt: intent.canceledAt
              ? intent.canceledAt.toISOString()
              : null,
            attempt: validAttempt,
          };
        });

      const { auditTrail, hasTerminalAudit } = await this.queryAuditTrail({
        kind: "renders",
        organizationId: organization.id,
        jobId: row.id,
        where: {
          organizationId: organization.id,
          OR: [
            { entityId: row.id, action: { startsWith: "render." } },
            {
              action: "render.retried",
              detail: { path: ["previousRenderId"], equals: row.id },
            },
          ],
        },
        terminalActions: ["render.failed", "render.canceled"],
        auditCursor: query.auditCursor,
        auditTake: query.auditTake,
      });

      if (row.error) {
        addGap(gaps, seenGaps, {
          code: "error_payload_withheld",
          severity: "notice",
          target: "job",
          message:
            "A job error message is recorded in the database and withheld from this trace.",
        });
      }
      if (contentMissingOrForeign) {
        addGap(gaps, seenGaps, {
          code: "missing_or_foreign_content",
          severity: "missing",
          target: "content",
          message:
            "The linked content item could not be verified inside this organization.",
        });
      } else if (content.revision !== row.contentRevision) {
        addGap(gaps, seenGaps, {
          code: "content_revision_superseded",
          severity: "partial",
          target: "contentRevision",
          message:
            "The content item is currently at a different revision than the one captured on this render job.",
        });
      }
      if (content && !contentVersion) {
        addGap(gaps, seenGaps, {
          code: "missing_content_version",
          severity: "partial",
          target: "contentVersion",
          message:
            "No matching content version record exists for this render revision.",
        });
      }
      if (foreignInputExcludedCount > 0) {
        addGap(gaps, seenGaps, {
          code: "foreign_asset_link_excluded",
          severity: "missing",
          target: "inputs",
          message:
            "One or more render input assets failed same-organization ownership checks and were excluded.",
        });
      }
      if (boundedInputs.some((entry) => entry.asset.archivedAt !== null)) {
        addGap(gaps, seenGaps, {
          code: "archived_input_asset",
          severity: "notice",
          target: "inputs",
          message:
            "One or more input assets used by this render have since been archived.",
        });
      }
      if (mismatchedPublicationCount > 0) {
        addGap(gaps, seenGaps, {
          code: "mismatched_publication_link",
          severity: "partial",
          target: "publications",
          message:
            "One or more publication records referencing this render did not match the workspace, content ID, or revision and were excluded.",
        });
      }
      if (inputsTruncated || publicationsTruncated) {
        addGap(gaps, seenGaps, {
          code: "related_records_truncated",
          severity: "partial",
          target: "related",
          message:
            "Related input or publication records exceeded the bounded per-trace limit and were truncated.",
        });
      }
      if (auditTrail.totalCount === 0) {
        addGap(gaps, seenGaps, {
          code: "missing_audit_history",
          severity: "missing",
          target: "auditTrail",
          message:
            "No explicit render audit log entries exist for this job; history may have been pruned or unrecorded.",
        });
      } else if (
        (row.status === "FAILED" || row.status === "CANCELED") &&
        !hasTerminalAudit
      ) {
        addGap(gaps, seenGaps, {
          code: "missing_terminal_audit",
          severity: "partial",
          target: "auditTrail",
          message:
            "Render failures are written to job status and notifications rather than an AuditLog terminal failure event.",
        });
      }
      if (auditTrail.cursorInvalidOrOutOfScope) {
        addGap(gaps, seenGaps, {
          code: "cursor_invalid_or_out_of_scope",
          severity: "notice",
          target: "auditTrail",
          message:
            "The requested audit cursor did not match an entry in this job trace.",
        });
      }

      const partialHistory = gaps.some(
        (gap) => gap.severity === "missing" || gap.severity === "partial",
      );
      const evidenceStatus = gaps.some((gap) => gap.severity === "missing")
        ? "missing"
        : partialHistory
          ? "partial"
          : "complete";

      return {
        readOnly: true,
        liveProvidersVerified: false,
        generatedAt: now.toISOString(),
        staleJobCutoffSeconds: Math.round(STALE_JOB_HEARTBEAT_MS / 1000),
        target: {
          kind: "renders",
          organizationId: organization.id,
          organizationName: organization.name,
          jobId: row.id,
        },
        correlation: {
          mode: "explicit_id_and_tenant_only",
          liveProbesPerformed: false,
          inferredLinksUsed: false,
          partialHistory,
          evidenceStatus,
          withheldFields: [...SUPPORT_TRACE_WITHHELD_FIELDS],
          gaps,
        },
        job: {
          kind: "renders",
          id: row.id,
          organizationId: row.organizationId,
          contentId: content?.id ?? null,
          contentRevision: row.contentRevision,
          actorId: row.actorId,
          status: row.status,
          progress: row.progress,
          stage: sanitizeRenderStage(row.stage),
          totalScenes: row.totalScenes,
          reusedScenes: row.reusedScenes,
          outputBytes: row.outputBytes,
          width: row.width,
          height: row.height,
          durationSeconds: row.duration,
          hasError: Boolean(row.error),
          hasOutputVideo: Boolean(row.outputKey),
          hasThumbnail: Boolean(row.thumbnailKey),
          hasCaptions: Boolean(row.captionsKey),
          stuck: isJobHeartbeatStale(
            {
              domain: "renders",
              status: row.status,
              heartbeatAt: row.heartbeatAt,
              startedAt: row.startedAt,
            },
            cutoff,
          ),
          heartbeatAt: row.heartbeatAt ? row.heartbeatAt.toISOString() : null,
          startedAt: row.startedAt ? row.startedAt.toISOString() : null,
          completedAt: row.completedAt ? row.completedAt.toISOString() : null,
          approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
          approvedBy: row.approvedBy ?? null,
          createdAt: row.createdAt.toISOString(),
        },
        related: {
          kind: "renders",
          content: content
            ? {
                ownershipVerified: true,
                id: content.id,
                organizationId: content.organizationId,
                status: content.status,
                revision: content.revision,
                platform: content.platform,
                format: content.format,
                campaignId:
                  content.campaign?.organizationId === organization.id
                    ? content.campaign.id
                    : null,
                approvedAt: content.approvedAt
                  ? content.approvedAt.toISOString()
                  : null,
                approvedBy: content.approvedBy,
                createdAt: content.createdAt.toISOString(),
                updatedAt: content.updatedAt.toISOString(),
                revisionMatchesJob: content.revision === row.contentRevision,
              }
            : null,
          contentMissingOrForeign,
          contentVersion: contentVersion
            ? {
                id: contentVersion.id,
                contentId: contentVersion.contentId,
                revision: contentVersion.revision,
                actorId: contentVersion.actorId,
                createdAt: contentVersion.createdAt.toISOString(),
              }
            : null,
          inputsTotalCount: ownedInputCount,
          inputsTruncated,
          foreignInputExcludedCount,
          inputs: boundedInputs.map(({ asset }) => ({
            assetId: asset.id,
            kind: asset.kind,
            mimeType: asset.mimeType,
            bytes: asset.bytes,
            width: asset.width,
            height: asset.height,
            durationSeconds: asset.duration,
            archivedAt: asset.archivedAt
              ? asset.archivedAt.toISOString()
              : null,
            createdAt: asset.createdAt.toISOString(),
          })),
          publicationsTotalCount: ownedPubCount,
          publicationsTruncated,
          mismatchedPublicationCount,
          publications: boundedPubs,
        },
        auditTrail,
      };
    }

    if (query.kind === "ai") {
      const row = await this.db.aIJob.findFirst({
        where: { id: query.jobId, organizationId: organization.id },
        select: {
          id: true,
          organizationId: true,
          actorId: true,
          task: true,
          status: true,
          attempts: true,
          creditReservationId: true,
          error: true,
          dispatchedAt: true,
          startedAt: true,
          heartbeatAt: true,
          completedAt: true,
          createdAt: true,
        },
      });
      if (!row) {
        throw new NotFoundException("Job not found in this organization.");
      }

      const [
        usageTotalCount,
        foreignUsageExcludedCount,
        usageRows,
        agentRunRow,
        foreignAgentRunCount,
        creditEvidence,
      ] = await Promise.all([
        this.db.aIUsage.count({
          where: { jobId: row.id, organizationId: organization.id },
        }),
        this.db.aIUsage.count({
          where: { jobId: row.id, organizationId: { not: organization.id } },
        }),
        this.db.aIUsage.findMany({
          where: { jobId: row.id, organizationId: organization.id },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: MAX_PLATFORM_SUPPORT_RELATED_ITEMS + 1,
          select: {
            id: true,
            agentStep: { select: { id: true, runId: true } },
            provider: true,
            model: true,
            qualityTier: true,
            success: true,
            fallback: true,
            retryCount: true,
            failureCode: true,
            unknownOutcome: true,
            latencyMs: true,
            inputTokens: true,
            outputTokens: true,
            estimatedCostUsd: true,
            createdAt: true,
          },
        }),
        this.db.aIAgentRun.findFirst({
          where: { jobId: row.id, organizationId: organization.id },
          select: {
            id: true,
            graphVersion: true,
            task: true,
            state: true,
            reviewedBy: true,
            reviewedAt: true,
            createdAt: true,
            completedAt: true,
          },
        }),
        this.db.aIAgentRun.count({
          where: { jobId: row.id, organizationId: { not: organization.id } },
        }),
        this.loadOwnedCreditEvidence(
          "ai",
          organization.id,
          row.creditReservationId,
        ),
      ]);

      const [stepsTotalCount, stepRows] = agentRunRow
        ? await Promise.all([
            this.db.aIAgentStep.count({
              where: {
                runId: agentRunRow.id,
                run: { organizationId: organization.id },
              },
            }),
            this.db.aIAgentStep.findMany({
              where: {
                runId: agentRunRow.id,
                run: { organizationId: organization.id },
              },
              orderBy: [{ sequence: "asc" }, { id: "asc" }],
              take: MAX_PLATFORM_SUPPORT_RELATED_ITEMS + 1,
              select: {
                id: true,
                key: true,
                sequence: true,
                role: true,
                kind: true,
                state: true,
                startedAt: true,
                completedAt: true,
              },
            }),
          ])
        : [0, []];

      const usageTruncated =
        usageRows.length > MAX_PLATFORM_SUPPORT_RELATED_ITEMS ||
        usageTotalCount > MAX_PLATFORM_SUPPORT_RELATED_ITEMS;
      const boundedUsage = usageRows.slice(
        0,
        MAX_PLATFORM_SUPPORT_RELATED_ITEMS,
      );

      const stepsTruncated =
        stepRows.length > MAX_PLATFORM_SUPPORT_RELATED_ITEMS ||
        stepsTotalCount > MAX_PLATFORM_SUPPORT_RELATED_ITEMS;
      const boundedSteps = stepRows.slice(
        0,
        MAX_PLATFORM_SUPPORT_RELATED_ITEMS,
      );

      const foreignAgentRunExcluded = !agentRunRow && foreignAgentRunCount > 0;

      const auditOr: Prisma.AuditLogWhereInput[] = [
        {
          entityId: row.id,
          action: { startsWith: "ai." },
          NOT: { action: { startsWith: "ai.agent_run." } },
        },
      ];
      if (agentRunRow) {
        auditOr.push({
          entityId: agentRunRow.id,
          action: { startsWith: "ai.agent_run." },
        });
      }
      if (creditEvidence.reservation) {
        auditOr.push({
          entityId: creditEvidence.reservation.id,
          action: "credits.review_resolved",
        });
      }

      const { auditTrail, hasTerminalAudit } = await this.queryAuditTrail({
        kind: "ai",
        organizationId: organization.id,
        jobId: row.id,
        where: {
          organizationId: organization.id,
          OR: auditOr,
        },
        terminalActions: ["ai.failed", "ai.canceled"],
        agentRunId: agentRunRow?.id,
        creditReservationId: creditEvidence.reservation?.id,
        auditCursor: query.auditCursor,
        auditTake: query.auditTake,
      });

      if (row.error) {
        addGap(gaps, seenGaps, {
          code: "error_payload_withheld",
          severity: "notice",
          target: "job",
          message:
            "A job error message is recorded in the database and withheld from this trace.",
        });
      }
      if (foreignUsageExcludedCount > 0) {
        addGap(gaps, seenGaps, {
          code: "foreign_usage_link_excluded",
          severity: "missing",
          target: "usage",
          message:
            "One or more AI usage rows referencing this job ID belonged to a different organization and were excluded.",
        });
      }
      if (row.status === "FAILED" && usageTotalCount === 0) {
        addGap(gaps, seenGaps, {
          code: "no_provider_usage_recorded",
          severity: "missing",
          target: "usage",
          message:
            "No provider usage attempt was recorded for this failed text AI job.",
        });
      } else if (row.attempts > usageTotalCount) {
        addGap(gaps, seenGaps, {
          code: "partial_usage_evidence",
          severity: "partial",
          target: "usage",
          message:
            "Job attempt count exceeds recorded provider usage rows; an attempt may have failed before usage persistence.",
        });
      }
      if (
        boundedUsage.some(
          (item) => item.unknownOutcome || item.estimatedCostUsd === null,
        )
      ) {
        addGap(gaps, seenGaps, {
          code: "provider_outcome_or_cost_incomplete",
          severity: "partial",
          target: "usage",
          message:
            "At least one AI usage row has an unknown provider outcome or missing estimated cost.",
        });
      }
      if (foreignAgentRunExcluded) {
        addGap(gaps, seenGaps, {
          code: "foreign_agent_run_excluded",
          severity: "missing",
          target: "agentRun",
          message:
            "An agent run referencing this job ID failed same-organization ownership verification and was excluded.",
        });
      } else if (!agentRunRow && row.status !== "QUEUED") {
        addGap(gaps, seenGaps, {
          code: "missing_agent_run",
          severity: "partial",
          target: "agentRun",
          message: "No workflow agent run record exists for this job.",
        });
      }
      if (creditEvidence.missingOrForeign) {
        addGap(gaps, seenGaps, {
          code: "missing_or_foreign_credit_reservation",
          severity: "missing",
          target: "creditReservation",
          message:
            "The referenced credit reservation could not be verified inside this organization and job kind.",
        });
      } else if (creditEvidence.reservation) {
        if (
          creditEvidence.reservation.state === "RESERVED" ||
          creditEvidence.reservation.state === "REVIEW"
        ) {
          addGap(gaps, seenGaps, {
            code: "credit_reservation_unresolved",
            severity: "partial",
            target: "creditReservation",
            message: "The linked credit reservation remains open or in review.",
          });
        }
        if (creditEvidence.entriesTotalCount === 0) {
          addGap(gaps, seenGaps, {
            code: "missing_credit_ledger_entries",
            severity: "missing",
            target: "creditEntries",
            message:
              "No credit ledger entries matched the linked credit reservation.",
          });
        }
      }
      if (usageTruncated || stepsTruncated || creditEvidence.entriesTruncated) {
        addGap(gaps, seenGaps, {
          code: "related_records_truncated",
          severity: "partial",
          target: "related",
          message:
            "One or more correlated record lists exceeded the bounded per-trace limit.",
        });
      }
      if (auditTrail.totalCount === 0) {
        addGap(gaps, seenGaps, {
          code: "missing_audit_history",
          severity: "missing",
          target: "auditTrail",
          message:
            "No explicit text AI audit log entries exist for this job; history may have been pruned or unrecorded.",
        });
      } else if (
        (row.status === "FAILED" || row.status === "CANCELED") &&
        !hasTerminalAudit
      ) {
        addGap(gaps, seenGaps, {
          code: "missing_terminal_audit",
          severity: "partial",
          target: "auditTrail",
          message:
            "Text AI failures and cancellations are recorded on job status and notifications rather than an AuditLog terminal failure event.",
        });
      }
      if (auditTrail.cursorInvalidOrOutOfScope) {
        addGap(gaps, seenGaps, {
          code: "cursor_invalid_or_out_of_scope",
          severity: "notice",
          target: "auditTrail",
          message:
            "The requested audit cursor did not match an entry in this job trace.",
        });
      }

      const partialHistory = gaps.some(
        (gap) => gap.severity === "missing" || gap.severity === "partial",
      );
      const evidenceStatus = gaps.some((gap) => gap.severity === "missing")
        ? "missing"
        : partialHistory
          ? "partial"
          : "complete";

      return {
        readOnly: true,
        liveProvidersVerified: false,
        generatedAt: now.toISOString(),
        staleJobCutoffSeconds: Math.round(STALE_JOB_HEARTBEAT_MS / 1000),
        target: {
          kind: "ai",
          organizationId: organization.id,
          organizationName: organization.name,
          jobId: row.id,
        },
        correlation: {
          mode: "explicit_id_and_tenant_only",
          liveProbesPerformed: false,
          inferredLinksUsed: false,
          partialHistory,
          evidenceStatus,
          withheldFields: [...SUPPORT_TRACE_WITHHELD_FIELDS],
          gaps,
        },
        job: {
          kind: "ai",
          id: row.id,
          organizationId: row.organizationId,
          actorId: row.actorId,
          task: row.task,
          status: row.status,
          attempts: row.attempts,
          creditReservationId: creditEvidence.reservation?.id ?? null,
          hasError: Boolean(row.error),
          stuck: isJobHeartbeatStale(
            {
              domain: "ai",
              status: row.status,
              heartbeatAt: row.heartbeatAt,
              startedAt: row.startedAt,
            },
            cutoff,
          ),
          dispatchedAt: row.dispatchedAt
            ? row.dispatchedAt.toISOString()
            : null,
          startedAt: row.startedAt ? row.startedAt.toISOString() : null,
          heartbeatAt: row.heartbeatAt ? row.heartbeatAt.toISOString() : null,
          completedAt: row.completedAt ? row.completedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString(),
        },
        related: {
          kind: "ai",
          usageTotalCount,
          usageTruncated,
          foreignUsageExcludedCount,
          usageAttempts: boundedUsage.map((item) => ({
            id: item.id,
            agentStepId:
              item.agentStep && item.agentStep.runId === agentRunRow?.id
                ? item.agentStep.id
                : null,
            aiProvider: item.provider,
            model: item.model,
            qualityTier: item.qualityTier,
            success: item.success,
            fallback: item.fallback,
            retryCount: item.retryCount,
            failureCode: sanitizeSafeCode(item.failureCode),
            unknownOutcome: item.unknownOutcome,
            latencyMs: item.latencyMs,
            inputTokens: item.inputTokens,
            outputTokens: item.outputTokens,
            estimatedCostUsd: item.estimatedCostUsd,
            createdAt: item.createdAt.toISOString(),
          })),
          agentRun: agentRunRow
            ? {
                id: agentRunRow.id,
                graphVersion: agentRunRow.graphVersion,
                task: agentRunRow.task,
                state: agentRunRow.state,
                reviewedBy: agentRunRow.reviewedBy,
                reviewedAt: agentRunRow.reviewedAt
                  ? agentRunRow.reviewedAt.toISOString()
                  : null,
                createdAt: agentRunRow.createdAt.toISOString(),
                completedAt: agentRunRow.completedAt
                  ? agentRunRow.completedAt.toISOString()
                  : null,
                stepsTotalCount,
                stepsTruncated,
                steps: boundedSteps.map((step) => ({
                  id: step.id,
                  key: step.key,
                  sequence: step.sequence,
                  role: step.role,
                  kind: step.kind,
                  state: step.state,
                  startedAt: step.startedAt
                    ? step.startedAt.toISOString()
                    : null,
                  completedAt: step.completedAt
                    ? step.completedAt.toISOString()
                    : null,
                })),
              }
            : null,
          foreignAgentRunExcluded,
          creditReservation: creditEvidence.reservation,
          creditReservationMissingOrForeign: creditEvidence.missingOrForeign,
          creditEntriesTotalCount: creditEvidence.entriesTotalCount,
          creditEntriesTruncated: creditEvidence.entriesTruncated,
          creditEntries: creditEvidence.entries,
        },
        auditTrail,
      };
    }

    if (query.kind === "publications") {
      const row = await this.db.publicationAttempt.findFirst({
        where: { id: query.jobId, organizationId: organization.id },
        select: {
          id: true,
          organizationId: true,
          intentId: true,
          connectionId: true,
          contentId: true,
          contentRevision: true,
          status: true,
          version: true,
          outcomeCode: true,
          mediaBytes: true,
          mediaSha256: true,
          policySnapshot: true,
          uploadSessionCiphertext: true,
          providerRequestId: true,
          providerPostId: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
        },
      });
      if (!row) {
        throw new NotFoundException(
          "Publication attempt not found in this organization.",
        );
      }

      const [
        rawIntent,
        rawConnection,
        content,
        rawPolicyReview,
        rawScheduleCandidates,
      ] = await Promise.all([
        this.db.publicationIntent.findUnique({
          where: { id: row.intentId },
          select: {
            id: true,
            organizationId: true,
            platform: true,
            status: true,
            contentId: true,
            contentRevision: true,
            renderId: true,
            createdBy: true,
            createdAt: true,
            invalidatedAt: true,
            canceledAt: true,
          },
        }),
        this.db.socialConnection.findUnique({
          where: { id: row.connectionId },
          select: {
            id: true,
            organizationId: true,
            provider: true,
            revokedAt: true,
            tokenExpiresAt: true,
            refreshTokenExpiresAt: true,
            refreshPendingAt: true,
            createdAt: true,
          },
        }),
        this.db.contentItem.findFirst({
          where: { id: row.contentId, organizationId: organization.id },
          select: {
            id: true,
            organizationId: true,
            status: true,
            revision: true,
            platform: true,
            format: true,
            campaign: { select: { id: true, organizationId: true } },
            approvedAt: true,
            approvedBy: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
        this.db.publicationPolicyReview.findUnique({
          where: { intentId: row.intentId },
          select: {
            id: true,
            organizationId: true,
            intentId: true,
            connectionId: true,
            contentRevision: true,
            policyVersion: true,
            reviewedBy: true,
            reviewedAt: true,
            expiresAt: true,
          },
        }),
        this.db.publicationSchedule.findMany({
          where: {
            OR: [{ attemptId: row.id }, { intentId: row.intentId }],
          },
          take: 5,
          select: {
            id: true,
            organizationId: true,
            intentId: true,
            connectionId: true,
            attemptId: true,
            actorId: true,
            dueAt: true,
            status: true,
            claimedAt: true,
            completedAt: true,
            outcomeCode: true,
            createdAt: true,
          },
        }),
      ]);

      const ownedConnection =
        rawConnection && rawConnection.organizationId === organization.id
          ? rawConnection
          : null;
      const connectionMissingOrForeign = !ownedConnection;

      const ownedIntent =
        rawIntent && rawIntent.organizationId === organization.id
          ? rawIntent
          : null;
      const intentMissingOrForeign = !ownedIntent;
      const intentMismatched = Boolean(
        ownedIntent &&
        (ownedIntent.contentId !== row.contentId ||
          ownedIntent.contentRevision !== row.contentRevision ||
          (ownedConnection &&
            ownedIntent.platform.toUpperCase() !==
              ownedConnection.provider.toUpperCase())),
      );
      const verifiedIntent =
        ownedIntent && !intentMismatched ? ownedIntent : null;

      const contentMissingOrForeign = !content;

      const [contentVersion, rawRender] = await Promise.all([
        content
          ? this.db.contentVersion.findFirst({
              where: {
                contentId: content.id,
                revision: row.contentRevision,
                content: { organizationId: organization.id },
              },
              select: {
                id: true,
                contentId: true,
                revision: true,
                actorId: true,
                createdAt: true,
              },
            })
          : Promise.resolve(null),
        verifiedIntent?.renderId
          ? this.db.renderJob.findUnique({
              where: { id: verifiedIntent.renderId },
              select: {
                id: true,
                organizationId: true,
                contentId: true,
                contentRevision: true,
                status: true,
                stage: true,
                progress: true,
                outputBytes: true,
                approvedAt: true,
                approvedBy: true,
                createdAt: true,
                completedAt: true,
              },
            })
          : Promise.resolve(null),
      ]);

      const verifiedRender =
        rawRender &&
        rawRender.organizationId === organization.id &&
        rawRender.contentId === row.contentId &&
        rawRender.contentRevision === row.contentRevision
          ? rawRender
          : null;
      const renderMissingOrMismatched = Boolean(
        (verifiedIntent?.renderId && !verifiedRender) ||
        (verifiedIntent &&
          verifiedIntent.renderId === null &&
          content?.format === "Video"),
      );

      const verifiedPolicyReview =
        rawPolicyReview &&
        rawPolicyReview.organizationId === organization.id &&
        verifiedIntent &&
        rawPolicyReview.intentId === verifiedIntent.id &&
        rawPolicyReview.connectionId === row.connectionId &&
        rawPolicyReview.contentRevision === row.contentRevision
          ? rawPolicyReview
          : null;
      const policyReviewMissingOrMismatched = Boolean(
        rawPolicyReview && !verifiedPolicyReview,
      );

      const scheduleConflicts = rawScheduleCandidates.filter(
        (s) =>
          s.organizationId !== organization.id ||
          s.intentId !== row.intentId ||
          s.connectionId !== row.connectionId ||
          (s.attemptId !== null && s.attemptId !== row.id),
      );
      const validScheduleCandidate =
        verifiedIntent &&
        rawScheduleCandidates.length === 1 &&
        scheduleConflicts.length === 0
          ? rawScheduleCandidates[0]
          : null;
      const scheduleMismatchedOrAmbiguous = Boolean(
        rawScheduleCandidates.length > 0 && !validScheduleCandidate,
      );

      const auditOr: Prisma.AuditLogWhereInput[] = [
        {
          entityId: row.id,
          action: { in: [...PUBLICATION_ATTEMPT_TRACEABLE_AUDIT_ACTIONS] },
        },
      ];
      if (verifiedIntent) {
        auditOr.push({
          entityId: verifiedIntent.id,
          action: { in: [...PUBLICATION_INTENT_AUDIT_ACTIONS] },
        });
      }
      if (validScheduleCandidate) {
        auditOr.push({
          entityId: validScheduleCandidate.id,
          action: { in: [...PUBLICATION_SCHEDULE_AUDIT_ACTIONS] },
        });
      }

      const { auditTrail, hasTerminalAudit } = await this.queryAuditTrail({
        kind: "publications",
        organizationId: organization.id,
        jobId: row.id,
        where: {
          organizationId: organization.id,
          OR: auditOr,
        },
        terminalActions: [
          "publication.confirmed",
          "publication.rejected",
          "publication.unknown",
          "publication.blocked",
          "publication.interrupted",
        ],
        publicationIntentId: verifiedIntent?.id,
        publicationScheduleId: validScheduleCandidate?.id,
        auditCursor: query.auditCursor,
        auditTake: query.auditTake,
      });

      if (intentMissingOrForeign) {
        addGap(gaps, seenGaps, {
          code: "missing_or_foreign_intent",
          severity: "missing",
          target: "intent",
          message:
            "The linked publication preparation intent could not be verified inside this organization.",
        });
      } else if (intentMismatched) {
        addGap(gaps, seenGaps, {
          code: "mismatched_intent_link",
          severity: "missing",
          target: "intent",
          message:
            "The linked publication intent disagreed on content ID, revision, or platform and was withheld.",
        });
      }
      if (connectionMissingOrForeign) {
        addGap(gaps, seenGaps, {
          code: "missing_or_foreign_connection",
          severity: "missing",
          target: "connection",
          message:
            "The linked social connection could not be verified inside this organization.",
        });
      } else if (ownedConnection?.revokedAt) {
        addGap(gaps, seenGaps, {
          code: "connection_revoked",
          severity: "notice",
          target: "connection",
          message:
            "The linked social connection has a recorded revocation timestamp.",
        });
      }
      if (contentMissingOrForeign) {
        addGap(gaps, seenGaps, {
          code: "missing_or_foreign_content",
          severity: "missing",
          target: "content",
          message:
            "The linked content item could not be verified inside this organization.",
        });
      } else if (content.revision !== row.contentRevision) {
        addGap(gaps, seenGaps, {
          code: "content_revision_superseded",
          severity: "partial",
          target: "contentRevision",
          message:
            "The current content item is at a different revision than this historical publication attempt; current content was not substituted.",
        });
      }
      if (content && !contentVersion) {
        addGap(gaps, seenGaps, {
          code: "missing_content_version",
          severity: "partial",
          target: "contentVersion",
          message:
            "No historical content version record exists for the attempt content revision.",
        });
      }
      if (policyReviewMissingOrMismatched) {
        addGap(gaps, seenGaps, {
          code: "mismatched_policy_review",
          severity: "missing",
          target: "policyReview",
          message:
            "The policy review record failed workspace, intent, connection, or revision ownership verification and was excluded.",
        });
      } else if (
        !verifiedPolicyReview &&
        (row.status === "SUBMITTING" ||
          row.status === "UNKNOWN" ||
          row.status === "CONFIRMED" ||
          Boolean(row.policySnapshot))
      ) {
        addGap(gaps, seenGaps, {
          code: "missing_policy_review",
          severity: "partial",
          target: "policyReview",
          message:
            "No matching reviewed policy record exists for this publication attempt.",
        });
      }
      if (scheduleMismatchedOrAmbiguous) {
        addGap(gaps, seenGaps, {
          code: "mismatched_schedule_link",
          severity: "missing",
          target: "schedule",
          message:
            "One or more publication schedules referencing this attempt or intent failed ownership, connection, or uniqueness checks and were excluded.",
        });
      }
      if (renderMissingOrMismatched) {
        addGap(gaps, seenGaps, {
          code: "missing_or_mismatched_render",
          severity: verifiedIntent?.renderId ? "missing" : "partial",
          target: "render",
          message: verifiedIntent?.renderId
            ? "The linked render job failed workspace, content ID, or revision checks and was withheld."
            : "No render job is linked to this video publication preparation.",
        });
      }
      if (row.status === "UNKNOWN") {
        addGap(gaps, seenGaps, {
          code: "publication_outcome_unknown",
          severity: "partial",
          target: "job",
          message:
            "This publication attempt is in UNKNOWN state; external provider outcome remains unconfirmed without live reconciliation.",
        });
      }
      if (auditTrail.totalCount === 0) {
        addGap(gaps, seenGaps, {
          code: "missing_audit_history",
          severity: "missing",
          target: "auditTrail",
          message:
            "No explicit publication attempt, intent, or schedule audit entries were found.",
        });
      } else if (
        (row.status === "CONFIRMED" ||
          row.status === "REJECTED" ||
          row.status === "UNKNOWN" ||
          row.status === "BLOCKED") &&
        !hasTerminalAudit
      ) {
        addGap(gaps, seenGaps, {
          code: "missing_terminal_audit",
          severity: "partial",
          target: "auditTrail",
          message:
            "No explicit terminal or interrupted publication attempt audit event was recorded.",
        });
      }
      if (auditTrail.cursorInvalidOrOutOfScope) {
        addGap(gaps, seenGaps, {
          code: "cursor_invalid_or_out_of_scope",
          severity: "notice",
          target: "auditTrail",
          message:
            "The requested audit cursor did not match an entry in this job trace.",
        });
      }

      const partialHistory = gaps.some(
        (gap) => gap.severity === "missing" || gap.severity === "partial",
      );
      const evidenceStatus = gaps.some((gap) => gap.severity === "missing")
        ? "missing"
        : partialHistory
          ? "partial"
          : "complete";

      return {
        readOnly: true,
        liveProvidersVerified: false,
        generatedAt: now.toISOString(),
        staleJobCutoffSeconds: Math.round(STALE_JOB_HEARTBEAT_MS / 1000),
        target: {
          kind: "publications",
          organizationId: organization.id,
          organizationName: organization.name,
          jobId: row.id,
        },
        correlation: {
          mode: "explicit_id_and_tenant_only",
          liveProbesPerformed: false,
          inferredLinksUsed: false,
          partialHistory,
          evidenceStatus,
          withheldFields: [...SUPPORT_TRACE_WITHHELD_FIELDS],
          gaps,
        },
        job: {
          kind: "publications",
          id: row.id,
          organizationId: row.organizationId,
          intentId: verifiedIntent?.id ?? null,
          connectionId: ownedConnection?.id ?? null,
          contentId: content?.id ?? null,
          contentRevision: row.contentRevision,
          status: row.status,
          version: row.version,
          outcomeCode: sanitizeSafeCode(row.outcomeCode),
          mediaBytes: row.mediaBytes,
          hasMediaDigest: Boolean(row.mediaSha256),
          hasPolicySnapshot: Boolean(row.policySnapshot),
          hasUploadSession: Boolean(row.uploadSessionCiphertext),
          hasProviderRequestId: Boolean(row.providerRequestId),
          hasProviderPostId: Boolean(row.providerPostId),
          startedAt: row.startedAt ? row.startedAt.toISOString() : null,
          completedAt: row.completedAt ? row.completedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString(),
        },
        related: {
          kind: "publications",
          intent: verifiedIntent
            ? {
                ownershipVerified: true,
                id: verifiedIntent.id,
                organizationId: verifiedIntent.organizationId,
                platform: verifiedIntent.platform,
                status: verifiedIntent.status,
                contentId: content?.id ?? null,
                contentRevision: verifiedIntent.contentRevision,
                renderId: verifiedRender?.id ?? null,
                createdBy: verifiedIntent.createdBy,
                createdAt: verifiedIntent.createdAt.toISOString(),
                invalidatedAt: verifiedIntent.invalidatedAt
                  ? verifiedIntent.invalidatedAt.toISOString()
                  : null,
                canceledAt: verifiedIntent.canceledAt
                  ? verifiedIntent.canceledAt.toISOString()
                  : null,
              }
            : null,
          intentMissingOrForeign,
          intentMismatched,
          connection: ownedConnection
            ? {
                ownershipVerified: true,
                id: ownedConnection.id,
                organizationId: ownedConnection.organizationId,
                socialProvider: ownedConnection.provider,
                revokedAt: ownedConnection.revokedAt
                  ? ownedConnection.revokedAt.toISOString()
                  : null,
                tokenExpiresAt: ownedConnection.tokenExpiresAt
                  ? ownedConnection.tokenExpiresAt.toISOString()
                  : null,
                refreshTokenExpiresAt: ownedConnection.refreshTokenExpiresAt
                  ? ownedConnection.refreshTokenExpiresAt.toISOString()
                  : null,
                refreshPendingAt: ownedConnection.refreshPendingAt
                  ? ownedConnection.refreshPendingAt.toISOString()
                  : null,
                createdAt: ownedConnection.createdAt.toISOString(),
              }
            : null,
          connectionMissingOrForeign,
          content: content
            ? {
                ownershipVerified: true,
                id: content.id,
                organizationId: content.organizationId,
                status: content.status,
                revision: content.revision,
                platform: content.platform,
                format: content.format,
                campaignId:
                  content.campaign?.organizationId === organization.id
                    ? content.campaign.id
                    : null,
                approvedAt: content.approvedAt
                  ? content.approvedAt.toISOString()
                  : null,
                approvedBy: content.approvedBy,
                createdAt: content.createdAt.toISOString(),
                updatedAt: content.updatedAt.toISOString(),
                revisionMatchesAttempt:
                  content.revision === row.contentRevision,
              }
            : null,
          contentMissingOrForeign,
          contentVersion: contentVersion
            ? {
                id: contentVersion.id,
                contentId: contentVersion.contentId,
                revision: contentVersion.revision,
                actorId: contentVersion.actorId,
                createdAt: contentVersion.createdAt.toISOString(),
              }
            : null,
          policyReview: verifiedPolicyReview
            ? {
                id: verifiedPolicyReview.id,
                policyVersion: verifiedPolicyReview.policyVersion,
                contentRevision: verifiedPolicyReview.contentRevision,
                reviewedBy: verifiedPolicyReview.reviewedBy,
                reviewedAt: verifiedPolicyReview.reviewedAt.toISOString(),
                expiresAt: verifiedPolicyReview.expiresAt.toISOString(),
                expiredAtAttemptCreation:
                  verifiedPolicyReview.expiresAt <= row.createdAt,
              }
            : null,
          policyReviewMissingOrMismatched,
          schedule: validScheduleCandidate
            ? {
                id: validScheduleCandidate.id,
                status: validScheduleCandidate.status,
                linkBasis:
                  validScheduleCandidate.attemptId === row.id
                    ? ("attempt_and_intent" as const)
                    : ("intent_only" as const),
                dueAt: validScheduleCandidate.dueAt.toISOString(),
                claimedAt: validScheduleCandidate.claimedAt
                  ? validScheduleCandidate.claimedAt.toISOString()
                  : null,
                completedAt: validScheduleCandidate.completedAt
                  ? validScheduleCandidate.completedAt.toISOString()
                  : null,
                outcomeCode: sanitizeSafeCode(
                  validScheduleCandidate.outcomeCode,
                ),
                actorId: validScheduleCandidate.actorId,
                createdAt: validScheduleCandidate.createdAt.toISOString(),
              }
            : null,
          scheduleMismatchedOrAmbiguous,
          render: verifiedRender
            ? {
                id: verifiedRender.id,
                organizationId: verifiedRender.organizationId,
                contentId: verifiedRender.contentId,
                contentRevision: verifiedRender.contentRevision,
                status: verifiedRender.status,
                stage: sanitizeRenderStage(verifiedRender.stage),
                progress: verifiedRender.progress,
                outputBytes: verifiedRender.outputBytes,
                approvedAt: verifiedRender.approvedAt
                  ? verifiedRender.approvedAt.toISOString()
                  : null,
                approvedBy: verifiedRender.approvedBy,
                createdAt: verifiedRender.createdAt.toISOString(),
                completedAt: verifiedRender.completedAt
                  ? verifiedRender.completedAt.toISOString()
                  : null,
              }
            : null,
          renderMissingOrMismatched,
        },
        auditTrail,
      };
    }

    if (query.kind === "reservations") {
      const row = await this.db.creditReservation.findFirst({
        where: { id: query.jobId, organizationId: organization.id },
        select: {
          ...CREDIT_RESERVATION_SELECT,
          job: {
            select: {
              id: true,
              organizationId: true,
              actorId: true,
              task: true,
              status: true,
              attempts: true,
              error: true,
              createdAt: true,
              completedAt: true,
              usage: {
                where: { organizationId: organization.id },
                select: { estimatedCostUsd: true, unknownOutcome: true },
              },
            },
          },
          mediaGeneration: {
            select: {
              id: true,
              organizationId: true,
              actorId: true,
              state: true,
              outputKey: true,
              quotedCredits: true,
              quotedCostUsd: true,
              actualCostUsd: true,
              attachedRevision: true,
              error: true,
              createdAt: true,
              completedAt: true,
            },
          },
        },
      });
      if (!row) {
        throw new NotFoundException(
          "Credit reservation not found in this organization.",
        );
      }

      const referenceSource = classifyCreditReservationSource(
        row.reference,
      ) as PlatformCreditReservationSource;
      const expectedRefId =
        referenceSource === "ai"
          ? row.reference.slice(3)
          : referenceSource === "media"
            ? row.reference.slice(6)
            : null;
      const rawAi = row.job;
      const rawMedia = row.mediaGeneration;
      const ambiguousJobLinksExcluded = Boolean(rawAi && rawMedia);

      let foreignOrMismatchedJobExcludedCount = 0;
      const aiValid =
        !ambiguousJobLinksExcluded &&
        rawAi !== null &&
        rawAi.organizationId === organization.id &&
        referenceSource === "ai" &&
        expectedRefId === rawAi.id;
      const mediaValid =
        !ambiguousJobLinksExcluded &&
        rawMedia !== null &&
        rawMedia.organizationId === organization.id &&
        referenceSource === "media" &&
        expectedRefId === rawMedia.id;

      if (!ambiguousJobLinksExcluded) {
        if (rawAi && !aiValid) foreignOrMismatchedJobExcludedCount += 1;
        if (rawMedia && !mediaValid) foreignOrMismatchedJobExcludedCount += 1;
      }

      const linkStatus = ambiguousJobLinksExcluded
        ? ("ambiguous" as const)
        : foreignOrMismatchedJobExcludedCount > 0
          ? ("excluded_foreign_or_mismatched" as const)
          : aiValid || mediaValid
            ? ("verified" as const)
            : referenceSource === "other"
              ? ("unlinked" as const)
              : ("missing" as const);

      const aiUsageStats =
        aiValid && rawAi
          ? (() => {
              let priced = rawAi.usage.length > 0;
              let sum = 0;
              let hasUnknown = false;
              for (const u of rawAi.usage) {
                if (typeof u.estimatedCostUsd === "number") {
                  sum += u.estimatedCostUsd;
                } else {
                  priced = false;
                }
                if (u.unknownOutcome) hasUnknown = true;
              }
              return {
                usageTotalCount: rawAi.usage.length,
                estimatedCostUsd: priced ? roundCreditUsd(sum) : null,
                hasUnknownProviderOutcome: hasUnknown,
              };
            })()
          : null;

      const linkedJob: Extract<
        PlatformSupportTrace["related"],
        { kind: "reservations" }
      >["linkedJob"] =
        aiValid && rawAi && aiUsageStats
          ? {
              kind: "ai",
              ownershipVerified: true,
              id: rawAi.id,
              organizationId: rawAi.organizationId,
              actorId: rawAi.actorId,
              task: rawAi.task,
              status: rawAi.status,
              attempts: rawAi.attempts,
              hasError: Boolean(rawAi.error),
              usageTotalCount: aiUsageStats.usageTotalCount,
              estimatedCostUsd: aiUsageStats.estimatedCostUsd,
              hasUnknownProviderOutcome: aiUsageStats.hasUnknownProviderOutcome,
              createdAt: rawAi.createdAt.toISOString(),
              completedAt: rawAi.completedAt
                ? rawAi.completedAt.toISOString()
                : null,
            }
          : mediaValid && rawMedia
            ? {
                kind: "media",
                ownershipVerified: true,
                id: rawMedia.id,
                organizationId: rawMedia.organizationId,
                actorId: rawMedia.actorId,
                state: rawMedia.state,
                quotedCredits: rawMedia.quotedCredits,
                quotedCostUsd: rawMedia.quotedCostUsd,
                actualCostUsd: rawMedia.actualCostUsd,
                costStatus:
                  rawMedia.actualCostUsd === null ? "unknown" : "reported",
                attachedRevision: rawMedia.attachedRevision,
                hasError: Boolean(rawMedia.error),
                hasRetainedOutput: Boolean(rawMedia.outputKey),
                createdAt: rawMedia.createdAt.toISOString(),
                completedAt: rawMedia.completedAt
                  ? rawMedia.completedAt.toISOString()
                  : null,
              }
            : null;

      const reserveKey = `reserve:${row.id}`;
      const settleKey = `settle:${row.id}`;

      const [accountBalance, allOpEntries] = await Promise.all([
        this.db.creditAccount.findUnique({
          where: { organizationId: organization.id },
          select: {
            available: true,
            reserved: true,
            revision: true,
            updatedAt: true,
          },
        }),
        this.db.creditEntry.findMany({
          where: {
            organizationId: organization.id,
            operationKey: { in: [reserveKey, settleKey] },
          },
          orderBy: [{ sequence: "asc" }, { id: "asc" }],
          take: MAX_PLATFORM_SUPPORT_RELATED_ITEMS + 1,
          select: {
            ...CREDIT_ENTRY_SELECT,
            operationKey: true,
            reference: true,
          },
        }),
      ]);

      const validEntryRows: typeof allOpEntries = [];
      let mismatchedEntriesExcludedCount = 0;
      for (const entry of allOpEntries) {
        const expectedKindOk =
          entry.operationKey === reserveKey
            ? entry.kind === "RESERVE"
            : entry.operationKey === settleKey &&
              (entry.kind === "CONSUME" || entry.kind === "RELEASE");
        if (entry.reference === row.reference && expectedKindOk) {
          validEntryRows.push(entry);
        } else {
          mismatchedEntriesExcludedCount += 1;
        }
      }

      const entriesTotalCount = validEntryRows.length;
      const entriesTruncated =
        validEntryRows.length > MAX_PLATFORM_SUPPORT_RELATED_ITEMS;
      const boundedEntries = validEntryRows.slice(
        0,
        MAX_PLATFORM_SUPPORT_RELATED_ITEMS,
      );

      const reserveEntry = validEntryRows.find(
        (entry) => entry.operationKey === reserveKey,
      );
      const settleEntry = validEntryRows.find(
        (entry) => entry.operationKey === settleKey,
      );
      const hasReserveEntry = Boolean(reserveEntry);
      const hasSettlementEntry = Boolean(settleEntry);

      const resolutionBlocked =
        linkStatus === "ambiguous" ||
        linkStatus === "excluded_foreign_or_mismatched" ||
        linkStatus === "missing"
          ? row.state === "RESERVED"
            ? {
                resolvable: false,
                blockedReason: "RESERVED_STATE" as const,
              }
            : row.state === "SETTLED" || row.state === "RELEASED"
              ? {
                  resolvable: false,
                  blockedReason: "ALREADY_RESOLVED" as const,
                }
              : {
                  resolvable: false,
                  blockedReason: "LINKED_JOB_UNVERIFIED" as const,
                }
          : evaluateCreditReservationResolution({
              state: row.state,
              jobStatus: linkedJob?.kind === "ai" ? linkedJob.status : null,
              mediaState: linkedJob?.kind === "media" ? linkedJob.state : null,
            });

      const auditOr: Prisma.AuditLogWhereInput[] = [
        { entityId: row.id, action: "credits.review_resolved" },
      ];
      if (linkedJob?.kind === "ai") {
        auditOr.push({
          entityId: linkedJob.id,
          action: { startsWith: "ai." },
          NOT: { action: { startsWith: "ai.agent_run." } },
        });
      } else if (linkedJob?.kind === "media") {
        auditOr.push({
          entityId: linkedJob.id,
          action: { startsWith: "media_generation." },
        });
      }

      const { auditTrail } = await this.queryAuditTrail({
        kind: "reservations",
        organizationId: organization.id,
        jobId: row.id,
        where: {
          organizationId: organization.id,
          OR: auditOr,
        },
        terminalActions: [],
        creditReservationId: row.id,
        auditCursor: query.auditCursor,
        auditTake: query.auditTake,
      });

      if (ambiguousJobLinksExcluded) {
        addGap(gaps, seenGaps, {
          code: "ambiguous_credit_job_link",
          severity: "missing",
          target: "linkedJob",
          message:
            "Both a text AI job and a media generation referenced this reservation; ambiguous links and their IDs were excluded.",
        });
      } else if (foreignOrMismatchedJobExcludedCount > 0) {
        addGap(gaps, seenGaps, {
          code: "foreign_or_mismatched_credit_job",
          severity: "missing",
          target: "linkedJob",
          message:
            "The linked AI or media job failed workspace ownership or reservation reference verification and was excluded with its ID.",
        });
      } else if (!linkedJob) {
        addGap(gaps, seenGaps, {
          code: "missing_linked_job",
          severity: referenceSource === "other" ? "notice" : "missing",
          target: "linkedJob",
          message:
            referenceSource === "other"
              ? "Reservation source is neither text AI nor media generation; no linked job record exists."
              : "No matching text AI or media generation record was found for this job reservation.",
        });
      }

      if (linkedJob?.hasError) {
        addGap(gaps, seenGaps, {
          code: "error_payload_withheld",
          severity: "notice",
          target: "linkedJob",
          message:
            "The verified linked job recorded an error message in the database; raw error text is withheld.",
        });
      }

      if (row.state === "RESERVED" || row.state === "REVIEW") {
        addGap(gaps, seenGaps, {
          code: "credit_reservation_unresolved",
          severity: "partial",
          target: "creditReservation",
          message:
            row.state === "REVIEW"
              ? "Credits remain held in REVIEW awaiting manual operator settlement."
              : "Credits remain open in RESERVED state pending completion or review.",
        });
      }

      if (
        row.state === "RESERVED" &&
        linkedJob &&
        ((linkedJob.kind === "ai" &&
          (linkedJob.status === "SUCCEEDED" ||
            linkedJob.status === "FAILED" ||
            linkedJob.status === "CANCELED")) ||
          (linkedJob.kind === "media" &&
            (linkedJob.state === "SUCCEEDED" ||
              linkedJob.state === "FAILED" ||
              linkedJob.state === "CANCELED" ||
              linkedJob.state === "UNKNOWN")))
      ) {
        addGap(gaps, seenGaps, {
          code: "pending_reservation_terminal_job",
          severity: "partial",
          target: "creditReservation",
          message:
            "Reservation remains RESERVED even though the linked job reached a finished or uncertain state.",
        });
      }

      if (
        linkedJob?.kind === "ai" &&
        (linkedJob.hasUnknownProviderOutcome ||
          linkedJob.estimatedCostUsd === null)
      ) {
        addGap(gaps, seenGaps, {
          code: "provider_outcome_or_cost_incomplete",
          severity: "partial",
          target: "linkedJob",
          message:
            "Provider outcome or estimated AI cost for the linked job is unknown or incomplete.",
        });
      }

      if (linkedJob?.kind === "media" && linkedJob.actualCostUsd === null) {
        addGap(gaps, seenGaps, {
          code: "actual_cost_unknown",
          severity: "partial",
          target: "linkedJob",
          message:
            "Actual provider cost for the linked media generation is unknown and not reported.",
        });
      }

      if (!accountBalance) {
        addGap(gaps, seenGaps, {
          code: "credit_account_missing",
          severity: "partial",
          target: "accountBalance",
          message:
            "No current credit account record exists for this workspace.",
        });
      }

      const ledgerInconsistent =
        mismatchedEntriesExcludedCount > 0 ||
        (reserveEntry &&
          (reserveEntry.reservedDelta !== row.credits ||
            reserveEntry.availableDelta !== -row.credits)) ||
        ((row.state === "RESERVED" || row.state === "REVIEW") &&
          Boolean(settleEntry)) ||
        (row.state === "SETTLED" &&
          (!row.resolvedAt ||
            (settleEntry &&
              (settleEntry.kind !== "CONSUME" ||
                row.consumed <= 0 ||
                settleEntry.reservedDelta !== -row.credits ||
                settleEntry.availableDelta !== row.credits - row.consumed)))) ||
        (row.state === "RELEASED" &&
          (!row.resolvedAt ||
            (settleEntry &&
              (settleEntry.kind !== "RELEASE" ||
                row.consumed !== 0 ||
                settleEntry.reservedDelta !== -row.credits ||
                settleEntry.availableDelta !== row.credits))));

      if (!hasReserveEntry) {
        addGap(gaps, seenGaps, {
          code: "missing_credit_ledger_entries",
          severity: "missing",
          target: "creditEntries",
          message:
            "The initial reserve ledger entry for this credit reservation is missing.",
        });
      } else if (
        (row.state === "SETTLED" || row.state === "RELEASED") &&
        !hasSettlementEntry
      ) {
        addGap(gaps, seenGaps, {
          code: "missing_credit_ledger_entries",
          severity: "missing",
          target: "creditEntries",
          message:
            "Reservation is resolved, but its settlement ledger entry is missing.",
        });
      }

      if (ledgerInconsistent) {
        addGap(gaps, seenGaps, {
          code: "credit_ledger_inconsistent",
          severity: "missing",
          target: "creditEntries",
          message:
            "One or more credit ledger entries failed reference, kind, or delta consistency checks.",
        });
      }

      if (entriesTruncated) {
        addGap(gaps, seenGaps, {
          code: "related_records_truncated",
          severity: "partial",
          target: "creditEntries",
          message:
            "Matched credit ledger entries exceeded the bounded per-trace limit.",
        });
      }

      if (auditTrail.totalCount === 0) {
        addGap(gaps, seenGaps, {
          code: "missing_audit_history",
          severity: "missing",
          target: "auditTrail",
          message:
            "No explicit credit review resolution or verified linked job audit log entries were found.",
        });
      }

      if (auditTrail.cursorInvalidOrOutOfScope) {
        addGap(gaps, seenGaps, {
          code: "cursor_invalid_or_out_of_scope",
          severity: "notice",
          target: "auditTrail",
          message:
            "The requested audit cursor did not match an entry in this reservation trace.",
        });
      }

      const partialHistory = gaps.some(
        (gap) => gap.severity === "missing" || gap.severity === "partial",
      );
      const evidenceStatus = gaps.some((gap) => gap.severity === "missing")
        ? "missing"
        : partialHistory
          ? "partial"
          : "complete";

      return {
        readOnly: true,
        liveProvidersVerified: false,
        generatedAt: now.toISOString(),
        staleJobCutoffSeconds: Math.round(STALE_JOB_HEARTBEAT_MS / 1000),
        target: {
          kind: "reservations",
          organizationId: organization.id,
          organizationName: organization.name,
          jobId: row.id,
        },
        correlation: {
          mode: "explicit_id_and_tenant_only",
          liveProbesPerformed: false,
          inferredLinksUsed: false,
          partialHistory,
          evidenceStatus,
          withheldFields: [...SUPPORT_TRACE_WITHHELD_FIELDS],
          gaps,
        },
        job: {
          kind: "reservations",
          id: row.id,
          organizationId: row.organizationId,
          state: row.state as PlatformCreditReservationState,
          credits: row.credits,
          consumed: row.consumed,
          remainingHeldCredits:
            row.state === "RESERVED" || row.state === "REVIEW"
              ? row.credits
              : 0,
          referenceSource,
          resolvable: resolutionBlocked.resolvable,
          resolveBlockedReason: resolutionBlocked.blockedReason,
          createdAt: row.createdAt.toISOString(),
          resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
        },
        related: {
          kind: "reservations",
          linkStatus,
          linkedJob,
          foreignOrMismatchedJobExcludedCount,
          ambiguousJobLinksExcluded,
          currentAccountBalance: accountBalance
            ? {
                ownershipVerified: true,
                available: accountBalance.available,
                reserved: accountBalance.reserved,
                revision: accountBalance.revision,
                updatedAt: accountBalance.updatedAt.toISOString(),
              }
            : null,
          entriesTotalCount,
          entriesTruncated,
          mismatchedEntriesExcludedCount,
          hasReserveEntry,
          hasSettlementEntry,
          ledgerEntries: boundedEntries.map((entry) => ({
            id: entry.id,
            kind: entry.kind as PlatformCreditEntryKind,
            sequence: entry.sequence,
            availableDelta: entry.availableDelta,
            reservedDelta: entry.reservedDelta,
            availableAfter: entry.availableAfter,
            reservedAfter: entry.reservedAfter,
            actorId: entry.actorId ?? null,
            createdAt: entry.createdAt.toISOString(),
          })),
        },
        auditTrail,
      };
    }

    const row = await this.db.mediaGeneration.findFirst({
      where: { id: query.jobId, organizationId: organization.id },
      select: {
        id: true,
        organizationId: true,
        actorId: true,
        state: true,
        outputKey: true,
        assetId: true,
        creditReservationId: true,
        quotedCostUsd: true,
        quotedCredits: true,
        actualCostUsd: true,
        heartbeatAt: true,
        nextAttemptAt: true,
        cancellationRequestedAt: true,
        attachedRevision: true,
        error: true,
        startedAt: true,
        completedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!row) {
      throw new NotFoundException("Job not found in this organization.");
    }

    const [asset, creditEvidence] = await Promise.all([
      row.assetId
        ? this.db.asset.findFirst({
            where: { id: row.assetId, organizationId: organization.id },
            select: ASSET_SUMMARY_SELECT,
          })
        : Promise.resolve(null),
      this.loadOwnedCreditEvidence(
        "media",
        organization.id,
        row.creditReservationId,
      ),
    ]);
    const assetMissingOrForeign = Boolean(row.assetId && !asset);

    const auditOr: Prisma.AuditLogWhereInput[] = [
      {
        entityId: row.id,
        action: { startsWith: "media_generation." },
      },
    ];
    if (creditEvidence.reservation) {
      auditOr.push({
        entityId: creditEvidence.reservation.id,
        action: "credits.review_resolved",
      });
    }

    const { auditTrail, hasTerminalAudit } = await this.queryAuditTrail({
      kind: "media",
      organizationId: organization.id,
      jobId: row.id,
      where: {
        organizationId: organization.id,
        OR: auditOr,
      },
      terminalActions: [
        "media_generation.failed",
        "media_generation.canceled",
        "media_generation.unknown",
        "media_generation.interrupted",
      ],
      creditReservationId: creditEvidence.reservation?.id,
      auditCursor: query.auditCursor,
      auditTake: query.auditTake,
    });

    if (row.error) {
      addGap(gaps, seenGaps, {
        code: "error_payload_withheld",
        severity: "notice",
        target: "job",
        message:
          "A job error message is recorded in the database and withheld from this trace.",
      });
    }
    if (assetMissingOrForeign) {
      addGap(gaps, seenGaps, {
        code: "missing_or_foreign_asset",
        severity: "missing",
        target: "asset",
        message:
          "The linked output asset could not be verified inside this organization.",
      });
    } else if (
      (row.state === "SUCCEEDED" || row.state === "UNKNOWN") &&
      !row.assetId
    ) {
      addGap(gaps, seenGaps, {
        code: "missing_linked_asset",
        severity: row.state === "SUCCEEDED" ? "missing" : "partial",
        target: "asset",
        message:
          "No ingested output asset is linked to this media generation record.",
      });
    }
    if (row.outputKey && !row.assetId) {
      addGap(gaps, seenGaps, {
        code: "retained_private_output_unattached",
        severity: "partial",
        target: "output",
        message:
          "A private intermediate output is retained without an attached asset; object key details are withheld.",
      });
    }
    if (row.actualCostUsd === null) {
      addGap(gaps, seenGaps, {
        code: "actual_cost_unknown",
        severity: "partial",
        target: "cost",
        message:
          "Actual provider cost is unknown and not reported for this media generation.",
      });
    }
    if (creditEvidence.missingOrForeign) {
      addGap(gaps, seenGaps, {
        code: "missing_or_foreign_credit_reservation",
        severity: "missing",
        target: "creditReservation",
        message:
          "The referenced credit reservation could not be verified inside this organization and job kind.",
      });
    } else if (creditEvidence.reservation) {
      if (
        creditEvidence.reservation.state === "RESERVED" ||
        creditEvidence.reservation.state === "REVIEW"
      ) {
        addGap(gaps, seenGaps, {
          code: "credit_reservation_unresolved",
          severity: "partial",
          target: "creditReservation",
          message: "The linked credit reservation remains open or in review.",
        });
      }
      if (creditEvidence.entriesTotalCount === 0) {
        addGap(gaps, seenGaps, {
          code: "missing_credit_ledger_entries",
          severity: "missing",
          target: "creditEntries",
          message:
            "No credit ledger entries matched the linked credit reservation.",
        });
      }
    }
    if (creditEvidence.entriesTruncated) {
      addGap(gaps, seenGaps, {
        code: "related_records_truncated",
        severity: "partial",
        target: "related",
        message:
          "Linked credit ledger entries exceeded the bounded per-trace limit.",
      });
    }
    if (auditTrail.totalCount === 0) {
      addGap(gaps, seenGaps, {
        code: "missing_audit_history",
        severity: "missing",
        target: "auditTrail",
        message:
          "No explicit media generation audit log entries exist for this job; history may have been pruned or unrecorded.",
      });
    } else if (
      (row.state === "FAILED" ||
        row.state === "CANCELED" ||
        row.state === "UNKNOWN") &&
      !hasTerminalAudit
    ) {
      addGap(gaps, seenGaps, {
        code: "missing_terminal_audit",
        severity: "partial",
        target: "auditTrail",
        message:
          "No terminal failure, cancellation, or interruption audit event was found for this media generation.",
      });
    }
    if (auditTrail.cursorInvalidOrOutOfScope) {
      addGap(gaps, seenGaps, {
        code: "cursor_invalid_or_out_of_scope",
        severity: "notice",
        target: "auditTrail",
        message:
          "The requested audit cursor did not match an entry in this job trace.",
      });
    }

    const partialHistory = gaps.some(
      (gap) => gap.severity === "missing" || gap.severity === "partial",
    );
    const evidenceStatus = gaps.some((gap) => gap.severity === "missing")
      ? "missing"
      : partialHistory
        ? "partial"
        : "complete";

    return {
      readOnly: true,
      liveProvidersVerified: false,
      generatedAt: now.toISOString(),
      staleJobCutoffSeconds: Math.round(STALE_JOB_HEARTBEAT_MS / 1000),
      target: {
        kind: "media",
        organizationId: organization.id,
        organizationName: organization.name,
        jobId: row.id,
      },
      correlation: {
        mode: "explicit_id_and_tenant_only",
        liveProbesPerformed: false,
        inferredLinksUsed: false,
        partialHistory,
        evidenceStatus,
        withheldFields: [...SUPPORT_TRACE_WITHHELD_FIELDS],
        gaps,
      },
      job: {
        kind: "media",
        id: row.id,
        organizationId: row.organizationId,
        actorId: row.actorId,
        state: row.state,
        quotedCredits: row.quotedCredits,
        quotedCostUsd: row.quotedCostUsd,
        actualCostUsd: row.actualCostUsd,
        costStatus: row.actualCostUsd === null ? "unknown" : "reported",
        assetId: asset?.id ?? null,
        creditReservationId: creditEvidence.reservation?.id ?? null,
        attachedRevision: row.attachedRevision,
        cancellationRequestedAt: row.cancellationRequestedAt
          ? row.cancellationRequestedAt.toISOString()
          : null,
        hasError: Boolean(row.error),
        hasRetainedOutput: Boolean(row.outputKey),
        stuck: isJobHeartbeatStale(
          {
            domain: "media",
            status: row.state,
            heartbeatAt: row.heartbeatAt,
            startedAt: row.startedAt,
          },
          cutoff,
        ),
        startedAt: row.startedAt ? row.startedAt.toISOString() : null,
        heartbeatAt: row.heartbeatAt ? row.heartbeatAt.toISOString() : null,
        nextAttemptAt: row.nextAttemptAt.toISOString(),
        completedAt: row.completedAt ? row.completedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      },
      related: {
        kind: "media",
        asset: asset
          ? {
              id: asset.id,
              kind: asset.kind,
              mimeType: asset.mimeType,
              bytes: asset.bytes,
              width: asset.width,
              height: asset.height,
              durationSeconds: asset.duration,
              archivedAt: asset.archivedAt
                ? asset.archivedAt.toISOString()
                : null,
              createdBy: asset.createdBy,
              createdAt: asset.createdAt.toISOString(),
            }
          : null,
        assetMissingOrForeign,
        creditReservation: creditEvidence.reservation,
        creditReservationMissingOrForeign: creditEvidence.missingOrForeign,
        creditEntriesTotalCount: creditEvidence.entriesTotalCount,
        creditEntriesTruncated: creditEvidence.entriesTruncated,
        creditEntries: creditEvidence.entries,
      },
      auditTrail,
    };
  }
}

@Controller("platform/operations/trace")
@UseGuards(PlatformGuard)
export class PlatformSupportController {
  constructor(private service: PlatformSupportService) {}

  @Get()
  trace(@Query() query: Record<string, unknown>) {
    return this.service.getJobTrace(query);
  }
}
