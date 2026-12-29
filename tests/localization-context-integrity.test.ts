import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  buildLocalizationAuditReport,
  localizationAuditQuerySchema,
  serializeLocalizationAuditCsv,
} from "../packages/core/localization";
import {
  createOpaqueLocalizationRequestId,
  isScopedLocalizationReport,
  validateLocalizationResponseHeaders,
} from "../apps/web/app/localization-panel-helpers";
import {
  buildComparisonSnapshotKey,
  buildSingleCheckSnapshotKey,
  canReusePrimaryCheckResult,
  validateScopedLocalizationCheckResponse,
} from "../apps/web/app/localization-copy-comparison-helpers";

describe("Batch A: localization context integrity helpers", () => {
  test("creates opaque request IDs safe for headers without draft text", () => {
    const id1 = createOpaqueLocalizationRequestId();
    const id2 = createOpaqueLocalizationRequestId();
    assert.match(id1, /^[A-Za-z0-9_-]{8,64}$/);
    assert.match(id2, /^[A-Za-z0-9_-]{8,64}$/);
    assert.notEqual(id1, id2);
  });

  test("validates server-issued scope headers including actor, role, settingsRevision, locale, and requestId", () => {
    const expected = {
      organizationId: "org-1",
      targetLocale: "IN_EN_HINGLISH",
      settingsRevision: 3,
      userId: "user-a",
      role: "OWNER",
      requestId: "req-12345678",
      requireAll: true,
    };
    const makeHeaders = (overrides: Record<string, string | null> = {}) => {
      const base: Record<string, string> = {
        "x-localization-organization-id": "org-1",
        "x-localization-target-locale": "IN_EN_HINGLISH",
        "x-localization-settings-revision": "3",
        "x-localization-actor-id": "user-a",
        "x-localization-role": "OWNER",
        "x-localization-request-id": "req-12345678",
      };
      for (const [k, v] of Object.entries(overrides)) {
        if (v === null) delete base[k];
        else base[k] = v;
      }
      return new Headers(base);
    };

    const ok = validateLocalizationResponseHeaders(makeHeaders(), expected);
    assert.deepEqual(ok, { ok: true, serverSettingsRevision: 3 });

    // Missing header fails closed when requireAll=true (CSV downloads)
    assert.equal(
      validateLocalizationResponseHeaders(
        makeHeaders({ "x-localization-settings-revision": null }),
        expected,
      ).ok,
      false,
    );
    // Same-org actor change detected
    const actorSwap = validateLocalizationResponseHeaders(
      makeHeaders({ "x-localization-actor-id": "user-b" }),
      expected,
    );
    assert.equal(actorSwap.ok, false);
    if (!actorSwap.ok) assert.equal(actorSwap.reason, "identity");

    // Role change detected
    const roleSwap = validateLocalizationResponseHeaders(
      makeHeaders({ "x-localization-role": "ANALYST" }),
      expected,
    );
    assert.equal(roleSwap.ok, false);
    if (!roleSwap.ok) assert.equal(roleSwap.reason, "identity");

    // Settings revision mismatch detected
    const revSwap = validateLocalizationResponseHeaders(
      makeHeaders({ "x-localization-settings-revision": "4" }),
      expected,
    );
    assert.equal(revSwap.ok, false);
    if (!revSwap.ok) assert.equal(revSwap.reason, "revision");

    // Opaque request ID mismatch detected
    const reqSwap = validateLocalizationResponseHeaders(
      makeHeaders({ "x-localization-request-id": "req-87654321" }),
      expected,
    );
    assert.equal(reqSwap.ok, false);
    if (!reqSwap.ok) assert.equal(reqSwap.reason, "scope");

    // Mismatched organization or locale detected
    assert.equal(
      validateLocalizationResponseHeaders(
        makeHeaders({ "x-localization-organization-id": "org-2" }),
        expected,
      ).ok,
      false,
    );
    assert.equal(
      validateLocalizationResponseHeaders(
        makeHeaders({ "x-localization-target-locale": "US_EN" }),
        expected,
      ).ok,
      false,
    );
  });

  test("binds snapshot reuse strictly to userId as well as workspace, role, revision, reload, locale, platform, and text", () => {
    const ctx = {
      base: "/workspaces/org-1",
      userId: "user-a",
      role: "OWNER",
      savedRevision: 2,
      reloadNonce: 0,
      primaryLocale: "IN_EN_HINGLISH" as const,
      platform: "Instagram",
      title: "Draft Title",
      hook: "Hook",
      body: "Body",
      cta: "CTA",
    };
    const key = buildSingleCheckSnapshotKey(ctx);
    assert.equal(canReusePrimaryCheckResult(key, ctx), true);
    assert.equal(
      canReusePrimaryCheckResult(key, { ...ctx, userId: "user-b" }),
      false,
    );
    assert.notEqual(
      buildComparisonSnapshotKey({ ...ctx, secondaryLocale: "US_EN" }),
      buildComparisonSnapshotKey({
        ...ctx,
        userId: "user-b",
        secondaryLocale: "US_EN",
      }),
    );
  });

  test("carries settingsRevision on audit reports without changing CSV export bytes and rejects mismatches", () => {
    const now = new Date("2026-12-29T00:00:00.000Z");
    const common = {
      organizationId: "org-1",
      organizationName: "Alpha",
      workspaceTimezone: "Asia/Kolkata",
      brandProfile: null,
      creativeDna: null,
      contents: [],
      seasonalResearch: [],
      query: localizationAuditQuerySchema.parse({
        targetLocale: "IN_EN_HINGLISH",
      }),
      now,
    };
    const withoutRev = buildLocalizationAuditReport(common);
    const withRev = buildLocalizationAuditReport({
      ...common,
      settingsRevision: 5,
    });
    assert.equal(withRev.settingsRevision, 5);
    assert.equal(
      serializeLocalizationAuditCsv(withRev),
      serializeLocalizationAuditCsv(withoutRev),
    );
    assert.equal(
      isScopedLocalizationReport(
        withRev,
        "/workspaces/org-1",
        "IN_EN_HINGLISH",
        5,
      ),
      true,
    );
    assert.equal(
      isScopedLocalizationReport(
        withRev,
        "/workspaces/org-1",
        "IN_EN_HINGLISH",
        4,
      ),
      false,
    );
    assert.equal(
      isScopedLocalizationReport(
        withoutRev,
        "/workspaces/org-1",
        "IN_EN_HINGLISH",
        4,
      ),
      false,
    );

    const checkPayload = {
      readOnly: true,
      organizationId: "org-1",
      settingsRevision: 5,
      workspaceTimezone: "Asia/Kolkata",
      defaultTargetLocale: "IN_EN_HINGLISH",
      coverage: {
        complete: true,
        seasonalComplete: true,
        evaluatedSeasonal: 0,
        totalRelevantSeasonal: 0,
        scanLimit: 100,
        disclosure: null,
      },
      profileGuide: {
        code: "IN_EN_HINGLISH",
        label: "India (English / Hinglish)",
        currencyCode: "INR",
        currencySymbol: "₹",
        timezoneDisplayLabel: "IST (Asia/Kolkata)",
        culturalGuidance: "c",
        humorGuidance: "h",
        examplesGuidance: "e",
        ctaGuidance: "cta",
        localTerminologyExamples: [],
        seasonalMilestones: [],
      },
      evaluation: {
        contentId: "preview-draft",
        title: "Title",
        platform: "Instagram",
        format: "Preview",
        status: "PREVIEW",
        targetLocale: "IN_EN_HINGLISH",
        readinessScore: 80,
        readinessTier: "READY_FOR_NATIVE_REVIEW",
        detectedForeignCurrencies: [],
        detectedForeignTimezones: [],
        detectedTerminologyFlags: [],
        hasCta: true,
        seasonalCueMatched: false,
        issues: [],
        recommendations: [],
        updatedAt: "2026-12-29T00:00:00.000Z",
      },
    };
    assert.ok(
      validateScopedLocalizationCheckResponse(checkPayload, {
        base: "/workspaces/org-1",
        targetLocale: "IN_EN_HINGLISH",
        platform: "Instagram",
        settingsRevision: 5,
      }),
    );
    assert.equal(
      validateScopedLocalizationCheckResponse(checkPayload, {
        base: "/workspaces/org-1",
        targetLocale: "IN_EN_HINGLISH",
        platform: "Instagram",
        settingsRevision: 4,
      }),
      null,
    );
  });
});
