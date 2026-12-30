import {
  Controller,
  Get,
  Injectable,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AuthedRequest, Cache, Db, Roles, TenantGuard, parse } from "./common";
import { NOTIFICATION_ROLES } from "./notification-events";
import {
  providersFromEnv,
  RedisProviderHealthStore,
} from "../../../packages/core/ai";
import { roundUsd } from "../../../packages/core/analytics";
import { creditsLowThreshold } from "../../../packages/core/credits";
import {
  STALE_JOB_HEARTBEAT_MS,
  isWorkerHeartbeatFresh,
} from "../../../packages/core/platform-operations";
import {
  alertsQuerySchema,
  canViewFinancialAlerts,
  evaluateSpendSpikeSignal,
  findForbiddenAlertFields,
  type WorkspaceAlertItem,
} from "../../../packages/core/alerts";
import {
  formatSocialHealthReasons,
  querySocialHealthSummary,
} from "./social-health-summary";

@Injectable()
export class AlertsService {
  constructor(
    private db: Db,
    private cache: Cache,
  ) {}

  async getAlerts(organizationId: string, role: string, rawQuery: unknown) {
    const query = parse(alertsQuerySchema, rawQuery);
    const now = new Date();
    const nowIso = now.toISOString();
    const lookbackSince = new Date(
      now.getTime() - query.lookbackHours * 60 * 60 * 1000,
    );
    const recent24hSince = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const recent24hSinceIso = recent24hSince.toISOString();
    const baseline7dStart = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000);
    const baseline7dStartIso = baseline7dStart.toISOString();
    const staleRunningBefore = new Date(now.getTime() - STALE_JOB_HEARTBEAT_MS);
    const staleQueuedBefore = new Date(
      now.getTime() - 5 * STALE_JOB_HEARTBEAT_MS,
    );
    const includeFinancial = canViewFinancialAlerts(role);

