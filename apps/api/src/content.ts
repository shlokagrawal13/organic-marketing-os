import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Put,
  Param,
  Query,
  Req,
  UseGuards,
  Module,
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  Db,
  TenantGuard,
  AuthedRequest,
  Roles,
  parse,
  writerRoles,
  approverRoles,
  idSchema,
} from "./common";
import { contentInput, checkContent } from "../../../packages/core/content";
import { draftSchema } from "../../../packages/core/ai";
import { brandCopyWarning } from "./brand-copy";
import { assertSceneAssets } from "./assets";
import {
  claimReviewInput,
  claimReviewView,
  claimPolicyForContent,
  claimOverflowMessage,
  currentClaimPolicy,
  requireCurrentClaimReview,
  validateClaimReviewSubmission,
} from "./claim-reviews";
import { createContentReadyNotification } from "./notification-events";
import {
  contentWorkspaceScope,
  queryWorkspaceContentCalendar,
  updateContentCalendarPlan,
} from "./content-calendar";
const change = z.object({ revision: z.number().int().positive() }).strict();
@Controller("workspaces/:organizationId/content")
@UseGuards(TenantGuard)
export class ContentController {
  constructor(private db: Db) {}
  private async owned(org: string, id: string) {
    idSchema.parse(id);
    const row = await this.db.contentItem.findFirst({
      where: { id, ...contentWorkspaceScope(org) },
    });
    if (!row) throw new NotFoundException("Content not found.");
    return row;
  }
  private async campaign(
    tx: any,
    organizationId: string,
    campaignId: string | null,
  ) {
    if (
      campaignId &&
      !(await tx.campaign.findFirst({
        where: { id: campaignId, organizationId },
      }))
    )
      throw new BadRequestException("Choose a campaign in this workspace.");
  }
  @Get() async list(@Req() req: AuthedRequest, @Query() query: unknown) {
    const q = parse(
      z.object({
        q: z.string().max(300).optional(),
        status: z.enum(["DRAFT", "REVIEW", "APPROVED", "ARCHIVED"]).optional(),
        skip: z.coerce.number().int().min(0).default(0),
        take: z.coerce.number().int().min(1).max(100).default(50),
      }),
      query,
    );
    let ids: string[] | undefined;
    if (q.q) {
      const results = await this.db.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "ContentItem" WHERE "organizationId" = ${req.organizationId} AND to_tsvector('simple',title || ' ' || body || ' ' || hook) @@ plainto_tsquery('simple',${q.q}) LIMIT 1000`;
      ids = results.map((r) => r.id);
    }
    const where = {
      ...contentWorkspaceScope(req.organizationId),
      ...(q.status
        ? { status: q.status }
        : { status: { not: "ARCHIVED" as const } }),
      ...(ids ? { id: { in: ids } } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.contentItem.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip: q.skip,
        take: q.take,
        include: { campaign: { select: { name: true } } },
      }),
      this.db.contentItem.count({ where }),
    ]);
    return { items, total };
  }
  @Get("calendar") async calendar(
    @Req() req: AuthedRequest,
    @Query() query: unknown,
  ) {
    return queryWorkspaceContentCalendar(this.db, req.organizationId, query);
  }
  @Post() @Roles(...writerRoles) async create(
    @Req() req: AuthedRequest,
    @Body() body: unknown,
  ) {
    const data = parse(contentInput, body);
    return this.db.$transaction(async (tx) => {
      await this.campaign(tx, req.organizationId, data.campaignId);
      await assertSceneAssets(tx, req.organizationId, data.scenes);
      const row = await tx.contentItem.create({
        data: {
          ...data,
          plannedAt: data.plannedAt ? new Date(data.plannedAt) : null,
          organizationId: req.organizationId,
          createdBy: req.userId,
        },
      });
      await tx.contentVersion.create({
        data: {
          contentId: row.id,
          revision: row.revision,
          actorId: req.userId,
          snapshot: data,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          action: "content.created",
          entityId: row.id,
        },
      });
      return row;
    });
  }
  @Get(":id") async get(@Req() req: AuthedRequest, @Param("id") id: string) {
    const item = await this.owned(req.organizationId, id);
    const [claimPolicy, brand] = await Promise.all([
      currentClaimPolicy(this.db, req.organizationId, item),
      this.db.brandBrain.findUnique({
        where: { organizationId: req.organizationId },
        select: { creativeDna: true },
      }),
    ]);
    const draft = draftSchema.strip().parse(item);
    const quality = checkContent(draft);
    const warning = brandCopyWarning(draft, brand?.creativeDna);
    if (warning) quality.checks.push(warning);
    return {
      item,
      quality,
      claimPolicy: {
        policyVersion: claimPolicy.policyVersion,
        claimSetFingerprint: claimPolicy.claimSetFingerprint,
        claims: claimPolicy.claims,
        overflowMessage: claimPolicy.overflow ? claimOverflowMessage : null,
        disclaimer: claimPolicy.disclaimer,
        complete: claimPolicy.complete,
      },
      claimReview: claimPolicy.review,
      versions: await this.db.contentVersion.findMany({
        where: { contentId: id },
        orderBy: { revision: "desc" },
        take: 50,
      }),
      comments: await this.db.contentComment.findMany({
        where: { contentId: id },
        orderBy: { createdAt: "asc" },
        take: 200,
      }),
    };
  }
  @Post(":id/claim-review") @Roles(...approverRoles) async reviewClaims(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const contentId = idSchema.parse(id);
    const data = parse(claimReviewInput, body);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ContentItem" WHERE id=${contentId} AND "organizationId"=${req.organizationId} FOR UPDATE`;
      const content = await tx.contentItem.findFirst({
        where: { id: contentId, ...contentWorkspaceScope(req.organizationId) },
      });
      if (!content) throw new NotFoundException("Content not found.");
      if (content.revision !== data.revision || content.status !== "REVIEW")
        throw new ConflictException(
          "Content changed or is not awaiting review. Reload and try again.",
        );
      const { policy, resolutions } = validateClaimReviewSubmission(
        content,
        data,
      );
      if (
        req.role !== "OWNER" &&
        resolutions.some(
          (resolution) => resolution.disposition === "OWNER_OVERRIDE",
        )
      )
        throw new ForbiddenException(
          "Only a workspace owner can document a claim override.",
        );
      const now = new Date();
      const review = await tx.contentClaimReview.upsert({
        where: {
          contentId_contentRevision: {
            contentId,
            contentRevision: content.revision,
          },
        },
        create: {
          organizationId: req.organizationId,
          contentId,
          contentRevision: content.revision,
          policyVersion: policy.policyVersion,
          claimSetFingerprint: policy.claimSetFingerprint,
          resolutions,
          reviewedBy: req.userId,
          reviewedAt: now,
        },
        update: {
          organizationId: req.organizationId,
          policyVersion: policy.policyVersion,
          claimSetFingerprint: policy.claimSetFingerprint,
          resolutions,
          reviewedBy: req.userId,
          reviewedAt: now,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          action: "content.claim_reviewed",
          entityId: contentId,
          detail: {
            reviewId: review.id,
            revision: content.revision,
            policyVersion: policy.policyVersion,
            claimSetFingerprint: policy.claimSetFingerprint,
            evidenceCount: resolutions.filter(
              (resolution) => resolution.disposition === "EVIDENCE",
            ).length,
            ownerOverrideCount: resolutions.filter(
              (resolution) => resolution.disposition === "OWNER_OVERRIDE",
            ).length,
          },
        },
      });
      return claimReviewView(review);
    });
  }
  @Put(":id") @Roles(...writerRoles) async update(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    idSchema.parse(id);
    const { revision, autosave, ...data } = parse(
      contentInput.extend({
        revision: z.number().int().positive(),
        autosave: z.literal(true).optional(),
      }),
      body,
    );
    return this.db.$transaction(async (tx) => {
      await this.campaign(tx, req.organizationId, data.campaignId);
      await assertSceneAssets(tx, req.organizationId, data.scenes);
      const result = await tx.contentItem.updateMany({
        where: {
          id,
          ...contentWorkspaceScope(req.organizationId),
          revision,
          status: autosave ? "DRAFT" : { not: "ARCHIVED" },
        },
        data: {
          ...data,
          plannedAt: data.plannedAt ? new Date(data.plannedAt) : null,
          revision: { increment: 1 },
          status: "DRAFT",
          approvedAt: null,
          approvedBy: null,
        },
      });
      if (!result.count)
        throw new ConflictException(
          "Content changed or is archived. Reload before editing.",
        );
      await tx.publicationIntent.updateMany({
        where: {
          organizationId: req.organizationId,
          contentId: id,
          status: "PREPARED",
        },
        data: { status: "INVALIDATED", invalidatedAt: new Date() },
      });
      await tx.renderJob.updateMany({
        where: {
          contentId: id,
          organizationId: req.organizationId,
          approvedAt: { not: null },
        },
        data: { approvedAt: null, approvedBy: null },
      });
      const row = await tx.contentItem.findFirstOrThrow({
        where: { id, organizationId: req.organizationId },
      });
      await tx.contentVersion.create({
        data: {
          contentId: id,
          revision: row.revision,
          snapshot: data,
          actorId: req.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          action: "content.edited",
          entityId: id,
          detail: { revision: row.revision },
        },
      });
      return row;
    });
  }
  @Patch(":id/plan") @Roles(...writerRoles) async updatePlan(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return updateContentCalendarPlan(
      this.db,
      req.organizationId,
      req.userId,
      id,
      body,
    );
  }
  @Post(":id/review") @Roles(...writerRoles) async review(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const data = parse(change, body),
      row = await this.owned(req.organizationId, id);
    if (row.revision !== data.revision)
      throw new ConflictException(
        "Content changed. Reload before requesting review.",
      );
    if (claimPolicyForContent(row).overflow)
      throw new BadRequestException(claimOverflowMessage);
    const quality = checkContent(draftSchema.strip().parse(row));
    if (!quality.passed)
      throw new BadRequestException(
        "Resolve the blocking content checks before requesting review.",
      );
    return this.transition(
      req,
      id,
      data.revision,
      "DRAFT",
      "REVIEW",
      "content.review_requested",
    );
  }
  private async transition(
    req: AuthedRequest,
    id: string,
    revision: number,
    from: any,
    to: any,
    action: string,
    detail: any = {},
    requireClaims = false,
  ) {
    return this.db.$transaction(async (tx) => {
      if (requireClaims) {
        await tx.$queryRaw`SELECT id FROM "ContentItem" WHERE id=${id} AND "organizationId"=${req.organizationId} FOR UPDATE`;
        const content = await tx.contentItem.findFirst({
          where: {
            id,
            ...contentWorkspaceScope(req.organizationId),
            revision,
            status: from,
          },
        });
        if (!content)
          throw new ConflictException(
            "Content changed or is not in the required state. Reload and try again.",
          );
        await requireCurrentClaimReview(tx, req.organizationId, content);
      }
      const r = await tx.contentItem.updateMany({
        where: {
          id,
          ...contentWorkspaceScope(req.organizationId),
          revision,
          status: from,
        },
        data: {
          status: to,
          ...(to === "APPROVED"
            ? { approvedBy: req.userId, approvedAt: new Date() }
            : {}),
          ...(to !== "APPROVED" ? { approvedBy: null, approvedAt: null } : {}),
        },
      });
      if (!r.count)
        throw new ConflictException(
          "Content changed or is not in the required state. Reload and try again.",
        );
      if (to !== "APPROVED")
        await tx.publicationIntent.updateMany({
          where: {
            organizationId: req.organizationId,
            contentId: id,
            status: "PREPARED",
          },
          data: { status: "INVALIDATED", invalidatedAt: new Date() },
        });
      if (to !== "APPROVED")
        await tx.renderJob.updateMany({
          where: {
            contentId: id,
            organizationId: req.organizationId,
            approvedAt: { not: null },
          },
          data: { approvedAt: null, approvedBy: null },
        });
      if (to === "REVIEW") {
        const ready = await tx.contentItem.findUniqueOrThrow({
          where: { id },
          select: { title: true, revision: true, campaignId: true },
        });
        await createContentReadyNotification(tx, {
          organizationId: req.organizationId,
          contentId: id,
          contentRevision: ready.revision,
          contentTitle: ready.title,
          campaignId: ready.campaignId,
        });
      }
      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          action,
          entityId: id,
          detail: { ...detail, revision },
        },
      });
      return { ok: true };
    });
  }
  @Post(":id/approve") @Roles(...approverRoles) async approve(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const data = parse(
      z
        .object({
          revision: z.number().int().positive(),
          factsAndRightsReviewed: z.literal(true),
        })
        .strict(),
      body,
    );
    const row = await this.owned(req.organizationId, id);
    if (row.revision !== data.revision)
      throw new ConflictException("Content changed. Reload before approving.");
    if (!checkContent(draftSchema.strip().parse(row)).passed)
      throw new BadRequestException(
        "Content did not pass its structural checks.",
      );
    return this.transition(
      req,
      id,
      data.revision,
      "REVIEW",
      "APPROVED",
      "content.approved",
      { factsAndRightsReviewed: true },
      true,
    );
  }
  @Post(":id/reject") @Roles(...approverRoles) async reject(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const data = parse(
      z
        .object({
          revision: z.number().int().positive(),
          feedback: z.string().trim().min(3).max(4000),
        })
        .strict(),
      body,
    );
    await this.owned(req.organizationId, id);
    return this.transition(
      req,
      id,
      data.revision,
      "REVIEW",
      "DRAFT",
      "content.rejected",
      { feedback: data.feedback },
    );
  }
  @Post(":id/archive") @Roles(...writerRoles) async archive(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const data = parse(change, body);
    const row = await this.owned(req.organizationId, id);
    return this.transition(
      req,
      id,
      data.revision,
      row.status,
      "ARCHIVED",
      "content.archived",
    );
  }
  @Post(":id/comments") async comment(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const data = parse(
      z
        .object({
          text: z.string().trim().min(1).max(4000),
          sceneId: z.string().max(100).optional(),
        })
        .strict(),
      body,
    );
    const row = await this.owned(req.organizationId, id);
    if (
      data.sceneId &&
      !(row.scenes as any[]).some((s) => s.id === data.sceneId)
    )
      throw new BadRequestException("Scene not found.");
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: req.userId },
    });
    return this.db.contentComment.create({
      data: {
        contentId: id,
        actorId: req.userId,
        authorName: user.name,
        ...data,
      },
    });
  }
  @Post(":id/restore/:version") @Roles(...writerRoles) async restore(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Param("version") version: string,
    @Body() body: unknown,
  ) {
    await this.owned(req.organizationId, id);
    const data = parse(change, body);
    const n = z.coerce.number().int().positive().parse(version);
    const row = await this.db.contentVersion.findUnique({
      where: { contentId_revision: { contentId: id, revision: n } },
    });
    if (!row) throw new NotFoundException("Version not found.");
    return this.update(req, id, {
      ...(row.snapshot as any),
      revision: data.revision,
    });
  }
}
// Stable UUIDv8 for a single logical create. The campaign primary key
// serializes concurrent inserts without storing or exporting request keys.
function campaignRequestId(
  organizationId: string,
  userId: string,
  key: string,
) {
  const bytes = createHash("sha256")
    .update(
      JSON.stringify([
        "campaign.create.v1",
        organizationId,
        userId,
        key.toLowerCase(),
      ]),
    )
    .digest();
  bytes[6] = (bytes[6]! & 15) | 128;
  bytes[8] = (bytes[8]! & 63) | 128;
  return [
    bytes.subarray(0, 4),
    bytes.subarray(4, 6),
    bytes.subarray(6, 8),
    bytes.subarray(8, 10),
    bytes.subarray(10, 16),
  ]
    .map((part) => part.toString("hex"))
    .join("-");
}

