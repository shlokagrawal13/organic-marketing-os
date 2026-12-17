import {
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Response } from "express";
import { AuthedRequest, Db, Roles, TenantGuard, parse } from "./common";
import {
  creditPolicy,
  creditsLowThreshold,
} from "../../../packages/core/credits";
import {
  EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
  buildCommandCenterAlerts,
  canViewOperationalTelemetry,
  computeWorkspaceOnboardingProgress,
  resolveWorkspaceTodayBounds,
} from "../../../packages/core/onboarding";
import {
  TIME_SAVED_BENCHMARKS,
  TIME_SAVED_ROLES,
  buildTimeSavedReport,
  computeManualMinutesForRender,
  computeMeasuredOsMinutes,
  resolveTimeSavedWindow,
  serializeTimeSavedCsvReport,
  timeSavedExportQuerySchema,
  timeSavedQuerySchema,
  type RawTimeSavedEvent,
  type TimeSavedCampaignMetadata,
  type TimeSavedContentMetadata,
  type TimeSavedEventKind,
} from "../../../packages/core/time-saved";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SOURCE_RECORDS = 10000;
const DAY_MS = 24 * 60 * 60 * 1000;

function extractUuidField(obj: unknown, key: string): string | null {
  if (!obj || typeof obj !== "object") return null;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === "string" && UUID_RE.test(val) ? val : null;
}

function extractMediaKindAndContent(request: unknown): {
  kind: TimeSavedEventKind;
  contentId: string | null;
} {
  if (!request || typeof request !== "object") {
    return { kind: "media_image", contentId: null };
  }
  const r = request as Record<string, unknown>;
  const rawKind = r.kind;
  const kind: TimeSavedEventKind =
    rawKind === "voice"
      ? "media_voice"
      : rawKind === "video"
        ? "media_video"
        : "media_image";
  const target = r.target;
  const contentId = extractUuidField(target, "contentId");
  return { kind, contentId };
}

@Injectable()
export class ValueService {
  constructor(private db: Db) {}