    const [
      infraChecks,
      failedAttemptsRecent,
      unknownAttemptsTotal,
      reviewSchedules,
      socialHealthResult,
      staleRunningRenders,
      staleQueuedRenders,
      failedRendersRecent,
      queuedBacklogCounts,
      creditAccount,
      reviewReservations,
      subscription,
      failedBillingEvents,
      unpaidInvoices,
      recentAiRows,
      baselineAiRows,
      recentMediaRows,
      baselineMediaRows,
    ] = await Promise.all([
      Promise.allSettled([
        this.db.$queryRaw`SELECT 1`,
        this.cache.client.ping(),
        this.cache.client.get("worker:heartbeat"),
        this.cache.client.get("render:heartbeat"),
        this.cache.client.get("media-generation:heartbeat"),
      ]),
      this.db.publicationAttempt.count({
        where: {
          organizationId,
          status: { in: ["REJECTED", "BLOCKED", "UNKNOWN"] },
          createdAt: { gte: lookbackSince, lt: now },
        },
      }),
      this.db.publicationAttempt.count({
        where: { organizationId, status: "UNKNOWN" },
      }),
      this.db.publicationSchedule.count({
        where: {
          organizationId,
          status: { in: ["NEEDS_REVIEW", "REJECTED"] },
        },
      }),
      querySocialHealthSummary(this.db, organizationId, now)
        .then((value) => ({ ok: true as const, value }))
        .catch(() => ({ ok: false as const, value: null })),
      this.db.renderJob.count({
        where: {
          organizationId,
          status: "RUNNING",
          OR: [
            { heartbeatAt: null },
            { heartbeatAt: { lt: staleRunningBefore } },
          ],
        },
      }),
      this.db.renderJob.count({
        where: {
          organizationId,
          status: "QUEUED",
          createdAt: { lt: staleQueuedBefore },
        },
      }),
      this.db.renderJob.count({
        where: {
          organizationId,
          status: "FAILED",
          completedAt: { gte: lookbackSince, lt: now },
        },
      }),
      Promise.all([
        this.db.aIJob.count({
          where: { organizationId, status: { in: ["QUEUED", "RUNNING"] } },
        }),
        this.db.renderJob.count({
          where: { organizationId, status: { in: ["QUEUED", "RUNNING"] } },
        }),
        this.db.mediaGeneration.count({
          where: {
            organizationId,
            state: { in: ["QUEUED", "SUBMITTING", "PENDING"] },
          },
        }),
      ]),
      includeFinancial
        ? this.db.creditAccount.findUnique({
            where: { organizationId },
            select: { available: true, reserved: true },
          })
        : Promise.resolve(null),
      includeFinancial
        ? this.db.creditReservation.count({
            where: { organizationId, state: "REVIEW" },
          })
        : Promise.resolve(0),
      includeFinancial
        ? this.db.billingSubscription.findUnique({
            where: { organizationId },
            select: { status: true, planId: true },
          })
        : Promise.resolve(null),
      includeFinancial
        ? this.db.billingEvent.count({
            where: {
              organizationId,
              status: "FAILED",
              receivedAt: { gte: lookbackSince, lt: now },
            },
          })
        : Promise.resolve(0),
      includeFinancial
        ? this.db.billingInvoice.count({
            where: {
              organizationId,
              status: {
                in: [
                  "OPEN",
                  "PAST_DUE",
                  "UNCOLLECTIBLE",
                  "PAYMENT_FAILED",
                  "FAILED",
                  "open",
                  "uncollectible",
                  "past_due",
                  "payment_failed",
                  "failed",
                ],
              },
            },
          })
        : Promise.resolve(0),
      includeFinancial
        ? this.db.$queryRaw<
            Array<{
              events: number;
              pricedEvents: number;
              estimatedCostUsd: number | null;
            }>
          >(Prisma.sql`
            SELECT
              COUNT(*)::int AS events,
              COUNT("estimatedCostUsd")::int AS "pricedEvents",
              SUM("estimatedCostUsd")::float8 AS "estimatedCostUsd"
            FROM "AIUsage"
            WHERE "organizationId" = ${organizationId}
              AND "createdAt" >= (${recent24hSinceIso}::timestamptz AT TIME ZONE 'UTC')
              AND "createdAt" < (${nowIso}::timestamptz AT TIME ZONE 'UTC')
          `)
        : Promise.resolve([]),
      includeFinancial
        ? this.db.$queryRaw<
            Array<{
              events: number;
              pricedEvents: number;
              estimatedCostUsd: number | null;
              daysWithData: number;
            }>
          >(Prisma.sql`
            SELECT
              COUNT(*)::int AS events,
              COUNT("estimatedCostUsd")::int AS "pricedEvents",
              SUM("estimatedCostUsd")::float8 AS "estimatedCostUsd",
              COUNT(DISTINCT TO_CHAR("createdAt", 'YYYY-MM-DD'))::int AS "daysWithData"
            FROM "AIUsage"
            WHERE "organizationId" = ${organizationId}
              AND "createdAt" >= (${baseline7dStartIso}::timestamptz AT TIME ZONE 'UTC')
              AND "createdAt" < (${recent24hSinceIso}::timestamptz AT TIME ZONE 'UTC')
          `)
        : Promise.resolve([]),
      includeFinancial
        ? this.db.$queryRaw<
            Array<{
              events: number;
              pricedEvents: number;
              actualCostUsd: number | null;
            }>
          >(Prisma.sql`
            SELECT
              COUNT(*)::int AS events,
              COUNT("actualCostUsd")::int AS "pricedEvents",
              SUM("actualCostUsd")::float8 AS "actualCostUsd"
            FROM "MediaGeneration"
            WHERE "organizationId" = ${organizationId}
              AND "createdAt" >= (${recent24hSinceIso}::timestamptz AT TIME ZONE 'UTC')
              AND "createdAt" < (${nowIso}::timestamptz AT TIME ZONE 'UTC')
          `)
        : Promise.resolve([]),
      includeFinancial
        ? this.db.$queryRaw<
            Array<{
              events: number;
              pricedEvents: number;
              actualCostUsd: number | null;
            }>
          >(Prisma.sql`
            SELECT
              COUNT(*)::int AS events,
              COUNT("actualCostUsd")::int AS "pricedEvents",
              SUM("actualCostUsd")::float8 AS "actualCostUsd"
            FROM "MediaGeneration"
            WHERE "organizationId" = ${organizationId}
              AND "createdAt" >= (${baseline7dStartIso}::timestamptz AT TIME ZONE 'UTC')
              AND "createdAt" < (${recent24hSinceIso}::timestamptz AT TIME ZONE 'UTC')
          `)
        : Promise.resolve([]),
    ]);

