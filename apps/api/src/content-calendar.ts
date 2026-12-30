import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { checkContent } from "../../../packages/core/content";
import {
  CONTENT_CALENDAR_STATUSES,
  contentCalendarPlanSchema,
  contentCalendarQuerySchema,
  findForbiddenContentCalendarFields,
  matchesContentCalendarFilters,
  resolveContentCalendarWindow,
  summarizeCalendarPublicationState,
  summarizeContentCalendarReadiness,
  type ContentCalendarScheduleEvidence,
  type ContentCalendarStatus,
  type ContentCalendarQuery,
} from "../../../packages/core/content-calendar";
import { readCalendarDraft, isCurrentClaimEvidence } from "./claim-reviews";
import { Db, idSchema, parse } from "./common";

const ACTIVE_SCHEDULE_STATUSES = new Set(["SCHEDULED", "CLAIMED"]);
const SCHEDULED_SUMMARY_STATUSES = new Set([
  "SCHEDULED",
  "CLAIMED",
  "CONFIRMED",
]);
const FILTER_SCAN_CHUNK_SIZE = 100;

// The campaign foreign key alone does not enforce workspace ownership.
// Keep the alternatives inside AND so callers can add their own window OR.
export function contentWorkspaceScope(organizationId: string) {
  return {
    organizationId,
    AND: {
      OR: [{ campaignId: null }, { campaign: { is: { organizationId } } }],
    },
  } satisfies Prisma.ContentItemWhereInput;
}

const contentCalendarRowSelect = {
  id: true,
  campaignId: true,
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
} as const;

