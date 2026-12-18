import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  LOCALE_PROFILES,
  LOCALIZATION_ANALYSIS_BASIS,
  LOCALIZATION_CSV_HEADERS,
  TARGET_LOCALES,
  buildLocalizationAuditReport,
  evaluateTextLocalization,
  findForbiddenLocalizationFields,
  inferDefaultTargetLocale,
  localizationAuditQuerySchema,
  localizationCheckInputSchema,
  localizationExportQuerySchema,
  serializeLocalizationAuditCsv,
} from "../packages/core/localization";
import { LocalizationService } from "../dist/apps/api/src/localization";

function parseRfc4180Csv(raw: string): string[][] {
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

describe("LOCALIZATION-01A-C: Unit Contracts & PGlite Isolation", () => {
  test("maps workspace timezones, validates schemas, and detects currency, timezone, script, CTA, and terminology friction", () => {
    assert.equal(TARGET_LOCALES.length, 8);
    assert.equal(inferDefaultTargetLocale("Asia/Kolkata"), "IN_EN_HINGLISH");
    assert.equal(inferDefaultTargetLocale("America/Los_Angeles"), "US_EN");
    assert.equal(inferDefaultTargetLocale("Europe/London"), "UK_EN");
    assert.equal(inferDefaultTargetLocale("Asia/Dubai"), "UAE_EN");
    assert.equal(inferDefaultTargetLocale("Asia/Tokyo"), "JP_JA");

    assert.throws(() => localizationAuditQuerySchema.parse({ extra: 1 }));
    assert.throws(() =>
      localizationAuditQuerySchema.parse({ targetLocale: "XX" }),
    );
    assert.throws(() =>
      localizationCheckInputSchema.parse({ targetLocale: "IN_EN_HINGLISH" }),
    );
    assert.throws(() =>
      localizationExportQuerySchema.parse({ format: "xlsx" }),
    );

    // India Hinglish profile flags USD ($), PST, zip code, sales tax, and missing CTA
    const friction = evaluateTextLocalization({
      contentId: "c1",
      title: "US Webinar Deal",
      platform: "Instagram",
      format: "Video",
      status: "DRAFT",
      hook: "Only $49 before PST midnight!",
      body: "Enter your zip code plus sales tax at checkout.",
      cta: "",
      workspaceTimezone: "Asia/Kolkata",
      profile: LOCALE_PROFILES.IN_EN_HINGLISH,
      matchingSeasonalTitles: ["Diwali Gifting Push"],
    });
    assert.deepEqual(friction.detectedForeignCurrencies, ["USD ($)"]);
    assert.deepEqual(friction.detectedForeignTimezones, ["PST"]);
    assert.deepEqual(friction.detectedTerminologyFlags, [
      "zip code",
      "sales tax",
    ]);
    assert.equal(friction.hasCta, false);
    assert.equal(friction.readinessTier, "HIGH_FRICTION");

    // Devanagari & Japanese script requirements check
    const missingHindiScript = evaluateTextLocalization({
      contentId: "c2",
      title: "Plain English Headline",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      hook: "Try our skincare today",
      body: "Simple affordable price ₹499",
      cta: "Link in bio",
      workspaceTimezone: "Asia/Kolkata",
      profile: LOCALE_PROFILES.IN_HI,
      matchingSeasonalTitles: [],
    });
    assert.ok(
      missingHindiScript.issues.some((i) => i.dimension === "LANGUAGE"),
    );

    const hindiAdapted = evaluateTextLocalization({
      contentId: "c3",
      title: "दीवाली स्किनकेयर गाइड",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      hook: "सिर्फ ₹499 में त्योहार की चमक",
      body: "UPI से तुरंत ऑर्डर करें।",
      cta: "नीचे कमेंट करें और लिंक पाएं",
      workspaceTimezone: "Asia/Kolkata",
      profile: LOCALE_PROFILES.IN_HI,
      matchingSeasonalTitles: [],
    });
    assert.equal(hindiAdapted.issues.length, 0);
    assert.equal(hindiAdapted.readinessScore, 100);
    assert.equal(hindiAdapted.readinessTier, "READY_FOR_NATIVE_REVIEW");
  });

  test("builds workspace audit with Brand Brain and seasonal research, and serializes CWE-1236 BOM CSV", () => {
    const now = new Date("2026-12-18T00:00:00.000Z");
    const report = buildLocalizationAuditReport({
      organizationId: "org-loc",
      organizationName: '=HYPERLINK("https://evil.test")',
      workspaceTimezone: "Asia/Kolkata",
      brandProfile: { market: "India", languages: "English, Hindi" },
      creativeDna: {
        humor: "Warm observational banter",
        ctaStyle: "DM / UPI link",
      },
      contents: [
        {
          id: "draft-1",
          title: "=CMD('calc') Festive Café 🚀",
          platform: "Instagram",
          format: "Video",
          status: "DRAFT",
          hook: "Save $20 on your PST launch!",
          body: "Drop your zip code for Diwali festive offers.",
          cta: "Comment DIWALI",
          updatedAt: now,
        },
      ],
      seasonalResearch: [
        {
          id: "res-1",
          title: "Diwali Gifting Spike Q4",
          category: "SEASONAL",
          market: "India",
          language: "English",
          summary: "Early bundle search peaks 2 weeks pre-Diwali.",
          observedAt: now,
        },
      ],
      query: localizationAuditQuerySchema.parse({
        targetLocale: "IN_EN_HINGLISH",
      }),
      now,
    });

    assert.equal(report.analysisBasis, LOCALIZATION_ANALYSIS_BASIS);
    assert.equal(report.brandContext.declaredMarket, "India");
    assert.equal(report.summary.currencyMismatchCount, 1);
    assert.equal(report.summary.timezoneMismatchCount, 1);
    assert.equal(report.summary.terminologyFlagCount, 1);
    assert.equal(report.summary.matchingSeasonalRecordsCount, 1);
    assert.deepEqual(findForbiddenLocalizationFields(report), []);

    const csv = serializeLocalizationAuditCsv(report);
    assert.equal(csv.startsWith("\uFEFF"), true);
    const matrix = parseRfc4180Csv(csv);
    assert.deepEqual(matrix[0], [...LOCALIZATION_CSV_HEADERS]);
    const joined = matrix.map((r) => r.join("|")).join("\n");
    assert.ok(joined.includes("'=HYPERLINK("));
    assert.ok(joined.includes("'=CMD('calc') Festive Café 🚀"));

    assert.throws(() =>
      serializeLocalizationAuditCsv({
        ...report,
        items: [{ ...report.items[0]!, tokenHash: "secret-leak" } as any],
      }),
    );
  });

  describe("PostgreSQL LocalizationService Contracts (PGlite)", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: LocalizationService;

    before(async () => {
      pg = await PGlite.create();
      for (const migration of applicationMigrations(
        fileURLToPath(new URL("..", import.meta.url)),
      )) {
        await pg.exec(migration.sql);
      }
      socketServer = new PGLiteSocketServer({
        db: pg,
        host: "127.0.0.1",
        port: 0,
      });
      await socketServer.start();
      const rawUrl = socketServer.getServerConn();
      const baseUrl = rawUrl.startsWith("postgresql://")
        ? rawUrl
        : `postgresql://postgres:postgres@${rawUrl}/postgres`;
      const connUrl = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
      prisma = new PrismaClient({ datasources: { db: { url: connUrl } } });
      await prisma.$connect();
      service = new LocalizationService(prisma as any);
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pg?.close();
    });

    test("isolates tenants, excludes expired/rejected seasonal research, evaluates checks read-only, and logs exports", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Localization Tester",
          email: `loc-pg-${randomUUID()}@example.test`,
          passwordHash: "scrypt:test",
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "Loc Alpha Studio", timezone: "Asia/Kolkata" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "Loc Beta Studio", timezone: "America/New_York" },
      });

      await prisma.brandBrain.create({
        data: {
          organizationId: orgAlpha.id,
          profile: {
            name: "Alpha Skincare",
            market: "India",
            languages: "English, Hindi",
          },
          creativeDna: {
            humor: "Relatable everyday humor",
            ctaStyle: "DM 'GLOW'",
          },
        },
      });

      await prisma.researchRecord.createMany({
        data: [
          {
            organizationId: orgAlpha.id,
            title: "Active Holi Color-Care Surge",
            category: "SEASONAL",
            temporalScope: "CURRENT",
            summary: "Post-Holi skin recovery demand",
            market: "India",
            language: "English",
            authorizedSource: true,
            createdBy: user.id,
            reviewStatus: "ACCEPTED",
            reviewedBy: user.id,
            reviewedAt: new Date(),
            reviewNote: "Verified seasonal fixture",
          },
          {
            organizationId: orgAlpha.id,
            title: "Expired Old Festival Note",
            category: "SEASONAL",
            temporalScope: "EXPIRED",
            summary: "Should be excluded",
            market: "India",
            language: "English",
            authorizedSource: true,
            createdBy: user.id,
            reviewStatus: "ACCEPTED",
            reviewedBy: user.id,
            reviewedAt: new Date(),
            reviewNote: "Verified seasonal fixture",
          },
          {
            organizationId: orgBeta.id,
            title: "Beta Confidential Seasonal Plan",
            category: "SEASONAL",
            temporalScope: "CURRENT",
            summary: "Should never leak to Alpha",
            market: "Global",
            language: "English",
            authorizedSource: true,
            createdBy: user.id,
            reviewStatus: "ACCEPTED",
            reviewedBy: user.id,
            reviewedAt: new Date(),
            reviewNote: "Verified seasonal fixture",
          },
        ],
      });

      await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          title: "Serum Launch Reel",
          platform: "Instagram",
          format: "Video",
          status: "DRAFT",
          hook: "Grab yours for $29",
          body: "Join our EST drop this Friday",
          cta: "Link in bio",
          scenes: [],
          createdBy: user.id,
        },
      });
      await prisma.contentItem.create({
        data: {
          organizationId: orgBeta.id,
          title: "Beta Private Draft",
          platform: "YouTube",
          format: "Video",
          status: "DRAFT",
          hook: "Beta secret hook",
          body: "Beta secret body",
          cta: "Beta CTA",
          scenes: [],
          createdBy: user.id,
        },
      });

      const audit = await service.getAudit(orgAlpha.id, {});
      assert.equal(audit.targetLocale, "IN_EN_HINGLISH");
      assert.equal(audit.workspaceSeasonalResearch.length, 1);
      assert.equal(
        audit.workspaceSeasonalResearch[0]?.title,
        "Active Holi Color-Care Surge",
      );
      assert.equal(audit.summary.auditedDraftCount, 1);
      assert.equal(audit.summary.currencyMismatchCount, 1);
      assert.equal(audit.summary.timezoneMismatchCount, 1);
      assert.equal(JSON.stringify(audit).includes("Beta Confidential"), false);
      assert.equal(JSON.stringify(audit).includes("Beta Private Draft"), false);

      const preview = await service.checkDraft(orgAlpha.id, {
        targetLocale: "IN_EN_HINGLISH",
        title: "Holi Bundle Check",
        hook: "Only $15 with zip code checkout!",
        body: "Live at 5pm PST",
        cta: "DM HOLI",
      });
      assert.equal(preview.evaluation.detectedForeignCurrencies.length, 1);
      // Read-only check must not create any ContentItem
      assert.equal(
        await prisma.contentItem.count({
          where: { organizationId: orgAlpha.id },
        }),
        1,
      );

      const exported = await service.exportReport(orgAlpha.id, user.id, {
        format: "csv",
      });
      assert.equal(exported.body.startsWith("\uFEFF"), true);
      const audits = await prisma.auditLog.findMany({
        where: { organizationId: orgAlpha.id, action: "localization.exported" },
      });
      assert.equal(audits.length, 1);

      // Scan limit coverage disclosure verification
      await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          title: "Second Active Draft",
          platform: "YouTube",
          format: "Video",
          status: "DRAFT",
          scenes: [],
          createdBy: user.id,
        },
      });
      const partial = await service.getAudit(
        orgAlpha.id,
        {},
        { contentLimit: 1 },
      );
      assert.equal(partial.coverage.complete, false);
      assert.equal(partial.coverage.contentsComplete, false);
      assert.equal(partial.coverage.evaluatedContents, 1);
      assert.equal(partial.coverage.totalTenantContents, 2);
      assert.equal(partial.pagination.truncated, true);
      assert.ok(partial.coverage.disclosure?.includes("1 of 2"));

      const partialCsv = await service.exportReport(
        orgAlpha.id,
        user.id,
        { format: "csv" },
        { contentLimit: 1 },
      );
      assert.ok(partialCsv.body.includes("coverage_complete=false"));
    });

    test("checkDraft fetches only workspace timezone and locale-relevant research behind unrelated rows without scanning ContentItem or BrandBrain", async () => {
      const user = await prisma.user.create({
        data: {
          name: "CheckDraft Bound Tester",
          email: `loc-chk-${randomUUID()}@example.test`,
          passwordHash: "scrypt:chk",
          verifiedAt: new Date(),
        },
      });
      const orgGamma = await prisma.organization.create({
        data: { name: "Loc Bound Gamma", timezone: "Asia/Kolkata" },
      });
      await prisma.brandBrain.create({
        data: {
          organizationId: orgGamma.id,
          profile: { market: "India", languages: "Hindi" },
          creativeDna: { humor: "Warm" },
        },
      });
      await prisma.contentItem.create({
        data: {
          organizationId: orgGamma.id,
          title: "Gamma Unscanned Body Draft",
          platform: "Instagram",
          format: "Reel",
          status: "DRAFT",
          hook: "Do not scan on check",
          body: "Secret unpublished body",
          cta: "Wait",
          scenes: [],
          createdBy: user.id,
        },
      });

      // Seed 1 OLDER relevant India seasonal record, followed by many NEWER unrelated US / COMPETITOR records
      await prisma.researchRecord.create({
        data: {
          organizationId: orgGamma.id,
          title: "Older India Monsoon Glow Seasonal Hook",
          category: "SEASONAL",
          temporalScope: "CURRENT",
          summary: "Older India relevant record",
          market: "India",
          language: "English",
          observedAt: new Date("2026-01-10T00:00:00.000Z"),
          authorizedSource: true,
          createdBy: user.id,
          reviewStatus: "ACCEPTED",
          reviewedBy: user.id,
          reviewedAt: new Date(),
          reviewNote: "Verified seasonal fixture",
        },
      });
      const unrelatedRows = [];
      for (let i = 0; i < 6; i += 1) {
        unrelatedRows.push({
          organizationId: orgGamma.id,
          title: `US Winter Campaign Note ${i}`,
          category: "SEASONAL" as const,
          temporalScope: "CURRENT" as const,
          summary: "US market record",
          market: "United States",
          language: "English",
          observedAt: new Date(Date.UTC(2026, 11, 10 + (i % 10))),
          authorizedSource: true,
          createdBy: user.id,
          reviewStatus: "ACCEPTED" as const,
          reviewedBy: user.id,
          reviewedAt: new Date(),
          reviewNote: "Verified seasonal fixture",
        });
      }
      unrelatedRows.push({
        organizationId: orgGamma.id,
        title: "Competitor India Analysis",
        category: "COMPETITOR" as any,
        temporalScope: "CURRENT" as const,
        summary: "Wrong category",
        market: "India",
        language: "English",
        observedAt: new Date("2026-12-17T00:00:00.000Z"),
        authorizedSource: true,
        createdBy: user.id,
        reviewStatus: "ACCEPTED" as const,
        reviewedBy: user.id,
        reviewedAt: new Date(),
        reviewNote: "Verified competitor fixture",
      });
      await prisma.researchRecord.createMany({ data: unrelatedRows });

      let contentQueryCalls = 0;
      let brandBrainQueryCalls = 0;
      const guardedDb = {
        organization: prisma.organization,
        researchRecord: prisma.researchRecord,
        contentItem: {
          findMany: () => {
            contentQueryCalls += 1;
            throw new Error("checkDraft must not scan ContentItem");
          },
          count: () => {
            contentQueryCalls += 1;
            throw new Error("checkDraft must not count ContentItem");
          },
        },
        brandBrain: {
          findUnique: () => {
            brandBrainQueryCalls += 1;
            throw new Error("checkDraft must not query BrandBrain");
          },
        },
      };
      const scopedService = new LocalizationService(guardedDb as any);

      // Even with researchLimit: 2, older relevant India record is found because unrelated US/COMPETITOR rows are excluded at query time
      const res = await scopedService.checkDraft(
        orgGamma.id,
        {
          targetLocale: "IN_EN_HINGLISH",
          title: "Daily Serum Guide",
          hook: "₹499 AM formula",
          body: "Live at 7pm IST every evening",
          cta: "DM SERUM",
        },
        { researchLimit: 2 },
      );
      assert.equal(contentQueryCalls, 0);
      assert.equal(brandBrainQueryCalls, 0);
      assert.equal(res.coverage.complete, true);
      assert.equal(res.coverage.evaluatedSeasonal, 1);
      assert.equal(res.coverage.totalRelevantSeasonal, 1);
      assert.ok(
        res.evaluation.recommendations
          .join(" ")
          .includes("Older India Monsoon Glow Seasonal Hook"),
      );

      // Seed 2 more India/Global records so totalRelevantSeasonal = 3 > researchLimit 2 -> deterministic truncation & disclosure
      await prisma.researchRecord.createMany({
        data: [
          {
            organizationId: orgGamma.id,
            title: "Global Creator Retention Surge",
            category: "AUDIENCE",
            temporalScope: "CURRENT",
            summary: "Global audience pattern",
            market: "Global",
            language: "English",
            observedAt: new Date("2026-12-15T00:00:00.000Z"),
            authorizedSource: true,
            createdBy: user.id,
            reviewStatus: "ACCEPTED",
            reviewedBy: user.id,
            reviewedAt: new Date(),
            reviewNote: "Verified audience fixture",
          },
          {
            organizationId: orgGamma.id,
            title: "Newest India Diwali Prep",
            category: "SEASONAL",
            temporalScope: "CURRENT",
            summary: "Diwali seasonal note",
            market: "India",
            language: "English",
            observedAt: new Date("2026-12-16T00:00:00.000Z"),
            authorizedSource: true,
            createdBy: user.id,
            reviewStatus: "ACCEPTED",
            reviewedBy: user.id,
            reviewedAt: new Date(),
            reviewNote: "Verified seasonal fixture",
          },
        ],
      });

      const cappedRes = await scopedService.checkDraft(
        orgGamma.id,
        {
          targetLocale: "IN_EN_HINGLISH",
          title: "Night Serum Guide",
          hook: "₹499 AM formula",
          body: "Live at 7pm IST",
          cta: "DM SERUM",
        },
        { researchLimit: 2 },
      );
      assert.equal(cappedRes.coverage.complete, false);
      assert.equal(cappedRes.coverage.evaluatedSeasonal, 2);
      assert.equal(cappedRes.coverage.totalRelevantSeasonal, 3);
      assert.ok(cappedRes.coverage.disclosure?.includes("2 of 3"));
      assert.equal(
        cappedRes.evaluation.recommendations
          .join(" ")
          .includes("Newest India Diwali Prep"),
        true,
      );
    });
  });
});