    const providerHealth = new RedisProviderHealthStore(this.cache.client);
    const providerList = providersFromEnv();
    let openProviderCircuits = 0;
    let healthStoreErrors = 0;
    for (const provider of providerList) {
      try {
        const health = await providerHealth.get(provider.name);
        if (
          health &&
          health.unavailableUntil &&
          health.unavailableUntil > now.getTime()
        ) {
          openProviderCircuits += 1;
        }
      } catch {
        healthStoreErrors += 1;
      }
    }

    const dbOk = infraChecks[0]?.status === "fulfilled";
    const redisOk = infraChecks[1]?.status === "fulfilled";
    const workerAlive = (idx: number) => {
      const entry = infraChecks[idx];
      return (
        entry?.status === "fulfilled" &&
        typeof entry.value === "string" &&
        isWorkerHeartbeatFresh(entry.value, now.getTime()).alive
      );
    };

    const [queuedAi, queuedRenders, queuedMedia] = queuedBacklogCounts;
    const textWorkerMissingWithBacklog = queuedAi > 0 && !workerAlive(2);
    const renderWorkerMissingWithBacklog = queuedRenders > 0 && !workerAlive(3);
    const mediaWorkerMissingWithBacklog = queuedMedia > 0 && !workerAlive(4);

    const lowThreshold = creditsLowThreshold();
    const alerts: WorkspaceAlertItem[] = [];

    // 1. Publishing failed
    const publishAlertTotal =
      failedAttemptsRecent + unknownAttemptsTotal + reviewSchedules;
    alerts.push({
      id: "PUBLISHING_FAILED",
      title: "Publishing failed",
      severity:
        unknownAttemptsTotal > 0 || failedAttemptsRecent > 0
          ? "CRITICAL"
          : reviewSchedules > 0
            ? "WARNING"
            : "INFO",
      state: publishAlertTotal > 0 ? "ACTIVE" : "CLEAR",
      financialRestricted: false,
      count: publishAlertTotal,
      summary:
        publishAlertTotal > 0
          ? `${failedAttemptsRecent} failed/blocked attempts (${query.lookbackHours}h), ${unknownAttemptsTotal} uncertain outcomes, and ${reviewSchedules} schedules requiring review.`
          : `No failed, blocked, or uncertain publishing attempts in the last ${query.lookbackHours}h.`,
      remediation:
        publishAlertTotal > 0
          ? "Inspect Content & Calendar publication attempts before retrying uncertain sends."
          : "No action required.",
      source: "PublicationAttempt & PublicationSchedule",
      checkedAt: nowIso,
      details: {
        failedAttemptsRecent,
        unknownAttemptsTotal,
        reviewSchedules,
      },
    });

