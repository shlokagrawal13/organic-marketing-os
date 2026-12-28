import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  GrowthExperimentStatus,
  GrowthExperimentType,
  GrowthObservationProvenance,
  GrowthRecommendationStatus,
  GrowthRecommendationTarget,
  Prisma,
  Role,
} from "@prisma/client";
import {
  AuthedRequest,
  Db,
  Roles,
  TenantGuard,
  idSchema,
  parse,
} from "./common";
import {
  EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
  GROWTH_APPROVER_ROLES,
  GROWTH_AUDIT_ACTIONS,
  GROWTH_EXPERIMENT_TYPE_METADATA,
  GROWTH_OBSERVATION_ROLES,
  GROWTH_READ_ROLES,
  GROWTH_RECOMMENDATION_SEPARATION_NOTICE,
  GROWTH_RECOMMENDATION_SNAPSHOT_NOTICE,
  GROWTH_WRITER_ROLES,
  buildInsufficientDataExplanation,
  canTransitionExperimentStatus,
  computeGrowthComparison,
  escapeSqlLikePattern,
  evaluateObservationDataQuality,
  findForbiddenGrowthFields,
  growthComparisonQuerySchema,
  growthInternalSourceSearchQuerySchema,
  growthListQuerySchema,
  growthObservationsListQuerySchema,
  growthRecommendationReviewSchema,
  growthRecommendationsListQuerySchema,
  parseGrowthExperimentInput,
  parseGrowthExperimentUpdate,
  parseGrowthHistoryQuery,
  parseGrowthLifecycleTransition,
  parseGrowthObservationInput,
  parseGrowthRecommendationInput,
  parseGrowthRecommendationReview,
  sanitizeGrowthAuditEntry,
  type InternalSourceKind,
  type ParsedInternalSourceRef,
} from "../../../packages/core/growth";
import { z } from "zod";

const growthHistoryCursorPayloadSchema = z
  .object({
    exp: z.string().uuid(),
    t: z.string().datetime({ offset: true }),
    id: z.string().uuid(),
    a: z.string().max(120).nullable(),
    f: z.string().datetime({ offset: true }).nullable(),
    to: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();

function encodeGrowthHistoryCursor(payload: {
  experimentId: string;
  createdAt: string;
  id: string;
  action: string | null;
  from: string | null;
  to: string | null;
}): string {
  return Buffer.from(
    JSON.stringify({
      exp: payload.experimentId,
      t: payload.createdAt,
      id: payload.id,
      a: payload.action,
      f: payload.from,
      to: payload.to,
    }),
    "utf8",
  ).toString("base64url");
}

function decodeGrowthHistoryCursor(
  raw: string,
  expected: {
    experimentId: string;
    action: string | null;
    from: string | null;
    to: string | null;
  },
): { createdAt: Date; id: string } | null {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = growthHistoryCursorPayloadSchema.safeParse(JSON.parse(json));
    if (!parsed.success) return null;
    if (
      parsed.data.exp !== expected.experimentId ||
      parsed.data.a !== expected.action ||
      parsed.data.f !== expected.from ||
      parsed.data.to !== expected.to
    ) {
      return null;
    }
    const ms = Date.parse(parsed.data.t);
    if (!Number.isFinite(ms)) return null;
    return { createdAt: new Date(ms), id: parsed.data.id };
  } catch {
    return null;
  }
}

const internalSourceCursorPayloadSchema = z
  .object({
    k: z.enum(["publication_attempt", "render_job", "content"]),
    t: z.string().datetime({ offset: true }),
    id: z.string().uuid(),
    q: z.string().max(120),
  })
  .strict();

function encodeInternalSourceCursor(payload: {
  kind: InternalSourceKind;
  timestamp: string;
  id: string;
  q: string;
}): string {
  return Buffer.from(
    JSON.stringify({
      k: payload.kind,
      t: payload.timestamp,
      id: payload.id,
      q: payload.q,
    }),
    "utf8",
  ).toString("base64url");
}

function decodeInternalSourceCursor(
  raw: string,
  expectedKind: InternalSourceKind,
  expectedQ: string,
): { timestamp: Date; id: string } | null {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = internalSourceCursorPayloadSchema.safeParse(
      JSON.parse(json),
    );
    if (!parsed.success) return null;
    if (parsed.data.k !== expectedKind || parsed.data.q !== expectedQ) {
      return null;
    }
    const ms = Date.parse(parsed.data.t);
    if (!Number.isFinite(ms)) return null;
    return { timestamp: new Date(ms), id: parsed.data.id };
  } catch {
    return null;
  }
}

const experimentInclude = {
  variants: {
    orderBy: [{ sortOrder: "asc" as const }, { id: "asc" as const }],
  },
  _count: {
    select: {
      observations: true,
      recommendations: true,
    },
  },
} satisfies Prisma.GrowthExperimentInclude;

type ExperimentWithVariants = Prisma.GrowthExperimentGetPayload<{
  include: typeof experimentInclude;
}>;

@Injectable()
export class GrowthService {
  constructor(private db: Db) {}

