import { NotFoundException } from "@nestjs/common";
import type { Role } from "@prisma/client";
import { approverRoles } from "./common";
import {
  parseYoutubePublishingStatus,
  publicationAttemptStatusSchema,
  publicationIntentStatusSchema,
  publicationScheduleStatusSchema,
  type YoutubePublishingStatus,
} from "../../../packages/core/publication-status";

type ConnectionRef = {
  id: string;
  organizationId: string;
  provider: string;
} | null;

type IntentRow = {
  id: string;
  organizationId: string;
  contentId: string;
  contentRevision: number;
  platform: string;
  status: string;
};

type ContentRow = {
  id: string;
  organizationId: string;
  revision: number;
};

type ScheduleRow = {
  id: string;
  organizationId: string;
  intentId: string;
  connectionId: string;
  dueAt: Date;
  status: string;
  claimedAt: Date | null;
  completedAt: Date | null;
  attemptId: string | null;
  createdAt: Date;
  connection: ConnectionRef;
};

type AttemptRow = {
  id: string;
  organizationId: string;
  intentId: string;
  connectionId: string;
  contentId: string;
  contentRevision: number;
  status: string;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  connection: ConnectionRef;
};

export type PublicationStatusDb = {
  publicationIntent: {
    findFirst: (args: {
      where: { id: string; organizationId: string };
      select: {
        id: true;
        organizationId: true;
        contentId: true;
        contentRevision: true;
        platform: true;
        status: true;
      };
    }) => Promise<IntentRow | null>;
  };
  contentItem: {
    findFirst: (args: {
      where: { id: string; organizationId: string };
      select: { id: true; organizationId: true; revision: true };
    }) => Promise<ContentRow | null>;
  };
  publicationSchedule: {
    findUnique: (args: {
      where: { intentId: string };
      select: {
        id: true;
        organizationId: true;
        intentId: true;
        connectionId: true;
        dueAt: true;
        status: true;
        claimedAt: true;
        completedAt: true;
        attemptId: true;
        createdAt: true;
        connection: {
          select: { id: true; organizationId: true; provider: true };
        };
      };
    }) => Promise<ScheduleRow | null>;
  };
  publicationAttempt: {
    findUnique: (args: {
      where: { intentId: string };
      select: {
        id: true;
        organizationId: true;
        intentId: true;
        connectionId: true;
        contentId: true;
        contentRevision: true;
        status: true;
        createdAt: true;
        startedAt: true;
        completedAt: true;
        connection: {
          select: { id: true; organizationId: true; provider: true };
        };
      };
    }) => Promise<AttemptRow | null>;
  };
};

function validDateIso(value: Date | null): string | null | "invalid" {
  if (value === null) return null;
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    return "invalid";
  }
  return value.toISOString();
}

export function canReadYoutubePublishingStatus(
  role: Role,
  intent: { organizationId: string; platform: string },
  content: { organizationId: string } | null,
): boolean {
  return (
    approverRoles.includes(role) &&
    intent.platform === "YouTube" &&
    content !== null &&
    content.organizationId === intent.organizationId
  );
}