  private async fetchWorkspaceAutomationInputs(organizationId: string) {
    const [
      org,
      aiJobs,
      mediaGenerations,
      renderJobs,
      schedules,
      contentRows,
      campaignRows,
    ] = await Promise.all([
      this.db.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true, timezone: true },
      }),
      this.db.aIJob.findMany({
        where: { organizationId, status: "SUCCEEDED" },
        select: {
          id: true,
          task: true,
          input: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: MAX_SOURCE_RECORDS,
      }),
      this.db.mediaGeneration.findMany({
        where: { organizationId, state: "SUCCEEDED" },
        select: {
          id: true,
          request: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: MAX_SOURCE_RECORDS,
      }),
      this.db.renderJob.findMany({
        where: { organizationId, status: "SUCCEEDED" },
        select: {
          id: true,
          contentId: true,
          totalScenes: true,
          reusedScenes: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: MAX_SOURCE_RECORDS,
      }),
      this.db.publicationSchedule.findMany({
        where: { organizationId, status: "CONFIRMED" },
        select: {
          id: true,
          claimedAt: true,
          completedAt: true,
          dueAt: true,
          createdAt: true,
          intent: { select: { contentId: true } },
        },
        orderBy: { createdAt: "desc" },
        take: MAX_SOURCE_RECORDS,
      }),
      this.db.contentItem.findMany({
        where: { organizationId },
        select: {
          id: true,
          title: true,
          platform: true,
          status: true,
          campaignId: true,
          campaign: { select: { name: true } },
        },
      }),
      this.db.campaign.findMany({
        where: { organizationId },
        select: { id: true, name: true, goal: true },
      }),
    ]);

    if (!org) throw new NotFoundException("Workspace not found.");

    const contents = new Map<string, TimeSavedContentMetadata>();
    for (const c of contentRows) {
      contents.set(c.id, {
        id: c.id,
        title: c.title,
        platform: c.platform,
        status: c.status,
        campaignId: c.campaignId,
        campaignName: c.campaign?.name ?? null,
        archivedAt: c.status === "ARCHIVED" ? new Date(0) : null,
      });
    }

    const campaigns = new Map<string, TimeSavedCampaignMetadata>();
    for (const camp of campaignRows) {
      campaigns.set(camp.id, {
        id: camp.id,
        name: camp.name,
        goal: camp.goal,
      });
    }

    const events: RawTimeSavedEvent[] = [];

    for (const job of aiJobs) {
      const kind: TimeSavedEventKind =
        job.task === "strategy"
          ? "ai_strategy"
          : job.task === "scene"
            ? "ai_scene"
            : "ai_content";
      const contentId =
        extractUuidField(job.input, "contentId") ??
        extractUuidField(
          (job.input as Record<string, unknown> | null)?.scene,
          "contentId",
        );
      const campaignId = extractUuidField(job.input, "campaignId");
      events.push({
        kind,
        occurredAt: job.completedAt ?? job.createdAt,
        estimatedManualMinutes: TIME_SAVED_BENCHMARKS[kind].baseManualMinutes,
        measuredOsMinutes: computeMeasuredOsMinutes(
          job.startedAt,
          job.completedAt,
        ),
        contentId: contentId && contents.has(contentId) ? contentId : null,
        campaignId: campaignId && campaigns.has(campaignId) ? campaignId : null,
      });
    }

    for (const media of mediaGenerations) {
      const { kind, contentId } = extractMediaKindAndContent(media.request);
      events.push({
        kind,
        occurredAt: media.completedAt ?? media.createdAt,
        estimatedManualMinutes: TIME_SAVED_BENCHMARKS[kind].baseManualMinutes,
        measuredOsMinutes: computeMeasuredOsMinutes(
          media.startedAt,
          media.completedAt,
        ),
        contentId: contentId && contents.has(contentId) ? contentId : null,
      });
    }

    for (const render of renderJobs) {
      events.push({
        kind: "video_render",
        occurredAt: render.completedAt ?? render.createdAt,
        estimatedManualMinutes: computeManualMinutesForRender(
          render.totalScenes,
          render.reusedScenes,
        ),
        measuredOsMinutes: computeMeasuredOsMinutes(
          render.startedAt,
          render.completedAt,
        ),
        reusedScenes: Math.max(0, render.reusedScenes),
        contentId: contents.has(render.contentId) ? render.contentId : null,
      });
    }

    for (const sched of schedules) {
      events.push({
        kind: "scheduled_publish",
        occurredAt: sched.completedAt ?? sched.dueAt ?? sched.createdAt,
        estimatedManualMinutes:
          TIME_SAVED_BENCHMARKS.scheduled_publish.baseManualMinutes,
        measuredOsMinutes: computeMeasuredOsMinutes(
          sched.claimedAt ?? sched.dueAt,
          sched.completedAt,
        ),
        contentId: contents.has(sched.intent.contentId)
          ? sched.intent.contentId
          : null,
      });
    }

    return { org, events, contents, campaigns };
  }

  async getTimeSaved(organizationId: string, rawQuery: unknown) {
    const query = parse(timeSavedQuerySchema, rawQuery);
    const now = new Date();
    const window = resolveTimeSavedWindow(query, now);
    const { org, events, contents, campaigns } =
      await this.fetchWorkspaceAutomationInputs(organizationId);

    return buildTimeSavedReport({
      organizationId: org.id,
      organizationName: org.name,
      timezone: org.timezone,
      events,
      contents,
      campaigns,
      window,
      pagination: {
        q: query.q,
        contentSkip: query.contentSkip,
        contentTake: query.contentTake,
        campaignSkip: query.campaignSkip,
        campaignTake: query.campaignTake,
      },
      now,
    });
  }

  async exportTimeSaved(
    organizationId: string,
    actorId: string,
    rawQuery: unknown,
  ) {
    const query = parse(timeSavedExportQuerySchema, rawQuery);
    const now = new Date();
    const window = resolveTimeSavedWindow(query, now);
    const { org, events, contents, campaigns } =
      await this.fetchWorkspaceAutomationInputs(organizationId);

    const report = buildTimeSavedReport({
      organizationId: org.id,
      organizationName: org.name,
      timezone: org.timezone,
      events,
      contents,
      campaigns,
      window,
      pagination: {
        q: query.q,
        contentSkip: query.contentSkip,
        contentTake: query.contentTake,
        campaignSkip: query.campaignSkip,
        campaignTake: query.campaignTake,
      },
      now,
    });

    const filename = `time-saved-${report.window.startDay}-to-${report.window.endDay}.${query.format}`;
    const body =
      query.format === "csv"
        ? serializeTimeSavedCsvReport(report, query.scope)
        : JSON.stringify(report, null, 2);

    await this.db.auditLog.create({
      data: {
        organizationId,
        actorId,
        action: "time_saved.exported",
        detail: {
          format: query.format,
          scope: query.scope,
          startDay: report.window.startDay,
          endDay: report.window.endDay,
        },
      },
    });

    return {
      filename,
      contentType:
        query.format === "csv"
          ? "text/csv; charset=utf-8"
          : "application/json; charset=utf-8",
      body,
    };
  }