  private withReadSnapshot<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.db.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: 5000,
      timeout: 30000,
    });
  }

  private assertSafeOutput<T>(payload: T, label: string): T {
    const hits = findForbiddenGrowthFields(payload);
    if (hits.length > 0) {
      throw new Error(
        `Growth ${label} response unexpectedly contained restricted fields: ${hits[0]}`,
      );
    }
    return payload;
  }

  private async lockMember(
    tx: Prisma.TransactionClient,
    req: AuthedRequest,
    allowedRoles: readonly Role[],
  ) {
    // Follow the repository lock ordering: Organization, then Membership, then entity.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${req.organizationId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "userId" FROM "Membership" WHERE "userId"=${req.userId} AND "organizationId"=${req.organizationId} FOR UPDATE`;
    const member = await tx.membership.findUnique({
      where: {
        userId_organizationId: {
          userId: req.userId,
          organizationId: req.organizationId,
        },
      },
    });
    if (!member) throw new NotFoundException("Workspace not found.");
    if (!allowedRoles.includes(member.role)) {
      throw new ForbiddenException(
        "Your current role does not allow this growth action.",
      );
    }
  }

  private async lockExperiment(
    tx: Prisma.TransactionClient,
    organizationId: string,
    id: string,
    expectedRevision: number,
  ): Promise<ExperimentWithVariants> {
    await tx.$queryRaw`SELECT id FROM "GrowthExperiment" WHERE id=${id} AND "organizationId"=${organizationId} FOR UPDATE`;
    const experiment = await tx.growthExperiment.findFirst({
      where: { id, organizationId },
      include: experimentInclude,
    });
    if (!experiment) {
      throw new NotFoundException("Growth experiment not found.");
    }
    if (experiment.revision !== expectedRevision) {
      throw new ConflictException(
        "Experiment changed. Reload its current revision before saving.",
      );
    }
    return experiment;
  }

  private async assertTenantReferences(
    tx: Prisma.TransactionClient,
    organizationId: string,
    campaignId: string | null,
    variants: Array<{ contentId: string | null }>,
  ) {
    if (campaignId) {
      const campaign = await tx.campaign.findFirst({
        where: { id: campaignId, organizationId },
        select: { id: true },
      });
      if (!campaign) {
        throw new NotFoundException("Referenced campaign was not found.");
      }
    }
    const contentIds = Array.from(
      new Set(
        variants
          .map((v) => v.contentId)
          .filter((id): id is string => typeof id === "string"),
      ),
    );
    if (contentIds.length > 0) {
      const count = await tx.contentItem.count({
        where: { organizationId, id: { in: contentIds } },
      });
      if (count !== contentIds.length) {
        throw new NotFoundException(
          "One or more referenced content items were not found in this workspace.",
        );
      }
    }
  }

  private serializeExperiment(record: ExperimentWithVariants) {
    return {
      id: record.id,
      organizationId: record.organizationId,
      revision: record.revision,
      title: record.title,
      type: record.type,
      status: record.status,
      hypothesis: record.hypothesis,
      objective: record.objective,
      primaryMetric: record.primaryMetric,
      metricKind: record.metricKind,
      secondaryMetrics: Array.isArray(record.secondaryMetrics)
        ? record.secondaryMetrics
        : [],
      platform: record.platform,
      campaignId: record.campaignId,
      windowStart: record.windowStart.toISOString(),
      windowEnd: record.windowEnd.toISOString(),
      minimumSamplePerVariant: record.minimumSamplePerVariant,
      confidenceLevel: record.confidenceLevel,
      minimumLiftAbsolute: record.minimumLiftAbsolute,
      notes: record.notes,
      createdBy: record.createdBy,
      activatedAt: record.activatedAt?.toISOString() ?? null,
      pausedAt: record.pausedAt?.toISOString() ?? null,
      completedAt: record.completedAt?.toISOString() ?? null,
      archivedAt: record.archivedAt?.toISOString() ?? null,
      canceledAt: record.canceledAt?.toISOString() ?? null,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      observationCount: record._count.observations,
      recommendationCount: record._count.recommendations,
      variants: record.variants.map((variant) => ({
        id: variant.id,
        experimentId: variant.experimentId,
        key: variant.key,
        label: variant.label,
        isControl: variant.isControl,
        summary: variant.summary,
        configuration:
          variant.configuration && typeof variant.configuration === "object"
            ? variant.configuration
            : {},
        contentId: variant.contentId,
        sortOrder: variant.sortOrder,
        createdAt: variant.createdAt.toISOString(),
        updatedAt: variant.updatedAt.toISOString(),
      })),
    };
  }

  async listExperiments(organizationId: string, rawQuery: unknown) {
    const query = parse(growthListQuerySchema, rawQuery ?? {});
    const pageRows = await this.withReadSnapshot(async (tx) => {
      if (query.cursor) {
        const owned = await tx.growthExperiment.findFirst({
          where: { id: query.cursor, organizationId },
          select: { id: true },
        });
        if (!owned) {
          throw new NotFoundException(
            "Growth pagination cursor was not found.",
          );
        }
      }
      const where: Prisma.GrowthExperimentWhereInput = {
        organizationId,
        ...(query.status
          ? { status: query.status as GrowthExperimentStatus }
          : {}),
        ...(query.type ? { type: query.type as GrowthExperimentType } : {}),
        ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      };
      return tx.growthExperiment.findMany({
        where,
        include: experimentInclude,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: query.take + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      });
    });
    const hasMore = pageRows.length > query.take;
    const rows = hasMore ? pageRows.slice(0, query.take) : pageRows;
    const nextCursor = hasMore ? (rows[rows.length - 1]?.id ?? null) : null;

    return this.assertSafeOutput(
      {
        items: rows.map((row) => this.serializeExperiment(row)),
        hasMore,
        nextCursor,
        templates: GROWTH_EXPERIMENT_TYPE_METADATA,
        externalAnalyticsNotice: EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
      },
      "list",
    );
  }

  async getExperiment(organizationId: string, rawId: string) {
    const id = parse(idSchema, rawId);
    const { experiment, history } = await this.withReadSnapshot(async (tx) => {
      const exp = await tx.growthExperiment.findFirst({
        where: { id, organizationId },
        include: experimentInclude,
      });
      if (!exp) {
        throw new NotFoundException("Growth experiment not found.");
      }
      const entries = await tx.auditLog.findMany({
        where: {
          organizationId,
          entityId: id,
          action: { startsWith: "growth." },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 30,
        select: {
          id: true,
          actorId: true,
          action: true,
          detail: true,
          createdAt: true,
        },
      });
      return { experiment: exp, history: entries };
    });
    return this.assertSafeOutput(
      {
        experiment: this.serializeExperiment(experiment),
        history: history.map((entry) => ({
          id: entry.id,
          actorId: entry.actorId,
          action: entry.action,
          detail: entry.detail,
          createdAt: entry.createdAt.toISOString(),
        })),
        externalAnalyticsNotice: EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
      },
      "detail",
    );
  }

  async listExperimentHistory(
    organizationId: string,
    rawExperimentId: string,
    rawQuery: unknown,
  ) {
    const experimentId = parse(idSchema, rawExperimentId);
    let query;
    try {
      query = parseGrowthHistoryQuery(rawQuery);
    } catch (error) {
      if ((error as any)?.name === "ZodError") throw error;
      throw new BadRequestException((error as Error).message);
    }

    const rows = await this.withReadSnapshot(async (tx) => {
      const experiment = await tx.growthExperiment.findFirst({
        where: { id: experimentId, organizationId },
        select: { id: true },
      });
      if (!experiment) {
        throw new NotFoundException("Growth experiment not found.");
      }

      let cursor: { createdAt: Date; id: string } | null = null;
      if (query.cursor) {
        cursor = decodeGrowthHistoryCursor(query.cursor, {
          experimentId,
          action: query.action,
          from: query.from,
          to: query.to,
        });
        if (!cursor) {
          throw new BadRequestException(
            "Audit history pagination cursor is invalid or expired. Reload from the first page.",
          );
        }
        const owned = await tx.auditLog.findFirst({
          where: {
            id: cursor.id,
            organizationId,
            entityId: experimentId,
            createdAt: cursor.createdAt,
            action: query.action ?? { startsWith: "growth." },
          },
          select: { id: true },
        });
        if (!owned) {
          throw new BadRequestException(
            "Audit history pagination cursor is invalid or expired. Reload from the first page.",
          );
        }
      }

      // Use explicit UTC timestamp casting so cursor and range boundaries remain
      // identical regardless of PostgreSQL session timezone.
      const actionClause = query.action
        ? Prisma.sql`AND a.action = ${query.action}`
        : Prisma.sql`AND a.action LIKE 'growth.%'`;
      const fromClause = query.from
        ? Prisma.sql`AND a."createdAt" >= (${query.from}::timestamptz AT TIME ZONE 'UTC')`
        : Prisma.empty;
      const toClause = query.to
        ? Prisma.sql`AND a."createdAt" <= (${query.to}::timestamptz AT TIME ZONE 'UTC')`
        : Prisma.empty;
      const cursorIso = cursor ? cursor.createdAt.toISOString() : null;
      const cursorClause =
        cursor && cursorIso
          ? Prisma.sql`AND (a."createdAt" < (${cursorIso}::timestamptz AT TIME ZONE 'UTC') OR (a."createdAt" = (${cursorIso}::timestamptz AT TIME ZONE 'UTC') AND a.id < ${cursor.id}))`
          : Prisma.empty;

      return tx.$queryRaw<
        Array<{
          id: string;
          action: string;
          detail: Prisma.JsonValue;
          ts: Date;
        }>
      >`
        SELECT a.id, a.action, a.detail, (a."createdAt" AT TIME ZONE 'UTC') AS ts
        FROM "AuditLog" a
        WHERE a."organizationId" = ${organizationId}
          AND a."entityId" = ${experimentId}
          ${actionClause}
          ${fromClause}
          ${toClause}
          ${cursorClause}
        ORDER BY a."createdAt" DESC, a.id DESC
        LIMIT ${query.take + 1}
      `;
    });

    const hasMore = rows.length > query.take;
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    const items = pageRows.map((row) =>
      sanitizeGrowthAuditEntry({
        id: row.id,
        action: row.action,
        detail: row.detail,
        createdAt: row.ts,
      }),
    );
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeGrowthHistoryCursor({
            experimentId,
            createdAt: last.createdAt,
            id: last.id,
            action: query.action,
            from: query.from,
            to: query.to,
          })
        : null;

    return this.assertSafeOutput(
      {
        organizationId,
        experimentId,
        take: query.take,
        appliedFilters: {
          action: query.action,
          from: query.from,
          to: query.to,
        },
        availableActions: [...GROWTH_AUDIT_ACTIONS],
        items,
        hasMore,
        nextCursor,
      },
      "history",
    );
  }

  async createExperiment(req: AuthedRequest, rawBody: unknown) {
    let input;
    try {
      input = parseGrowthExperimentInput(rawBody);
    } catch (error) {
      if ((error as any)?.name === "ZodError") throw error;
      throw new BadRequestException((error as Error).message);
    }

    const created = await this.db.$transaction(async (tx) => {
      await this.lockMember(tx, req, GROWTH_WRITER_ROLES);
      await this.assertTenantReferences(
        tx,
        req.organizationId,
        input.campaignId,
        input.variants,
      );

      const experiment = await tx.growthExperiment.create({
        data: {
          organizationId: req.organizationId,
          revision: 1,
          title: input.title,
          type: input.type,
          status: "DRAFT",
          hypothesis: input.hypothesis,
          objective: input.objective,
          primaryMetric: input.primaryMetric,
          metricKind: input.metricKind,
          secondaryMetrics: input.secondaryMetrics,
          platform: input.platform,
          campaignId: input.campaignId,
          windowStart: new Date(input.windowStart),
          windowEnd: new Date(input.windowEnd),
          minimumSamplePerVariant: input.minimumSamplePerVariant,
          confidenceLevel: input.confidenceLevel,
          minimumLiftAbsolute: input.minimumLiftAbsolute,
          notes: input.notes,
          createdBy: req.userId,
          variants: {
            create: input.variants.map((variant, index) => ({
              organizationId: req.organizationId,
              key: variant.key,
              label: variant.label,
              isControl: variant.isControl,
              summary: variant.summary,
              configuration: variant.configuration,
              contentId: variant.contentId,
              sortOrder: index,
            })),
          },
        },
        include: experimentInclude,
      });

      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          entityId: experiment.id,
          action: "growth.experiment.created",
          detail: {
            revision: experiment.revision,
            type: experiment.type,
            status: experiment.status,
            primaryMetric: experiment.primaryMetric,
            variantKeys: experiment.variants.map((v) => v.key),
          },
        },
      });

      return experiment;
    });

    return this.assertSafeOutput(this.serializeExperiment(created), "create");
  }

  async updateExperiment(req: AuthedRequest, rawId: string, rawBody: unknown) {
    const id = parse(idSchema, rawId);
    let input;
    try {
      input = parseGrowthExperimentUpdate(rawBody);
    } catch (error) {
      if ((error as any)?.name === "ZodError") throw error;
      throw new BadRequestException((error as Error).message);
    }

    const updated = await this.db.$transaction(async (tx) => {
      await this.lockMember(tx, req, GROWTH_WRITER_ROLES);
      const current = await this.lockExperiment(
        tx,
        req.organizationId,
        id,
        input.expectedRevision,
      );

      if (
        current.status === "COMPLETED" ||
        current.status === "ARCHIVED" ||
        current.status === "CANCELED"
      ) {
        throw new BadRequestException(
          "Completed, archived, or canceled experiments cannot be modified.",
        );
      }

      await this.assertTenantReferences(
        tx,
        req.organizationId,
        input.campaignId,
        input.variants,
      );

      if (current.status === "ACTIVE" || current.status === "PAUSED") {
        // Lock primary test design invariants once the experiment is running or paused
        // so recorded observations remain comparable and immune to post-hoc metric shifting.
        if (
          input.type !== current.type ||
          input.primaryMetric !== current.primaryMetric ||
          input.metricKind !== current.metricKind ||
          input.minimumSamplePerVariant !== current.minimumSamplePerVariant ||
          input.confidenceLevel !== current.confidenceLevel ||
          Math.abs(input.minimumLiftAbsolute - current.minimumLiftAbsolute) >
            1e-9 ||
          new Date(input.windowStart).getTime() !==
            current.windowStart.getTime()
        ) {
          throw new BadRequestException(
            "Active or paused experiments cannot change experiment type, primary metric, metric kind, statistical thresholds, or window start.",
          );
        }
        const currentByKey = new Map(current.variants.map((v) => [v.key, v]));
        const incomingKeys = new Set(input.variants.map((v) => v.key));
        if (
          input.variants.length !== current.variants.length ||
          current.variants.some((v) => !incomingKeys.has(v.key))
        ) {
          throw new BadRequestException(
            "Active or paused experiments cannot add, remove, or rename variant keys.",
          );
        }
        for (const variant of input.variants) {
          const prev = currentByKey.get(variant.key);
          if (!prev || prev.isControl !== variant.isControl) {
            throw new BadRequestException(
              "Active or paused experiments cannot reassign the control variant.",
            );
          }
        }
        for (let i = 0; i < input.variants.length; i += 1) {
          const v = input.variants[i];
          await tx.growthVariant.update({
            where: {
              experimentId_key: {
                experimentId: id,
                key: v.key,
              },
            },
            data: {
              label: v.label,
              summary: v.summary,
              configuration: v.configuration,
              contentId: v.contentId,
              sortOrder: i,
            },
          });
        }
      } else {
        await tx.growthVariant.deleteMany({
          where: { experimentId: id, organizationId: req.organizationId },
        });
        await tx.growthVariant.createMany({
          data: input.variants.map((v, i) => ({
            organizationId: req.organizationId,
            experimentId: id,
            key: v.key,
            label: v.label,
            isControl: v.isControl,
            summary: v.summary,
            configuration: v.configuration,
            contentId: v.contentId,
            sortOrder: i,
          })),
        });
      }

      const next = await tx.growthExperiment.update({
        where: { id },
        data: {
          revision: { increment: 1 },
          title: input.title,
          type: input.type,
          hypothesis: input.hypothesis,
          objective: input.objective,
          primaryMetric: input.primaryMetric,
          metricKind: input.metricKind,
          secondaryMetrics: input.secondaryMetrics,
          platform: input.platform,
          campaignId: input.campaignId,
          windowStart: new Date(input.windowStart),
          windowEnd: new Date(input.windowEnd),
          minimumSamplePerVariant: input.minimumSamplePerVariant,
          confidenceLevel: input.confidenceLevel,
          minimumLiftAbsolute: input.minimumLiftAbsolute,
          notes: input.notes,
        },
        include: experimentInclude,
      });

      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          entityId: next.id,
          action: "growth.experiment.updated",
          detail: {
            revision: next.revision,
            status: next.status,
            type: next.type,
          },
        },
      });

      return next;
    });

    return this.assertSafeOutput(this.serializeExperiment(updated), "update");
  }

  async transitionStatus(req: AuthedRequest, rawId: string, rawBody: unknown) {
    const id = parse(idSchema, rawId);
    let input;
    try {
      input = parseGrowthLifecycleTransition(rawBody);
    } catch (error) {
      if ((error as any)?.name === "ZodError") throw error;
      throw new BadRequestException((error as Error).message);
    }

    const updated = await this.db.$transaction(async (tx) => {
      await this.lockMember(tx, req, GROWTH_APPROVER_ROLES);
      const current = await this.lockExperiment(
        tx,
        req.organizationId,
        id,
        input.expectedRevision,
      );

      if (!canTransitionExperimentStatus(current.status, input.nextStatus)) {
        throw new BadRequestException(
          `Cannot transition experiment from ${current.status} to ${input.nextStatus}.`,
        );
      }

      const now = new Date();
      const timestampData: Prisma.GrowthExperimentUpdateInput = {};
      if (input.nextStatus === "ACTIVE" && !current.activatedAt) {
        timestampData.activatedAt = now;
      } else if (input.nextStatus === "PAUSED") {
        timestampData.pausedAt = now;
      } else if (input.nextStatus === "COMPLETED") {
        timestampData.completedAt = now;
      } else if (input.nextStatus === "ARCHIVED") {
        timestampData.archivedAt = now;
      } else if (input.nextStatus === "CANCELED") {
        timestampData.canceledAt = now;
      }

      const next = await tx.growthExperiment.update({
        where: { id },
        data: {
          revision: { increment: 1 },
          status: input.nextStatus,
          ...timestampData,
        },
        include: experimentInclude,
      });

      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          entityId: next.id,
          action: "growth.experiment.status_changed",
          detail: {
            fromStatus: current.status,
            toStatus: next.status,
            revision: next.revision,
            note: input.note,
          },
        },
      });

      return next;
    });

    return this.assertSafeOutput(
      this.serializeExperiment(updated),
      "transition",
    );
  }

  private async assertVerifiedInternalSource(
    tx: Prisma.TransactionClient,
    organizationId: string,
    ref: ParsedInternalSourceRef,
  ) {
    if (ref.kind === "content") {
      const content = await tx.contentItem.findFirst({
        where: { id: ref.entityId, organizationId },
        select: { id: true },
      });
      if (!content) {
        throw new NotFoundException(
          "Referenced internal content item was not found in this workspace.",
        );
      }
      return;
    }
    if (ref.kind === "publication_attempt") {
      const attempt = await tx.publicationAttempt.findFirst({
        where: {
          id: ref.entityId,
          organizationId,
          intent: {
            organizationId,
            content: { organizationId },
          },
        },
        select: {
          id: true,
          contentId: true,
          status: true,
          completedAt: true,
          intent: { select: { contentId: true } },
        },
      });
      if (!attempt || attempt.contentId !== attempt.intent.contentId) {
        throw new NotFoundException(
          "Referenced internal publication attempt was not found in this workspace.",
        );
      }
      if (attempt.status !== "CONFIRMED" || !attempt.completedAt) {
        throw new BadRequestException(
          "Only confirmed completed publication attempts can back VERIFIED_INTERNAL observations.",
        );
      }
      return;
    }
    const render = await tx.renderJob.findFirst({
      where: {
        id: ref.entityId,
        organizationId,
        content: { organizationId },
      },
      select: { id: true, status: true, completedAt: true },
    });
    if (!render) {
      throw new NotFoundException(
        "Referenced internal render job was not found in this workspace.",
      );
    }
    if (render.status !== "SUCCEEDED" || !render.completedAt) {
      throw new BadRequestException(
        "Only succeeded render jobs can back VERIFIED_INTERNAL observations.",
      );
    }
  }

  async listInternalSources(organizationId: string) {
    const { confirmedPublications, succeededRenders, contentItems } =
      await this.withReadSnapshot(async (tx) => {
        // Apply the same intent/content checks before LIMIT as the paged picker in one snapshot.
        const pubs = await this.searchInternalSourcesWithClient(
          tx,
          organizationId,
          {
            kind: "publication_attempt",
            take: 25,
          },
        );
        const renders = await tx.renderJob.findMany({
          where: {
            organizationId,
            status: "SUCCEEDED",
            completedAt: { not: null },
            content: { organizationId },
          },
          orderBy: [{ completedAt: "desc" }, { id: "desc" }],
          take: 25,
          select: {
            id: true,
            completedAt: true,
            content: { select: { organizationId: true, title: true } },
          },
        });
        const items = await tx.contentItem.findMany({
          where: { organizationId },
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: 25,
          select: { id: true, title: true, platform: true, status: true },
        });
        return {
          confirmedPublications: pubs,
          succeededRenders: renders,
          contentItems: items,
        };
      });

    return this.assertSafeOutput(
      {
        confirmedPublications: confirmedPublications.items.map(
          ({ ref, label, completedAt }) => ({ ref, label, completedAt }),
        ),
        succeededRenders: succeededRenders.map((r) => ({
          ref: `render_job:${r.id}`,
          label: `Render: ${r.content.title}`,
          completedAt: r.completedAt?.toISOString() ?? null,
        })),
        contentItems: contentItems.map((c) => ({
          ref: `content:${c.id}`,
          label: `${c.title} (${c.platform}, ${c.status})`,
        })),
      },
      "internal-sources",
    );
  }

  async searchInternalSources(organizationId: string, rawQuery: unknown) {
    return this.withReadSnapshot((tx) =>
      this.searchInternalSourcesWithClient(tx, organizationId, rawQuery),
    );
  }

  private async searchInternalSourcesWithClient(
    tx: Prisma.TransactionClient,
    organizationId: string,
    rawQuery: unknown,
  ) {
    const query = parse(growthInternalSourceSearchQuerySchema, rawQuery ?? {});
    const normalizedQ = query.q.trim();
    const likePattern = normalizedQ
      ? `%${escapeSqlLikePattern(normalizedQ)}%`
      : null;
    const limit = query.take + 1;

    let cursor: { timestamp: Date; id: string } | null = null;
    if (query.cursor) {
      cursor = decodeInternalSourceCursor(
        query.cursor,
        query.kind,
        normalizedQ,
      );
      if (!cursor) {
        throw new BadRequestException(
          "Internal source pagination cursor is invalid or expired. Reload from the first page.",
        );
      }
      if (query.kind === "publication_attempt") {
        const owned = await tx.publicationAttempt.findFirst({
          where: {
            id: cursor.id,
            organizationId,
            status: "CONFIRMED",
            completedAt: cursor.timestamp,
            intent: { organizationId, content: { organizationId } },
          },
          select: {
            id: true,
            contentId: true,
            intent: { select: { contentId: true } },
          },
        });
        if (!owned || owned.contentId !== owned.intent.contentId) {
          throw new BadRequestException(
            "Internal source pagination cursor is invalid or expired. Reload from the first page.",
          );
        }
      } else if (query.kind === "render_job") {
        const owned = await tx.renderJob.findFirst({
          where: {
            id: cursor.id,
            organizationId,
            status: "SUCCEEDED",
            completedAt: cursor.timestamp,
            content: { organizationId },
          },
          select: { id: true },
        });
        if (!owned) {
          throw new BadRequestException(
            "Internal source pagination cursor is invalid or expired. Reload from the first page.",
          );
        }
      } else {
        const owned = await tx.contentItem.findFirst({
          where: { id: cursor.id, organizationId, updatedAt: cursor.timestamp },
          select: { id: true },
        });
        if (!owned) {
          throw new BadRequestException(
            "Internal source pagination cursor is invalid or expired. Reload from the first page.",
          );
        }
      }
    }

    type SourceRow = {
      id: string;
      title: string;
      platform: string | null;
      status: string;
      ts: Date;
    };

    let rows: SourceRow[] = [];
    const cursorIso = cursor ? cursor.timestamp.toISOString() : null;
    if (query.kind === "publication_attempt") {
      const searchClause = likePattern
        ? Prisma.sql`AND (c.title ILIKE ${likePattern} ESCAPE '\\' OR i.platform ILIKE ${likePattern} ESCAPE '\\')`
        : Prisma.empty;
      const cursorClause =
        cursor && cursorIso
          ? Prisma.sql`AND (p."completedAt" < (${cursorIso}::timestamptz AT TIME ZONE 'UTC') OR (p."completedAt" = (${cursorIso}::timestamptz AT TIME ZONE 'UTC') AND p.id < ${cursor.id}))`
          : Prisma.empty;
      rows = await tx.$queryRaw<SourceRow[]>`
        SELECT p.id, c.title, i.platform, p.status::text AS status, (p."completedAt" AT TIME ZONE 'UTC') AS ts
        FROM "PublicationAttempt" p
        INNER JOIN "PublicationIntent" i ON i.id = p."intentId"
        INNER JOIN "ContentItem" c ON c.id = i."contentId"
        WHERE p."organizationId" = ${organizationId}
          AND i."organizationId" = ${organizationId}
          AND c."organizationId" = ${organizationId}
          AND p."contentId" = i."contentId"
          AND p.status = 'CONFIRMED'
          AND p."completedAt" IS NOT NULL
          ${searchClause}
          ${cursorClause}
        ORDER BY p."completedAt" DESC, p.id DESC
        LIMIT ${limit}
      `;
    } else if (query.kind === "render_job") {
      const searchClause = likePattern
        ? Prisma.sql`AND c.title ILIKE ${likePattern} ESCAPE '\\'`
        : Prisma.empty;
      const cursorClause =
        cursor && cursorIso
          ? Prisma.sql`AND (r."completedAt" < (${cursorIso}::timestamptz AT TIME ZONE 'UTC') OR (r."completedAt" = (${cursorIso}::timestamptz AT TIME ZONE 'UTC') AND r.id < ${cursor.id}))`
          : Prisma.empty;
      rows = await tx.$queryRaw<SourceRow[]>`
        SELECT r.id, c.title, c.platform, r.status::text AS status, (r."completedAt" AT TIME ZONE 'UTC') AS ts
        FROM "RenderJob" r
        INNER JOIN "ContentItem" c ON c.id = r."contentId"
        WHERE r."organizationId" = ${organizationId}
          AND c."organizationId" = ${organizationId}
          AND r.status = 'SUCCEEDED'
          AND r."completedAt" IS NOT NULL
          ${searchClause}
          ${cursorClause}
        ORDER BY r."completedAt" DESC, r.id DESC
        LIMIT ${limit}
      `;
    } else {
      const searchClause = likePattern
        ? Prisma.sql`AND (c.title ILIKE ${likePattern} ESCAPE '\\' OR c.platform ILIKE ${likePattern} ESCAPE '\\' OR c.status::text ILIKE ${likePattern} ESCAPE '\\')`
        : Prisma.empty;
      const cursorClause =
        cursor && cursorIso
          ? Prisma.sql`AND (c."updatedAt" < (${cursorIso}::timestamptz AT TIME ZONE 'UTC') OR (c."updatedAt" = (${cursorIso}::timestamptz AT TIME ZONE 'UTC') AND c.id < ${cursor.id}))`
          : Prisma.empty;
      rows = await tx.$queryRaw<SourceRow[]>`
        SELECT c.id, c.title, c.platform, c.status::text AS status, (c."updatedAt" AT TIME ZONE 'UTC') AS ts
        FROM "ContentItem" c
        WHERE c."organizationId" = ${organizationId}
          ${searchClause}
          ${cursorClause}
        ORDER BY c."updatedAt" DESC, c.id DESC
        LIMIT ${limit}
      `;
    }

    const hasMore = rows.length > query.take;
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    const items = pageRows.map((row) => {
      const tsIso = new Date(row.ts).toISOString();
      const label =
        query.kind === "publication_attempt"
          ? `${row.title} (${row.platform ?? "Unknown platform"})`
          : query.kind === "render_job"
            ? `Render: ${row.title}`
            : `${row.title} (${row.platform ?? "Unknown platform"}, ${row.status})`;
      return {
        ref: `${query.kind}:${row.id}`,
        kind: query.kind,
        entityId: row.id,
        label,
        timestamp: tsIso,
        completedAt: query.kind === "content" ? null : tsIso,
        updatedAt: query.kind === "content" ? tsIso : null,
        platform: row.platform,
        status: row.status,
      };
    });
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeInternalSourceCursor({
            kind: query.kind,
            timestamp: last.timestamp,
            id: last.entityId,
            q: normalizedQ,
          })
        : null;

    return this.assertSafeOutput(
      {
        organizationId,
        kind: query.kind,
        q: normalizedQ,
        take: query.take,
        items,
        hasMore,
        nextCursor,
      },
      "internal-sources-search",
    );
  }

  async listObservations(
    organizationId: string,
    rawExperimentId: string,
    rawQuery: unknown,
  ) {
    const experimentId = parse(idSchema, rawExperimentId);
    const query = parse(growthObservationsListQuerySchema, rawQuery ?? {});

    const { experiment, rows, allSummaryRows } = await this.withReadSnapshot(
      async (tx) => {
        const exp = await tx.growthExperiment.findFirst({
          where: { id: experimentId, organizationId },
          include: {
            variants: {
              orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
              select: { id: true, key: true, label: true, isControl: true },
            },
          },
        });
        if (!exp) {
          throw new NotFoundException("Growth experiment not found.");
        }

        if (query.cursor) {
          const cursorRow = await tx.growthObservation.findFirst({
            where: { id: query.cursor, organizationId, experimentId },
            select: { id: true },
          });
          if (!cursorRow) {
            throw new NotFoundException("Observation cursor was not found.");
          }
        }

        const where: Prisma.GrowthObservationWhereInput = {
          organizationId,
          experimentId,
          ...(query.variantId ? { variantId: query.variantId } : {}),
          ...(query.metricKey ? { metricKey: query.metricKey } : {}),
          ...(query.provenance
            ? { provenance: query.provenance as GrowthObservationProvenance }
            : {}),
        };

        const pagedRows = await tx.growthObservation.findMany({
          where,
          include: {
            variant: {
              select: { id: true, key: true, label: true, isControl: true },
            },
          },
          orderBy: [
            { observedAt: "desc" },
            { createdAt: "desc" },
            { id: "desc" },
          ],
          take: query.take + 1,
          ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        });
        const summaryRows = await tx.growthObservation.findMany({
          where: { organizationId, experimentId },
          select: {
            variantId: true,
            metricKey: true,
            provenance: true,
            verified: true,
            sampleSize: true,
            isPartial: true,
            windowStart: true,
            windowEnd: true,
            observedAt: true,
            sourceRef: true,
          },
        });
        return {
          experiment: exp,
          rows: pagedRows,
          allSummaryRows: summaryRows,
        };
      },
    );

    const hasMore = rows.length > query.take;
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    const nextCursor = hasMore
      ? (pageRows[pageRows.length - 1]?.id ?? null)
      : null;

    const observedPrimaryVariants = new Set(
      allSummaryRows
        .filter((o) => o.metricKey === experiment.primaryMetric)
        .map((o) => o.variantId),
    );
    const missingVariants = experiment.variants
      .filter((v) => !observedPrimaryVariants.has(v.id))
      .map((v) => ({ id: v.id, key: v.key, label: v.label }));

    let manualCount = 0;
    let sourceLinkedUnverifiedCount = 0;
    const verifiedInternalCount = 0;
    let insufficientOrPartialCount = 0;
    for (const row of allSummaryRows) {
      // Persisted operator-entered counts stay measurement-unverified (including historical rows).
      const effectiveRow = { ...row, verified: false };
      if (row.provenance === "VERIFIED_INTERNAL" && Boolean(row.sourceRef)) {
        sourceLinkedUnverifiedCount += 1;
      } else {
        manualCount += 1;
      }
      const q = evaluateObservationDataQuality(effectiveRow, experiment);
      if (q.qualityStatus === "INSUFFICIENT_OR_PARTIAL") {
        insufficientOrPartialCount += 1;
      }
    }

    return this.assertSafeOutput(
      {
        items: pageRows.map((row) => {
          const sourceIdentityVerified =
            row.provenance === "VERIFIED_INTERNAL" && Boolean(row.sourceRef);
          const effectiveRow = { ...row, verified: false };
          return {
            id: row.id,
            organizationId: row.organizationId,
            experimentId: row.experimentId,
            variantId: row.variantId,
            variantKey: row.variant.key,
            variantLabel: row.variant.label,
            variantIsControl: row.variant.isControl,
            metricKey: row.metricKey,
            provenance: row.provenance,
            verified: false,
            sourceIdentityVerified,
            numerator: row.numerator,
            denominator: row.denominator,
            value: row.value,
            sampleSize: row.sampleSize,
            windowStart: row.windowStart.toISOString(),
            windowEnd: row.windowEnd.toISOString(),
            observedAt: row.observedAt.toISOString(),
            sourceLabel: row.sourceLabel,
            sourceRef: row.sourceRef,
            idempotencyKey: row.idempotencyKey,
            isPartial: row.isPartial,
            notes: row.notes,
            recordedBy: row.recordedBy,
            createdAt: row.createdAt.toISOString(),
            quality: evaluateObservationDataQuality(effectiveRow, experiment),
          };
        }),
        hasMore,
        nextCursor,
        summary: {
          totalCount: allSummaryRows.length,
          manualCount,
          sourceLinkedUnverifiedCount,
          verifiedInternalCount,
          insufficientOrPartialCount,
          missingPrimaryVariants: missingVariants,
        },
        externalAnalyticsNotice: EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
      },
      "observations-list",
    );
  }

  async recordObservation(
    req: AuthedRequest,
    rawExperimentId: string,
    rawBody: unknown,
  ) {
    const experimentId = parse(idSchema, rawExperimentId);

    const created = await this.db.$transaction(async (tx) => {
      await this.lockMember(tx, req, GROWTH_OBSERVATION_ROLES);
      await tx.$queryRaw`SELECT id FROM "GrowthExperiment" WHERE id=${experimentId} AND "organizationId"=${req.organizationId} FOR UPDATE`;

      const experiment = await tx.growthExperiment.findFirst({
        where: { id: experimentId, organizationId: req.organizationId },
        include: {
          variants: true,
        },
      });
      if (!experiment) {
        throw new NotFoundException("Growth experiment not found.");
      }

      if (
        experiment.status === "DRAFT" ||
        experiment.status === "ARCHIVED" ||
        experiment.status === "CANCELED"
      ) {
        throw new BadRequestException(
          `Cannot record observations while experiment is ${experiment.status}. Activate the experiment first.`,
        );
      }

      let input;
      try {
        input = parseGrowthObservationInput(rawBody, {
          primaryMetric: experiment.primaryMetric,
          metricKind: experiment.metricKind,
          secondaryMetrics: Array.isArray(experiment.secondaryMetrics)
            ? (experiment.secondaryMetrics as string[])
            : [],
          windowStart: experiment.windowStart,
          windowEnd: experiment.windowEnd,
          minimumSamplePerVariant: experiment.minimumSamplePerVariant,
        });
      } catch (error) {
        if ((error as any)?.name === "ZodError") throw error;
        throw new BadRequestException((error as Error).message);
      }

      const variant = experiment.variants.find((v) => v.id === input.variantId);
      if (!variant) {
        throw new NotFoundException(
          "Experiment variant was not found in this experiment.",
        );
      }

      let sourceIdentityVerified = false;
      if (input.provenance === "VERIFIED_INTERNAL" && input.internalRef) {
        await this.assertVerifiedInternalSource(
          tx,
          req.organizationId,
          input.internalRef,
        );
        sourceIdentityVerified = true;
      }
      // Internal record validation establishes source identity only; caller-entered counts
      // remain measurement-unverified until derived independently per variant and window.
      const verified = false;

      if (input.idempotencyKey) {
        const dupKey = await tx.growthObservation.findFirst({
          where: {
            organizationId: req.organizationId,
            experimentId,
            idempotencyKey: input.idempotencyKey,
          },
          select: { id: true },
        });
        if (dupKey) {
          throw new ConflictException(
            "An observation with this idempotency key has already been recorded.",
          );
        }
      }

      if (input.sourceRef) {
        const crossArmSource = await tx.growthObservation.findFirst({
          where: {
            organizationId: req.organizationId,
            experimentId,
            sourceRef: input.sourceRef,
            variantId: { not: input.variantId },
          },
          select: { id: true, variantId: true },
        });
        if (crossArmSource) {
          throw new ConflictException(
            "Cross-arm evidence conflict: this internal sourceRef is already linked to a competing variant in this experiment.",
          );
        }
      }

      const overlappingOrDuplicate = await tx.growthObservation.findFirst({
        where: {
          organizationId: req.organizationId,
          experimentId,
          variantId: input.variantId,
          metricKey: input.metricKey,
          windowStart: { lt: new Date(input.windowEnd) },
          windowEnd: { gt: new Date(input.windowStart) },
        },
        select: { id: true },
      });
      if (overlappingOrDuplicate) {
        throw new ConflictException(
          "An observation with an overlapping measurement window already exists for this variant and metric.",
        );
      }

      const row = await tx.growthObservation.create({
        data: {
          organizationId: req.organizationId,
          experimentId,
          variantId: input.variantId,
          metricKey: input.metricKey,
          provenance: input.provenance,
          verified,
          numerator: input.numerator,
          denominator: input.denominator,
          value: input.value,
          sampleSize: input.sampleSize,
          windowStart: new Date(input.windowStart),
          windowEnd: new Date(input.windowEnd),
          observedAt: new Date(input.observedAt),
          sourceLabel: input.sourceLabel,
          sourceRef: input.sourceRef,
          idempotencyKey: input.idempotencyKey,
          isPartial: input.isPartial,
          notes: input.notes,
          recordedBy: req.userId,
        },
        include: {
          variant: {
            select: { id: true, key: true, label: true, isControl: true },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          entityId: experimentId,
          action: "growth.observation.recorded",
          detail: {
            observationId: row.id,
            variantKey: row.variant.key,
            metricKey: row.metricKey,
            provenance: row.provenance,
            verified: false,
            sourceIdentityVerified,
            sampleSize: row.sampleSize,
            isPartial: row.isPartial,
          },
        },
      });

      return { row, experiment, sourceIdentityVerified };
    });

    return this.assertSafeOutput(
      {
        id: created.row.id,
        organizationId: created.row.organizationId,
        experimentId: created.row.experimentId,
        variantId: created.row.variantId,
        variantKey: created.row.variant.key,
        variantLabel: created.row.variant.label,
        variantIsControl: created.row.variant.isControl,
        metricKey: created.row.metricKey,
        provenance: created.row.provenance,
        verified: false,
        sourceIdentityVerified: created.sourceIdentityVerified,
        numerator: created.row.numerator,
        denominator: created.row.denominator,
        value: created.row.value,
        sampleSize: created.row.sampleSize,
        windowStart: created.row.windowStart.toISOString(),
        windowEnd: created.row.windowEnd.toISOString(),
        observedAt: created.row.observedAt.toISOString(),
        sourceLabel: created.row.sourceLabel,
        sourceRef: created.row.sourceRef,
        idempotencyKey: created.row.idempotencyKey,
        isPartial: created.row.isPartial,
        notes: created.row.notes,
        recordedBy: created.row.recordedBy,
        createdAt: created.row.createdAt.toISOString(),
        quality: evaluateObservationDataQuality(
          { ...created.row, verified: false },
          created.experiment,
        ),
      },
      "observation-create",
    );
  }

  async getComparison(
    organizationId: string,
    rawExperimentId: string,
    rawQuery: unknown,
  ) {
    const experimentId = parse(idSchema, rawExperimentId);
    const query = parse(growthComparisonQuerySchema, rawQuery ?? {});

    const { experiment, secondaryMetrics, targetMetric, observations } =
      await this.withReadSnapshot(async (tx) => {
        const exp = await tx.growthExperiment.findFirst({
          where: { id: experimentId, organizationId },
          include: {
            variants: {
              orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
              select: {
                id: true,
                key: true,
                label: true,
                isControl: true,
                sortOrder: true,
              },
            },
          },
        });
        if (!exp) {
          throw new NotFoundException("Growth experiment not found.");
        }

        const secMetrics = Array.isArray(exp.secondaryMetrics)
          ? (exp.secondaryMetrics as string[])
          : [];
        const metric = query.metricKey ?? exp.primaryMetric;
        if (metric !== exp.primaryMetric && !secMetrics.includes(metric)) {
          throw new BadRequestException(
            `Metric "${metric}" is not configured on this experiment.`,
          );
        }

        const obsRows = await tx.growthObservation.findMany({
          where: {
            organizationId,
            experimentId,
            metricKey: metric,
          },
          select: {
            variantId: true,
            metricKey: true,
            provenance: true,
            verified: true,
            numerator: true,
            denominator: true,
            value: true,
            sampleSize: true,
            windowStart: true,
            windowEnd: true,
            observedAt: true,
            sourceRef: true,
            isPartial: true,
          },
        });
        return {
          experiment: exp,
          secondaryMetrics: secMetrics,
          targetMetric: metric,
          observations: obsRows,
        };
      });

    // All persisted user-entered observations (including historical rows) remain
    // measurement-unverified until an independent metrics pipeline derives counts.
    const normalizedObservations = observations.map((obs) => ({
      ...obs,
      verified: false,
    }));

    const comparison = computeGrowthComparison(
      {
        id: experiment.id,
        primaryMetric: experiment.primaryMetric,
        metricKind: experiment.metricKind,
        secondaryMetrics,
        windowStart: experiment.windowStart,
        windowEnd: experiment.windowEnd,
        minimumSamplePerVariant: experiment.minimumSamplePerVariant,
        confidenceLevel: experiment.confidenceLevel,
        minimumLiftAbsolute: experiment.minimumLiftAbsolute,
        variants: experiment.variants,
      },
      normalizedObservations,
      targetMetric,
    );

    return this.assertSafeOutput(
      {
        comparison,
        externalAnalyticsNotice: EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
      },
      "comparison",
    );
  }

  private async serializeRecommendations(
    organizationId: string,
    experimentId: string,
    rows: Array<{
      id: string;
      organizationId: string;
      experimentId: string;
      revision: number;
      title: string;
      summary: string;
      target: GrowthRecommendationTarget;
      status: GrowthRecommendationStatus;
      proposedRule: string;
      evidenceSummary: string;
      linkedObservationIds: Prisma.JsonValue;
      requiresBrandApproval: boolean;
      brandChangeApproved: boolean;
      overrideValue: string | null;
      decisionNote: string | null;
      decidedBy: string | null;
      decidedAt: Date | null;
      createdBy: string;
      createdAt: Date;
      updatedAt: Date;
    }>,
    client: Prisma.TransactionClient | Db = this.db,
  ) {
    const obsIdSet = new Set<string>();
    for (const row of rows) {
      if (Array.isArray(row.linkedObservationIds)) {
        for (const id of row.linkedObservationIds) {
          if (typeof id === "string") obsIdSet.add(id);
        }
      }
    }
    const obsMap = new Map<
      string,
      {
        id: string;
        metricKey: string;
        provenance: GrowthObservationProvenance;
        verified: boolean;
        value: number;
        sampleSize: number;
        sourceLabel: string;
        variantLabel: string;
      }
    >();
    if (obsIdSet.size > 0) {
      const obsRows = await client.growthObservation.findMany({
        where: {
          organizationId,
          experimentId,
          id: { in: Array.from(obsIdSet) },
        },
        include: { variant: { select: { label: true } } },
      });
      for (const obs of obsRows) {
        obsMap.set(obs.id, {
          id: obs.id,
          metricKey: obs.metricKey,
          provenance: obs.provenance,
          verified: false,
          value: obs.value,
          sampleSize: obs.sampleSize,
          sourceLabel: obs.sourceLabel,
          variantLabel: obs.variant.label,
        });
      }
    }

    return rows.map((row) => {
      const linkedIds = Array.isArray(row.linkedObservationIds)
        ? row.linkedObservationIds.filter(
            (id): id is string => typeof id === "string",
          )
        : [];
      return {
        id: row.id,
        organizationId: row.organizationId,
        experimentId: row.experimentId,
        revision: row.revision,
        title: row.title,
        summary: row.summary,
        target: row.target,
        status: row.status,
        proposedRule: row.proposedRule,
        evidenceSummary: row.evidenceSummary,
        linkedObservationIds: linkedIds,
        linkedObservations: linkedIds
          .map((id) => obsMap.get(id))
          .filter((o): o is NonNullable<typeof o> => Boolean(o)),
        requiresBrandApproval: row.requiresBrandApproval,
        brandChangeApproved: row.brandChangeApproved,
        appliedToBrandBrain: false as const,
        appliedToPromptsOrPublishing: false as const,
        overrideValue: row.overrideValue,
        decisionNote: row.decisionNote,
        decidedBy: row.decidedBy,
        decidedAt: row.decidedAt?.toISOString() ?? null,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  async listRecommendations(
    organizationId: string,
    rawExperimentId: string,
    rawQuery: unknown,
  ) {
    const experimentId = parse(idSchema, rawExperimentId);
    const query = parse(growthRecommendationsListQuerySchema, rawQuery ?? {});

    const { items, hasMore, nextCursor } = await this.withReadSnapshot(
      async (tx) => {
        const experiment = await tx.growthExperiment.findFirst({
          where: { id: experimentId, organizationId },
          select: { id: true },
        });
        if (!experiment) {
          throw new NotFoundException("Growth experiment not found.");
        }

        if (query.cursor) {
          const cursorRow = await tx.growthRecommendation.findFirst({
            where: { id: query.cursor, organizationId, experimentId },
            select: { id: true },
          });
          if (!cursorRow) {
            throw new NotFoundException("Recommendation cursor was not found.");
          }
        }

        const where: Prisma.GrowthRecommendationWhereInput = {
          organizationId,
          experimentId,
          ...(query.status
            ? { status: query.status as GrowthRecommendationStatus }
            : {}),
          ...(query.target
            ? { target: query.target as GrowthRecommendationTarget }
            : {}),
        };

        const rows = await tx.growthRecommendation.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: query.take + 1,
          ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        });

        const more = rows.length > query.take;
        const pageRows = more ? rows.slice(0, query.take) : rows;
        const cursor = more
          ? (pageRows[pageRows.length - 1]?.id ?? null)
          : null;

        const serialized = await this.serializeRecommendations(
          organizationId,
          experimentId,
          pageRows,
          tx,
        );
        return { items: serialized, hasMore: more, nextCursor: cursor };
      },
    );

    return this.assertSafeOutput(
      {
        items,
        hasMore,
        nextCursor,
        separationNotice: GROWTH_RECOMMENDATION_SEPARATION_NOTICE,
      },
      "recommendations-list",
    );
  }

  async proposeRecommendation(
    req: AuthedRequest,
    rawExperimentId: string,
    rawBody: unknown,
  ) {
    const experimentId = parse(idSchema, rawExperimentId);
    let input;
    try {
      input = parseGrowthRecommendationInput(rawBody);
    } catch (error) {
      if ((error as any)?.name === "ZodError") throw error;
      throw new BadRequestException((error as Error).message);
    }

    const created = await this.db.$transaction(async (tx) => {
      await this.lockMember(tx, req, GROWTH_OBSERVATION_ROLES);
      await tx.$queryRaw`SELECT id FROM "GrowthExperiment" WHERE id=${experimentId} AND "organizationId"=${req.organizationId} FOR UPDATE`;

      const experiment = await tx.growthExperiment.findFirst({
        where: { id: experimentId, organizationId: req.organizationId },
        select: { id: true, status: true },
      });
      if (!experiment) {
        throw new NotFoundException("Growth experiment not found.");
      }
      if (experiment.status === "DRAFT" || experiment.status === "CANCELED") {
        throw new BadRequestException(
          `Cannot propose evidence-linked recommendations while experiment is ${experiment.status}.`,
        );
      }

      const linkedCount = await tx.growthObservation.count({
        where: {
          organizationId: req.organizationId,
          experimentId,
          id: { in: input.linkedObservationIds },
        },
      });
      if (linkedCount !== input.linkedObservationIds.length) {
        throw new NotFoundException(
          "One or more linked observations were not found in this experiment.",
        );
      }

      const rec = await tx.growthRecommendation.create({
        data: {
          organizationId: req.organizationId,
          experimentId,
          revision: 1,
          title: input.title,
          summary: input.summary,
          target: input.target,
          status: "PROPOSED",
          proposedRule: input.proposedRule,
          evidenceSummary: input.evidenceSummary,
          linkedObservationIds: input.linkedObservationIds,
          requiresBrandApproval: input.requiresBrandApproval,
          brandChangeApproved: false,
          createdBy: req.userId,
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          entityId: experimentId,
          action: "growth.recommendation.proposed",
          detail: {
            recommendationId: rec.id,
            target: rec.target,
            requiresBrandApproval: rec.requiresBrandApproval,
            linkedObservationCount: input.linkedObservationIds.length,
            revision: 1,
          },
        },
      });

      return rec;
    });

    const [serialized] = await this.serializeRecommendations(
      req.organizationId,
      experimentId,
      [created],
    );
    return this.assertSafeOutput(serialized, "recommendation-create");
  }

  async reviewRecommendation(
    req: AuthedRequest,
    rawExperimentId: string,
    rawRecId: string,
    rawBody: unknown,
  ) {
    const experimentId = parse(idSchema, rawExperimentId);
    const recId = parse(idSchema, rawRecId);

    const updated = await this.db.$transaction(async (tx) => {
      await this.lockMember(tx, req, GROWTH_APPROVER_ROLES);
      await tx.$queryRaw`SELECT id FROM "GrowthRecommendation" WHERE id=${recId} AND "experimentId"=${experimentId} AND "organizationId"=${req.organizationId} FOR UPDATE`;

      const current = await tx.growthRecommendation.findFirst({
        where: {
          id: recId,
          experimentId,
          organizationId: req.organizationId,
        },
      });
      if (!current) {
        throw new NotFoundException("Growth recommendation not found.");
      }

      const preParsed = parse(growthRecommendationReviewSchema, rawBody);
      if (current.revision !== preParsed.expectedRevision) {
        throw new ConflictException(
          "Recommendation changed. Reload its current revision before submitting a review decision.",
        );
      }

      let input;
      try {
        input = parseGrowthRecommendationReview(rawBody, {
          status: current.status,
          requiresBrandApproval: current.requiresBrandApproval,
        });
      } catch (error) {
        if ((error as any)?.name === "ZodError") throw error;
        throw new BadRequestException((error as Error).message);
      }

      const nextBrandChangeApproved =
        current.requiresBrandApproval &&
        (input.decision === "ACCEPTED" || input.decision === "OVERRIDDEN")
          ? input.confirmBrandChange
          : input.decision === "REJECTED" || input.decision === "SUPERSEDED"
            ? false
            : current.brandChangeApproved;

      // Never automatically mutate BrandBrain, BrandVersion, AIJob, ContentItem, or Publication tables.
      const next = await tx.growthRecommendation.update({
        where: { id: recId },
        data: {
          revision: { increment: 1 },
          status: input.decision,
          decisionNote: input.decisionNote,
          overrideValue: input.overrideValue,
          brandChangeApproved: nextBrandChangeApproved,
          decidedBy: req.userId,
          decidedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          entityId: experimentId,
          action: "growth.recommendation.reviewed",
          detail: {
            recommendationId: recId,
            fromStatus: current.status,
            toStatus: next.status,
            revision: next.revision,
            requiresBrandApproval: next.requiresBrandApproval,
            brandChangeApproved: next.brandChangeApproved,
          },
        },
      });

      // Only a human acceptance signals an insight. Keep the recommendation
      // text, evidence and decision note out of the notification feed.
      if (next.status === "ACCEPTED" && current.status !== "ACCEPTED") {
        await tx.notification.create({
          data: {
            organizationId: req.organizationId,
            userId: next.createdBy,
            type: "GROWTH_RECOMMENDATION_ACCEPTED",
            category: "ANALYTICS",
            title: "Growth recommendation accepted",
            body: "An experiment recommendation was accepted. Open Growth & experiments to review the evidence.",
            link: "/workspaces/" + req.organizationId + "/growth",
            entityType: "GROWTH_RECOMMENDATION",
            entityId: recId,
            eventKey: "growth:" + recId + ":accepted:" + next.revision,
            data: { revision: next.revision },
          },
        });
      }

      return next;
    });

    const [serialized] = await this.serializeRecommendations(
      req.organizationId,
      experimentId,
      [updated],
    );
    return this.assertSafeOutput(serialized, "recommendation-review");
  }

  async getRecommendationEvidence(
    organizationId: string,
    rawExperimentId: string,
    rawRecId: string,
  ) {
    const experimentId = parse(idSchema, rawExperimentId);
    const recId = parse(idSchema, rawRecId);

    const {
      experiment,
      rec,
      linkedIds,
      linkedRows,
      primaryMetricObs,
      addedAfterProposalCount,
      addedAfterDecisionCount,
    } = await this.withReadSnapshot(async (tx) => {
      const exp = await tx.growthExperiment.findFirst({
        where: { id: experimentId, organizationId },
        include: {
          variants: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              id: true,
              key: true,
              label: true,
              isControl: true,
              sortOrder: true,
            },
          },
        },
      });
      if (!exp) {
        throw new NotFoundException("Growth experiment not found.");
      }

      const recommendation = await tx.growthRecommendation.findFirst({
        where: { id: recId, experimentId, organizationId },
      });
      if (!recommendation) {
        throw new NotFoundException("Growth recommendation not found.");
      }

      const ids = Array.isArray(recommendation.linkedObservationIds)
        ? Array.from(
            new Set(
              recommendation.linkedObservationIds.filter(
                (id): id is string => typeof id === "string",
              ),
            ),
          )
        : [];

      const lRows =
        ids.length > 0
          ? await tx.growthObservation.findMany({
              where: {
                organizationId,
                experimentId,
                id: { in: ids },
              },
              include: {
                variant: {
                  select: { id: true, key: true, label: true, isControl: true },
                },
              },
              orderBy: [{ observedAt: "desc" }, { id: "desc" }],
            })
          : [];
      const pObs = await tx.growthObservation.findMany({
        where: {
          organizationId,
          experimentId,
          metricKey: exp.primaryMetric,
        },
        select: {
          variantId: true,
          metricKey: true,
          provenance: true,
          verified: true,
          numerator: true,
          denominator: true,
          value: true,
          sampleSize: true,
          windowStart: true,
          windowEnd: true,
          observedAt: true,
          sourceRef: true,
          isPartial: true,
        },
      });
      const afterProposal = await tx.growthObservation.count({
        where: {
          organizationId,
          experimentId,
          createdAt: { gt: recommendation.createdAt },
        },
      });
      const afterDecision = recommendation.decidedAt
        ? await tx.growthObservation.count({
            where: {
              organizationId,
              experimentId,
              createdAt: { gt: recommendation.decidedAt },
            },
          })
        : null;

      return {
        experiment: exp,
        rec: recommendation,
        linkedIds: ids,
        linkedRows: lRows,
        primaryMetricObs: pObs,
        addedAfterProposalCount: afterProposal,
        addedAfterDecisionCount: afterDecision,
      };
    });

    const foundById = new Map(linkedRows.map((obs) => [obs.id, obs]));
    const missingObservationIds = linkedIds.filter((id) => !foundById.has(id));
    const secondaryMetrics = Array.isArray(experiment.secondaryMetrics)
      ? experiment.secondaryMetrics.filter(
          (m): m is string => typeof m === "string",
        )
      : [];

    const comparison = computeGrowthComparison(
      {
        id: experiment.id,
        primaryMetric: experiment.primaryMetric,
        metricKind: experiment.metricKind,
        secondaryMetrics,
        windowStart: experiment.windowStart,
        windowEnd: experiment.windowEnd,
        minimumSamplePerVariant: experiment.minimumSamplePerVariant,
        confidenceLevel: experiment.confidenceLevel,
        minimumLiftAbsolute: experiment.minimumLiftAbsolute,
        variants: experiment.variants,
      },
      primaryMetricObs.map((obs) => ({ ...obs, verified: false })),
      experiment.primaryMetric,
    );

    const linkedObservations = linkedIds
      .map((id) => foundById.get(id))
      .filter((obs): obs is NonNullable<typeof obs> => Boolean(obs))
      .map((obs) => {
        const quality = evaluateObservationDataQuality(
          {
            provenance: obs.provenance,
            verified: false,
            sampleSize: obs.sampleSize,
            isPartial: obs.isPartial,
            windowStart: obs.windowStart,
            windowEnd: obs.windowEnd,
            observedAt: obs.observedAt,
          },
          {
            minimumSamplePerVariant: experiment.minimumSamplePerVariant,
            windowStart: experiment.windowStart,
            windowEnd: experiment.windowEnd,
          },
        );
        return {
          id: obs.id,
          variantId: obs.variantId,
          variantKey: obs.variant.key,
          variantLabel: obs.variant.label,
          variantIsControl: obs.variant.isControl,
          metricKey: obs.metricKey,
          provenance: obs.provenance,
          verified: false as const,
          sourceIdentityVerified:
            obs.provenance === "VERIFIED_INTERNAL" && Boolean(obs.sourceRef),
          numerator: obs.numerator,
          denominator: obs.denominator,
          value: obs.value,
          sampleSize: obs.sampleSize,
          windowStart: obs.windowStart.toISOString(),
          windowEnd: obs.windowEnd.toISOString(),
          observedAt: obs.observedAt.toISOString(),
          createdAt: obs.createdAt.toISOString(),
          sourceLabel: obs.sourceLabel,
          sourceRef: obs.sourceRef,
          isPartial: obs.isPartial,
          quality,
          addedAfterDecision: rec.decidedAt
            ? obs.createdAt.getTime() > rec.decidedAt.getTime()
            : false,
        };
      });

    const dataChangedSinceReview =
      missingObservationIds.length > 0 || (addedAfterDecisionCount ?? 0) > 0;

    const insufficientDataExplanation = buildInsufficientDataExplanation({
      conclusionStatus: comparison.conclusionStatus,
      minimumSamplePerVariant: experiment.minimumSamplePerVariant,
      requiredSamplePerVariant: comparison.requiredSamplePerVariant,
      missingObservationCount: missingObservationIds.length,
      unverifiedCount: linkedObservations.filter((o) => !o.verified).length,
      linkedObservationCount: linkedObservations.length,
      variants: comparison.variants,
    });

    return this.assertSafeOutput(
      {
        organizationId,
        experimentId,
        recommendationId: rec.id,
        relationshipType: "EXPERIMENT_AND_OBSERVATION_ID_LINKS" as const,
        snapshotNotice: GROWTH_RECOMMENDATION_SNAPSHOT_NOTICE,
        externalAnalyticsNotice: EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
        experiment: {
          id: experiment.id,
          title: experiment.title,
          type: experiment.type,
          status: experiment.status,
          primaryMetric: experiment.primaryMetric,
          metricKind: experiment.metricKind,
          windowStart: experiment.windowStart.toISOString(),
          windowEnd: experiment.windowEnd.toISOString(),
          minimumSamplePerVariant: experiment.minimumSamplePerVariant,
          revision: experiment.revision,
        },
        recommendation: {
          id: rec.id,
          title: rec.title,
          target: rec.target,
          status: rec.status,
          revision: rec.revision,
          createdAt: rec.createdAt.toISOString(),
          updatedAt: rec.updatedAt.toISOString(),
        },
        decision: {
          status: rec.status,
          revision: rec.revision,
          requiresBrandApproval: rec.requiresBrandApproval,
          brandChangeApproved: rec.brandChangeApproved,
          decidedAt: rec.decidedAt?.toISOString() ?? null,
          decisionNote: rec.decisionNote,
          overrideValue: rec.overrideValue,
          appliedToBrandBrain: false as const,
          appliedToPromptsOrPublishing: false as const,
          separationNotice: GROWTH_RECOMMENDATION_SEPARATION_NOTICE,
        },
        linkedObservationIds: linkedIds,
        missingObservationIds,
        linkedObservations,
        observationsAddedAfterProposalCount: addedAfterProposalCount,
        observationsAddedAfterDecisionCount: addedAfterDecisionCount,
        dataChangedSinceReview,
        insufficientDataExplanation,
        comparison,
      },
      "recommendation-evidence",
    );
  }
}

