import type { Role } from "@prisma/client";
import { TIME_SAVED_ROLES } from "./time-saved";

export type OnboardingMilestoneId =
  | "business_setup"
  | "brand_identity"
  | "social_connections"
  | "audience"
  | "goals"
  | "first_strategy"
  | "first_content"
  | "first_publication";

export type CommandCenterTargetView =
  | "brand"
  | "dna"
  | "integrations"
  | "create"
  | "content"
  | "video"
  | "calendar"
  | "assets"
  | "credits"
  | "time-saved";

export interface OnboardingMilestone {
  id: OnboardingMilestoneId;
  order: number;
  label: string;
  description: string;
  done: boolean;
  status: "DONE" | "IN_PROGRESS" | "PENDING";
  detail: string;
  targetView: CommandCenterTargetView;
  actionLabel: string;
}

export interface OnboardingProgressSummary {
  completedCount: number;
  totalCount: number;
  percent: number;
  nextMilestone: OnboardingMilestone | null;
  milestones: OnboardingMilestone[];
}

export interface CommandCenterAlert {
  id: string;
  code:
    | "publication_unknown"
    | "schedule_needs_review"
    | "failed_jobs_recent"
    | "connection_attention"
    | "low_credits"
    | "onboarding_next_step";
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  count: number;
  targetView: CommandCenterTargetView;
  actionLabel: string;
}

export const EXTERNAL_GROWTH_UNAVAILABLE_NOTICE =
  "Channel reach, impressions, follower growth, and external CRM attribution remain unavailable until an authorized external analytics connector is integrated.";

