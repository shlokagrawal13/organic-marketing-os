import {
  DUPLICATE_TARGET_SCENES,
  hasDuplicateSceneIds,
} from "../../../packages/core/generation-target";
import { isWorkerHeartbeatFresh } from "../../../packages/core/platform-operations";
import {
  Body,
  Controller,
  Get,
  Post,
  Param,
  Query,
  Req,
  Module,
  UseGuards,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  HttpException,
} from "@nestjs/common";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { validSourceImageMetadata } from "../../../packages/core/generation-source";
import { MediaGeneration, Prisma } from "@prisma/client";
import {
  Db,
  Cache,
  TenantGuard,
  AuthedRequest,
  Roles,
  writerRoles,
  idSchema,
} from "./common";
import { AssetsModule, MediaStorage, assertSceneAssets } from "./assets";
import { generationRequestSchema } from "../../../packages/core/generated-media";
import {
  MediaPlan,
  mediaConfiguration,
  mediaOptionCatalog,
  mediaPreset,
  mediaPricing,
  validateMediaPreset,
} from "../../../packages/core/openai-media";
import {
  creditPolicy,
  reserveCredits,
  settleCredits,
} from "../../../packages/core/credits";
import { sceneSchema } from "../../../packages/core/ai";
import { sha256 } from "../../../packages/core/media";
import { stableJson } from "../../../packages/core/requests";
import { listMediaGenerationsPage } from "./generated-media-history";

const createSchema = z
  .object({
    requestKey: z.string().uuid(),
    request: generationRequestSchema,
    maxCredits: z.number().int().min(0).max(10000),
  })
  .strict();