type CalendarDbRow = {
  id: string;
  campaignId: string | null;
  title: string;
  platform: string;
  format: string;
  hook: string;
  body: string;
  cta: string;
  scenes: unknown;
  status: ContentCalendarStatus;
  revision: number;
  plannedAt: Date | null;
  approvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type CalendarIntent = {
  contentRevision: number;
  status: string;
  attempt: {
    organizationId: string;
    contentId: string;
    contentRevision: number;
    status: string;
    completedAt: Date | null;
  } | null;
  schedule: {
    organizationId: string;
    dueAt: Date;
    status: string;
  } | null;
};

async function historicalSchedulesByItem(
  db: Prisma.TransactionClient,
  organizationId: string,
  items: Array<{ id: string; revision: number }>,
  window: { startAt: Date; endAt: Date },
) {
  const byItem = new Map<string, ContentCalendarScheduleEvidence[]>();
  const eligible = items.filter((item) => item.revision > 1);
  if (!eligible.length) return byItem;
  for (const item of eligible) byItem.set(item.id, []);
  const history = await db.$queryRaw<
    Array<{
      contentId: string;
      contentRevision: number;
      dueAt: Date;
      scheduleStatus: string;
      attemptStatus: string | null;
      attemptCompletedAt: Date | null;
    }>
  >`
    SELECT page.id AS "contentId", h."contentRevision", h."dueAt", h."scheduleStatus",
           a.status::text AS "attemptStatus", a."completedAt" AS "attemptCompletedAt"
    FROM (VALUES ${Prisma.join(eligible.map((item) => Prisma.sql`(${item.id}::text, ${item.revision}::int)`))}) AS page(id, revision)
    CROSS JOIN LATERAL (
      SELECT i.id, i."contentRevision", s."dueAt", s.status::text AS "scheduleStatus"
      FROM "PublicationIntent" i
      JOIN "PublicationSchedule" s ON s."intentId" = i.id AND s."organizationId" = i."organizationId"
      WHERE i."organizationId" = ${organizationId} AND i."contentId" = page.id
        AND i."contentRevision" BETWEEN 1 AND page.revision - 1
      ORDER BY i."contentRevision" DESC, s."dueAt" DESC, i.id
      LIMIT 10
    ) h
    LEFT JOIN "PublicationAttempt" a ON a."intentId" = h.id
      AND a."organizationId" = ${organizationId} AND a."contentId" = page.id
      AND a."contentRevision" = h."contentRevision"
    ORDER BY page.id, h."contentRevision" DESC, h."dueAt" DESC, h.id
  `;
  for (const { contentId, dueAt, attemptCompletedAt, ...fields } of history) {
    byItem.get(contentId)!.push({
      ...fields,
      dueAt: dueAt.toISOString(),
      attemptCompletedAt: attemptCompletedAt?.toISOString() ?? null,
      matchesWindow: dueAt >= window.startAt && dueAt <= window.endAt,
      evidenceScope: "HISTORICAL_REVISION",
    });
  }
  return byItem;
}

async function publicationEvidenceByItem(
  db: Prisma.TransactionClient,
  organizationId: string,
  rows: CalendarDbRow[],
  window: { startAt: Date; endAt: Date },
  includeHistory: boolean,
) {
  const evidence = new Map<
    string,
    { current: CalendarIntent[]; history: ContentCalendarScheduleEvidence[] }
  >();
  if (!rows.length) return evidence;
  for (const row of rows) evidence.set(row.id, { current: [], history: [] });
  // Keep every current intent for exact readiness and duplicate schedule counts.
  // Join PublicationSchedule and PublicationAttempt (both @unique on intentId)
  // in one round-trip instead of three separate Prisma relation selects.
  const [currentRows, historyByItem] = await Promise.all([
    db.$queryRaw<
      Array<{
        contentId: string;
        contentRevision: number;
        intentStatus: string;
        scheduleOrganizationId: string | null;
        scheduleDueAt: Date | null;
        scheduleStatus: string | null;
        attemptOrganizationId: string | null;
        attemptContentId: string | null;
        attemptContentRevision: number | null;
        attemptStatus: string | null;
        attemptCompletedAt: Date | null;
      }>
    >`
      SELECT i."contentId",
             i."contentRevision",
             i.status::text AS "intentStatus",
             s."organizationId" AS "scheduleOrganizationId",
             s."dueAt" AS "scheduleDueAt",
             s.status::text AS "scheduleStatus",
             a."organizationId" AS "attemptOrganizationId",
             a."contentId" AS "attemptContentId",
             a."contentRevision" AS "attemptContentRevision",
             a.status::text AS "attemptStatus",
             a."completedAt" AS "attemptCompletedAt"
      FROM (VALUES ${Prisma.join(rows.map((row) => Prisma.sql`(${row.id}::text, ${row.revision}::int)`))}) AS page(id, revision)
      JOIN "PublicationIntent" i
        ON i."organizationId" = ${organizationId}
       AND i."contentId" = page.id
       AND i."contentRevision" = page.revision
      LEFT JOIN "PublicationSchedule" s
        ON s."intentId" = i.id
       AND s."organizationId" = i."organizationId"
      LEFT JOIN "PublicationAttempt" a
        ON a."intentId" = i.id
       AND a."organizationId" = i."organizationId"
      ORDER BY i.id ASC
    `,
    includeHistory
      ? historicalSchedulesByItem(db, organizationId, rows, window)
      : Promise.resolve(new Map<string, ContentCalendarScheduleEvidence[]>()),
  ]);
  for (const row of currentRows) {
    evidence.get(row.contentId)!.current.push({
      contentRevision: row.contentRevision,
      status: row.intentStatus,
      schedule:
        row.scheduleOrganizationId !== null &&
        row.scheduleDueAt !== null &&
        row.scheduleStatus !== null
          ? {
              organizationId: row.scheduleOrganizationId,
              dueAt: row.scheduleDueAt,
              status: row.scheduleStatus,
            }
          : null,
      attempt:
        row.attemptOrganizationId !== null &&
        row.attemptContentId !== null &&
        row.attemptContentRevision !== null &&
        row.attemptStatus !== null
          ? {
              organizationId: row.attemptOrganizationId,
              contentId: row.attemptContentId,
              contentRevision: row.attemptContentRevision,
              status: row.attemptStatus,
              completedAt: row.attemptCompletedAt,
            }
          : null,
    });
  }
  for (const [contentId, history] of historyByItem) {
    evidence.get(contentId)!.history = history;
  }
  return evidence;
}

async function attachCampaignNames(
  db: Prisma.TransactionClient,
  organizationId: string,
  entries: Awaited<ReturnType<typeof projectCalendarRows>>,
) {
  const campaignIds = [
    ...new Set(
      entries
        .map((entry) => entry.item.campaignId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  if (!campaignIds.length) return;
  const campaigns = await db.campaign.findMany({
    where: { organizationId, id: { in: campaignIds } },
    select: { id: true, name: true },
  });
  const byId = new Map(campaigns.map((c) => [c.id, c.name]));
  for (const entry of entries) {
    entry.item.campaignName = entry.item.campaignId
      ? (byId.get(entry.item.campaignId) ?? null)
      : null;
  }
}

async function attachHistoricalSchedules(
  db: Prisma.TransactionClient,
  organizationId: string,
  entries: Awaited<ReturnType<typeof projectCalendarRows>>,
  window: { startAt: Date; endAt: Date },
) {
  const historyByItem = await historicalSchedulesByItem(
    db,
    organizationId,
    entries.map((entry) => ({
      id: entry.item.id,
      revision: entry.item.revision,
    })),
    window,
  );
  for (const entry of entries) {
    const history = historyByItem.get(entry.item.id);
    if (!history) continue;
    entry.item.historicalSchedules = history;
    entry.item.hasHistoricalSchedules = history.length > 0;
    entry.item.publicationEvidence = summarizeCalendarPublicationState({
      revision: entry.item.revision,
      scheduledFor: entry.item.scheduledFor,
      scheduleStatus: entry.item.scheduleStatus,
      currentAttemptStatus: entry.item.currentAttemptStatus,
      historicalSchedules: history,
    });
  }
}

// Render approvals are display evidence only. They never affect readiness,
// filters, summary counts or the ordered result version. Read them for the
// returned page in the same snapshot, even when filters scan many chunks.
async function calendarPageItems(
  db: Prisma.TransactionClient,
  organizationId: string,
  entries: Awaited<ReturnType<typeof projectCalendarRows>>,
) {
  if (!entries.length) return [];
  const approved = await db.renderJob.groupBy({
    by: ["contentId", "contentRevision"],
    where: {
      organizationId,
      status: "SUCCEEDED",
      approvedAt: { not: null },
      OR: entries.map(({ item }) => ({
        contentId: item.id,
        contentRevision: item.revision,
      })),
    },
  });
  const revisions = new Map(
    approved.map((row) => [row.contentId, row.contentRevision]),
  );
  return entries.map(({ item }) => ({
    ...item,
    hasApprovedRenderForRevision: revisions.get(item.id) === item.revision,
  }));
}

async function projectCalendarRows(
  db: Prisma.TransactionClient,
  organizationId: string,
  rows: CalendarDbRow[],
  window: { startAt: Date; endAt: Date },
  now: Date,
  includeHistory: boolean,
) {
  if (!rows.length) return [];
  const prepared = rows.map((row) => {
    const parsed = readCalendarDraft(row);
    return {
      row,
      structuralChecksPassed:
        parsed !== null && checkContent(parsed.draft).passed,
      policy: parsed?.policy ?? null,
    };
  });
  const pairs = prepared
    .filter(({ policy }) => policy?.claims.length)
    .map(({ row }) => ({ contentId: row.id, contentRevision: row.revision }));
  // One tenant-bound read per page or scan chunk. Do not load historical resolutions.
  const [publication, reviews] = await Promise.all([
    publicationEvidenceByItem(db, organizationId, rows, window, includeHistory),
    pairs.length
      ? db.contentClaimReview.findMany({
          where: { organizationId, OR: pairs },
          select: {
            organizationId: true,
            contentId: true,
            contentRevision: true,
            policyVersion: true,
            claimSetFingerprint: true,
            resolutions: true,
          },
        })
      : [],
  ]);
  const byContent = new Map(
    reviews.map((review) => [review.contentId, review]),
  );
  return prepared.map(({ row, structuralChecksPassed, policy }) => {
    const candidate = byContent.get(row.id);
    const review =
      candidate?.organizationId === organizationId &&
      candidate.contentRevision === row.revision
        ? candidate
        : null;
    const claimPolicy = {
      claims: policy?.claims ?? [],
      complete:
        !!policy &&
        (!policy.claims.length ||
          isCurrentClaimEvidence(policy, organizationId, review, now)),
    };
    return projectCalendarRow(
      row,
      organizationId,
      window,
      structuralChecksPassed,
      claimPolicy,
      !!review,
      publication.get(row.id)!.current,
      publication.get(row.id)!.history,
    );
  });
}

function projectCalendarRow(
  row: CalendarDbRow,
  organizationId: string,
  window: { startAt: Date; endAt: Date },
  structuralChecksPassed: boolean,
  claimPolicy: { claims: readonly unknown[]; complete: boolean },
  hasClaimReviewRow: boolean,
  publicationIntents: CalendarIntent[],
  historicalSchedules: ContentCalendarScheduleEvidence[],
) {
  const intents = publicationIntents.map((intent) => {
    const attempt = intent.attempt;
    return attempt &&
      (attempt.organizationId !== organizationId ||
        attempt.contentId !== row.id ||
        attempt.contentRevision !== intent.contentRevision)
      ? { ...intent, attempt: null }
      : intent;
  });
  const currentIntents = intents.filter(
    (intent) => intent.contentRevision === row.revision,
  );
  const hasPreparedIntent = currentIntents.some(
    (intent) => intent.status === "PREPARED",
  );
  const schedules = currentIntents
    .map((intent) => ({
      schedule: intent.schedule,
      attempt: intent.attempt,
    }))
    .filter(
      (
        entry,
      ): entry is {
        schedule: NonNullable<CalendarIntent["schedule"]>;
        attempt: CalendarIntent["attempt"];
      } => entry.schedule?.organizationId === organizationId,
    );

  const activeSchedules = schedules.filter(({ schedule }) =>
    ACTIVE_SCHEDULE_STATUSES.has(schedule.status),
  );
  const confirmedScheduleCount = schedules.filter(
    ({ schedule }) => schedule.status === "CONFIRMED",
  ).length;
  const currentWindowSchedules = schedules
    .filter(
      ({ schedule }) =>
        schedule.dueAt >= window.startAt &&
        schedule.dueAt <= window.endAt &&
        (ACTIVE_SCHEDULE_STATUSES.has(schedule.status) ||
          schedule.status === "CONFIRMED" ||
          schedule.status === "NEEDS_REVIEW"),
    )
    .sort((a, b) => a.schedule.dueAt.getTime() - b.schedule.dueAt.getTime());

  const earliestWindowSchedule = currentWindowSchedules[0];
  const currentAttempt = earliestWindowSchedule
    ? earliestWindowSchedule.attempt
    : (currentIntents
        .map((intent) => intent.attempt)
        .filter(
          (attempt): attempt is NonNullable<typeof attempt> => attempt !== null,
        )
        .sort((a, b) => {
          const ta = a.completedAt ? a.completedAt.getTime() : 0;
          const tb = b.completedAt ? b.completedAt.getTime() : 0;
          return tb - ta;
        })[0] ?? null);
  const currentAttemptStatus = currentAttempt?.status ?? null;
  const currentAttemptCompletedAt =
    currentAttempt?.completedAt?.toISOString() ?? null;

  const currentSchedules: ContentCalendarScheduleEvidence[] =
    currentWindowSchedules.slice(0, 10).map(({ schedule, attempt }) => ({
      contentRevision: row.revision,
      dueAt: schedule.dueAt.toISOString(),
      scheduleStatus: schedule.status,
      attemptStatus: attempt?.status ?? null,
      attemptCompletedAt: attempt?.completedAt
        ? attempt.completedAt.toISOString()
        : null,
      matchesWindow: true,
      evidenceScope: "CURRENT_REVISION" as const,
    }));

  const countsAsScheduledInWindow = schedules.some(
    ({ schedule }) =>
      schedule.dueAt >= window.startAt &&
      schedule.dueAt <= window.endAt &&
      SCHEDULED_SUMMARY_STATUSES.has(schedule.status),
  );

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

  const publicationEvidence = summarizeCalendarPublicationState({
    revision: row.revision,
    scheduledFor: earliestWindowSchedule
      ? earliestWindowSchedule.schedule.dueAt.toISOString()
      : null,
    scheduleStatus: earliestWindowSchedule
      ? earliestWindowSchedule.schedule.status
      : null,
    currentAttemptStatus,
    historicalSchedules,
  });

  const item = {
    id: row.id,
    title: row.title,
    platform: row.platform,
    format: row.format,
    status: row.status,
    revision: row.revision,
    campaignId: row.campaignId,
    campaignName: null as string | null,
    plannedAt: row.plannedAt ? row.plannedAt.toISOString() : null,
    scheduledFor: earliestWindowSchedule
      ? earliestWindowSchedule.schedule.dueAt.toISOString()
      : null,
    scheduleStatus: earliestWindowSchedule
      ? earliestWindowSchedule.schedule.status
      : null,
    currentAttemptStatus,
    currentAttemptCompletedAt,
    publicationEvidence,
    currentScheduleCount: currentWindowSchedules.length,
    currentSchedules,
    hasHistoricalSchedules: historicalSchedules.length > 0,
    historicalSchedules,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    structuralChecksPassed,
    detectedClaimCount: claimPolicy.claims.length,
    hasPreparedIntent,
    ...readiness,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };

  return { item, countsAsScheduledInWindow };
}

export async function queryWorkspaceContentCalendar(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
) {
  const query = parse(contentCalendarQuerySchema, rawQuery);
  // Counts, content chunks and related evidence must observe the same rows.
  // A concurrent edit can otherwise move an unseen item ahead of the scan cursor.
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return readCalendarSnapshot(tx, organizationId, query, now);
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: 30000,
    },
  );
}

async function readCalendarSnapshot(
  db: Prisma.TransactionClient,
  organizationId: string,
  query: ContentCalendarQuery,
  now: Date,
) {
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

  const where: Prisma.ContentItemWhereInput = {
    ...contentWorkspaceScope(organizationId),
    ...(query.campaignId ? { campaignId: query.campaignId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.platform ? { platform: query.platform } : {}),
    ...(query.format ? { format: query.format } : {}),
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

  const requiresEvaluationBeforePagination = Boolean(
    query.approval || query.readiness,
  );

  if (!requiresEvaluationBeforePagination) {
    const cursorValid = query.cursor
      ? Boolean(
          await db.contentItem.findFirst({
            where: { id: query.cursor, ...where },
            select: { id: true },
          }),
        )
      : true;

    const [scheduledRows, statusGroups, rows] = await Promise.all([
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
            AND (c."campaignId" IS NULL OR EXISTS (
              SELECT 1 FROM "Campaign" ca
              WHERE ca.id = c."campaignId" AND ca."organizationId" = c."organizationId"
            ))
            AND s."dueAt" BETWEEN ${window.startAt} AND ${window.endAt}
            AND s.status IN ('SCHEDULED', 'CLAIMED', 'CONFIRMED')
            ${query.campaignId ? Prisma.sql`AND c."campaignId" = ${query.campaignId}` : Prisma.empty}
            ${query.status ? Prisma.sql`AND c.status = ${query.status}::"ContentStatus"` : Prisma.empty}
            ${query.platform ? Prisma.sql`AND c.platform = ${query.platform}` : Prisma.empty}
            ${query.format ? Prisma.sql`AND c.format = ${query.format}` : Prisma.empty}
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
            select: contentCalendarRowSelect,
          })
        : Promise.resolve([]),
    ]);

    const scheduled = scheduledRows[0]!;
    const byStatus = Object.fromEntries(
      CONTENT_CALENDAR_STATUSES.map((status) => [status, 0]),
    ) as Record<ContentCalendarStatus, number>;
    let totalInWindow = 0;
    for (const group of statusGroups) {
      byStatus[group.status as ContentCalendarStatus] = group._count._all;
      totalInWindow += group._count._all;
    }

    const hasMore = rows.length > query.take;
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1]!.id : null;

    const projected = await projectCalendarRows(
      db,
      organizationId,
      pageRows,
      window,
      now,
      true,
    );
    await attachCampaignNames(db, organizationId, projected);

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
      items: await calendarPageItems(db, organizationId, projected),
    };

    if (findForbiddenContentCalendarFields(response).length > 0) {
      throw new Error(
        "Calendar projection unexpectedly included sensitive fields.",
      );
    }

    return response;
  }

  // Narrow status safely to the exact subset required by approval/readiness
  // rules, and short-circuit contradictory combinations without scanning rows.
  const version = createHash("sha256");
  const byStatus = Object.fromEntries(
    CONTENT_CALENDAR_STATUSES.map((status) => [status, 0]),
  ) as Record<ContentCalendarStatus, number>;

  let allowedStatuses: ContentCalendarStatus[] | null = query.status
    ? [query.status]
    : null;
  const intersectStatuses = (allowed: ContentCalendarStatus[]) => {
    allowedStatuses = allowedStatuses
      ? allowedStatuses.filter((status) => allowed.includes(status))
      : allowed;
  };
  if (query.approval === "APPROVED") {
    intersectStatuses(["APPROVED"]);
  } else if (query.approval === "AWAITING_APPROVAL") {
    intersectStatuses(["DRAFT", "REVIEW"]);
  }
  if (query.readiness === "PUBLISH_READY") {
    intersectStatuses(["APPROVED"]);
  }

  if (allowedStatuses !== null && allowedStatuses.length === 0) {
    const emptyResponse = {
      readOnly: true as const,
      window: { startDate: window.startDate, endDate: window.endDate },
      summary: {
        totalInWindow: 0,
        scheduledInWindowCount: 0,
        approvalReadyInWindowCount: 0,
        publishReadyInWindowCount: 0,
        byStatus,
      },
      take: query.take,
      nextCursor: null,
      resultVersion: version.digest("hex"),
      items: [],
    };
    if (findForbiddenContentCalendarFields(emptyResponse).length > 0) {
      throw new Error(
        "Calendar projection unexpectedly included sensitive fields.",
      );
    }
    return emptyResponse;
  }

  const coarseWhere: Prisma.ContentItemWhereInput = {
    ...where,
    ...(allowedStatuses !== null
      ? allowedStatuses.length === 1
        ? { status: allowedStatuses[0] }
        : { status: { in: allowedStatuses } }
      : {}),
  };

  // The filtered scan already visits every match. Version the ordered set
  // independently of page size and cursor without storing another copy.
  // Repeatable Read fixes the ordering. A strict (updatedAt, id) boundary
  // visits each row once without retaining every scanned ID.
  let scheduledInWindowCount = 0;
  let approvalReadyInWindowCount = 0;
  let publishReadyInWindowCount = 0;

  // Count every match, but only retain projections for the requested page.
  let totalInWindow = 0;
  let afterCursor = !query.cursor;
  let hasMore = false;
  const pagedEntries: Awaited<ReturnType<typeof projectCalendarRows>> = [];
  let boundary: Pick<CalendarDbRow, "updatedAt" | "id"> | undefined;

  while (true) {
    const chunk: CalendarDbRow[] = await db.contentItem.findMany({
      where: boundary
        ? {
            AND: [
              coarseWhere,
              {
                OR: [
                  { updatedAt: { lt: boundary.updatedAt } },
                  { updatedAt: boundary.updatedAt, id: { lt: boundary.id } },
                ],
              },
            ],
          }
        : coarseWhere,
      take: FILTER_SCAN_CHUNK_SIZE,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: contentCalendarRowSelect,
    });

    if (chunk.length === 0) break;

    // Historical schedules and campaign names do not affect filtering,
    // summary totals, or resultVersion; fetch them once for the returned page.
    const projectedChunk = await projectCalendarRows(
      db,
      organizationId,
      chunk,
      window,
      now,
      false,
    );

    for (const entry of projectedChunk) {
      if (matchesContentCalendarFilters(entry.item, query)) {
        const { id, revision, status, updatedAt } = entry.item;
        version.update(JSON.stringify([id, revision, status, updatedAt]));
        totalInWindow++;
        byStatus[entry.item.status as ContentCalendarStatus]++;
        if (entry.countsAsScheduledInWindow) scheduledInWindowCount++;
        if (entry.item.approvalReady) approvalReadyInWindowCount++;
        if (entry.item.publishReady) publishReadyInWindowCount++;
        if (!afterCursor) {
          afterCursor = entry.item.id === query.cursor;
        } else if (pagedEntries.length < query.take) {
          pagedEntries.push(entry);
        } else {
          hasMore = true;
        }
      }
    }

    if (chunk.length < FILTER_SCAN_CHUNK_SIZE) break;
    const { id, updatedAt } = chunk[chunk.length - 1]!;
    boundary = { id, updatedAt };
  }

  await Promise.all([
    attachCampaignNames(db, organizationId, pagedEntries),
    attachHistoricalSchedules(db, organizationId, pagedEntries, window),
  ]);

  const nextCursor =
    hasMore && pagedEntries.length > 0
      ? pagedEntries[pagedEntries.length - 1]!.item.id
      : null;

  const response = {
    readOnly: true as const,
    window: { startDate: window.startDate, endDate: window.endDate },
    summary: {
      totalInWindow,
      scheduledInWindowCount,
      approvalReadyInWindowCount,
      publishReadyInWindowCount,
      byStatus,
    },
    take: query.take,
    nextCursor,
    resultVersion: version.digest("hex"),
    items: await calendarPageItems(db, organizationId, pagedEntries),
  };

  if (findForbiddenContentCalendarFields(response).length > 0) {
    throw new Error(
      "Calendar projection unexpectedly included sensitive fields.",
    );
  }

  return response;
}

