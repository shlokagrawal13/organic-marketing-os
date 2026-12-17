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
  GROWTH_EXPERIMENT_TYPE_METADATA,
  GROWTH_READ_ROLES,
  GROWTH_WRITER_ROLES,
  canTransitionExperimentStatus,
  findForbiddenGrowthFields,
  growthListQuerySchema,
  parseGrowthExperimentInput,
  parseGrowthExperimentUpdate,
  parseGrowthLifecycleTransition,
} from "../../../packages/core/growth";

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
    if (query.cursor) {
      const owned = await this.db.growthExperiment.findFirst({
        where: { id: query.cursor, organizationId },
        select: { id: true },
      });
      if (!owned) {
        throw new NotFoundException("Growth pagination cursor was not found.");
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
    const rows = await this.db.growthExperiment.findMany({
      where,
      include: experimentInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > query.take;
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    const nextCursor = hasMore
      ? (pageRows[pageRows.length - 1]?.id ?? null)
      : null;

    return this.assertSafeOutput(
      {
        items: pageRows.map((row) => this.serializeExperiment(row)),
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
    const experiment = await this.db.growthExperiment.findFirst({
      where: { id, organizationId },
      include: experimentInclude,
    });
    if (!experiment) {
      throw new NotFoundException("Growth experiment not found.");
    }
    const history = await this.db.auditLog.findMany({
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
          new Date(input.windowStart).getTime() !==
            current.windowStart.getTime()
        ) {
          throw new BadRequestException(
            "Active or paused experiments cannot change experiment type, primary metric, metric kind, or window start.",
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
}

@Module({
  controllers: [GrowthController],
  providers: [GrowthService, TenantGuard],
})
export class GrowthModule {}