    // 2. Provider unavailable (AI circuit health separated from local social channel readiness)
    const socialHealth = socialHealthResult.ok
      ? socialHealthResult.value
      : null;
    const socialHealthUnavailable = socialHealth === null;
    const activeSocialConnections = socialHealth
      ? socialHealth.linkedCount
      : null;
    const reauthSocialConnections = socialHealth
      ? socialHealth.reasons.refreshUncertain +
        socialHealth.reasons.grantExpired
      : null;
    const aiProblemCount = openProviderCircuits + healthStoreErrors;
    const socialNeedsAttention = socialHealth
      ? socialHealth.needsAttentionCount
      : null;
    const hasActiveProviderProblem =
      aiProblemCount > 0 ||
      (socialNeedsAttention !== null && socialNeedsAttention > 0);
    const providerProblemCount = hasActiveProviderProblem
      ? aiProblemCount + (socialNeedsAttention ?? 0)
      : socialHealthUnavailable ||
          (providerList.length === 0 && (activeSocialConnections ?? 0) === 0)
        ? null
        : 0;
    const aiSummary = `AI providers: ${providerList.length} configured, ${openProviderCircuits} open circuit(s), ${healthStoreErrors} health store check error(s).`;
    const channelSummary = socialHealth
      ? (() => {
          const reasonBreakdown = formatSocialHealthReasons(
            socialHealth.reasons,
          );
          const expiringNote =
            socialHealth.expiringSoonCount > 0
              ? ` ${socialHealth.expiringSoonCount} eligible channel(s) expire within ${socialHealth.expiringWindowHours}h (not double-counted).`
              : "";
          const unknownGrantNote =
            socialHealth.unknownRefreshExpiryCount > 0
              ? ` ${socialHealth.unknownRefreshExpiryCount} eligible channel(s) have unknown refresh expiry.`
              : "";
          return socialHealth.needsAttentionCount > 0
            ? `Channels: ${socialHealth.linkedCount} linked, ${socialHealth.locallyEligibleCount} locally eligible for YouTube upload review, ${socialHealth.needsAttentionCount} needing attention (${reasonBreakdown}).${expiringNote}${unknownGrantNote} Expired access does not confirm provider revocation.`
            : `Channels: ${socialHealth.linkedCount} linked, ${socialHealth.locallyEligibleCount} locally eligible for YouTube upload review, 0 needing attention.${expiringNote}${unknownGrantNote}`;
        })()
      : "Channels: local readiness could not be evaluated right now (unavailable).";

    alerts.push({
      id: "PROVIDER_UNAVAILABLE",
      title: "Provider unavailable",
      severity:
        aiProblemCount > 0
          ? "CRITICAL"
          : (socialNeedsAttention ?? 0) > 0
            ? "WARNING"
            : "INFO",
      state: hasActiveProviderProblem
        ? "ACTIVE"
        : socialHealthUnavailable ||
            (providerList.length === 0 && (activeSocialConnections ?? 0) === 0)
          ? "UNAVAILABLE"
          : "CLEAR",
      financialRestricted: false,
      count: providerProblemCount,
      summary: `${aiSummary} ${channelSummary} Live external provider probes and grant validity remain unverified offline.`,
      remediation:
        aiProblemCount > 0 && (socialNeedsAttention ?? 0) > 0
          ? "Allow AI provider cooldown circuits to reset, and ask an Owner or Admin to review and reconnect affected channels in Connections."
          : aiProblemCount > 0
            ? socialHealthUnavailable
              ? "Allow AI provider cooldown circuits to reset. Recheck channel readiness in Connections once evaluation is available."
              : "Allow AI provider cooldown circuits to reset before retrying provider calls."
            : (socialNeedsAttention ?? 0) > 0
              ? "Ask an Owner or Admin to review and reconnect affected channels in Connections."
              : socialHealthUnavailable
                ? "Retry alerts refresh or inspect linked accounts in Connections; readiness could not be determined."
                : socialHealth && socialHealth.expiringSoonCount > 0
                  ? "Open Connections to plan reconnects for eligible channels expiring within 48h."
                  : providerList.length === 0 &&
                      (activeSocialConnections ?? 0) === 0
                    ? "Configure an AI provider or link a YouTube channel in Connections when ready."
                    : "No local AI circuit outage or blocked channel grant detected. Open Connections to manage linked channels.",
      source: "RedisProviderHealthStore & SocialConnection",
      checkedAt: nowIso,
      details: {
        configuredProviders: providerList.length,
        openProviderCircuits,
        healthStoreErrors,
        aiProblemCount,
        activeSocialConnections,
        reauthSocialConnections,
        socialHealthUnavailable,
        socialLinkedCount: socialHealth?.linkedCount ?? null,
        socialLocallyEligibleCount: socialHealth?.locallyEligibleCount ?? null,
        socialNeedsAttentionCount: socialHealth?.needsAttentionCount ?? null,
        socialExpiringSoonCount: socialHealth?.expiringSoonCount ?? null,
        socialExpiringWindowHours: socialHealth?.expiringWindowHours ?? null,
        socialUnknownRefreshExpiryCount:
          socialHealth?.unknownRefreshExpiryCount ?? null,
        socialUnsupportedProviderCount:
          socialHealth?.reasons.unsupportedProvider ?? null,
        socialRefreshUncertainCount:
          socialHealth?.reasons.refreshUncertain ?? null,
        socialGrantExpiredCount: socialHealth?.reasons.grantExpired ?? null,
        socialAccessTokenExpiredCount:
          socialHealth?.reasons.accessTokenExpired ?? null,
        socialMissingUploadScopeCount:
          socialHealth?.reasons.missingUploadScope ?? null,
        socialLiveVerified: socialHealth ? false : null,
      },
    });