export async function loadYoutubePublishingStatus(
  db: PublicationStatusDb,
  organizationId: string,
  intentId: string,
): Promise<YoutubePublishingStatus> {
  const intent = await db.publicationIntent.findFirst({
    where: { id: intentId, organizationId },
    select: {
      id: true,
      organizationId: true,
      contentId: true,
      contentRevision: true,
      platform: true,
      status: true,
    },
  });
  if (
    !intent ||
    intent.id !== intentId ||
    intent.organizationId !== organizationId ||
    intent.platform !== "YouTube"
  ) {
    throw new NotFoundException("Publication preparation not found.");
  }

  const content = await db.contentItem.findFirst({
    where: { id: intent.contentId, organizationId },
    select: { id: true, organizationId: true, revision: true },
  });
  if (
    !content ||
    content.id !== intent.contentId ||
    content.organizationId !== organizationId
  ) {
    throw new NotFoundException("Publication preparation not found.");
  }

  const intentStatus = publicationIntentStatusSchema.safeParse(intent.status);
  if (!intentStatus.success) {
    throw new NotFoundException("Publication preparation not found.");
  }

  const [scheduleRow, attemptRow] = await Promise.all([
    db.publicationSchedule.findUnique({
      where: { intentId: intent.id },
      select: {
        id: true,
        organizationId: true,
        intentId: true,
        connectionId: true,
        dueAt: true,
        status: true,
        claimedAt: true,
        completedAt: true,
        attemptId: true,
        createdAt: true,
        connection: {
          select: { id: true, organizationId: true, provider: true },
        },
      },
    }),
    db.publicationAttempt.findUnique({
      where: { intentId: intent.id },
      select: {
        id: true,
        organizationId: true,
        intentId: true,
        connectionId: true,
        contentId: true,
        contentRevision: true,
        status: true,
        createdAt: true,
        startedAt: true,
        completedAt: true,
        connection: {
          select: { id: true, organizationId: true, provider: true },
        },
      },
    }),
  ]);

  const attemptOwnedAndConsistent =
    attemptRow !== null &&
    attemptRow.organizationId === organizationId &&
    attemptRow.intentId === intent.id &&
    attemptRow.contentId === intent.contentId &&
    attemptRow.contentRevision === intent.contentRevision &&
    attemptRow.connection !== null &&
    attemptRow.connection.id === attemptRow.connectionId &&
    attemptRow.connection.organizationId === organizationId &&
    attemptRow.connection.provider === "YOUTUBE";

  const scheduleOwnedAndConsistent =
    scheduleRow !== null &&
    scheduleRow.organizationId === organizationId &&
    scheduleRow.intentId === intent.id &&
    scheduleRow.connection !== null &&
    scheduleRow.connection.id === scheduleRow.connectionId &&
    scheduleRow.connection.organizationId === organizationId &&
    scheduleRow.connection.provider === "YOUTUBE";

  let withholdSchedule = false;
  let withholdAttempt = false;

  if (scheduleOwnedAndConsistent && scheduleRow.attemptId !== null) {
    if (!attemptOwnedAndConsistent || attemptRow.id !== scheduleRow.attemptId) {
      withholdSchedule = true;
    } else if (scheduleRow.connectionId !== attemptRow.connectionId) {
      withholdSchedule = true;
      withholdAttempt = true;
    }
  }

  let scheduleSummary: YoutubePublishingStatus["schedule"] = {
    state: "NONE",
    record: null,
  };
  if (scheduleRow !== null) {
    if (!scheduleOwnedAndConsistent || withholdSchedule) {
      scheduleSummary = { state: "UNAVAILABLE", record: null };
    } else {
      const statusParsed = publicationScheduleStatusSchema.safeParse(
        scheduleRow.status,
      );
      const dueAt = validDateIso(scheduleRow.dueAt);
      const createdAt = validDateIso(scheduleRow.createdAt);
      const claimedAt = validDateIso(scheduleRow.claimedAt);
      const completedAt = validDateIso(scheduleRow.completedAt);
      if (
        !statusParsed.success ||
        dueAt === null ||
        dueAt === "invalid" ||
        createdAt === null ||
        createdAt === "invalid" ||
        claimedAt === "invalid" ||
        completedAt === "invalid"
      ) {
        scheduleSummary = { state: "UNAVAILABLE", record: null };
      } else {
        scheduleSummary = {
          state: "RECORDED",
          record: {
            id: scheduleRow.id,
            status: statusParsed.data,
            dueAt,
            createdAt,
            claimedAt,
            completedAt,
          },
        };
      }
    }
  }

  let attemptSummary: YoutubePublishingStatus["attempt"] = {
    state: "NONE",
    record: null,
  };
  if (attemptRow !== null) {
    if (!attemptOwnedAndConsistent || withholdAttempt) {
      attemptSummary = { state: "UNAVAILABLE", record: null };
    } else {
      const statusParsed = publicationAttemptStatusSchema.safeParse(
        attemptRow.status,
      );
      const createdAt = validDateIso(attemptRow.createdAt);
      const startedAt = validDateIso(attemptRow.startedAt);
      const completedAt = validDateIso(attemptRow.completedAt);
      if (
        !statusParsed.success ||
        createdAt === null ||
        createdAt === "invalid" ||
        startedAt === "invalid" ||
        completedAt === "invalid"
      ) {
        attemptSummary = { state: "UNAVAILABLE", record: null };
      } else {
        attemptSummary = {
          state: "RECORDED",
          record: {
            id: attemptRow.id,
            status: statusParsed.data,
            createdAt,
            startedAt,
            completedAt,
          },
        };
      }
    }
  }

  const candidate = {
    intentId: intent.id,
    organizationId: intent.organizationId,
    contentId: intent.contentId,
    contentRevision: intent.contentRevision,
    platform: "YouTube" as const,
    intentStatus: intentStatus.data,
    historicalContentChanged: content.revision !== intent.contentRevision,
    schedule: scheduleSummary,
    attempt: attemptSummary,
  };

  const validated = parseYoutubePublishingStatus(candidate, {
    organizationId,
    intentId: intent.id,
    contentId: intent.contentId,
    contentRevision: intent.contentRevision,
  });
  if (!validated.ok) {
    throw new NotFoundException("Publication preparation not found.");
  }
  return validated.data;
}
