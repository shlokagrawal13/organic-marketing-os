import {
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Query,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { locallyEligibleYoutubeWhere } from "./social-channel-directory";
import { z } from "zod";
import {
  storageReport,
  parseAssetMonths,
  storageKinds,
  type StorageKind,
} from "../../../packages/core/platform-storage";
import { providerReport } from "../../../packages/core/platform-providers";
import { PlatformBillingController } from "./platform-billing";
import {
  PlatformSupportController,
  PlatformSupportService,
} from "./platform-support";
import {
  type CancellationDay,
  paymentRange,
  monthlyPaymentQuery,
  paymentMonthStarts,
  parseMonthlyPayments,
  paymentCurrencies,
  parsePaymentActivity,
  type PaymentDay,
  type PublishedCounts,
  type PublishingDay,
  activityDates,
  parseCreditActivity,
  parseFailureActivity,
  parseUserActivity,
  activityRange,
  parseOpeningPrices,
  activePriceQuery,
  reportEndQuery,
  utcMonthStarts,
  parseActivePrices,
  priceCutoffs,
} from "../../../packages/core/platform-activity";
import { Db, idSchema, parse } from "./common";
import {
  CreditsModule,
  PlatformGuard,
  configuredPlatformAdmin,
} from "./credits";
import {
  PlatformOperationsController,
  PlatformOperationsService,
} from "./platform-operations";
import {
  ERASED_WORKSPACE_NAME,
  LEGAL_HOLD_ENABLED_ACTION,
  LEGAL_HOLD_RELEASED_ACTION,
  MAX_MEMBER_OVERVIEW_ITEMS,
  MAX_USER_MEMBERSHIP_PREVIEW,
  WORKSPACE_ERASED_ACTION,
  parseConfiguredPlatformAdminIds,
  platformOrgOverviewQuerySchema,
  platformUserOverviewQuerySchema,
  resolveLegalHoldMap,
  sanitizePlatformOrganizationDetail,
  sanitizePlatformOrganizationSummary,
  sanitizePlatformUserDetail,
  sanitizePlatformUserSummary,
} from "../../../packages/core/platform-admin";

// Prisma's case-insensitive contains uses PostgreSQL ILIKE. Escape the
// pattern characters and the escape character itself for literal searches.
function literalSearch(term: string) {
  return {
    contains: term.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive" as const,
  };
}

function paidInvoices(start: string, end: string) {
  return Prisma.sql`WITH paid AS (
        SELECT i."createdAt"::date AS recorded, "amountPaid" AS amount,
          CASE WHEN e.id IS NOT NULL AND (i."subscriptionId" IS NULL OR sub.id IS NOT NULL)
            AND currency COLLATE "C" ~ '^[A-Za-z]{3}$' AND "amountPaid" >= 0
            THEN upper(currency COLLATE "C") END AS code
        FROM "BillingInvoice" i
        LEFT JOIN "BillingEvent" e ON e.id=i."billingEventId"
          AND e."organizationId"=i."organizationId" AND e.provider=i.provider
          AND e.type='invoice.paid' AND e.status='PROCESSED' AND e.applied
        LEFT JOIN "BillingSubscription" sub ON sub.id=i."subscriptionId" AND sub."organizationId"=i."organizationId"
        WHERE i."createdAt" >= ${start}::date AND i."createdAt" < ${end}::date + 1
          AND upper(i.status COLLATE "C") = 'PAID'
      )`;
}

@Injectable()
export class PlatformAdminService {
  constructor(private db: Db) {}

  async creditActivity(raw: Record<string, unknown>) {
    const range = parse(activityRange, raw);
    // On partial settlement the unused part of the hold returns to available.
    // Count that amount as released, never as spend or a new grant.
    const rows = await this.db.$queryRaw<
      {
        day: string;
        consumed: bigint;
        released: bigint;
        granted: bigint;
        removed: bigint;
        valid: boolean;
      }[]
    >`
SELECT to_char("createdAt",'YYYY-MM-DD') AS day,
sum(CASE WHEN kind='CONSUME' THEN -"reservedDelta"::bigint-"availableDelta" ELSE 0 END)::bigint AS consumed,
coalesce(sum("availableDelta") FILTER (WHERE kind IN ('CONSUME','RELEASE')),0) AS released,
coalesce(sum("availableDelta") FILTER (WHERE kind='GRANT'),0) AS granted,
-coalesce(sum("availableDelta") FILTER (WHERE kind='ADJUSTMENT'),0) AS removed,
bool_and(CASE kind
  WHEN 'GRANT' THEN "reservedDelta"=0 AND "availableDelta">0
  WHEN 'ADJUSTMENT' THEN "reservedDelta"=0 AND "availableDelta"<0
  WHEN 'RELEASE' THEN "availableDelta">0 AND "availableDelta"=-"reservedDelta"::bigint
  WHEN 'CONSUME' THEN "availableDelta">=0 AND "availableDelta"< -"reservedDelta"::bigint
  ELSE false END) AS valid
FROM "CreditEntry" WHERE kind IN ('CONSUME','RELEASE','GRANT','ADJUSTMENT')
AND "createdAt">=${range.start}::date AND "createdAt"<${range.end}::date+1
GROUP BY 1`;
    if (rows.some((row) => !row.valid))
      throw Error("Invalid credit activity evidence.");
    const byDay = new Map(rows.map((row) => [row.day, row]));
    const days = activityDates(range).map((day) => {
      const row = byDay.get(day);
      return {
        day,
        consumed: Number(row?.consumed ?? 0),
        released: Number(row?.released ?? 0),
        granted: Number(row?.granted ?? 0),
        removed: Number(row?.removed ?? 0),
      };
    });
    return {
      readOnly: true,
      days: parseCreditActivity({ readOnly: true, days }, range),
    };
  }

  async failureActivity(raw: Record<string, unknown>) {
    const range = parse(activityRange, raw);
    const rows = await this.db.$queryRaw<
      { day: string; text: number; media: number; renders: number }[]
    >`
WITH failed AS (
SELECT "createdAt", 'text' AS kind FROM "AIJob" WHERE status='FAILED'
UNION ALL SELECT "createdAt",'media' FROM "MediaGeneration" WHERE state='FAILED'
UNION ALL SELECT "createdAt",'render' FROM "RenderJob" WHERE status='FAILED'
)
SELECT to_char("createdAt",'YYYY-MM-DD') AS day,
(count(*) FILTER(WHERE kind='text'))::int AS text,
(count(*) FILTER(WHERE kind='media'))::int AS media,
(count(*) FILTER(WHERE kind='render'))::int AS renders
FROM failed WHERE "createdAt">=${range.start}::date AND "createdAt"<${range.end}::date+1 GROUP BY 1`;
    const byDay = new Map(rows.map((row) => [row.day, row]));
    const days = activityDates(range).map(
      (day) => byDay.get(day) ?? { day, text: 0, media: 0, renders: 0 },
    );
    return {
      readOnly: true,
      days: parseFailureActivity({ readOnly: true, days }, range),
    };
  }

  async userActivity(raw: Record<string, unknown>) {
    const range = parse(activityRange, raw);
    // GROUPING SETS deduplicates actors across organizations and days in the same snapshot.
    const rows = await this.db.$queryRaw<
      { day: string | null; users: number }[]
    >`
SELECT to_char(a."createdAt",'YYYY-MM-DD') AS day,count(DISTINCT a."actorId")::int AS users
FROM "AuditLog" a INNER JOIN "User" u ON u.id=a."actorId"
WHERE a."createdAt">=${range.start}::date AND a."createdAt"<${range.end}::date+1
GROUP BY GROUPING SETS ((to_char(a."createdAt",'YYYY-MM-DD')),())`;
    const byDay = new Map(rows.map((row) => [row.day, row.users]));
    const days = activityDates(range).map((day) => ({
      day,
      users: byDay.get(day) ?? 0,
    }));
    return parseUserActivity(
      { readOnly: true, days, uniqueUsers: byDay.get(null) },
      range,
    );
  }

  async providerActivity(raw: Record<string, unknown>) {
    const range = parse(activityRange, raw);
    const { start, end } = range;
    // Text records represent provider attempts. Media records represent jobs.
    // Project only known provider labels, never raw configuration or errors.
    const groups = await this.db.$queryRaw`
      WITH records AS (
        SELECT CASE WHEN provider IN ('primary','fallback') THEN provider ELSE 'otherText' END AS slot,
          CASE WHEN "unknownOutcome" THEN 'UNKNOWN' WHEN success THEN 'SUCCEEDED' ELSE 'FAILED' END AS outcome,
          "estimatedCostUsd" AS cost
        FROM "AIUsage"
        WHERE "createdAt" >= ${start}::date AND "createdAt" < ${end}::date + 1
        UNION ALL
        SELECT CASE WHEN configuration->>'provider'='openai' THEN 'openai' ELSE 'otherMedia' END,
          state::text, "actualCostUsd"
        FROM "MediaGeneration"
        WHERE "createdAt" >= ${start}::date AND "createdAt" < ${end}::date + 1
      ), priced AS (
        SELECT slot,outcome,CASE WHEN cost >= 0 AND cost < 'Infinity'::float8 THEN cost END AS usd
        FROM records
      )
      SELECT slot AS provider, count(*)::int AS total,
        (count(*) FILTER (WHERE outcome='SUCCEEDED'))::int AS succeeded,
        (count(*) FILTER (WHERE outcome='FAILED'))::int AS failed,
        (count(*) FILTER (WHERE outcome='UNKNOWN'))::int AS unknown,
        (count(*) FILTER (WHERE outcome='CANCELED'))::int AS canceled,
        (count(*) FILTER (WHERE outcome IN ('QUEUED','SUBMITTING','PENDING','OUTPUT_READY')))::int AS "inProgress",
        (count(*)-count(usd))::int AS unpriced,
        CASE WHEN count(*)=count(usd) THEN sum(usd::numeric)::float8 END AS "costUsd"
      FROM priced GROUP BY slot ORDER BY slot`;
    return providerReport.parse({ readOnly: true, range, groups });
  }

  async storageMonths(raw: Record<string, unknown>) {
    const { end } = parse(reportEndQuery, raw);
    const starts = utcMonthStarts(end);
    const rows = await this.db.$queryRaw<
      {
        month: string;
        references: number;
        archived: number;
        unknown: number;
        bytes: string;
      }[]
    >`
 SELECT to_char("createdAt",'YYYY-MM-01') AS month, count(*)::int AS "references",
 count("archivedAt")::int AS archived,
 (count(*) FILTER(WHERE bytes<0 OR bytes IS NULL))::int AS unknown,
 coalesce(sum(bytes) FILTER(WHERE bytes>=0),0)::text AS bytes
 FROM "Asset" WHERE "createdAt">=${starts[0]}::date AND "createdAt"<${end}::date+1
 GROUP BY 1`;
    const byMonth = new Map(rows.map((row) => [row.month, row]));
    const months = starts.map(
      (month) =>
        byMonth.get(month) ?? {
          month,
          references: 0,
          archived: 0,
          unknown: 0,
          bytes: "0",
        },
    );
    const response = { end, readOnly: true, months };
    parseAssetMonths(response, end);
    return response;
  }

  async storage(raw: Record<string, unknown>) {
    parse(z.strictObject({}), raw);
    // Count references, never return keys. Render sidecars have no byte column.
    // Once generated media is attached, the asset provides its size.
    const rows = await this.db.$queryRaw<
      {
        kind: StorageKind;
        references: number;
        unknown: number;
        bytes: string;
      }[]
    >`
      WITH files(kind,size) AS (
        SELECT CASE WHEN "archivedAt" IS NULL THEN 'assets' ELSE 'archived' END, bytes FROM "Asset"
        UNION ALL SELECT 'cache',bytes FROM "RenderSegment"
        UNION ALL SELECT 'staged',NULL FROM "MediaGeneration" WHERE "outputKey" IS NOT NULL AND "assetId" IS NULL
        UNION ALL
        SELECT file.kind,file.size FROM "RenderJob"
        CROSS JOIN LATERAL (VALUES
          ('renders',"outputKey","outputBytes"),
          ('thumbnails',"thumbnailKey",NULL),
          ('captions',"captionsKey",NULL)
        ) AS file(kind,path,size) WHERE file.path IS NOT NULL
      )
      SELECT kind,count(*)::int AS "references",
        (count(*) FILTER (WHERE size IS NULL OR size < 0))::int AS unknown,
        coalesce(sum(size) FILTER (WHERE size >= 0),0)::text AS bytes
      FROM files GROUP BY kind`;
    const groups: Partial<Record<StorageKind, unknown>> = {};
    for (const { kind, ...values } of rows) groups[kind] = values;
    for (const kind of storageKinds)
      groups[kind] ??= { references: 0, unknown: 0, bytes: "0" };
    return storageReport.parse({ readOnly: true, groups });
  }

  async activePrices(raw: Record<string, unknown>) {
    const { end } = parse(activePriceQuery, raw);
    return (await this.priceSnapshots([end]))[0];
  }

  async priceHistory(raw: Record<string, unknown>) {
    const { end } = parse(activePriceQuery, raw);
    return {
      readOnly: true,
      end,
      months: await this.priceSnapshots(priceCutoffs(end)),
    };
  }

  private async priceSnapshots(dates: string[]) {
    const end = dates[dates.length - 1];
    // Rank before filtering. Never substitute a prior price for an unpriced or canceled latest event.
    const rows = await this.db.$queryRaw<
      {
        cutoff: string;
        currency: string | null;
        workspaces: number;
        monthlyMinor: string | null;
      }[]
    >`
      WITH cutoffs AS (
        SELECT value AS cutoff, value::date+1 AS boundary FROM jsonb_array_elements_text(${JSON.stringify(dates)}::jsonb)
      ), events AS (
        SELECT "organizationId",provider,type,payload,"externalId","providerCreatedAt" AS ts,
          lead("providerCreatedAt") OVER (PARTITION BY "organizationId" ORDER BY "providerCreatedAt","externalId" COLLATE "C",id) AS next_ts
        FROM "BillingEvent"
        WHERE status='PROCESSED' AND applied AND "organizationId" IS NOT NULL
          AND type IN ('subscription.upserted','subscription.canceled')
          AND "providerCreatedAt"<${end}::date+1
      ), active AS (
        SELECT cutoff,CASE WHEN provider='stripe'
          AND payload->>'id'="externalId" AND payload->>'type'=type
          AND payload #>> '{data,organizationId}'="organizationId"
          AND jsonb_typeof(payload #> '{data,externalSubscriptionId}')='string'
          AND payload #>> '{data,externalSubscriptionId}' ~ '^[^[:space:]]+$'
          THEN payload #> '{data,monthlyPrice}' END price
        FROM events JOIN cutoffs ON ts<boundary AND (next_ts IS NULL OR next_ts>=boundary) WHERE type='subscription.upserted' AND payload #>> '{data,status}'='ACTIVE'
      ), priced AS (
        SELECT cutoff,CASE WHEN jsonb_typeof(price->'currency')='string'
          AND price->>'currency' ~ '^[A-Z]{3}$'
          AND jsonb_typeof(price->'minor')='number'
          AND price->>'minor' ~ '^[0-9]{1,16}$'
          THEN CASE WHEN (price->>'minor')::numeric<=9007199254740991 THEN price END END p
        FROM active
      )
      SELECT cutoff,p->>'currency' currency, count(*)::int workspaces,
        sum((p->>'minor')::numeric)::text "monthlyMinor"
      FROM priced GROUP BY 1,2 ORDER BY 1,2
    `;
    return dates.map((end) => {
      const snapshot = rows.filter((row) => row.cutoff === end);
      return parseActivePrices(
        {
          readOnly: true,
          end,
          active: snapshot.reduce((n, r) => n + r.workspaces, 0),
          unpriced: snapshot.find((r) => r.currency === null)?.workspaces ?? 0,
          items: snapshot
            .filter((r) => r.currency !== null)
            .map((r) => ({
              currency: r.currency,
              workspaces: r.workspaces,
              monthlyMinor:
                r.monthlyMinor === null ? null : Number(r.monthlyMinor),
            })),
        },
        end,
      );
    });
  }

  async openingPrices(raw: Record<string, unknown>) {
    const range = parse(activityRange, raw);
    const rows = await this.db.$queryRaw<
      {
        currency: string | null;
        workspaces: number;
        canceled: number;
        opening: string | null;
        lost: string | null;
        pastDue: number;
        unpaid: number;
        paused: number;
        trialing: number;
        otherOpening: string;
        retained: number;
        increases: number;
        decreases: number;
        unchanged: number;
        upgrades: number;
        downgrades: number;
        sameTier: number;
        missingPrices: number;
        changedCurrency: number;
        baseline: string | null;
        closingTotal: string | null;
        raised: string;
        reduced: string;
      }[]
    >`
      WITH history AS (
        SELECT "organizationId" org, "providerCreatedAt" ts, "externalId" COLLATE "C" eid,
          CASE WHEN type='subscription.canceled' THEN 'CANCELED'
            WHEN jsonb_typeof(payload #> '{data,cancelAtPeriodEnd}')='boolean'
              OR payload #> '{data,cancelAtPeriodEnd}' IS NULL THEN payload #>> '{data,status}'
          END state,
          CASE WHEN provider='stripe' AND type='subscription.upserted'
            AND payload #>> '{data,organizationId}'="organizationId"
            AND payload #>> '{data,planId}' IN ('starter','growth')
            AND jsonb_typeof(payload #> '{data,externalSubscriptionId}')='string'
            AND payload #>> '{data,externalSubscriptionId}' ~ '^[^[:space:]]+$'
            THEN payload #>> '{data,planId}' END tier,
          payload #>> '{data,externalSubscriptionId}' subscription_key,
          CASE WHEN provider='stripe' AND payload #>> '{data,organizationId}'="organizationId"
            THEN payload #> '{data,monthlyPrice}' END price
        FROM "BillingEvent"
        WHERE status='PROCESSED' AND applied AND "organizationId" IS NOT NULL
          AND type IN ('subscription.upserted','subscription.canceled')
          AND "providerCreatedAt"<${range.end}::date+1
      ), events AS (
        SELECT org,ts,eid,state,tier,subscription_key,
          CASE WHEN jsonb_typeof(price->'currency')='string' AND price->>'currency' ~ '^[A-Z]{3}$'
            AND jsonb_typeof(price->'minor')='number' AND price->>'minor' ~ '^[0-9]{1,16}$'
            THEN price END checked
        FROM history
      ), opening AS (
        SELECT DISTINCT ON (org) org,state,checked,tier,subscription_key FROM events WHERE ts<${range.start}::date
        ORDER BY org,ts DESC,eid DESC
      ), closing AS (
        SELECT DISTINCT ON (org) org,state,checked,tier,subscription_key FROM events ORDER BY org,ts DESC,eid DESC
      ), cohort AS (
        SELECT c.state closing_state,c.state='CANCELED' ended, c.state='ACTIVE' active,
          CASE WHEN c.state='ACTIVE' AND o.subscription_key=c.subscription_key
            AND o.tier IS NOT NULL AND c.tier IS NOT NULL
            THEN CASE WHEN o.tier=c.tier THEN 'same' WHEN o.tier='starter' THEN 'up' ELSE 'down' END
          END tier_change,
          o.checked IS NULL OR c.checked IS NULL AS missing_price,
          (o.checked->>'currency')<>(c.checked->>'currency') AS changed_currency,
          o.checked->>'currency' currency, (o.checked->>'minor')::numeric amount,
          CASE WHEN c.state='ACTIVE' AND c.checked->>'currency'=o.checked->>'currency'
            THEN (c.checked->>'minor')::numeric - (o.checked->>'minor')::numeric END delta
        FROM opening o JOIN closing c USING(org) WHERE o.state='ACTIVE'
          AND c.state IN ('ACTIVE','TRIALING','PAST_DUE','UNPAID','PAUSED','CANCELED')
      )
      SELECT currency,count(*)::int workspaces,(count(*) FILTER (WHERE ended))::int canceled,
        (count(*) FILTER (WHERE closing_state='PAST_DUE'))::int "pastDue",
        (count(*) FILTER (WHERE closing_state='UNPAID'))::int unpaid,
        (count(*) FILTER (WHERE closing_state='PAUSED'))::int paused,
        (count(*) FILTER (WHERE closing_state='TRIALING'))::int trialing,
        coalesce(sum(amount) FILTER (WHERE NOT active AND NOT ended),0)::text "otherOpening",
        sum(amount)::text opening, sum(CASE WHEN ended THEN amount ELSE 0 END)::text lost,
        (count(*) FILTER (WHERE active))::int retained,
        (count(*) FILTER (WHERE delta>0))::int increases,
        (count(*) FILTER (WHERE delta<0))::int decreases,
        (count(*) FILTER (WHERE delta=0))::int unchanged,
        (count(*) FILTER (WHERE tier_change='up'))::int upgrades,
        (count(*) FILTER (WHERE tier_change='down'))::int downgrades,
        (count(*) FILTER (WHERE tier_change='same'))::int "sameTier",
        (count(*) FILTER (WHERE active AND missing_price))::int "missingPrices",
        (count(*) FILTER (WHERE active AND changed_currency))::int "changedCurrency",
        (sum(amount) FILTER (WHERE delta IS NOT NULL))::text baseline,
        sum(amount+delta)::text AS "closingTotal",
        coalesce(sum(delta) FILTER (WHERE delta>0),0)::text raised,
        coalesce(sum(-delta) FILTER (WHERE delta<0),0)::text reduced
      FROM cohort GROUP BY currency ORDER BY currency`;
    const report = {
      readOnly: true,
      range,
      items: rows.map(
        ({
          currency,
          workspaces,
          canceled,
          opening,
          lost,
          pastDue,
          unpaid,
          paused,
          trialing,
          otherOpening,
          retained,
          increases,
          decreases,
          unchanged,
          upgrades,
          downgrades,
          sameTier,
          missingPrices,
          changedCurrency,
          baseline,
          closingTotal,
          raised,
          reduced,
        }) => ({
          currency,
          workspaces,
          canceled,
          openingMinor: currency ? Number(opening) : null,
          canceledMinor: currency ? Number(lost) : null,
          pastDue,
          unpaid,
          paused,
          trialing,
          otherOpeningMinor: currency ? Number(otherOpening) : null,
          movement: {
            retained,
            increases,
            decreases,
            unchanged,
            upgrades,
            downgrades,
            sameTier,
            missingPrices,
            changedCurrency,
            comparableOpeningMinor: baseline === null ? null : Number(baseline),
            comparableClosingMinor:
              closingTotal === null ? null : Number(closingTotal),
            increaseMinor: Number(raised),
            decreaseMinor: Number(reduced),
          },
        }),
      ),
    };
    parseOpeningPrices(report, range);
    return report;
  }
  async cancellationActivity(raw: Record<string, unknown>) {
    const { start, end } = parse(activityRange, raw);
    // The last event before the range is each workspace's opening state.
    // Same-second ties follow eventIsNewer in core/billing (ASCII IDs).
    const rows = await this.db.$queryRaw<
      (CancellationDay & {
        activeAtStart: number;
        activeAtEnd: number;
        unknownAtEnd: number;
        canceledAtEnd: number;
        unclassified: number;
      })[]
    >`
      WITH events AS (
        SELECT "organizationId" AS org, "providerCreatedAt" AS ts,
          "externalId" COLLATE "C" AS eid,
          CASE WHEN type='subscription.canceled' THEN 'CANCELED'
               ELSE payload #>> '{data,status}' END AS state,
          payload #> '{data,cancelAtPeriodEnd}' AS flag
        FROM "BillingEvent"
        WHERE status='PROCESSED' AND applied AND "organizationId" IS NOT NULL
          AND type IN ('subscription.upserted','subscription.canceled')
          AND "providerCreatedAt" < ${end}::date + 1
      ), history AS (
        (SELECT DISTINCT ON (org) * FROM events WHERE ts < ${start}::date
          ORDER BY org,ts DESC,eid DESC)
        UNION ALL
        SELECT * FROM events WHERE ts >= ${start}::date
      ), states AS (
        SELECT org,ts,eid,
          CASE WHEN state='CANCELED' THEN 'CANCELED'
               WHEN state IN ('TRIALING','ACTIVE','PAST_DUE','UNPAID','PAUSED')
                AND (flag IS NULL OR jsonb_typeof(flag)='boolean') THEN state END AS status,
          coalesce(flag='true'::jsonb,false) AND state <> 'CANCELED' AS scheduled
        FROM history
      ), changes AS (
        SELECT *,lag(status) OVER w AS prior,lag(scheduled) OVER w AS was_scheduled,
          first_value(CASE WHEN ts < ${start}::date THEN status END) OVER w AS opening,
          lead(ts) OVER w IS NULL AS final
        FROM states WINDOW w AS (PARTITION BY org ORDER BY ts,eid)
      ), totals AS (
        SELECT
          (count(*) FILTER (WHERE final AND opening='ACTIVE' AND status IS NOT NULL))::int AS active,
          (count(*) FILTER (WHERE final AND opening='ACTIVE' AND status='ACTIVE'))::int AS retained,
          (count(*) FILTER (WHERE final AND opening='ACTIVE' AND status IS NULL))::int AS missing,
          (count(*) FILTER (WHERE final AND opening='ACTIVE' AND status='CANCELED'))::int AS canceled,
          (count(*) FILTER (WHERE ts >= ${start}::date AND
            (status IS NULL OR (prior IS NULL AND (scheduled OR status='CANCELED')))))::int AS uncertain
        FROM changes
      ), daily AS (
        SELECT ts::date AS recorded,
          (count(*) FILTER (WHERE scheduled AND NOT was_scheduled))::int AS scheduled,
          (count(*) FILTER (WHERE was_scheduled AND NOT scheduled AND status <> 'CANCELED'))::int AS withdrawn,
          (count(*) FILTER (WHERE prior <> 'CANCELED' AND status='CANCELED'))::int AS ended
        FROM changes WHERE ts >= ${start}::date AND prior IS NOT NULL AND status IS NOT NULL
        GROUP BY 1
      )
      SELECT to_char(d::date,'YYYY-MM-DD') AS day,coalesce(scheduled,0) AS scheduled,
        coalesce(withdrawn,0) AS withdrawn,coalesce(ended,0) AS ended,
        retained AS "activeAtEnd",missing AS "unknownAtEnd",
        active AS "activeAtStart",canceled AS "canceledAtEnd",uncertain AS unclassified
      FROM generate_series(${start}::timestamp,${end}::timestamp,interval '1 day') d
      CROSS JOIN totals LEFT JOIN daily ON recorded=d::date ORDER BY d`;
    const {
      activeAtStart,
      activeAtEnd,
      unknownAtEnd,
      canceledAtEnd,
      unclassified,
    } = rows[0];
    return {
      readOnly: true,
      activeAtStart,
      activeAtEnd,
      unknownAtEnd,
      canceledAtEnd,
      unclassified,
      days: rows.map(({ day, scheduled, withdrawn, ended }) => ({
        day,
        scheduled,
        withdrawn,
        ended,
      })),
    };
  }

  async paymentCurrencies(raw: Record<string, unknown>) {
    const range = parse(activityRange, raw);
    const rows = await this.db.$queryRaw<
      { currency: string; invoices: number; amount: bigint }[]
    >`
      ${paidInvoices(range.start, range.end)}
      SELECT code AS currency, count(*)::int AS invoices, sum(amount) AS amount
      FROM paid WHERE code IS NOT NULL GROUP BY code ORDER BY code`;
    return paymentCurrencies.parse({
      readOnly: true,
      range,
      items: rows.map((row) => ({ ...row, amount: Number(row.amount) })),
    });
  }

  async monthlyPayments(raw: Record<string, unknown>) {
    const query = parse(monthlyPaymentQuery, raw);
    const { currency, end } = query;
    const dates = paymentMonthStarts(end);
    const rows = await this.db.$queryRaw<
      (Omit<PaymentDay, "amount"> & { amount: bigint })[]
    >`
      ${paidInvoices(dates[0], end)}
      SELECT to_char(date_trunc('month',recorded::timestamp),'YYYY-MM-DD') AS day,
        (count(*) FILTER (WHERE code=${currency}))::int AS invoices,
        coalesce(sum(amount) FILTER (WHERE code=${currency}),0) AS amount,
        (count(*) FILTER (WHERE code IS NULL))::int AS incomplete,
        (count(*) FILTER (WHERE code<>${currency}))::int AS other
      FROM paid GROUP BY 1`;
    const byMonth = new Map(
      rows.map((row) => [row.day, { ...row, amount: Number(row.amount) }]),
    );
    const months = dates.map(
      (day) =>
        byMonth.get(day) ?? {
          day,
          invoices: 0,
          amount: 0,
          incomplete: 0,
          other: 0,
        },
    );
    const response = { readOnly: true, ...query, months };
    parseMonthlyPayments(response, query);
    return response;
  }

  async paymentActivity(raw: Record<string, unknown>) {
    const query = parse(paymentRange, raw);
    const { start, end, currency } = query;
    // Prisma timestamps store UTC. Invoice creation is the recording time,
    // not a provider settlement date. Never mix amounts across currencies.
    const rows = await this.db.$queryRaw<
      (Omit<PaymentDay, "amount"> & { amount: bigint })[]
    >`
      ${paidInvoices(start, end)}
      SELECT to_char(recorded,'YYYY-MM-DD') AS day,
        (count(*) FILTER (WHERE code=${currency}))::int AS invoices,
        coalesce(sum(amount) FILTER (WHERE code=${currency}),0) AS amount,
        (count(*) FILTER (WHERE code IS NULL))::int AS incomplete,
        (count(*) FILTER (WHERE code<>${currency}))::int AS other
      FROM paid GROUP BY recorded`;
    const byDate = new Map(
      rows.map((row) => [row.day, { ...row, amount: Number(row.amount) }]),
    );
    const days = activityDates(query).map(
      (day) =>
        byDate.get(day) ?? {
          day,
          invoices: 0,
          amount: 0,
          incomplete: 0,
          other: 0,
        },
    );
    const response = { readOnly: true, currency, days };
    parsePaymentActivity(response, query);
    return response;
  }

  async publishedActivity(raw: Record<string, unknown>) {
    const { start, end } = parse(activityRange, raw);
    // Keep valid historical revisions. Recompute distinct totals across the
    // whole interval since the same item may appear on multiple days.
    const rows = await this.db.$queryRaw<
      (PublishedCounts & { day: string | null })[]
    >`
      SELECT to_char(a."completedAt"::date,'YYYY-MM-DD') AS day,
        count(DISTINCT (a."organizationId",a."contentId"))::int AS items,
        count(DISTINCT (a."organizationId",a."contentId",a."contentRevision"))::int AS revisions,
        count(*)::int AS confirmations
      FROM "PublicationAttempt" a
      JOIN "PublicationIntent" i ON i.id=a."intentId"
        AND i."organizationId"=a."organizationId" AND i."contentId"=a."contentId"
        AND i."contentRevision"=a."contentRevision"
      JOIN "ContentItem" c ON c.id=a."contentId" AND c."organizationId"=a."organizationId"
      JOIN "SocialConnection" s ON s.id=a."connectionId" AND s."organizationId"=a."organizationId"
      WHERE a.status='CONFIRMED' AND a."contentRevision" BETWEEN 1 AND c.revision
        AND a."completedAt" >= ${start}::date AND a."completedAt" < ${end}::date+1
      GROUP BY GROUPING SETS ((a."completedAt"::date),())`;
    const counts = new Map(rows.map(({ day, ...values }) => [day, values]));
    const days = activityDates({ start, end }).map((day) => ({
      day,
      ...(counts.get(day) ?? { items: 0, revisions: 0, confirmations: 0 }),
    }));
    return { readOnly: true, days, totals: counts.get(null) };
  }

  async publishingActivity(raw: Record<string, unknown>) {
    const { start, end } = parse(activityRange, raw);
    // Match workspace analytics: reconciliation updates the original attempt.
    // Scheduled intents without a recorded attempt are outside this count.
    const rows = await this.db.$queryRaw<PublishingDay[]>`
      SELECT to_char("createdAt"::date,'YYYY-MM-DD') AS day,
        (count(*) FILTER (WHERE status='CONFIRMED'))::int AS confirmed,
        (count(*) FILTER (WHERE status='REJECTED'))::int AS rejected,
        (count(*) FILTER (WHERE status='BLOCKED'))::int AS blocked,
        (count(*) FILTER (WHERE status='RESERVED'))::int AS reserved,
        (count(*) FILTER (WHERE status='SUBMITTING'))::int AS submitting,
        (count(*) FILTER (WHERE status='UNKNOWN'))::int AS unknown
      FROM "PublicationAttempt"
      WHERE "createdAt" >= ${start}::date AND "createdAt" < ${end}::date + 1
      GROUP BY 1`;
    const byDate = new Map(rows.map((row) => [row.day, row]));
    const days = activityDates({ start, end }).map(
      (day) =>
        byDate.get(day) ?? {
          day,
          confirmed: 0,
          rejected: 0,
          blocked: 0,
          reserved: 0,
          submitting: 0,
          unknown: 0,
        },
    );
    return { readOnly: true, days };
  }

  async renderActivity(raw: Record<string, unknown>) {
    const { start, end } = parse(activityRange, raw);
    // A retry is a separate job. Never infer a finish date from creation.
    const rows = await this.db.$queryRaw<
      Array<{
        day: string | null;
        succeeded: number;
        failed: number;
        canceled: number;
      }>
    >`
      SELECT to_char("completedAt"::date,'YYYY-MM-DD') AS day,
        (count(*) FILTER (WHERE status='SUCCEEDED'))::int AS succeeded,
        (count(*) FILTER (WHERE status='FAILED'))::int AS failed,
        (count(*) FILTER (WHERE status='CANCELED'))::int AS canceled
      FROM "RenderJob"
      WHERE status IN ('SUCCEEDED','FAILED','CANCELED')
        AND ("completedAt" IS NULL OR ("completedAt" >= ${start}::date AND "completedAt" < ${end}::date + 1))
      GROUP BY 1`;
    const byDate = new Map(rows.map((row) => [row.day, row]));
    const missing = byDate.get(null);
    const days = activityDates({ start, end }).map(
      (day) => byDate.get(day) ?? { day, succeeded: 0, failed: 0, canceled: 0 },
    );
    return {
      readOnly: true,
      days,
      undatedAllTime: missing
        ? missing.succeeded + missing.failed + missing.canceled
        : 0,
    };
  }

  async activity(raw: Record<string, unknown>) {
    const { start, end } = parse(activityRange, raw);
    // Prisma stores these UTC timestamps without a time zone. Aggregate all
    // three series in one statement so they share a consistent snapshot.
    const days = await this.db.$queryRaw`
      WITH calendar AS (
        SELECT ${start}::date + i AS day FROM generate_series(0, ${end}::date - ${start}::date) AS series(i)
      ),
      s0 AS (
        SELECT "createdAt"::date AS day, count(*)::int AS n FROM "User"
        WHERE "createdAt" >= ${start}::date AND "createdAt" < ${end}::date + 1
        GROUP BY 1
      ),
      s1 AS (
        SELECT "createdAt"::date AS day, count(*)::int AS n FROM "Organization"
        WHERE "createdAt" >= ${start}::date AND "createdAt" < ${end}::date + 1
        GROUP BY 1
      ),
      s2 AS (
        SELECT "createdAt"::date AS day, count(*)::int AS n FROM "ContentItem"
        WHERE "createdAt" >= ${start}::date AND "createdAt" < ${end}::date + 1
        GROUP BY 1
      )
      SELECT to_char(calendar.day,'YYYY-MM-DD') AS day,
        coalesce(s0.n,0) AS users, coalesce(s1.n,0) AS organizations, coalesce(s2.n,0) AS content
      FROM calendar LEFT JOIN s0 USING(day) LEFT JOIN s1 USING(day) LEFT JOIN s2 USING(day)
      ORDER BY calendar.day`;
    return { readOnly: true, days };
  }

  async getSummary() {
    const [
      organizations,
      erasedOrganizations,
      legalHoldAudits,
      users,
      verifiedUsers,
      activeMemberships,
      totalSubscriptions,
      activeSubscriptions,
      creditAggregate,
      aiJobs,
      renderJobs,
      mediaGenerations,
    ] = await Promise.all([
      this.db.organization.count(),
      this.db.organization.count({
        where: {
          OR: [
            { name: ERASED_WORKSPACE_NAME },
            { audits: { some: { action: WORKSPACE_ERASED_ACTION } } },
          ],
        },
      }),
      this.db.auditLog.findMany({
        where: {
          action: {
            in: [LEGAL_HOLD_ENABLED_ACTION, LEGAL_HOLD_RELEASED_ACTION],
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        distinct: ["organizationId"],
        select: { organizationId: true, action: true, createdAt: true },
      }),
      this.db.user.count(),
      this.db.user.count({ where: { verifiedAt: { not: null } } }),
      this.db.membership.count(),
      this.db.billingSubscription.count(),
      this.db.billingSubscription.count({
        where: { status: { in: ["ACTIVE", "TRIALING"] } },
      }),
      this.db.creditAccount.aggregate({
        _sum: { available: true, reserved: true },
      }),
      this.db.aIJob.count(),
      this.db.renderJob.count(),
      this.db.mediaGeneration.count(),
    ]);

    const holdMap = resolveLegalHoldMap(legalHoldAudits);
    let organizationsWithActiveLegalHold = 0;
    for (const hold of holdMap.values()) {
      if (hold.active) organizationsWithActiveLegalHold += 1;
    }

    return {
      generatedAt: new Date().toISOString(),
      readOnly: true,
      totals: {
        organizations,
        erasedOrganizations,
        organizationsWithActiveLegalHold,
        users,
        verifiedUsers,
        unverifiedUsers: users - verifiedUsers,
        activeMemberships,
        subscriptions: {
          total: totalSubscriptions,
          active: activeSubscriptions,
        },
        credits: {
          totalAvailable: creditAggregate._sum.available ?? 0,
          totalReserved: creditAggregate._sum.reserved ?? 0,
        },
        jobs: {
          ai: aiJobs,
          render: renderJobs,
          media: mediaGenerations,
        },
      },
    };
  }

  async listOrganizations(rawQuery: Record<string, unknown>) {
    const query = parse(platformOrgOverviewQuerySchema, rawQuery);
    const clauses: Record<string, unknown>[] = [];
    if (query.search) {
      clauses.push({
        name: literalSearch(query.search),
      });
    }
    if (query.erased === true) {
      clauses.push({
        OR: [
          { name: ERASED_WORKSPACE_NAME },
          { audits: { some: { action: WORKSPACE_ERASED_ACTION } } },
        ],
      });
    } else if (query.erased === false) {
      clauses.push({
        AND: [
          { name: { not: ERASED_WORKSPACE_NAME } },
          { audits: { none: { action: WORKSPACE_ERASED_ACTION } } },
        ],
      });
    }
    const where = clauses.length > 0 ? { AND: clauses } : {};

    const [totalCount, rows] = await Promise.all([
      this.db.organization.count({ where }),
      this.db.organization.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: query.take + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          name: true,
          timezone: true,
          settingsRevision: true,
          createdAt: true,
          creditAccount: {
            select: { available: true, reserved: true, revision: true },
          },
          billingSubscription: {
            select: {
              planId: true,
              status: true,
              cancelAtPeriodEnd: true,
              currentPeriodStart: true,
              currentPeriodEnd: true,
              plan: { select: { name: true } },
            },
          },
          _count: {
            select: {
              memberships: true,
              content: true,
              campaigns: true,
              assets: true,
              renders: true,
              jobs: true,
              mediaGenerations: true,
            },
          },
        },
      }),
    ]);

    const hasMore = rows.length > query.take;
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    const orgIds = pageRows.map((row) => row.id);

    const [legalHoldAudits, erasedAudits, activeSocialCounts] =
      orgIds.length === 0
        ? [[], [], []]
        : await Promise.all([
            this.db.auditLog.findMany({
              where: {
                organizationId: { in: orgIds },
                action: {
                  in: [LEGAL_HOLD_ENABLED_ACTION, LEGAL_HOLD_RELEASED_ACTION],
                },
              },
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              distinct: ["organizationId"],
              select: { organizationId: true, action: true, createdAt: true },
            }),
            this.db.auditLog.findMany({
              where: {
                organizationId: { in: orgIds },
                action: WORKSPACE_ERASED_ACTION,
              },
              distinct: ["organizationId"],
              select: { organizationId: true },
            }),
            this.db.socialConnection.groupBy({
              by: ["organizationId"],
              where: { organizationId: { in: orgIds }, revokedAt: null },
              _count: { _all: true },
            }),
          ]);

    const holdMap = resolveLegalHoldMap(legalHoldAudits);
    const erasedSet = new Set(erasedAudits.map((row) => row.organizationId));
    const socialCountMap = new Map(
      activeSocialCounts.map((row) => [row.organizationId, row._count._all]),
    );

    const items = pageRows.map((row) =>
      sanitizePlatformOrganizationSummary({
        id: row.id,
        name: row.name,
        timezone: row.timezone,
        settingsRevision: row.settingsRevision,
        createdAt: row.createdAt,
        hasErasedAudit: erasedSet.has(row.id),
        legalHold: holdMap.get(row.id) ?? null,
        counts: {
          members: row._count.memberships,
          contentItems: row._count.content,
          campaigns: row._count.campaigns,
          assets: row._count.assets,
          renderJobs: row._count.renders,
          aiJobs: row._count.jobs,
          mediaGenerations: row._count.mediaGenerations,
          activeSocialConnections: socialCountMap.get(row.id) ?? 0,
        },
        credits: row.creditAccount,
        subscription: row.billingSubscription
          ? {
              planId: row.billingSubscription.planId,
              planName: row.billingSubscription.plan.name,
              status: row.billingSubscription.status,
              cancelAtPeriodEnd: row.billingSubscription.cancelAtPeriodEnd,
              currentPeriodStart: row.billingSubscription.currentPeriodStart,
              currentPeriodEnd: row.billingSubscription.currentPeriodEnd,
            }
          : null,
      }),
    );

    const nextCursor = hasMore ? items[items.length - 1].id : null;
    return {
      totalCount,
      take: query.take,
      nextCursor,
      items,
    };
  }

  async getOrganization(organizationId: string) {
    const validId = idSchema.parse(organizationId);
    const now = new Date();
    const row = await this.db.organization.findUnique({
      where: { id: validId },
      select: {
        id: true,
        name: true,
        timezone: true,
        settingsRevision: true,
        createdAt: true,
        creditAccount: {
          select: { available: true, reserved: true, revision: true },
        },
        billingSubscription: {
          select: {
            planId: true,
            status: true,
            cancelAtPeriodEnd: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
            plan: { select: { name: true } },
          },
        },
        memberships: {
          take: MAX_MEMBER_OVERVIEW_ITEMS,
          orderBy: [{ role: "asc" }, { createdAt: "asc" }, { userId: "asc" }],
          select: {
            role: true,
            createdAt: true,
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                verifiedAt: true,
              },
            },
          },
        },
        _count: {
          select: {
            memberships: true,
            content: true,
            campaigns: true,
            assets: true,
            renders: true,
            jobs: true,
            mediaGenerations: true,
          },
        },
      },
    });
    if (!row) throw new NotFoundException("Organization not found.");

    const [
      legalHoldAudits,
      erasedAudit,
      [activeSocialConnections, locallyEligibleYoutubeConnections],
      pendingInvitationCount,
    ] = await Promise.all([
      this.db.auditLog.findMany({
        where: {
          organizationId: validId,
          action: {
            in: [LEGAL_HOLD_ENABLED_ACTION, LEGAL_HOLD_RELEASED_ACTION],
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { organizationId: true, action: true, createdAt: true },
      }),
      this.db.auditLog.findFirst({
        where: { organizationId: validId, action: WORKSPACE_ERASED_ACTION },
        select: { id: true },
      }),
      this.db.$transaction(
        [
          this.db.socialConnection.count({
            where: { organizationId: validId, revokedAt: null },
          }),
          this.db.socialConnection.count({
            where: locallyEligibleYoutubeWhere(validId, now),
          }),
        ],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      ),
      this.db.invitation.count({
        where: { organizationId: validId, expiresAt: { gt: now } },
      }),
    ]);

    const legalHold = resolveLegalHoldMap(legalHoldAudits).get(validId) ?? {
      active: false,
      updatedAt: null,
    };

    return {
      organization: sanitizePlatformOrganizationDetail({
        id: row.id,
        name: row.name,
        timezone: row.timezone,
        settingsRevision: row.settingsRevision,
        createdAt: row.createdAt,
        hasErasedAudit: Boolean(erasedAudit),
        legalHold,
        pendingInvitationCount,
        counts: {
          members: row._count.memberships,
          contentItems: row._count.content,
          campaigns: row._count.campaigns,
          assets: row._count.assets,
          renderJobs: row._count.renders,
          aiJobs: row._count.jobs,
          mediaGenerations: row._count.mediaGenerations,
          activeSocialConnections,
          locallyEligibleYoutubeConnections,
        },
        credits: row.creditAccount,
        subscription: row.billingSubscription
          ? {
              planId: row.billingSubscription.planId,
              planName: row.billingSubscription.plan.name,
              status: row.billingSubscription.status,
              cancelAtPeriodEnd: row.billingSubscription.cancelAtPeriodEnd,
              currentPeriodStart: row.billingSubscription.currentPeriodStart,
              currentPeriodEnd: row.billingSubscription.currentPeriodEnd,
            }
          : null,
        members: row.memberships.map((membership) => ({
          userId: membership.user.id,
          name: membership.user.name,
          email: membership.user.email,
          verifiedAt: membership.user.verifiedAt,
          role: membership.role,
          joinedAt: membership.createdAt,
        })),
      }),
    };
  }

  async listUsers(rawQuery: Record<string, unknown>) {
    const query = parse(platformUserOverviewQuerySchema, rawQuery);
    const clauses: Record<string, unknown>[] = [];
    if (query.search) {
      clauses.push({
        OR: [
          { email: literalSearch(query.search) },
          { name: literalSearch(query.search) },
        ],
      });
    }
    if (query.verified === true) {
      clauses.push({ verifiedAt: { not: null } });
    } else if (query.verified === false) {
      clauses.push({ verifiedAt: null });
    }
    const where = clauses.length > 0 ? { AND: clauses } : {};

    const [totalCount, rows] = await Promise.all([
      this.db.user.count({ where }),
      this.db.user.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: query.take + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          name: true,
          email: true,
          verifiedAt: true,
          createdAt: true,
          _count: { select: { memberships: true } },
          memberships: {
            take: MAX_USER_MEMBERSHIP_PREVIEW,
            orderBy: [{ createdAt: "desc" }, { organizationId: "asc" }],
            select: {
              organizationId: true,
              role: true,
              createdAt: true,
              organization: {
                select: {
                  name: true,
                  audits: {
                    where: { action: WORKSPACE_ERASED_ACTION },
                    take: 1,
                    select: { id: true },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    const configuredAdminSet = new Set(
      parseConfiguredPlatformAdminIds(process.env.PLATFORM_ADMIN_USER_IDS),
    );
    const hasMore = rows.length > query.take;
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    const items = pageRows.map((row) =>
      sanitizePlatformUserSummary({
        id: row.id,
        name: row.name,
        email: row.email,
        verifiedAt: row.verifiedAt,
        createdAt: row.createdAt,
        platformAdminConfigured: configuredAdminSet.has(row.id),
        membershipCount: row._count.memberships,
        memberships: row.memberships.map((membership) => ({
          organizationId: membership.organizationId,
          organizationName: membership.organization.name,
          organizationErased:
            membership.organization.audits.length > 0 ||
            membership.organization.name === ERASED_WORKSPACE_NAME,
          role: membership.role,
          joinedAt: membership.createdAt,
        })),
      }),
    );

    const nextCursor = hasMore ? items[items.length - 1].id : null;
    return {
      totalCount,
      take: query.take,
      nextCursor,
      items,
    };
  }

  async getUser(userId: string) {
    const validId = idSchema.parse(userId);
    const now = new Date();
    const [row, activeSessionCount] = await Promise.all([
      this.db.user.findUnique({
        where: { id: validId },
        select: {
          id: true,
          name: true,
          email: true,
          verifiedAt: true,
          createdAt: true,
          _count: { select: { memberships: true } },
          memberships: {
            take: MAX_MEMBER_OVERVIEW_ITEMS,
            orderBy: [{ createdAt: "desc" }, { organizationId: "asc" }],
            select: {
              organizationId: true,
              role: true,
              createdAt: true,
              organization: {
                select: {
                  name: true,
                  audits: {
                    where: { action: WORKSPACE_ERASED_ACTION },
                    take: 1,
                    select: { id: true },
                  },
                },
              },
            },
          },
        },
      }),
      this.db.session.count({
        where: { userId: validId, expiresAt: { gt: now } },
      }),
    ]);

    if (!row) throw new NotFoundException("User not found.");

    return {
      user: sanitizePlatformUserDetail({
        id: row.id,
        name: row.name,
        email: row.email,
        verifiedAt: row.verifiedAt,
        createdAt: row.createdAt,
        platformAdminConfigured: configuredPlatformAdmin(row.id),
        membershipCount: row._count.memberships,
        activeSessionCount,
        memberships: row.memberships.map((membership) => ({
          organizationId: membership.organizationId,
          organizationName: membership.organization.name,
          organizationErased:
            membership.organization.audits.length > 0 ||
            membership.organization.name === ERASED_WORKSPACE_NAME,
          role: membership.role,
          joinedAt: membership.createdAt,
        })),
      }),
    };
  }
}

@Controller("platform/overview")
@UseGuards(PlatformGuard)
export class PlatformAdminController {
  constructor(private service: PlatformAdminService) {}

  @Get("credit-activity")
  creditActivity(@Query() query: Record<string, unknown>) {
    return this.service.creditActivity(query);
  }
  @Get("failure-activity")
  failureActivity(@Query() query: Record<string, unknown>) {
    return this.service.failureActivity(query);
  }
  @Get("user-activity")
  userActivity(@Query() query: Record<string, unknown>) {
    return this.service.userActivity(query);
  }
  @Get("provider-activity")
  providerActivity(@Query() query: Record<string, unknown>) {
    return this.service.providerActivity(query);
  }

  @Get("storage-months")
  storageMonths(@Query() query: Record<string, unknown>) {
    return this.service.storageMonths(query);
  }
  @Get("storage")
  storage(@Query() query: Record<string, unknown>) {
    return this.service.storage(query);
  }

  @Get("price-history")
  priceHistory(@Query() query: Record<string, unknown>) {
    return this.service.priceHistory(query);
  }
  @Get("active-prices")
  activePrices(@Query() query: Record<string, unknown>) {
    return this.service.activePrices(query);
  }

  @Get("opening-prices")
  openingPrices(@Query() query: Record<string, unknown>) {
    return this.service.openingPrices(query);
  }
  @Get("cancellation-activity")
  cancellationActivity(@Query() query: Record<string, unknown>) {
    return this.service.cancellationActivity(query);
  }

  @Get("payment-currencies")
  paymentCurrencies(@Query() query: Record<string, unknown>) {
    return this.service.paymentCurrencies(query);
  }

  @Get("monthly-payments")
  monthlyPayments(@Query() query: Record<string, unknown>) {
    return this.service.monthlyPayments(query);
  }

  @Get("payment-activity")
  paymentActivity(@Query() query: Record<string, unknown>) {
    return this.service.paymentActivity(query);
  }

  @Get("published-activity")
  publishedActivity(@Query() query: Record<string, unknown>) {
    return this.service.publishedActivity(query);
  }

  @Get("publishing-activity")
  publishingActivity(@Query() query: Record<string, unknown>) {
    return this.service.publishingActivity(query);
  }

  @Get("render-activity")
  renderActivity(@Query() query: Record<string, unknown>) {
    return this.service.renderActivity(query);
  }

  @Get("activity")
  activity(@Query() query: Record<string, unknown>) {
    return this.service.activity(query);
  }

  @Get("summary")
  summary() {
    return this.service.getSummary();
  }

  @Get("organizations")
  organizations(@Query() query: Record<string, unknown>) {
    return this.service.listOrganizations(query);
  }

  @Get("organizations/:organizationId")
  organization(@Param("organizationId") organizationId: string) {
    return this.service.getOrganization(organizationId);
  }

  @Get("users")
  users(@Query() query: Record<string, unknown>) {
    return this.service.listUsers(query);
  }

  @Get("users/:userId")
  user(@Param("userId") userId: string) {
    return this.service.getUser(userId);
  }
}

@Module({
  imports: [CreditsModule],
  controllers: [
    PlatformAdminController,
    PlatformOperationsController,
    PlatformBillingController,
    PlatformSupportController,
  ],
  providers: [
    PlatformAdminService,
    PlatformOperationsService,
    PlatformSupportService,
  ],
})
export class PlatformAdminModule {}