    // 3. Credits low
    if (!includeFinancial) {
      alerts.push({
        id: "CREDITS_LOW",
        title: "Credits low",
        severity: "INFO",
        state: "RESTRICTED",
        financialRestricted: true,
        count: null,
        summary:
          "Credit balance and threshold alerts are restricted to Owner, Admin, and Analyst roles.",
        remediation: "Ask a workspace Admin or Owner to inspect credit alerts.",
        source: "CreditAccount & CreditReservation",
        checkedAt: nowIso,
        details: { restricted: true },
      });
    } else {
      const availableCredits = creditAccount?.available ?? 0;
      const isZeroCredits = creditAccount !== null && availableCredits <= 0;
      const isLowCredits =
        creditAccount !== null && availableCredits <= lowThreshold;
      const activeCreditAlert = isLowCredits || reviewReservations > 0;
      alerts.push({
        id: "CREDITS_LOW",
        title: "Credits low",
        severity: isZeroCredits
          ? "CRITICAL"
          : activeCreditAlert
            ? "WARNING"
            : "INFO",
        state:
          creditAccount === null && reviewReservations === 0
            ? "CLEAR"
            : activeCreditAlert
              ? "ACTIVE"
              : "CLEAR",
        financialRestricted: true,
        count: creditAccount ? availableCredits : 0,
        summary:
          creditAccount === null
            ? "No workspace credit account initialized yet."
            : activeCreditAlert
              ? `Available credits (${availableCredits}) at or below threshold (${lowThreshold}), with ${reviewReservations} reservation(s) in REVIEW.`
              : `Available credits (${availableCredits}) remain above alert threshold (${lowThreshold}).`,
        remediation: activeCreditAlert
          ? "Top up workspace credits or resolve REVIEW reservations in Credits & usage."
          : "No action required.",
        source: "CreditAccount & CreditReservation",
        checkedAt: nowIso,
        details: {
          availableCredits: creditAccount?.available ?? null,
          reservedCredits: creditAccount?.reserved ?? null,
          threshold: lowThreshold,
          reviewReservations,
        },
      });
    }