export function safeWorkspaceTimezone(tz: string | null | undefined): string {
  const candidate = typeof tz === "string" && tz.trim() ? tz.trim() : "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

function getLocalDateParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).map((p) => [p.type, p.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour === "24" ? "0" : parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  return {
    localDate: `${parts.year}-${parts.month}-${parts.day}`,
    localAsUtcMs: Date.UTC(year, month - 1, day, hour, minute, second, 0),
  };
}

export function resolveWorkspaceTodayBounds(
  timezoneInput: string | null | undefined,
  now = new Date(),
): {
  timezone: string;
  localDate: string;
  todayStartUtc: Date;
  todayEndUtc: Date;
} {
  const timezone = safeWorkspaceTimezone(timezoneInput);
  const ref = getLocalDateParts(now, timezone);
  const [y, m, d] = ref.localDate.split("-").map(Number);

  const localMidnightInTz = (
    year: number,
    month: number,
    day: number,
  ): Date => {
    const naiveUtc = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
    // Estimate offset using naiveUtc, then adjust once more to handle DST transitions cleanly.
    const first = getLocalDateParts(new Date(naiveUtc), timezone);
    const offset1 = first.localAsUtcMs - naiveUtc;
    const candidate = new Date(naiveUtc - offset1);
    const second = getLocalDateParts(candidate, timezone);
    const offset2 = second.localAsUtcMs - candidate.getTime();
    return new Date(naiveUtc - offset2);
  };

  const todayStartUtc = localMidnightInTz(y, m, d);
  const nextUtcDate = new Date(Date.UTC(y, m - 1, d + 1));
  const todayEndUtc = localMidnightInTz(
    nextUtcDate.getUTCFullYear(),
    nextUtcDate.getUTCMonth() + 1,
    nextUtcDate.getUTCDate(),
  );

  return {
    timezone,
    localDate: ref.localDate,
    todayStartUtc,
    todayEndUtc,
  };
}

function nonEmpty(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

export function computeWorkspaceOnboardingProgress(input: {
  profile: Record<string, unknown> | null | undefined;
  creativeDna: Record<string, unknown> | null | undefined;
  activeConnectionCount: number;
  succeededStrategyCount: number;
  approvedStrategyCount: number;
  inFlightStrategyCount: number;
  contentCount: number;
  approvedContentCount: number;
  preparedIntentsCount: number;
  scheduledCount: number;
  confirmedPublicationCount: number;
}): OnboardingProgressSummary {
  const p = input.profile ?? {};
  const d = input.creativeDna ?? {};
  const platforms = Array.isArray(p.platforms)
    ? p.platforms.filter((item) => nonEmpty(item))
    : [];

  const businessDone =
    nonEmpty(p.name) &&
    (nonEmpty(p.industry) || nonEmpty(p.businessType)) &&
    nonEmpty(p.products);

  const identityDone = nonEmpty(d.voice) && nonEmpty(d.visualStyle);

  const socialDone = input.activeConnectionCount > 0;

  const audienceDone = nonEmpty(p.audience) && nonEmpty(p.problems);

  const goalsDone =
    nonEmpty(p.usp) && nonEmpty(p.goals) && platforms.length > 0;

  const strategyDone = input.succeededStrategyCount > 0;
  const strategyInProgress = !strategyDone && input.inFlightStrategyCount > 0;

  const contentDone = input.contentCount > 0;

  const publicationDone = input.confirmedPublicationCount > 0;
  const publicationInProgress =
    !publicationDone &&
    (input.preparedIntentsCount > 0 || input.scheduledCount > 0);

  const milestones: OnboardingMilestone[] = [
    {
      id: "business_setup",
      order: 1,
      label: "Business setup",
      description: "Define brand name, category, and core offer.",
      done: businessDone,
      status: businessDone ? "DONE" : "PENDING",
      detail: businessDone
        ? "Brand name, category, and offer saved."
        : "Add brand name, industry or business type, and products/services.",
      targetView: "brand",
      actionLabel: businessDone ? "Review business setup" : "Set up business",
    },
    {
      id: "brand_identity",
      order: 2,
      label: "Brand identity",
      description: "Set brand voice and visual direction in Creative DNA.",
      done: identityDone,
      status: identityDone ? "DONE" : "PENDING",
      detail: identityDone
        ? "Voice and visual identity defined."
        : "Define brand voice and visual identity.",
      targetView: "dna",
      actionLabel: identityDone ? "Review Creative DNA" : "Define Creative DNA",
    },
    {
      id: "social_connections",
      order: 3,
      label: "Social connections",
      description: "Connect at least one authorized publishing channel.",
      done: socialDone,
      status: socialDone ? "DONE" : "PENDING",
      detail: socialDone
        ? `${input.activeConnectionCount} active channel connection${input.activeConnectionCount === 1 ? "" : "s"}.`
        : "No active social channel connected yet.",
      targetView: "integrations",
      actionLabel: socialDone ? "Manage connections" : "Connect channel",
    },
    {
      id: "audience",
      order: 4,
      label: "Audience",
      description: "Document target customers and key problems solved.",
      done: audienceDone,
      status: audienceDone ? "DONE" : "PENDING",
      detail: audienceDone
        ? "Audience profile and customer problems saved."
        : "Describe your target audience and customer problems.",
      targetView: "brand",
      actionLabel: audienceDone ? "Review audience" : "Define audience",
    },
    {
      id: "goals",
      order: 5,
      label: "Goals",
      description: "Set positioning, marketing goals, and target platforms.",
      done: goalsDone,
      status: goalsDone ? "DONE" : "PENDING",
      detail: goalsDone
        ? `Goals and ${platforms.length} platform${platforms.length === 1 ? "" : "s"} selected.`
        : "Add USP, marketing goals, and at least one platform.",
      targetView: "brand",
      actionLabel: goalsDone ? "Review goals" : "Set goals & platforms",
    },
    {
      id: "first_strategy",
      order: 6,
      label: "First strategy",
      description: "Generate a marketing strategy backed by your Brand Brain.",
      done: strategyDone,
      status: strategyDone
        ? "DONE"
        : strategyInProgress
          ? "IN_PROGRESS"
          : "PENDING",
      detail:
        input.approvedStrategyCount > 0
          ? `${input.approvedStrategyCount} approved strateg${input.approvedStrategyCount === 1 ? "y" : "ies"}.`
          : strategyDone
            ? `${input.succeededStrategyCount} strategy run${input.succeededStrategyCount === 1 ? "" : "s"} completed (human review recommended).`
            : strategyInProgress
              ? "Strategy generation in progress."
              : "Generate your first marketing strategy with AI.",
      targetView: "create",
      actionLabel: strategyDone ? "Open AI Studio" : "Create strategy",
    },
    {
      id: "first_content",
      order: 7,
      label: "First content",
      description: "Create and refine your first content draft.",
      done: contentDone,
      status: contentDone ? "DONE" : "PENDING",
      detail:
        input.approvedContentCount > 0
          ? `${input.contentCount} content item${input.contentCount === 1 ? "" : "s"} (${input.approvedContentCount} approved).`
          : contentDone
            ? `${input.contentCount} draft content item${input.contentCount === 1 ? "" : "s"} created.`
            : "Create your first draft in Content library or AI Studio.",
      targetView: "content",
      actionLabel: contentDone
        ? "Open Content library"
        : "Create first content",
    },
    {
      id: "first_publication",
      order: 8,
      label: "First publication",
      description: "Complete a confirmed publication delivery.",
      done: publicationDone,
      status: publicationDone
        ? "DONE"
        : publicationInProgress
          ? "IN_PROGRESS"
          : "PENDING",
      detail: publicationDone
        ? `${input.confirmedPublicationCount} confirmed publication${input.confirmedPublicationCount === 1 ? "" : "s"} recorded.`
        : publicationInProgress
          ? "Publication prepared or scheduled internally; live send confirmation still pending."
          : "Approve content and prepare a publication in Calendar.",
      targetView: "calendar",
      actionLabel: publicationDone ? "View calendar" : "Open calendar",
    },
  ];

  const completedCount = milestones.filter((m) => m.done).length;
  const totalCount = milestones.length;
  const percent = Math.round((completedCount / totalCount) * 100);
  const nextMilestone = milestones.find((m) => !m.done) ?? null;

  return {
    completedCount,
    totalCount,
    percent,
    nextMilestone,
    milestones,
  };
}

export function canViewOperationalTelemetry(role: Role): boolean {
  return (TIME_SAVED_ROLES as readonly string[]).includes(role);
}

export function canViewCommandCenterCredits(role: Role): boolean {
  return role === "OWNER" || role === "ADMIN";
}

export function buildCommandCenterAlerts(input: {
  role: Role;
  unknownAttemptCount: number;
  needsReviewScheduleCount: number;
  failedAi7d: number;
  failedMedia7d: number;
  failedRender7d: number;
  connectionAttentionCount: number;
  creditMode: string;
  creditAvailable: number;
  creditLowThreshold: number;
  onboarding: OnboardingProgressSummary;
}): CommandCenterAlert[] {
  const alerts: CommandCenterAlert[] = [];
  const operationalAllowed = canViewOperationalTelemetry(input.role);
  const billingAllowed = canViewCommandCenterCredits(input.role);
  const connectionAllowed = ["OWNER", "ADMIN"].includes(input.role);

  if (operationalAllowed && input.unknownAttemptCount > 0) {
    alerts.push({
      id: "alert-publication-unknown",
      code: "publication_unknown",
      severity: "critical",
      title: `${input.unknownAttemptCount} upload attempt${input.unknownAttemptCount === 1 ? "" : "s"} with unknown outcome`,
      detail:
        "Inspect uncertain upload outcomes in Calendar before attempting another dispatch.",
      count: input.unknownAttemptCount,
      targetView: "calendar",
      actionLabel: "Inspect calendar",
    });
  }

  if (operationalAllowed && input.needsReviewScheduleCount > 0) {
    alerts.push({
      id: "alert-schedule-review",
      code: "schedule_needs_review",
      severity: "warning",
      title: `${input.needsReviewScheduleCount} scheduled publish item${input.needsReviewScheduleCount === 1 ? "" : "s"} need review`,
      detail:
        "Fresh policy, claim, or approval confirmation is required before scheduled delivery.",
      count: input.needsReviewScheduleCount,
      targetView: "calendar",
      actionLabel: "Review schedules",
    });
  }

  const totalFailed =
    input.failedAi7d + input.failedMedia7d + input.failedRender7d;
  if (operationalAllowed && totalFailed > 0) {
    const parts: string[] = [];
    if (input.failedAi7d > 0) parts.push(`${input.failedAi7d} AI`);
    if (input.failedRender7d > 0) parts.push(`${input.failedRender7d} render`);
    if (input.failedMedia7d > 0) parts.push(`${input.failedMedia7d} media`);
    const targetView: CommandCenterTargetView =
      input.failedRender7d > 0
        ? "video"
        : input.failedMedia7d > 0
          ? "assets"
          : "create";
    alerts.push({
      id: "alert-failed-jobs",
      code: "failed_jobs_recent",
      severity: "warning",
      title: `${totalFailed} failed job${totalFailed === 1 ? "" : "s"} in the last 7 days`,
      detail: `Failed jobs detected (${parts.join(", ")}). Inspect failures before retrying.`,
      count: totalFailed,
      targetView,
      actionLabel: "Review jobs",
    });
  }

  if (connectionAllowed && input.connectionAttentionCount > 0) {
    alerts.push({
      id: "alert-connection-attention",
      code: "connection_attention",
      severity: "warning",
      title: `${input.connectionAttentionCount} channel connection${input.connectionAttentionCount === 1 ? "" : "s"} need attention`,
      detail:
        "A connected social account has an expiring token or an unconfirmed refresh state.",
      count: input.connectionAttentionCount,
      targetView: "integrations",
      actionLabel: "Open connections",
    });
  }

  if (
    billingAllowed &&
    input.creditMode === "credits" &&
    input.creditAvailable <= input.creditLowThreshold
  ) {
    alerts.push({
      id: "alert-low-credits",
      code: "low_credits",
      severity: "warning",
      title: `Low workspace credit balance (${input.creditAvailable} remaining)`,
      detail: `Available credits are at or below the threshold of ${input.creditLowThreshold}.`,
      count: input.creditAvailable,
      targetView: "credits",
      actionLabel: "View credits",
    });
  }

  if (alerts.length === 0 && input.onboarding.nextMilestone) {
    alerts.push({
      id: "alert-onboarding-next",
      code: "onboarding_next_step",
      severity: "info",
      title: `Next onboarding milestone: ${input.onboarding.nextMilestone.label}`,
      detail: input.onboarding.nextMilestone.detail,
      count: input.onboarding.totalCount - input.onboarding.completedCount,
      targetView: input.onboarding.nextMilestone.targetView,
      actionLabel: input.onboarding.nextMilestone.actionLabel,
    });
  }

  return alerts;
}