  async getCommandCenter(organizationId: string, role: AuthedRequest["role"]) {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);
    const expiringCutoff = new Date(now.getTime() + 48 * 60 * 60 * 1000);

    const org = await this.db.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, timezone: true },
    });
    if (!org) throw new NotFoundException("Workspace not found.");

    const today = resolveWorkspaceTodayBounds(org.timezone, now);

    const [
      brand,
      activeConnectionCount,
      connectionAttentionCount,
      succeededStrategyCount,
      approvedStrategyCount,
      inFlightStrategyCount,
      contentCount,
      approvedContentCount,
      inReviewContentCount,
      aiAwaitingReviewCount,
      approvedRenderCount,
      preparedIntentsCount,
      scheduledAllCount,
      confirmedPublicationCount,
      unknownAttemptCount,
      needsReviewScheduleCount,
      failedAi7d,
      failedMedia7d,
      failedRender7d,
      creditAccount,
      todaysSchedules,
      readyContents,
      plannedTodayCount,
    ] = await Promise.all([
      this.db.brandBrain.findUnique({
        where: { organizationId },
        select: {
          profile: true,
          creativeDna: true,
          revision: true,
          updatedAt: true,
        },
      }),
      this.db.socialConnection.count({
        where: { organizationId, revokedAt: null },
      }),
      this.db.socialConnection.count({
        where: {
          organizationId,
          revokedAt: null,
          OR: [
            { refreshPendingAt: { not: null } },
            { tokenExpiresAt: { lt: expiringCutoff } },
          ],
        },
      }),
      this.db.aIJob.count({
        where: { organizationId, task: "strategy", status: "SUCCEEDED" },
      }),
      this.db.aIAgentRun.count({
        where: { organizationId, task: "strategy", state: "APPROVED" },
      }),
      this.db.aIJob.count({
        where: {
          organizationId,
          task: "strategy",
          status: { in: ["QUEUED", "RUNNING"] },
        },
      }),
      this.db.contentItem.count({
        where: { organizationId, status: { not: "ARCHIVED" } },
      }),
      this.db.contentItem.count({
        where: { organizationId, status: "APPROVED" },
      }),
      this.db.contentItem.count({
        where: { organizationId, status: "REVIEW" },
      }),
      this.db.aIAgentRun.count({
        where: { organizationId, state: "AWAITING_REVIEW" },
      }),
      this.db.renderJob.count({
        where: {
          organizationId,
          status: "SUCCEEDED",
          approvedAt: { not: null },
        },
      }),
      this.db.publicationIntent.count({
        where: { organizationId, status: "PREPARED" },
      }),
      this.db.publicationSchedule.count({
        where: { organizationId, status: { in: ["SCHEDULED", "CLAIMED"] } },
      }),
      this.db.publicationAttempt.count({
        where: { organizationId, status: "CONFIRMED" },
      }),
      this.db.publicationAttempt.count({
        where: { organizationId, status: "UNKNOWN" },
      }),
      this.db.publicationSchedule.count({
        where: { organizationId, status: "NEEDS_REVIEW" },
      }),
      this.db.aIJob.count({
        where: {
          organizationId,
          status: "FAILED",
          createdAt: { gte: sevenDaysAgo },
        },
      }),
      this.db.mediaGeneration.count({
        where: {
          organizationId,
          state: "FAILED",
          createdAt: { gte: sevenDaysAgo },
        },
      }),
      this.db.renderJob.count({
        where: {
          organizationId,
          status: "FAILED",
          createdAt: { gte: sevenDaysAgo },
        },
      }),
      this.db.creditAccount.findUnique({
        where: { organizationId },
        select: { available: true },
      }),
      this.db.publicationSchedule.findMany({
        where: {
          organizationId,
          dueAt: { gte: today.todayStartUtc, lt: today.todayEndUtc },
        },
        select: {
          id: true,
          dueAt: true,
          status: true,
          intent: {
            select: {
              id: true,
              platform: true,
              content: { select: { id: true, title: true } },
            },
          },
        },
        orderBy: { dueAt: "asc" },
        take: 6,
      }),
      this.db.contentItem.findMany({
        where: { organizationId, status: "APPROVED" },
        select: {
          id: true,
          title: true,
          platform: true,
          revision: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: "desc" },
        take: 5,
      }),
      this.db.contentItem.count({
        where: {
          organizationId,
          status: { not: "ARCHIVED" },
          plannedAt: { gte: today.todayStartUtc, lt: today.todayEndUtc },
        },
      }),
    ]);

    const onboarding = computeWorkspaceOnboardingProgress({
      profile: (brand?.profile as Record<string, unknown> | undefined) ?? null,
      creativeDna:
        (brand?.creativeDna as Record<string, unknown> | undefined) ?? null,
      activeConnectionCount,
      succeededStrategyCount,
      approvedStrategyCount,
      inFlightStrategyCount,
      contentCount,
      approvedContentCount,
      preparedIntentsCount,
      scheduledCount: scheduledAllCount,
      confirmedPublicationCount,
    });

    const policy = creditPolicy();
    const lowThreshold = creditsLowThreshold();
    const alerts = buildCommandCenterAlerts({
      role,
      unknownAttemptCount,
      needsReviewScheduleCount,
      failedAi7d,
      failedMedia7d,
      failedRender7d,
      connectionAttentionCount,
      creditMode: policy.mode,
      creditAvailable: creditAccount?.available ?? 0,
      creditLowThreshold: lowThreshold,
      onboarding,
    });

    let timeSavedSnapshot: Record<string, unknown>;
    if (canViewOperationalTelemetry(role)) {
      const timeReport = await this.getTimeSaved(organizationId, { days: 30 });
      timeSavedSnapshot = {
        availableForRole: true,
        benchmarkVersion: timeReport.benchmarkVersion,
        window: timeReport.window,
        current: timeReport.summary.current,
        comparison: timeReport.summary.comparison,
        historical: timeReport.summary.historical,
      };
    } else {
      timeSavedSnapshot = {
        availableForRole: false,
        reason:
          "Time saved operational telemetry is available to workspace staff roles only.",
      };
    }

    return {
      readOnly: true,
      organizationId: org.id,
      organizationName: org.name,
      today: {
        timezone: today.timezone,
        localDate: today.localDate,
      },
      onboarding,
      todaysPlan: {
        scheduledTodayCount: todaysSchedules.length,
        plannedTodayCount,
        contentInReviewCount: canViewOperationalTelemetry(role)
          ? inReviewContentCount
          : 0,
        aiAwaitingReviewCount: canViewOperationalTelemetry(role)
          ? aiAwaitingReviewCount
          : 0,
        schedules: todaysSchedules.map((s) => ({
          id: s.id,
          dueAt: s.dueAt.toISOString(),
          status: s.status,
          platform: s.intent.platform,
          contentId: s.intent.content.id,
          contentTitle: s.intent.content.title,
        })),
      },
      contentReady: {
        approvedContentCount,
        approvedRenderCount,
        preparedIntentsCount,
        items: readyContents.map((c) => ({
          id: c.id,
          title: c.title,
          platform: c.platform,
          revision: c.revision,
          updatedAt: c.updatedAt.toISOString(),
        })),
      },
      alerts,
      timeSaved: timeSavedSnapshot,
      externalMetrics: {
        available: false,
        reason: EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
      },
    };
  }
}

@Controller("workspaces/:organizationId")
@UseGuards(TenantGuard)
export class ValueController {
  constructor(private service: ValueService) {}

  @Get("time-saved")
  @Roles(...TIME_SAVED_ROLES)
  timeSaved(@Req() req: AuthedRequest, @Query() query: unknown) {
    return this.service.getTimeSaved(req.organizationId, query);
  }

  @Get("time-saved/export")
  @Roles(...TIME_SAVED_ROLES)
  async exportTimeSaved(
    @Req() req: AuthedRequest,
    @Query() query: unknown,
    @Res() res: Response,
  ) {
    const result = await this.service.exportTimeSaved(
      req.organizationId,
      req.userId,
      query,
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${result.filename}"`,
    );
    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(result.body);
  }

  @Get("command-center")
  commandCenter(@Req() req: AuthedRequest) {
    return this.service.getCommandCenter(req.organizationId, req.role);
  }
}

@Module({
  controllers: [ValueController],
  providers: [ValueService],
  exports: [ValueService],
})
export class ValueModule {}