    // 4. Payment failed
    if (!includeFinancial) {
      alerts.push({
        id: "PAYMENT_FAILED",
        title: "Payment failed",
        severity: "INFO",
        state: "RESTRICTED",
        financialRestricted: true,
        count: null,
        summary:
          "Billing and payment failure alerts are restricted to Owner, Admin, and Analyst roles.",
        remediation: "Ask a workspace Owner or Admin to review billing health.",
        source: "BillingSubscription, BillingEvent & BillingInvoice",
        checkedAt: nowIso,
        details: { restricted: true },
      });
    } else {
      const unhealthySub =
        subscription &&
        ["PAST_DUE", "UNPAID", "INCOMPLETE", "INCOMPLETE_EXPIRED"].includes(
          subscription.status.toUpperCase(),
        )
          ? 1
          : 0;
      const paymentFailures =
        unhealthySub + failedBillingEvents + unpaidInvoices;
      alerts.push({
        id: "PAYMENT_FAILED",
        title: "Payment failed",
        severity:
          unhealthySub > 0 || unpaidInvoices > 0
            ? "CRITICAL"
            : paymentFailures > 0
              ? "WARNING"
              : "INFO",
        state: paymentFailures > 0 ? "ACTIVE" : "CLEAR",
        financialRestricted: true,
        count: paymentFailures,
        summary:
          paymentFailures > 0
            ? `Subscription status=${subscription?.status ?? "none"}, ${failedBillingEvents} failed billing webhook event(s), and ${unpaidInvoices} unpaid/past-due invoice(s).`
            : `No failed billing events or past-due invoices (subscription status=${subscription?.status ?? "none"}).`,
        remediation:
          paymentFailures > 0
            ? "Update payment method in Billing & Portal and reconcile failed billing events."
            : "No action required.",
        source: "BillingSubscription, BillingEvent & BillingInvoice",
        checkedAt: nowIso,
        details: {
          subscriptionStatus: subscription?.status ?? null,
          failedBillingEvents,
          unpaidInvoices,
        },
      });
    }

    // 5. Rendering stuck
    const stuckRendersTotal =
      staleRunningRenders + staleQueuedRenders + failedRendersRecent;
    alerts.push({
      id: "RENDERING_STUCK",
      title: "Rendering stuck",
      severity:
        staleRunningRenders > 0 || staleQueuedRenders > 0
          ? "CRITICAL"
          : failedRendersRecent > 0
            ? "WARNING"
            : "INFO",
      state: stuckRendersTotal > 0 ? "ACTIVE" : "CLEAR",
      financialRestricted: false,
      count: stuckRendersTotal,
      summary:
        stuckRendersTotal > 0
          ? `${staleRunningRenders} stale running render(s) (>60s heartbeat gap), ${staleQueuedRenders} stale queued render(s), and ${failedRendersRecent} failed render(s) in ${query.lookbackHours}h.`
          : `No stuck or recently failed video render jobs in the last ${query.lookbackHours}h.`,
      remediation:
        stuckRendersTotal > 0
          ? "Inspect render worker heartbeats and retry interrupted renders cleanly via Video studio."
          : "No action required.",
      source: "RenderJob heartbeat & status",
      checkedAt: nowIso,
      details: {
        staleRunningRenders,
        staleQueuedRenders,
        failedRendersRecent,
      },
    });

    // 6. Analytics sync failed (explicit unavailable notice until Section 119 ingestion exists)
    alerts.push({
      id: "ANALYTICS_SYNC_FAILED",
      title: "Analytics sync status",
      severity: "INFO",
      state: "UNAVAILABLE",
      financialRestricted: false,
      count: null,
      summary:
        activeSocialConnections === null
          ? "Channel count could not be evaluated; asynchronous platform analytics ingestion is not implemented, so sync status remains unavailable."
          : activeSocialConnections > 0
            ? `Linked channels present (${activeSocialConnections}), but asynchronous platform analytics ingestion is not implemented; sync status remains unavailable.`
            : "No external analytics sync pipeline or connected analytics source is configured.",
      remediation:
        "External analytics synchronization remains pending future asynchronous ingestion integration.",
      source: "SocialConnection & Analytics Pipeline contract",
      checkedAt: nowIso,
      details: {
        externalAnalyticsConnected: false,
        activeSocialConnections,
      },
    });

