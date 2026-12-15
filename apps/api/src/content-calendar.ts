import { NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { draftSchema } from "../../../packages/core/ai";
import { checkContent } from "../../../packages/core/content";
import {
  CONTENT_CALENDAR_STATUSES,
  contentCalendarQuerySchema,
  findForbiddenContentCalendarFields,
  resolveContentCalendarWindow,
  summarizeContentCalendarReadiness,
  type ContentCalendarStatus,
} from "../../../packages/core/content-calendar";
import { currentClaimPolicy } from "./claim-reviews";
import { Db, parse } from "./common";

const ACTIVE_SCHEDULE_STATUSES = new Set(["SCHEDULED", "CLAIMED"]);

export async function queryWorkspaceContentCalendar(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
) {
  const query = parse(contentCalendarQuerySchema, rawQuery);
  const window = resolveContentCalendarWindow(query, now);

  if (query.campaignId) {
    const campaign = await db.campaign.findFirst({
      where: { id: query.campaignId, organizationId },
      select: { id: true },
    });
    if (!campaign) {
      throw new NotFoundException("Campaign not found.");
    }
  }

  const windowScheduleFilter = {
    organizationId,
    dueAt: { gte: window.startAt, lte: window.endAt },
  };

  const where = {
    organizationId,
    ...(query.campaignId ? { campaignId: query.campaignId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.platform ? { platform: query.platform } : {}),
    OR: [
      { plannedAt: { gte: window.startAt, lte: window.endAt } },
      {
        publicationIntents: {
          some: {
            organizationId,
            schedule: { is: windowScheduleFilter },
          },
        },
      },
    ],
  };

  const cursorValid = query.cursor
    ? Boolean(
        await db.contentItem.findFirst({
          where: { id: query.cursor, ...where },
          select: { id: true },
        }),
      )
    : true;

  const [totalInWindow, [scheduled], statusGroups, rows] = await Promise.all([
    db.contentItem.count({ where }),
    // Historical schedules keep an item discoverable, but only the current
    // revision counts as scheduled. Compare across tables before pagination.
    db.$queryRaw<{ count: number }[]>(Prisma.sql`
        SELECT COUNT(DISTINCT c.id)::int AS count
        FROM "ContentItem" c
        JOIN "PublicationIntent" i ON i."contentId" = c.id
          AND i."organizationId" = c."organizationId" AND i."contentRevision" = c.revision
        JOIN "PublicationSchedule" s ON s."intentId" = i.id
          AND s."organizationId" = c."organizationId"
        WHERE c."organizationId" = ${organizationId}
          AND s."dueAt" BETWEEN ${window.startAt} AND ${window.endAt}
          AND s.status IN ('SCHEDULED', 'CLAIMED', 'CONFIRMED')
          ${query.campaignId ? Prisma.sql`AND c."campaignId" = ${query.campaignId}` : Prisma.empty}
          ${query.status ? Prisma.sql`AND c.status = ${query.status}::"ContentStatus"` : Prisma.empty}
          ${query.platform ? Prisma.sql`AND c.platform = ${query.platform}` : Prisma.empty}
      `),
    db.contentItem.groupBy({
      by: ["status"],
      where,
      _count: { _all: true },
    }),
    cursorValid
      ? db.contentItem.findMany({
          where,
          ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
          take: query.take + 1,
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            campaignId: true,
            campaign: { select: { name: true } },
            title: true,
            platform: true,
            format: true,
            hook: true,
            body: true,
            cta: true,
            scenes: true,
            status: true,
            revision: true,
            plannedAt: true,
            approvedAt: true,
            createdAt: true,
            updatedAt: true,
            claimReviews: {
              select: { contentRevision: true },
            },
            renders: {
              where: { organizationId },
              select: {
                contentRevision: true,
                status: true,
                approvedAt: true,
              },
            },
            publicationIntents: {
              where: { organizationId },
              select: {
                contentRevision: true,
                status: true,
                schedule: {
                  select: {
                    organizationId: true,
                    dueAt: true,
                    status: true,
                  },
                },
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const byStatus = Object.fromEntries(
    CONTENT_CALENDAR_STATUSES.map((status) => [status, 0]),
  ) as Record<ContentCalendarStatus, number>;
  for (const group of statusGroups) {
    byStatus[group.status as ContentCalendarStatus] = group._count._all;
  }

  const hasMore = rows.length > query.take;
  const pageRows = hasMore ? rows.slice(0, query.take) : rows;
  const nextCursor = hasMore ? pageRows[pageRows.length - 1]!.id : null;

  const items = await Promise.all(
    pageRows.map(async (row) => {
      const parsedDraft = draftSchema.strip().safeParse(row);
      const structuralChecksPassed = parsedDraft.success
        ? checkContent(parsedDraft.data).passed
        : false;
      const claimPolicy = parsedDraft.success
        ? await currentClaimPolicy(db, organizationId, row, now)
        : { claims: [], complete: false };
      const hasClaimReviewRow = row.claimReviews.some(
        (review) => review.contentRevision === row.revision,
      );
      const hasApprovedRenderForRevision = row.renders.some(
        (render) =>
          render.contentRevision === row.revision &&
          render.status === "SUCCEEDED" &&
          render.approvedAt !== null,
      );
      const currentIntents = row.publicationIntents.filter(
        (intent) => intent.contentRevision === row.revision,
      );
      const hasPreparedIntent = currentIntents.some(
        (intent) => intent.status === "PREPARED",
      );
      const schedules = currentIntents
        .map((intent) => intent.schedule)
        .filter(
          (schedule): schedule is NonNullable<typeof schedule> =>
            schedule?.organizationId === organizationId,
        );
      const activeSchedules = schedules.filter((s) =>
        ACTIVE_SCHEDULE_STATUSES.has(s.status),
      );
      const confirmedScheduleCount = schedules.filter(
        (s) => s.status === "CONFIRMED",
      ).length;
      const earliestWindowSchedule = schedules
        .filter(
          (s) =>
            s.dueAt >= window.startAt &&
            s.dueAt <= window.endAt &&
            (ACTIVE_SCHEDULE_STATUSES.has(s.status) ||
              s.status === "CONFIRMED" ||
              s.status === "NEEDS_REVIEW"),
        )
        .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())[0];

      const readiness = summarizeContentCalendarReadiness({
        status: row.status,
        structuralChecksPassed,
        detectedClaimCount: claimPolicy.claims.length,
        claimReviewComplete: claimPolicy.complete,
        hasClaimReviewRow,
        hasPreparedIntent,
        activeScheduleCount: activeSchedules.length,
        confirmedScheduleCount,
      });

      return {
        id: row.id,
        title: row.title,
        platform: row.platform,
        format: row.format,
        status: row.status,
        revision: row.revision,
        campaignId: row.campaignId,
        campaignName: row.campaign?.name ?? null,
        plannedAt: row.plannedAt ? row.plannedAt.toISOString() : null,
        scheduledFor: earliestWindowSchedule
          ? earliestWindowSchedule.dueAt.toISOString()
          : null,
        scheduleStatus: earliestWindowSchedule
          ? earliestWindowSchedule.status
          : null,
        approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
        structuralChecksPassed,
        detectedClaimCount: claimPolicy.claims.length,
        hasApprovedRenderForRevision,
        hasPreparedIntent,
        ...readiness,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    }),
  );

  const response = {
    readOnly: true as const,
    window: { startDate: window.startDate, endDate: window.endDate },
    summary: {
      totalInWindow,
      scheduledInWindowCount: scheduled.count,
      byStatus,
    },
    take: query.take,
    nextCursor,
    items,
  };

  if (findForbiddenContentCalendarFields(response).length > 0) {
    throw new Error(
      "Calendar projection unexpectedly included sensitive fields.",
    );
  }

  return response;
}