const activeStates = [
  "QUEUED",
  "SUBMITTING",
  "PENDING",
  "OUTPUT_READY",
] as const;
export function publicGeneration(row: MediaGeneration) {
  const request = generationRequestSchema.parse(row.request);
  // Keep worker credentials, provider identifiers and future storage fields private.
  return {
    id: row.id,
    organizationId: row.organizationId,
    actorId: row.actorId,
    requestKey: row.requestKey,
    request: row.request,
    state: row.state,
    assetId: row.assetId,
    creditReservationId: row.creditReservationId,
    quotedCostUsd: row.quotedCostUsd,
    quotedCredits: row.quotedCredits,
    actualCostUsd: row.actualCostUsd,
    nextAttemptAt: row.nextAttemptAt,
    cancellationRequestedAt: row.cancellationRequestedAt,
    attachedRevision: row.attachedRevision,
    error: row.error,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    provider: "openai",
    preset: mediaPreset(request),
    costStatus: row.actualCostUsd === null ? "unknown" : "reported",
    cancellationNotice:
      row.cancellationRequestedAt && row.state !== "CANCELED"
        ? "The provider request may still complete and incur a charge. No automatic refund is assumed."
        : null,
  };
}
@Controller("workspaces/:organizationId/media-generations")
@UseGuards(TenantGuard)
export class GeneratedMediaController {
  constructor(
    private db: Db,
    private store: MediaStorage,
    private cache: Cache,
  ) {}
  private async mediaPlan(
    org: string,
    tx?: Prisma.TransactionClient,
  ): Promise<MediaPlan> {
    if (creditPolicy().mode === "self_hosted") return "self_hosted";
    // Creation holds the organization lock to serialize new subscriptions.
    // Lock an existing subscription too, since billing can update it directly.
    const subscription = tx
      ? (
          await tx.$queryRaw<Array<{ planId: string; status: string }>>`
            SELECT "planId", status FROM "BillingSubscription"
            WHERE "organizationId" = ${org} FOR SHARE
          `
        )[0]
      : await this.db.billingSubscription.findUnique({
          where: { organizationId: org },
          select: { planId: true, status: true },
        });
    if (!subscription || !["ACTIVE", "TRIALING"].includes(subscription.status))
      return "free";
    return z
      .enum(["free", "starter", "growth"])
      .catch("free")
      .parse(subscription.planId);
  }
  private async assertSourceAssets(
    tx: Prisma.TransactionClient,
    org: string,
    ids: string[],
  ) {
    if (!ids.length) return;
    const unique = [...new Set(ids)];
    if (unique.length !== ids.length)
      throw new BadRequestException("Source assets must be unique.");
    // Keep selected rows active until the job and its reservation commit.
    // Lock in ID order without changing the requested image order.
    const rows = await tx.$queryRaw<
      Array<{
        kind: string;
        objectKey: string;
        bytes: number;
        mimeType: string;
      }>
    >`
      SELECT kind::text AS kind, "objectKey", bytes, "mimeType"
      FROM "Asset"
      WHERE "organizationId" = ${org} AND "archivedAt" IS NULL
        AND id IN (${Prisma.join(unique)})
      ORDER BY id FOR SHARE
    `;
    if (rows.length !== unique.length)
      throw new BadRequestException("Source asset not found.");
    if (
      rows.some(
        (asset) =>
          asset.kind !== "IMAGE" || !validSourceImageMetadata(org, asset),
      )
    )
      throw new BadRequestException(
        "Only active image assets can be used as generation references.",
      );
  }
  @Get("status") async status(@Req() req: AuthedRequest) {
    const plan = await this.mediaPlan(req.organizationId);
    const models = (["image", "video", "voice"] as const).flatMap((kind) => {
      try {
        const config = mediaConfiguration(kind);
        return config && config.allowedPlans.includes(plan)
          ? [
              {
                kind,
                model: config.model,
                estimatedCostUsd: config.estimatedCostUsd,
                credits: creditPolicy().mode === "credits" ? config.credits : 0,
                imageEdit: config.imageEdit
                  ? {
                      estimatedCostUsd: config.imageEdit.estimatedCostUsd,
                      credits:
                        creditPolicy().mode === "credits"
                          ? config.imageEdit.credits
                          : 0,
                      maxSourceImages: 4,
                    }
                  : null,
                allowedPlans: config.allowedPlans,
                preset: mediaPreset(kind),
                options:
                  kind === "image"
                    ? mediaOptionCatalog.image
                    : kind === "voice"
                      ? mediaOptionCatalog.voice
                      : null,
              },
            ]
          : [];
      } catch {
        return [];
      }
    });
    return {
      models,
      currentPlan: plan,
      workerOnline: isWorkerHeartbeatFresh(
        await this.cache.client.get("media-generation:heartbeat"),
      ).alive,
      storageConfigured: this.store.configured,
      billingMode: creditPolicy().mode,
      costNotice:
        "USD estimates are configured by the operator and are not a provider-enforced spending cap. Actual provider cost may remain unknown.",
      sourceAssetsSupported: models.some(
        (model) => model.kind === "image" && model.imageEdit,
      ),
      sourceAssetPolicy:
        "Up to four active images in this workspace may be used as ordered references when the separately quoted image-edit preset is enabled.",
      inFlightCancellationSupported: false,
    };
  }
  @Get() async list(@Req() req: AuthedRequest, @Query() query: unknown) {
    return listMediaGenerationsPage(this.db, req.organizationId, query, {
      project: publicGeneration,
    });
  }
  private async owned(org: string, id: string) {
    const row = await this.db.mediaGeneration.findFirst({
      where: { organizationId: org, id: idSchema.parse(id) },
    });
    if (!row) throw new NotFoundException("Generation not found.");
    return row;
  }
  @Get(":id") async get(@Req() req: AuthedRequest, @Param("id") id: string) {
    return publicGeneration(await this.owned(req.organizationId, id));
  }
  @Post() @Roles(...writerRoles) async create(
    @Req() req: AuthedRequest,
    @Body() body: unknown,
  ) {
    const data = createSchema.parse(body),
      org = req.organizationId;
    const hash = sha256(
      Buffer.from(
        stableJson({ request: data.request, maxCredits: data.maxCredits }),
      ),
    );
    const where = {
      organizationId_requestKey: {
        organizationId: org,
        requestKey: data.requestKey,
      },
    };
    const replay = (row: MediaGeneration) => {
      if (row.requestHash !== hash)
        throw new ConflictException(
          "This request key belongs to a different generation.",
        );
      return publicGeneration(row);
    };
    const previous = await this.db.mediaGeneration.findUnique({ where });
    if (previous) return replay(previous);
    let config: ReturnType<typeof mediaConfiguration>;
    try {
      config = mediaConfiguration(data.request.kind);
    } catch {
      throw new ServiceUnavailableException(
        "Media generation configuration is invalid.",
      );
    }
    if (!config)
      throw new ServiceUnavailableException(
        "This media provider is not configured.",
      );
    const preset = config;
    const checkPreset = (plan: MediaPlan) => {
      try {
        validateMediaPreset(data.request, preset, plan);
      } catch (e) {
        throw new BadRequestException((e as Error).message);
      }
    };
    checkPreset(await this.mediaPlan(org));
    const pricing = mediaPricing(data.request, config);
    const credits = creditPolicy().mode === "credits" ? pricing.credits : 0;
    if (credits > data.maxCredits)
      throw new ConflictException(
        "Accept the current credit quote before generation.",
      );
    try {
      await this.store.ready();
    } catch {
      throw new ServiceUnavailableException(
        "Private media storage is unavailable.",
      );
    }
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${org} FOR UPDATE`;
      const duplicate = await tx.mediaGeneration.findUnique({ where });
      if (duplicate) return replay(duplicate);
      const plan = await this.mediaPlan(org, tx);
      checkPreset(plan);
      await this.assertSourceAssets(tx, org, data.request.sourceAssetIds);
      const active = await tx.mediaGeneration.count({
        where: { organizationId: org, state: { in: [...activeStates] } },
      });
      const daily = await tx.mediaGeneration.count({
        where: {
          organizationId: org,
          createdAt: { gte: new Date(Date.now() - 86400000) },
        },
      });
      if (active >= 4 || daily >= 20)
        throw new HttpException(
          "Generation limit reached: four active jobs and twenty requests per 24 hours.",
          429,
        );
      const target = data.request.target;
      if (target) {
        const content = await tx.contentItem.findFirst({
          where: {
            id: target.contentId,
            organizationId: org,
            status: { not: "ARCHIVED" },
          },
        });
        if (!content) throw new NotFoundException("Target content not found.");
        if (content.revision !== target.revision)
          throw new ConflictException(
            "Target content changed. Refresh it before generating.",
          );
        const scenes = z.array(sceneSchema).parse(content.scenes);
        if (hasDuplicateSceneIds(scenes))
          throw new ConflictException(DUPLICATE_TARGET_SCENES);
        if (!scenes.some((s) => s.id === target.sceneId))
          throw new BadRequestException("Target scene not found.");
      }
      const id = randomUUID();
      const reservation = credits
        ? await reserveCredits(tx, org, `media:${id}`, credits, req.userId)
        : null;
      const row = await tx.mediaGeneration.create({
        data: {
          id,
          organizationId: org,
          actorId: req.userId,
          requestKey: data.requestKey,
          requestHash: hash,
          request: data.request,
          configuration: config,
          quotedCostUsd: pricing.estimatedCostUsd,
          quotedCredits: credits,
          creditReservationId: reservation?.id,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: org,
          actorId: req.userId,
          action: "media_generation.queued",
          entityId: id,
          detail: {
            kind: data.request.kind,
            model: data.request.model,
            rightsConfirmed: true,
            estimatedCostUsd: pricing.estimatedCostUsd,
            credits,
            plan,
            allowedPlans: config.allowedPlans,
            sourceAssetCount: data.request.sourceAssetIds.length,
            preset: mediaPreset(data.request),
          },
        },
      });
      return publicGeneration(row);
    });
  }
  @Post(":id/cancel") @Roles(...writerRoles) async cancel(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
  ) {
    await this.owned(req.organizationId, id);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${req.organizationId} FOR UPDATE`;
      const row = await tx.mediaGeneration.findUniqueOrThrow({ where: { id } });
      if (![...activeStates].includes(row.state as any))
        return publicGeneration(row);
      const queued = row.state === "QUEUED";
      const updated = await tx.mediaGeneration.update({
        where: { id },
        data: {
          cancellationRequestedAt: row.cancellationRequestedAt || new Date(),
          ...(queued
            ? { state: "CANCELED", actualCostUsd: 0, completedAt: new Date() }
            : {}),
        },
      });
      if (queued && row.creditReservationId)
        await settleCredits(
          tx,
          req.organizationId,
          row.creditReservationId,
          0,
          "Canceled before provider submission",
          req.userId,
        );
      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          action: queued
            ? "media_generation.canceled"
            : "media_generation.cancel_requested",
          entityId: id,
        },
      });
      return publicGeneration(updated);
    });
  }
  @Post(":id/attach") @Roles(...writerRoles) async attach(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const { revision } = z
      .object({ revision: z.number().int().positive() })
      .strict()
      .parse(body);
    await this.owned(req.organizationId, id);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${req.organizationId} FOR UPDATE`;
      const job = await tx.mediaGeneration.findUniqueOrThrow({ where: { id } });
      const request = generationRequestSchema.parse(job.request),
        target = request.target;
      if (job.state !== "SUCCEEDED" || !job.assetId || !target)
        throw new ConflictException(
          "A completed generation with a saved scene target is required.",
        );
      if (revision !== target.revision)
        throw new ConflictException(
          "Use the generation's saved target revision. Select its asset manually if content has changed.",
        );
      if (job.attachedRevision)
        return {
          organizationId: req.organizationId,
          generationId: job.id,
          contentId: target.contentId,
          revision: job.attachedRevision,
          alreadyAttached: true,
        };
      const content = await tx.contentItem.findFirst({
        where: {
          id: target.contentId,
          organizationId: req.organizationId,
          revision,
          status: { not: "ARCHIVED" },
        },
      });
      if (!content)
        throw new ConflictException(
          "Content changed after generation. The asset remains in your library; no scene was overwritten.",
        );
      const scenes = z.array(sceneSchema).parse(content.scenes);
      if (hasDuplicateSceneIds(scenes))
        throw new ConflictException(DUPLICATE_TARGET_SCENES);
      const scene = scenes.find((s) => s.id === target.sceneId);
      if (!scene)
        throw new ConflictException("The target scene no longer exists.");
      if (target.component === "narration") scene.audioAssetId = job.assetId;
      else scene.visualAssetId = job.assetId;
      await assertSceneAssets(tx, req.organizationId, scenes);
      const changed = await tx.contentItem.updateMany({
        where: {
          id: content.id,
          organizationId: req.organizationId,
          revision,
          status: { not: "ARCHIVED" },
        },
        data: {
          scenes,
          revision: { increment: 1 },
          status: "DRAFT",
          approvedAt: null,
          approvedBy: null,
        },
      });
      if (!changed.count)
        throw new ConflictException(
          "Content changed. Refresh before attaching media.",
        );
      await tx.renderJob.updateMany({
        where: { contentId: content.id, organizationId: req.organizationId },
        data: { approvedAt: null, approvedBy: null },
      });
      const updated = await tx.contentItem.findUniqueOrThrow({
        where: { id: content.id },
      });
      await tx.contentVersion.create({
        data: {
          contentId: content.id,
          revision: updated.revision,
          actorId: req.userId,
          snapshot: JSON.parse(JSON.stringify(updated)),
        },
      });
      await tx.mediaGeneration.update({
        where: { id },
        data: { attachedRevision: updated.revision },
      });
      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          action: "media_generation.attached",
          entityId: id,
          detail: {
            contentId: content.id,
            revision: updated.revision,
            sceneId: target.sceneId,
            component: target.component,
            assetId: job.assetId,
          },
        },
      });
      return {
        organizationId: req.organizationId,
        generationId: job.id,
        contentId: content.id,
        revision: updated.revision,
        alreadyAttached: false,
      };
    });
  }
}
@Module({ imports: [AssetsModule], controllers: [GeneratedMediaController] })
export class GeneratedMediaModule {}