const campaignSchema = z
  .object({
    requestKey: idSchema.optional(),
    name: z.string().trim().min(2).max(160),
    goal: z.string().trim().min(3).max(4000),
    audience: z.string().max(4000).default(""),
    description: z.string().max(4000).default(""),
    startsAt: z.string().datetime().nullable().default(null),
    endsAt: z.string().datetime().nullable().default(null),
  })
  .strict()
  .refine(
    (d) => !d.startsAt || !d.endsAt || d.startsAt <= d.endsAt,
    "Campaign end must be after its start.",
  );
@Controller("workspaces/:organizationId/campaigns")
@UseGuards(TenantGuard)
export class CampaignsController {
  constructor(private db: Db) {}
  @Get("directory/page")
  async page(@Req() req: AuthedRequest, @Query() query: unknown) {
    const { after } = parse(
      z.object({ after: idSchema.optional() }).strict(),
      query,
    );
    const organizationId = req.organizationId;
    const anchor = after
      ? await this.db.campaign.findFirst({
          where: { organizationId, id: after },
          select: { id: true, createdAt: true },
        })
      : null;
    if (after && !anchor)
      throw new BadRequestException("Campaign page is unavailable.");
    const rows = await this.db.campaign.findMany({
      where: {
        organizationId,
        ...(anchor
          ? {
              OR: [
                { createdAt: { lt: anchor.createdAt } },
                { createdAt: anchor.createdAt, id: { lt: anchor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        _count: { select: { content: { where: { organizationId } } } },
      },
      take: 26,
    });
    return {
      items: rows.slice(0, 25),
      nextCursor: rows.length > 25 ? rows[24]!.id : null,
    };
  }
  @Get(":id") async get(@Req() req: AuthedRequest, @Param("id") id: string) {
    const row = await this.db.campaign.findFirst({
      where: { id: idSchema.parse(id), organizationId: req.organizationId },
      include: { _count: { select: { content: true } } },
    });
    if (!row) throw new NotFoundException("Campaign not found.");
    return row;
  }
  @Get() list(@Req() req: AuthedRequest) {
    return this.db.campaign.findMany({
      where: { organizationId: req.organizationId },
      include: { _count: { select: { content: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }
  @Post() @Roles(...writerRoles) async create(
    @Req() req: AuthedRequest,
    @Body() body: unknown,
  ) {
    const { requestKey, ...data } = parse(campaignSchema, body);
    const organizationId = req.organizationId;
    const id = requestKey
      ? campaignRequestId(organizationId, req.userId, requestKey)
      : undefined;
    return this.db.$transaction(async (tx) => {
      const input = { ...data, organizationId };
      const inserted = id
        ? await tx.campaign.createMany({
            data: [{ ...input, id }],
            skipDuplicates: true,
          })
        : null;
      const row = id
        ? await tx.campaign.findFirstOrThrow({ where: { id, organizationId } })
        : await tx.campaign.create({ data: input });
      if (inserted?.count === 0) {
        if (
          row.name !== data.name ||
          row.goal !== data.goal ||
          row.description !== data.description ||
          row.audience !== data.audience ||
          row.startsAt?.getTime() !==
            (data.startsAt ? Date.parse(data.startsAt) : undefined) ||
          row.endsAt?.getTime() !==
            (data.endsAt ? Date.parse(data.endsAt) : undefined)
        )
          throw new ConflictException(
            "This campaign request was already used with different details.",
          );
        return row;
      }
      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          action: "campaign.created",
          entityId: row.id,
        },
      });
      return row;
    });
  }
}
@Module({
  controllers: [ContentController, CampaignsController],
  providers: [TenantGuard],
})
export class ContentModule {}