@Controller("workspaces/:organizationId/growth")
@UseGuards(TenantGuard)
@Roles(...GROWTH_READ_ROLES)
export class GrowthController {
  constructor(private service: GrowthService) {}

  @Get("experiments")
  listExperiments(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.listExperiments(req.organizationId, query);
  }

  @Get("experiments/:id")
  getExperiment(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.service.getExperiment(req.organizationId, id);
  }

  @Get("experiments/:id/history")
  listExperimentHistory(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.listExperimentHistory(req.organizationId, id, query);
  }

  @Post("experiments")
  @Roles(...GROWTH_WRITER_ROLES)
  createExperiment(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.service.createExperiment(req, body);
  }

  @Put("experiments/:id")
  @Roles(...GROWTH_WRITER_ROLES)
  updateExperiment(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.updateExperiment(req, id, body);
  }

  @Post("experiments/:id/transition")
  @Roles(...GROWTH_APPROVER_ROLES)
  transitionStatus(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.transitionStatus(req, id, body);
  }

  @Get("internal-sources")
  listInternalSources(@Req() req: AuthedRequest) {
    return this.service.listInternalSources(req.organizationId);
  }

  @Get("internal-sources/search")
  searchInternalSources(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.searchInternalSources(req.organizationId, query);
  }

  @Get("experiments/:id/observations")
  listObservations(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.listObservations(req.organizationId, id, query);
  }

  @Post("experiments/:id/observations")
  @Roles(...GROWTH_OBSERVATION_ROLES)
  recordObservation(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.recordObservation(req, id, body);
  }

  @Get("experiments/:id/comparison")
  getComparison(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.getComparison(req.organizationId, id, query);
  }

  @Get("experiments/:id/recommendations")
  listRecommendations(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.listRecommendations(req.organizationId, id, query);
  }

  @Post("experiments/:id/recommendations")
  @Roles(...GROWTH_OBSERVATION_ROLES)
  proposeRecommendation(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.proposeRecommendation(req, id, body);
  }

  @Post("experiments/:id/recommendations/:recId/review")
  @Roles(...GROWTH_APPROVER_ROLES)
  reviewRecommendation(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Param("recId") recId: string,
    @Body() body: unknown,
  ) {
    return this.service.reviewRecommendation(req, id, recId, body);
  }

  @Get("experiments/:id/recommendations/:recId/evidence")
  getRecommendationEvidence(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Param("recId") recId: string,
  ) {
    return this.service.getRecommendationEvidence(
      req.organizationId,
      id,
      recId,
    );
  }
}

@Module({
  controllers: [GrowthController],
  providers: [GrowthService, TenantGuard],
})
export class GrowthModule {}