    // 7. Unusual API spend
    if (!includeFinancial) {
      alerts.push({
        id: "UNUSUAL_API_SPEND",
        title: "Unusual API spend",
        severity: "INFO",
        state: "RESTRICTED",
        financialRestricted: true,
        count: null,
        summary:
          "AI usage cost and spend anomaly alerts are restricted to Owner, Admin, and Analyst roles.",
        remediation:
          "Ask a workspace Analyst, Admin, or Owner to inspect AI spend.",
        source: "AIUsage & MediaGeneration",
        checkedAt: nowIso,
        details: { restricted: true },
      });
    } else {
      const rAi = recentAiRows[0] ?? {
        events: 0,
        pricedEvents: 0,
        estimatedCostUsd: null,
      };
      const bAi = baselineAiRows[0] ?? {
        events: 0,
        pricedEvents: 0,
        estimatedCostUsd: null,
        daysWithData: 0,
      };
      const rMedia = recentMediaRows[0] ?? {
        events: 0,
        pricedEvents: 0,
        actualCostUsd: null,
      };
      const bMedia = baselineMediaRows[0] ?? {
        events: 0,
        pricedEvents: 0,
        actualCostUsd: null,
      };

      // Pass raw unrounded totals into evaluateSpendSpikeSignal so threshold comparisons
      // happen before display rounding, and track priced counts for both windows/sources.
      const spike = evaluateSpendSpikeSignal({
        recentAiUsd: rAi.estimatedCostUsd,
        recentAiEvents: rAi.events,
        recentAiPricedEvents: rAi.pricedEvents,
        baseline7dAiUsd: bAi.estimatedCostUsd,
        baseline7dAiEvents: bAi.events,
        baseline7dAiPricedEvents: bAi.pricedEvents,
        baseline7dAiDaysWithData: bAi.daysWithData,
        recentMediaActualUsd: rMedia.actualCostUsd,
        recentMediaEvents: rMedia.events,
        recentMediaPricedEvents: rMedia.pricedEvents,
        baseline7dMediaActualUsd: bMedia.actualCostUsd,
        baseline7dMediaEvents: bMedia.events,
        baseline7dMediaPricedEvents: bMedia.pricedEvents,
      });

      alerts.push({
        id: "UNUSUAL_API_SPEND",
        title: "Unusual API spend",
        severity: spike.unusual ? "WARNING" : "INFO",
        state: spike.state,
        financialRestricted: true,
        count: rAi.events + rMedia.events,
        summary: spike.reason,
        remediation: spike.unusual
          ? "Review recent AI jobs, retries, and media generations in Performance & usage and Credits & usage."
          : spike.state === "UNAVAILABLE"
            ? "Inspect unpriced or baseline-free usage in Performance & usage before relying on clear status."
            : "Estimates and billed media charges remain tracked separately without anomalies.",
        source: "AIUsage (estimates) & MediaGeneration (actuals)",
        checkedAt: nowIso,
        details: {
          recentAiEvents24h: rAi.events,
          recentAiPricedEvents24h: rAi.pricedEvents,
          recentAiEstimatedUsd24h:
            rAi.estimatedCostUsd !== null
              ? roundUsd(rAi.estimatedCostUsd)
              : null,
          recentAiCoverage: spike.recentAiCoverage,
          baseline7dAiEvents: bAi.events,
          baseline7dAiPricedEvents: bAi.pricedEvents,
          baseline7dAiEstimatedUsd:
            bAi.estimatedCostUsd !== null
              ? roundUsd(bAi.estimatedCostUsd)
              : null,
          baseline7dAiCoverage: spike.baselineAiCoverage,
          aiBaselineRatio: spike.aiRatio,
          recentMediaEvents24h: rMedia.events,
          recentMediaPricedEvents24h: rMedia.pricedEvents,
          recentMediaActualUsd24h:
            rMedia.actualCostUsd !== null
              ? roundUsd(rMedia.actualCostUsd)
              : null,
          recentMediaCoverage: spike.recentMediaCoverage,
          baseline7dMediaEvents: bMedia.events,
          baseline7dMediaPricedEvents: bMedia.pricedEvents,
          baseline7dMediaActualUsd:
            bMedia.actualCostUsd !== null
              ? roundUsd(bMedia.actualCostUsd)
              : null,
          baseline7dMediaCoverage: spike.baselineMediaCoverage,
          mediaBaselineRatio: spike.mediaRatio,
          hasUnknownCost: spike.hasUnknownCost,
          estimatesAndActualsCombined: false,
          windowEndUtc: nowIso,
        },
      });
    }