export async function updateContentCalendarPlan(
  db: Db,
  organizationId: string,
  actorId: string,
  contentId: string,
  rawBody: unknown,
) {
  idSchema.parse(contentId);
  const input = parse(contentCalendarPlanSchema, rawBody);

  const result = await db.$transaction(async (tx) => {
    if (input.campaignId) {
      const campaign = await tx.campaign.findFirst({
        where: { id: input.campaignId, organizationId },
        select: { id: true },
      });
      if (!campaign) {
        throw new BadRequestException("Choose a campaign in this workspace.");
      }
    }

    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "ContentItem"
      WHERE id = ${contentId} AND "organizationId" = ${organizationId}
      FOR UPDATE
    `;
    if (!locked.length) {
      throw new NotFoundException("Content not found.");
    }

    const existing = await tx.contentItem.findFirst({
      where: { id: contentId, ...contentWorkspaceScope(organizationId) },
      select: {
        id: true,
        title: true,
        platform: true,
        format: true,
        hook: true,
        body: true,
        cta: true,
        scenes: true,
        campaignId: true,
        campaign: { select: { name: true } },
        plannedAt: true,
        status: true,
        revision: true,
        publicationIntents: {
          where: { organizationId },
          select: {
            contentRevision: true,
            schedule: {
              select: {
                organizationId: true,
                status: true,
              },
            },
          },
        },
      },
    });

    if (!existing) throw new NotFoundException("Content not found.");
    if (existing.status === "ARCHIVED") {
      throw new ConflictException(
        "Archived content cannot be planned. Restore or duplicate it from the editor first.",
      );
    }
    if (
      existing.revision !== input.revision ||
      (input.expectedStatus !== undefined &&
        input.expectedStatus !== existing.status)
    ) {
      throw new ConflictException(
        "Content changed. Reload the calendar before saving planning updates.",
      );
    }

    const hasActiveCurrentSchedule = existing.publicationIntents.some(
      (intent) =>
        intent.contentRevision === existing.revision &&
        intent.schedule?.organizationId === organizationId &&
        ACTIVE_SCHEDULE_STATUSES.has(intent.schedule.status),
    );
    if (hasActiveCurrentSchedule) {
      throw new ConflictException(
        "Items with an active publication schedule on the current revision cannot be replanned from the calendar.",
      );
    }

    const nextPlannedAt =
      input.plannedAt === undefined
        ? existing.plannedAt
        : input.plannedAt === null
          ? null
          : new Date(input.plannedAt);
    const nextCampaignId =
      input.campaignId === undefined ? existing.campaignId : input.campaignId;

    const plannedChanged =
      (nextPlannedAt?.getTime() ?? null) !==
      (existing.plannedAt?.getTime() ?? null);
    const campaignChanged = nextCampaignId !== existing.campaignId;

    if (!plannedChanged && !campaignChanged) {
      return {
        id: existing.id,
        revision: existing.revision,
        status: existing.status as ContentCalendarStatus,
        campaignId: existing.campaignId,
        campaignName: existing.campaign?.name ?? null,
        plannedAt: existing.plannedAt ? existing.plannedAt.toISOString() : null,
        approvalInvalidated: false,
        changed: false,
      };
    }

    const approvalInvalidated = existing.status !== "DRAFT";
    const updated = await tx.contentItem.update({
      where: { id: existing.id },
      data: {
        plannedAt: nextPlannedAt,
        campaignId: nextCampaignId,
        revision: { increment: 1 },
        status: "DRAFT",
        approvedAt: null,
        approvedBy: null,
      },
      select: {
        id: true,
        revision: true,
        status: true,
        campaignId: true,
        campaign: { select: { name: true } },
        plannedAt: true,
        title: true,
        platform: true,
        format: true,
        hook: true,
        body: true,
        cta: true,
        scenes: true,
      },
    });

    await tx.publicationIntent.updateMany({
      where: {
        organizationId,
        contentId: existing.id,
        status: "PREPARED",
      },
      data: { status: "INVALIDATED", invalidatedAt: new Date() },
    });

    await tx.renderJob.updateMany({
      where: {
        organizationId,
        contentId: existing.id,
        approvedAt: { not: null },
      },
      data: { approvedAt: null, approvedBy: null },
    });

    await tx.contentVersion.create({
      data: {
        contentId: existing.id,
        revision: updated.revision,
        snapshot: {
          campaignId: updated.campaignId,
          plannedAt: updated.plannedAt ? updated.plannedAt.toISOString() : null,
          title: updated.title,
          platform: updated.platform,
          format: updated.format,
          hook: updated.hook,
          body: updated.body,
          cta: updated.cta,
          scenes: updated.scenes as Prisma.InputJsonValue,
        },
        actorId,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId,
        actorId,
        action: "content.plan_updated",
        entityId: existing.id,
        detail: {
          previousRevision: existing.revision,
          revision: updated.revision,
          plannedChanged,
          campaignChanged,
          plannedAt: updated.plannedAt ? updated.plannedAt.toISOString() : null,
          campaignId: updated.campaignId,
          approvalInvalidated,
        },
      },
    });

    return {
      id: updated.id,
      revision: updated.revision,
      status: updated.status as ContentCalendarStatus,
      campaignId: updated.campaignId,
      campaignName: updated.campaign?.name ?? null,
      plannedAt: updated.plannedAt ? updated.plannedAt.toISOString() : null,
      approvalInvalidated,
      changed: true,
    };
  });

  if (findForbiddenContentCalendarFields(result).length > 0) {
    throw new Error("Calendar plan result unexpectedly leaked copy fields.");
  }

  return result;
}