    // 8. System health problem
    const coreDown = (!dbOk ? 1 : 0) + (!redisOk ? 1 : 0);
    const workerBacklogAlerts =
      (textWorkerMissingWithBacklog ? 1 : 0) +
      (renderWorkerMissingWithBacklog ? 1 : 0) +
      (mediaWorkerMissingWithBacklog ? 1 : 0);
    const systemAlertCount = coreDown + workerBacklogAlerts;

    alerts.push({
      id: "SYSTEM_HEALTH_PROBLEM",
      title: "System health problem",
      severity: systemAlertCount > 0 ? "CRITICAL" : "INFO",
      state: systemAlertCount > 0 ? "ACTIVE" : "CLEAR",
      financialRestricted: false,
      count: systemAlertCount,
      summary:
        systemAlertCount > 0
          ? `Core checks failed (${coreDown}) or worker heartbeats stale/missing with active backlog (AI=${queuedAi}, Render=${queuedRenders}, Media=${queuedMedia}).`
          : `Database and Redis reachable; background workers ${workerAlive(2) || workerAlive(3) || workerAlive(4) ? "reporting fresh heartbeats" : "idle with zero queued backlog"}.`,
      remediation:
        systemAlertCount > 0
          ? "Check Workspace health and ensure API/Redis/worker processes are online."
          : "No action required.",
      source: "PostgreSQL, Redis & Worker Heartbeats",
      checkedAt: nowIso,
      details: {
        databaseReady: dbOk,
        redisReady: redisOk,
        textWorkerAlive: workerAlive(2),
        renderWorkerAlive: workerAlive(3),
        mediaWorkerAlive: workerAlive(4),
        queuedAi,
        queuedRenders,
        queuedMedia,
      },
    });

    const response = {
      readOnly: true,
      checkedAt: nowIso,
      lookbackHours: query.lookbackHours,
      role,
      includeFinancial,
      summary: {
        totalSignals: alerts.length,
        activeCount: alerts.filter((a) => a.state === "ACTIVE").length,
        criticalCount: alerts.filter(
          (a) => a.state === "ACTIVE" && a.severity === "CRITICAL",
        ).length,
        warningCount: alerts.filter(
          (a) => a.state === "ACTIVE" && a.severity === "WARNING",
        ).length,
        restrictedCount: alerts.filter((a) => a.state === "RESTRICTED").length,
        unavailableCount: alerts.filter((a) => a.state === "UNAVAILABLE")
          .length,
      },
      alerts,
    };

    const leaked = findForbiddenAlertFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `Alerts response unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }

    return response;
  }
}

@Controller("workspaces/:organizationId/alerts")
@UseGuards(TenantGuard)
@Roles(...NOTIFICATION_ROLES)
export class AlertsController {
  constructor(private service: AlertsService) {}

  @Get()
  list(@Req() req: AuthedRequest, @Query() query: Record<string, unknown>) {
    return this.service.getAlerts(req.organizationId, req.role, query);
  }
}
