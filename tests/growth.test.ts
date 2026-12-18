import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  GROWTH_EXPERIMENT_TYPES,
  GROWTH_EXPERIMENT_TYPE_METADATA,
  canTransitionExperimentStatus,
  computeGrowthComparison,
  evaluateObservationDataQuality,
  findForbiddenGrowthFields,
  parseGrowthExperimentInput,
  parseGrowthExperimentUpdate,
  parseGrowthLifecycleTransition,
  parseGrowthListQuery,
  parseGrowthObservationInput,
  parseGrowthRecommendationInput,
  parseGrowthRecommendationReview,
} from "../packages/core/growth";
import { GrowthService } from "../dist/apps/api/src/growth";

const validWindowStart = "2026-12-01T00:00:00.000Z";
const validWindowEnd = "2026-12-15T00:00:00.000Z";

function makeExperimentPayload(overrides: Record<string, unknown> = {}) {
  return {
    title: "Synthetic Hook A/B test",
    type: "HOOK_AB",
    hypothesis: "Question hooks hold viewer attention longer than statements.",
    objective: "Compare 3-second hook retention on short educational posts.",
    primaryMetric: "hookHoldRate",
    metricKind: "RATIO",
    secondaryMetrics: ["completionRate"],
    platform: "YouTube",
    campaignId: null,
    windowStart: validWindowStart,
    windowEnd: validWindowEnd,
    minimumSamplePerVariant: 100,
    confidenceLevel: 0.95,
    minimumLiftAbsolute: 0.03,
    notes: "Synthetic fixture for GROWTH-01A verification.",
    variants: [
      {
        key: "hook_a",
        label: "Hook A (Control)",
        isControl: true,
        summary: "Statement lead-in",
        configuration: { hookStyle: "statement", durationSeconds: 30 },
        contentId: null,
      },
      {
        key: "hook_b",
        label: "Hook B (Challenger)",
        isControl: false,
        summary: "Question lead-in",
        configuration: { hookStyle: "question", durationSeconds: 30 },
        contentId: null,
      },
    ],
    ...overrides,
  };
}

describe("GROWTH-01A Experiment Foundation - Unit & PGlite DB Contracts", () => {
  test("core validation supports all experiment types and rejects malformed, unsafe, or forged inputs", () => {
    for (const type of GROWTH_EXPERIMENT_TYPES) {
      const meta = GROWTH_EXPERIMENT_TYPE_METADATA[type];
      const parsed = parseGrowthExperimentInput(
        makeExperimentPayload({
          type,
          primaryMetric: meta.defaultPrimaryMetric,
          secondaryMetrics: meta.suggestedMetrics
            .filter((m) => m !== meta.defaultPrimaryMetric)
            .slice(0, 2),
          variants: meta.variantDefaults.map((v, idx) => ({
            ...v,
            isControl: idx === 0,
            configuration: {},
            contentId: null,
          })),
        }),
      );
      assert.equal(parsed.type, type);
      assert.equal(parsed.variants.length, 2);
    }

    assert.throws(
      () =>
        parseGrowthExperimentInput(
          makeExperimentPayload({
            windowStart: "2026-12-10T00:00:00.000Z",
            windowEnd: "2026-12-10T00:00:00.000Z",
          }),
        ),
      /after start/,
    );

    assert.throws(
      () =>
        parseGrowthExperimentInput(
          makeExperimentPayload({
            windowStart: "2026-01-01T00:00:00.000Z",
            windowEnd: "2027-02-01T00:00:00.000Z",
          }),
        ),
      /365 days/,
    );

    assert.throws(
      () =>
        parseGrowthExperimentInput(
          makeExperimentPayload({
            secondaryMetrics: ["hookHoldRate"],
          }),
        ),
      /duplicates primaryMetric/,
    );

    assert.throws(
      () =>
        parseGrowthExperimentInput(
          makeExperimentPayload({
            variants: [
              {
                key: "a",
                label: "Variant A",
                isControl: false,
                summary: "",
                configuration: {},
                contentId: null,
              },
              {
                key: "b",
                label: "Variant B",
                isControl: false,
                summary: "",
                configuration: {},
                contentId: null,
              },
            ],
          }),
        ),
      /exactly one control/,
    );

    assert.throws(
      () =>
        parseGrowthExperimentInput(
          makeExperimentPayload({
            variants: [
              {
                key: "a",
                label: "Control A",
                isControl: true,
                summary: "",
                configuration: {},
                contentId: null,
              },
              {
                key: "b",
                label: "Control B",
                isControl: true,
                summary: "",
                configuration: {},
                contentId: null,
              },
            ],
          }),
        ),
      /exactly one control/,
    );

    // Forged status / revision rejected by strict schema
    assert.throws(() =>
      parseGrowthExperimentInput(makeExperimentPayload({ status: "ACTIVE" })),
    );
    assert.throws(() =>
      parseGrowthExperimentUpdate(
        makeExperimentPayload({
          expectedRevision: 1,
          organizationId: randomUUID(),
        }),
      ),
    );

    // Secret & credential patterns rejected
    assert.throws(
      () =>
        parseGrowthExperimentInput(
          makeExperimentPayload({
            notes: "Leak test https://admin:secretpass@example.org/hook",
          }),
        ),
      /restricted or sensitive/,
    );
    assert.throws(
      () =>
        parseGrowthExperimentInput(
          makeExperimentPayload({
            variants: [
              {
                key: "a",
                label: "A",
                isControl: true,
                summary: "",
                configuration: { apiKey: "fake-value" },
                contentId: null,
              },
              {
                key: "b",
                label: "B",
                isControl: false,
                summary: "",
                configuration: {},
                contentId: null,
              },
            ],
          }),
        ),
      /restricted or sensitive/,
    );

    assert.deepEqual(
      findForbiddenGrowthFields({ ok: true, nested: [{ token: "abc" }] }),
      ["$.nested[0].token"],
    );

    // Lifecycle transitions matrix
    assert.equal(canTransitionExperimentStatus("DRAFT", "ACTIVE"), true);
    assert.equal(canTransitionExperimentStatus("DRAFT", "COMPLETED"), false);
    assert.equal(canTransitionExperimentStatus("ACTIVE", "PAUSED"), true);
    assert.equal(canTransitionExperimentStatus("ACTIVE", "COMPLETED"), true);
    assert.equal(canTransitionExperimentStatus("COMPLETED", "ARCHIVED"), true);
    assert.equal(canTransitionExperimentStatus("COMPLETED", "ACTIVE"), false);
    assert.equal(canTransitionExperimentStatus("ARCHIVED", "ACTIVE"), false);
    assert.equal(canTransitionExperimentStatus("CANCELED", "DRAFT"), false);

    assert.equal(
      parseGrowthListQuery({ take: "10", type: "DURATION" }).take,
      10,
    );
    assert.equal(
      parseGrowthLifecycleTransition({
        expectedRevision: 1,
        nextStatus: "ACTIVE",
        note: "Ready to run.",
      }).nextStatus,
      "ACTIVE",
    );
  });

  describe("PGlite service persistence, concurrency, tenant isolation, and audit history", () => {
    let pglite: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: GrowthService;

    const rootDir = fileURLToPath(new URL("..", import.meta.url));
    const orgA = randomUUID();
    const orgB = randomUUID();
    const ownerA = randomUUID();
    const creatorA = randomUUID();
    const analystA = randomUUID();
    const clientA = randomUUID();
    const ownerB = randomUUID();
    const campaignA = randomUUID();
    const campaignB = randomUUID();
    const contentA = randomUUID();
    const contentB = randomUUID();

    function reqFor(
      userId: string,
      organizationId: string,
      role: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT",
    ) {
      return { userId, organizationId, role } as any;
    }

    before(async () => {
      pglite = await PGlite.create();
      await pglite.exec("SET TIME ZONE 'UTC'");
      for (const migration of applicationMigrations(rootDir)) {
        await pglite.exec(migration.sql);
      }
      socketServer = new PGLiteSocketServer({
        db: pglite,
        port: 0,
        host: "127.0.0.1",
      });
      await socketServer.start();
      const rawUrl = socketServer.getServerConn();
      const baseUrl = rawUrl.startsWith("postgresql://")
        ? rawUrl
        : `postgresql://postgres:postgres@${rawUrl}/postgres`;
      const connUrl = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
      prisma = new PrismaClient({
        datasources: { db: { url: connUrl } },
      });
      await prisma.$connect();
      service = new GrowthService(prisma as any);

      await prisma.user.createMany({
        data: [
          {
            id: ownerA,
            email: "growth-owner-a@example.test",
            name: "Owner A",
            passwordHash: "hash",
          },
          {
            id: creatorA,
            email: "growth-creator-a@example.test",
            name: "Creator A",
            passwordHash: "hash",
          },
          {
            id: analystA,
            email: "growth-analyst-a@example.test",
            name: "Analyst A",
            passwordHash: "hash",
          },
          {
            id: clientA,
            email: "growth-client-a@example.test",
            name: "Client A",
            passwordHash: "hash",
          },
          {
            id: ownerB,
            email: "growth-owner-b@example.test",
            name: "Owner B",
            passwordHash: "hash",
          },
        ],
      });
      await prisma.organization.createMany({
        data: [
          { id: orgA, name: "Growth Alpha" },
          { id: orgB, name: "Growth Beta" },
        ],
      });
      await prisma.membership.createMany({
        data: [
          { userId: ownerA, organizationId: orgA, role: "OWNER" },
          { userId: creatorA, organizationId: orgA, role: "CREATOR" },
          { userId: analystA, organizationId: orgA, role: "ANALYST" },
          { userId: clientA, organizationId: orgA, role: "CLIENT" },
          { userId: ownerB, organizationId: orgB, role: "OWNER" },
        ],
      });
      await prisma.campaign.createMany({
        data: [
          {
            id: campaignA,
            organizationId: orgA,
            name: "Alpha Campaign",
            goal: "Retention",
            audience: "Creators",
          },
          {
            id: campaignB,
            organizationId: orgB,
            name: "Beta Campaign",
            goal: "Reach",
            audience: "Founders",
          },
        ],
      });
      await prisma.contentItem.createMany({
        data: [
          {
            id: contentA,
            organizationId: orgA,
            title: "Alpha Video",
            platform: "YouTube",
            format: "Short",
            createdBy: ownerA,
          },
          {
            id: contentB,
            organizationId: orgB,
            title: "Beta Video",
            platform: "YouTube",
            format: "Short",
            createdBy: ownerB,
          },
        ],
      });
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pglite?.close();
    });

    test("creates, updates with optimistic revision locks, transitions lifecycle, blocks foreign refs, and writes AuditLog", async () => {
      const ownerReq = reqFor(ownerA, orgA, "OWNER");
      const creatorReq = reqFor(creatorA, orgA, "CREATOR");
      const analystReq = reqFor(analystA, orgA, "ANALYST");

      // Cross-tenant campaignId or contentId fails closed with 404
      await assert.rejects(
        () =>
          service.createExperiment(
            ownerReq,
            makeExperimentPayload({ campaignId: campaignB }),
          ),
        { name: "NotFoundException" },
      );
      await assert.rejects(
        () =>
          service.createExperiment(
            ownerReq,
            makeExperimentPayload({
              variants: [
                {
                  key: "a",
                  label: "A",
                  isControl: true,
                  summary: "",
                  configuration: {},
                  contentId: contentB,
                },
                {
                  key: "b",
                  label: "B",
                  isControl: false,
                  summary: "",
                  configuration: {},
                  contentId: null,
                },
              ],
            }),
          ),
        { name: "NotFoundException" },
      );

      // Creator creates DRAFT experiment linked to same-tenant campaign & content
      const created = await service.createExperiment(
        creatorReq,
        makeExperimentPayload({
          type: "DURATION",
          primaryMetric: "completionRate",
          secondaryMetrics: ["saveRate"],
          campaignId: campaignA,
          variants: [
            {
              key: "dur_30",
              label: "30s Edit",
              isControl: true,
              summary: "Tight 30s pacing",
              configuration: { durationSeconds: 30 },
              contentId: contentA,
            },
            {
              key: "dur_45",
              label: "45s Edit",
              isControl: false,
              summary: "Expanded 45s pacing",
              configuration: { durationSeconds: 45 },
              contentId: null,
            },
          ],
        }),
      );
      assert.equal(created.status, "DRAFT");
      assert.equal(created.revision, 1);
      assert.equal(created.variants.length, 2);

      // ANALYST cannot create/update/transition
      await assert.rejects(
        () => service.createExperiment(analystReq, makeExperimentPayload()),
        { name: "ForbiddenException" },
      );

      // Update in DRAFT bumps revision cleanly
      const updatedDraft = await service.updateExperiment(
        creatorReq,
        created.id,
        makeExperimentPayload({
          expectedRevision: 1,
          type: "DURATION",
          primaryMetric: "completionRate",
          secondaryMetrics: ["saveRate"],
          title: "Duration 30s vs 45s v2",
          campaignId: campaignA,
          variants: [
            {
              key: "dur_30",
              label: "30s Control",
              isControl: true,
              summary: "Tight 30s pacing",
              configuration: { durationSeconds: 30 },
              contentId: contentA,
            },
            {
              key: "dur_45",
              label: "45s Challenger",
              isControl: false,
              summary: "Expanded 45s pacing",
              configuration: { durationSeconds: 45 },
              contentId: null,
            },
          ],
        }),
      );
      assert.equal(updatedDraft.revision, 2);

      // Stale revision fails with 409 Conflict
      await assert.rejects(
        () =>
          service.updateExperiment(
            creatorReq,
            created.id,
            makeExperimentPayload({
              expectedRevision: 1,
              type: "DURATION",
              primaryMetric: "completionRate",
              secondaryMetrics: ["saveRate"],
            }),
          ),
        { name: "ConflictException" },
      );

      // CREATOR cannot approve activation; OWNER transitions DRAFT -> ACTIVE
      await assert.rejects(
        () =>
          service.transitionStatus(creatorReq, created.id, {
            expectedRevision: 2,
            nextStatus: "ACTIVE",
            note: "Creator attempt",
          }),
        { name: "ForbiddenException" },
      );

      const activated = await service.transitionStatus(ownerReq, created.id, {
        expectedRevision: 2,
        nextStatus: "ACTIVE",
        note: "Approved test window start.",
      });
      assert.equal(activated.status, "ACTIVE");
      assert.equal(activated.revision, 3);
      assert.ok(activated.activatedAt);

      // Active experiment locks type, primaryMetric, windowStart, and variant keys
      await assert.rejects(
        () =>
          service.updateExperiment(
            ownerReq,
            created.id,
            makeExperimentPayload({
              expectedRevision: 3,
              type: "HOOK_AB",
              primaryMetric: "completionRate",
              secondaryMetrics: ["saveRate"],
              variants: [
                {
                  key: "dur_30",
                  label: "30s",
                  isControl: true,
                  summary: "",
                  configuration: {},
                  contentId: null,
                },
                {
                  key: "dur_45",
                  label: "45s",
                  isControl: false,
                  summary: "",
                  configuration: {},
                  contentId: null,
                },
              ],
            }),
          ),
        { name: "BadRequestException" },
      );

      // Updating allowed ACTIVE metadata preserves variant IDs
      const activeEdited = await service.updateExperiment(
        ownerReq,
        created.id,
        makeExperimentPayload({
          expectedRevision: 3,
          type: "DURATION",
          primaryMetric: "completionRate",
          secondaryMetrics: ["saveRate"],
          notes: "Updated notes while running",
          campaignId: campaignA,
          variants: [
            {
              key: "dur_30",
              label: "30s Control",
              isControl: true,
              summary: "Tight 30s pacing",
              configuration: { durationSeconds: 30 },
              contentId: contentA,
            },
            {
              key: "dur_45",
              label: "45s Challenger",
              isControl: false,
              summary: "Expanded 45s pacing",
              configuration: { durationSeconds: 45 },
              contentId: null,
            },
          ],
        }),
      );
      assert.equal(activeEdited.revision, 4);
      assert.deepEqual(
        activeEdited.variants.map((v) => v.id),
        activated.variants.map((v) => v.id),
      );

      // Cross-tenant detail & cursor checks fail closed
      await assert.rejects(() => service.getExperiment(orgB, created.id), {
        name: "NotFoundException",
      });
      await assert.rejects(
        () => service.listExperiments(orgB, { cursor: created.id }),
        { name: "NotFoundException" },
      );

      // Transition ACTIVE -> COMPLETED -> ARCHIVED, then block post-completion edits
      const completed = await service.transitionStatus(ownerReq, created.id, {
        expectedRevision: 4,
        nextStatus: "COMPLETED",
        note: "Observation window finished.",
      });
      assert.equal(completed.status, "COMPLETED");
      assert.ok(completed.completedAt);

      await assert.rejects(
        () =>
          service.updateExperiment(
            ownerReq,
            created.id,
            makeExperimentPayload({
              expectedRevision: 5,
              type: "DURATION",
              primaryMetric: "completionRate",
              secondaryMetrics: ["saveRate"],
              variants: [
                {
                  key: "dur_30",
                  label: "30s",
                  isControl: true,
                  summary: "",
                  configuration: {},
                  contentId: null,
                },
                {
                  key: "dur_45",
                  label: "45s",
                  isControl: false,
                  summary: "",
                  configuration: {},
                  contentId: null,
                },
              ],
            }),
          ),
        { name: "BadRequestException" },
      );

      const archived = await service.transitionStatus(ownerReq, created.id, {
        expectedRevision: 5,
        nextStatus: "ARCHIVED",
        note: "Archived after review.",
      });
      assert.equal(archived.status, "ARCHIVED");

      const detail = await service.getExperiment(orgA, created.id);
      assert.equal(detail.history.length >= 4, true);
      assert.equal(
        detail.history[0].action,
        "growth.experiment.status_changed",
      );
    });

    test("GROWTH-01C records observations with provenance, verified internal links, duplicate blocking, and quality flags", async () => {
      const ownerReq = reqFor(ownerA, orgA, "OWNER");
      const analystReq = reqFor(analystA, orgA, "ANALYST");
      const now = new Date("2026-12-16T00:00:00.000Z");

      // Future windowEnd and windowEnd > observedAt are rejected before persistence
      assert.throws(
        () =>
          parseGrowthObservationInput(
            {
              variantId: randomUUID(),
              metricKey: "hookHoldRate",
              provenance: "MANUAL",
              numerator: 40,
              denominator: 100,
              windowStart: validWindowStart,
              windowEnd: validWindowEnd,
              observedAt: "2026-12-02T00:00:00.000Z",
              sourceLabel: "Incomplete Dec 2 snapshot claiming Dec 15 end",
            },
            {
              primaryMetric: "hookHoldRate",
              metricKind: "RATIO",
              secondaryMetrics: [],
              windowStart: validWindowStart,
              windowEnd: validWindowEnd,
              minimumSamplePerVariant: 100,
            },
            now,
          ),
        /exceed the observation timestamp/,
      );
      assert.throws(
        () =>
          parseGrowthObservationInput(
            {
              variantId: randomUUID(),
              metricKey: "hookHoldRate",
              provenance: "MANUAL",
              numerator: 40,
              denominator: 100,
              windowStart: "2026-12-01T00:00:00.000Z",
              windowEnd: "2026-12-15T00:00:00.000Z",
              observedAt: "2026-12-02T00:00:00.000Z",
              sourceLabel: "Future windowEnd relative to Dec 2",
            },
            {
              primaryMetric: "hookHoldRate",
              metricKind: "RATIO",
              secondaryMetrics: [],
              windowStart: "2026-12-01T00:00:00.000Z",
              windowEnd: "2026-12-15T00:00:00.000Z",
              minimumSamplePerVariant: 100,
            },
            new Date("2026-12-02T12:00:00.000Z"),
          ),
        /cannot be in the future/,
      );

      // Unit parser checks
      assert.throws(
        () =>
          parseGrowthObservationInput(
            {
              variantId: randomUUID(),
              metricKey: "hookHoldRate",
              provenance: "EXTERNAL_SYNC",
              numerator: 10,
              denominator: 100,
              windowStart: validWindowStart,
              windowEnd: validWindowEnd,
              observedAt: now.toISOString(),
              sourceLabel: "Fake external feed",
            },
            {
              primaryMetric: "hookHoldRate",
              metricKind: "RATIO",
              secondaryMetrics: [],
              windowStart: validWindowStart,
              windowEnd: validWindowEnd,
              minimumSamplePerVariant: 100,
            },
            now,
          ),
        /External.*unavailable|pending/i,
      );

      assert.throws(
        () =>
          parseGrowthObservationInput(
            {
              variantId: randomUUID(),
              metricKey: "hookHoldRate",
              provenance: "VERIFIED_INTERNAL",
              numerator: 10,
              denominator: 100,
              windowStart: validWindowStart,
              windowEnd: validWindowEnd,
              observedAt: now.toISOString(),
              sourceLabel: "Missing sourceRef",
              sourceRef: null,
            },
            {
              primaryMetric: "hookHoldRate",
              metricKind: "RATIO",
              secondaryMetrics: [],
              windowStart: validWindowStart,
              windowEnd: validWindowEnd,
              minimumSamplePerVariant: 100,
            },
            now,
          ),
        /VERIFIED_INTERNAL/,
      );

      const exp = await service.createExperiment(
        ownerReq,
        makeExperimentPayload({
          windowStart: validWindowStart,
          windowEnd: validWindowEnd,
          minimumSamplePerVariant: 100,
        }),
      );
      const vControl = exp.variants[0];
      const vChallenger = exp.variants[1];

      // Cannot record observations in DRAFT
      await assert.rejects(
        () =>
          service.recordObservation(analystReq, exp.id, {
            variantId: vControl.id,
            metricKey: "hookHoldRate",
            provenance: "MANUAL",
            numerator: 20,
            denominator: 50,
            windowStart: validWindowStart,
            windowEnd: validWindowEnd,
            observedAt: now.toISOString(),
            sourceLabel: "Draft attempt",
          }),
        { name: "BadRequestException" },
      );

      const active = await service.transitionStatus(ownerReq, exp.id, {
        expectedRevision: 1,
        nextStatus: "ACTIVE",
        note: "Activate for observations",
      });
      assert.equal(active.status, "ACTIVE");

      // Record MANUAL observation with sample below minimum threshold -> flags INSUFFICIENT_OR_PARTIAL
      const manualObs = await service.recordObservation(analystReq, exp.id, {
        variantId: vControl.id,
        metricKey: "hookHoldRate",
        provenance: "MANUAL",
        numerator: 18,
        denominator: 40,
        windowStart: validWindowStart,
        windowEnd: validWindowEnd,
        observedAt: now.toISOString(),
        sourceLabel: "Operator sheet v1",
        idempotencyKey: "obs-manual-1",
      });
      assert.equal(manualObs.provenance, "MANUAL");
      assert.equal(manualObs.verified, false);
      assert.equal(manualObs.value, 0.45);
      assert.equal(manualObs.quality.qualityStatus, "INSUFFICIENT_OR_PARTIAL");
      assert.equal(manualObs.quality.insufficientSample, true);
      assert.equal(manualObs.quality.unverifiedManual, true);

      // Duplicate idempotencyKey fails with 409
      await assert.rejects(
        () =>
          service.recordObservation(analystReq, exp.id, {
            variantId: vControl.id,
            metricKey: "hookHoldRate",
            provenance: "MANUAL",
            numerator: 18,
            denominator: 40,
            windowStart: validWindowStart,
            windowEnd: validWindowEnd,
            observedAt: now.toISOString(),
            sourceLabel: "Operator sheet v1 retry",
            idempotencyKey: "obs-manual-1",
          }),
        { name: "ConflictException" },
      );

      // Changing mutable sourceLabel still fails duplicate/overlap check with 409
      await assert.rejects(
        () =>
          service.recordObservation(analystReq, exp.id, {
            variantId: vControl.id,
            metricKey: "hookHoldRate",
            provenance: "MANUAL",
            numerator: 18,
            denominator: 40,
            windowStart: validWindowStart,
            windowEnd: validWindowEnd,
            observedAt: now.toISOString(),
            sourceLabel: "Different label bypass attempt",
          }),
        { name: "ConflictException" },
      );

      // Concurrent overlapping requests without idempotencyKey: 1 wins (created), 1 conflicts (409)
      const [concObsA, concObsB] = await Promise.allSettled([
        service.recordObservation(analystReq, exp.id, {
          variantId: vControl.id,
          metricKey: "completionRate",
          provenance: "MANUAL",
          numerator: 15,
          denominator: 40,
          windowStart: "2026-12-01T00:00:00.000Z",
          windowEnd: "2026-12-08T00:00:00.000Z",
          observedAt: "2026-12-08T00:00:00.000Z",
          sourceLabel: "Concurrent Race Label One",
        }),
        service.recordObservation(analystReq, exp.id, {
          variantId: vControl.id,
          metricKey: "completionRate",
          provenance: "MANUAL",
          numerator: 15,
          denominator: 40,
          windowStart: "2026-12-01T00:00:00.000Z",
          windowEnd: "2026-12-08T00:00:00.000Z",
          observedAt: "2026-12-08T00:00:00.000Z",
          sourceLabel: "Concurrent Race Label Two",
        }),
      ]);
      assert.equal(
        [concObsA, concObsB].filter((r) => r.status === "fulfilled").length,
        1,
      );
      const rejectedConcurrent = [concObsA, concObsB].find(
        (r) => r.status === "rejected",
      ) as PromiseRejectedResult | undefined;
      assert.equal(rejectedConcurrent?.reason?.name, "ConflictException");

      // Distinct adjacent non-overlapping interval on same variant + metric succeeds cleanly
      const adjacentNextWeek = await service.recordObservation(
        analystReq,
        exp.id,
        {
          variantId: vControl.id,
          metricKey: "completionRate",
          provenance: "MANUAL",
          numerator: 20,
          denominator: 50,
          windowStart: "2026-12-08T00:00:00.000Z",
          windowEnd: "2026-12-15T00:00:00.000Z",
          observedAt: now.toISOString(),
          sourceLabel: "Week 2 non-overlapping window",
        },
      );
      assert.equal(adjacentNextWeek.value, 0.4);

      // VERIFIED_INTERNAL rejects cross-tenant contentId (404) and unconfirmed PublicationAttempt (400)
      await assert.rejects(
        () =>
          service.recordObservation(analystReq, exp.id, {
            variantId: vChallenger.id,
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            numerator: 65,
            denominator: 120,
            windowStart: validWindowStart,
            windowEnd: validWindowEnd,
            observedAt: now.toISOString(),
            sourceLabel: "Foreign tenant ref",
            sourceRef: `content:${contentB}`,
          }),
        { name: "NotFoundException" },
      );

      const socialConn = await prisma.socialConnection.create({
        data: {
          organizationId: orgA,
          provider: "YOUTUBE",
          externalAccountId: "yt-growth-fixture",
          accountLabel: "Growth YT Fixture",
          scopes: ["youtube.upload"],
          accessTokenCiphertext: "fixture-only-ciphertext",
        },
      });
      const intent1 = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA,
          contentId: contentA,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: "hash-intent-1",
          createdBy: ownerA,
        },
      });
      const intent2 = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA,
          contentId: contentA,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: "hash-intent-2",
          createdBy: ownerA,
        },
      });
      const unconfirmedAttempt = await prisma.publicationAttempt.create({
        data: {
          organizationId: orgA,
          intentId: intent1.id,
          connectionId: socialConn.id,
          contentId: contentA,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: "hash",
          status: "RESERVED",
        },
      });
      await assert.rejects(
        () =>
          service.recordObservation(analystReq, exp.id, {
            variantId: vChallenger.id,
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            numerator: 65,
            denominator: 120,
            windowStart: validWindowStart,
            windowEnd: validWindowEnd,
            observedAt: now.toISOString(),
            sourceLabel: "Unconfirmed attempt",
            sourceRef: `publication_attempt:${unconfirmedAttempt.id}`,
          }),
        { name: "BadRequestException" },
      );

      // Confirmed publication attempt backs VERIFIED_INTERNAL cleanly
      const confirmedAttempt = await prisma.publicationAttempt.create({
        data: {
          organizationId: orgA,
          intentId: intent2.id,
          connectionId: socialConn.id,
          contentId: contentA,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: "hash2",
          status: "CONFIRMED",
          completedAt: now,
        },
      });

      const verifiedObs = await service.recordObservation(analystReq, exp.id, {
        variantId: vChallenger.id,
        metricKey: "hookHoldRate",
        provenance: "VERIFIED_INTERNAL",
        numerator: 72,
        denominator: 120,
        windowStart: validWindowStart,
        windowEnd: validWindowEnd,
        observedAt: now.toISOString(),
        sourceLabel: "Confirmed YouTube publication snapshot",
        sourceRef: `publication_attempt:${confirmedAttempt.id}`,
      });
      // Source identity verified, but operator-entered counts stay measurement-unverified
      assert.equal(verifiedObs.verified, false);
      assert.equal(verifiedObs.sourceIdentityVerified, true);
      assert.equal(verifiedObs.provenance, "VERIFIED_INTERNAL");
      assert.equal(verifiedObs.quality.unverifiedManual, true);
      assert.equal(verifiedObs.quality.qualityStatus, "MANUAL_ONLY");

      // Cross-arm reuse of the exact same sourceRef fails closed with 409 Conflict
      await assert.rejects(
        () =>
          service.recordObservation(analystReq, exp.id, {
            variantId: vControl.id,
            metricKey: "completionRate",
            provenance: "VERIFIED_INTERNAL",
            numerator: 50,
            denominator: 120,
            windowStart: validWindowStart,
            windowEnd: validWindowEnd,
            observedAt: now.toISOString(),
            sourceLabel: "Cross-arm reuse attempt",
            sourceRef: `publication_attempt:${confirmedAttempt.id}`,
          }),
        { name: "ConflictException" },
      );

      // Even historical DB rows with verified: true stay labeled unverified across list & comparison
      await prisma.growthObservation.update({
        where: { id: verifiedObs.id },
        data: { verified: true },
      });

      const list = await service.listObservations(orgA, exp.id, {});
      assert.equal(list.items.length, 4);
      assert.equal(list.summary.manualCount, 3);
      assert.equal(list.summary.sourceLinkedUnverifiedCount, 1);
      assert.equal(list.summary.verifiedInternalCount, 0);
      assert.equal(list.summary.insufficientOrPartialCount, 3);
      assert.equal(list.summary.missingPrimaryVariants.length, 0);
      assert.equal(
        list.items.every((item) => item.verified === false),
        true,
      );

      const compAfterHistorical = await service.getComparison(orgA, exp.id, {});
      assert.equal(
        compAfterHistorical.comparison.conclusionStatus,
        "UNVERIFIED_PROVENANCE",
      );
      assert.equal(compAfterHistorical.comparison.winnerVariantId, null);
      assert.equal(
        compAfterHistorical.comparison.variants.every(
          (v) =>
            v.statisticallySignificantVsControl === false &&
            v.zScore === null &&
            v.pValue === null,
        ),
        true,
      );

      const qZero = evaluateObservationDataQuality(
        {
          provenance: "MANUAL",
          verified: false,
          sampleSize: 0,
          isPartial: false,
          windowStart: validWindowStart,
          windowEnd: validWindowEnd,
        },
        {
          minimumSamplePerVariant: 100,
          windowStart: validWindowStart,
          windowEnd: validWindowEnd,
        },
      );
      assert.equal(qZero.zeroSample, true);
      assert.equal(qZero.qualityStatus, "INSUFFICIENT_OR_PARTIAL");
    });

    test("GROWTH-01D computes comparisons strictly without inventing winners on zero baselines, partial windows, manual provenance, or low samples", async () => {
      const baseExp = {
        id: randomUUID(),
        primaryMetric: "hookHoldRate",
        metricKind: "RATIO" as const,
        secondaryMetrics: ["saveCount"],
        windowStart: "2026-12-01T00:00:00.000Z",
        windowEnd: "2026-12-15T00:00:00.000Z",
        minimumSamplePerVariant: 100,
        confidenceLevel: 0.95,
        minimumLiftAbsolute: 0.05,
        variants: [
          {
            id: "v-ctrl",
            key: "ctrl",
            label: "Control A",
            isControl: true,
            sortOrder: 0,
          },
          {
            id: "v-chall",
            key: "chall",
            label: "Challenger B",
            isControl: false,
            sortOrder: 1,
          },
        ],
      };

      const fullWindow = {
        windowStart: baseExp.windowStart,
        windowEnd: baseExp.windowEnd,
        isPartial: false,
      };

      const comparisonNow = new Date("2026-12-16T00:00:00.000Z");

      // 1. Zero baseline -> ZERO_BASELINE, percentDelta: null, winnerVariantId: null
      const zeroBaseline = computeGrowthComparison(
        baseExp,
        [
          {
            variantId: "v-ctrl",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: 0,
            denominator: 150,
            value: 0,
            sampleSize: 150,
            ...fullWindow,
          },
          {
            variantId: "v-chall",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: 30,
            denominator: 150,
            value: 0.2,
            sampleSize: 150,
            ...fullWindow,
          },
        ],
        undefined,
        comparisonNow,
      );
      assert.equal(zeroBaseline.conclusionStatus, "ZERO_BASELINE");
      assert.equal(zeroBaseline.winnerVariantId, null);
      assert.equal(zeroBaseline.variants[1].percentDelta, null);
      assert.equal(zeroBaseline.variants[1].baselineState, "ZERO_BASELINE");

      // 2. Manual 40/100 vs 75/100 -> UNVERIFIED_PROVENANCE, no significance flags or inferential fields
      const manualOnly = computeGrowthComparison(
        baseExp,
        [
          {
            variantId: "v-ctrl",
            metricKey: "hookHoldRate",
            provenance: "MANUAL",
            verified: false,
            numerator: 40,
            denominator: 100,
            value: 0.4,
            sampleSize: 100,
            ...fullWindow,
          },
          {
            variantId: "v-chall",
            metricKey: "hookHoldRate",
            provenance: "MANUAL",
            verified: false,
            numerator: 75,
            denominator: 100,
            value: 0.75,
            sampleSize: 100,
            ...fullWindow,
          },
        ],
        undefined,
        comparisonNow,
      );
      assert.equal(manualOnly.conclusionStatus, "UNVERIFIED_PROVENANCE");
      assert.equal(manualOnly.winnerVariantId, null);
      assert.equal(
        manualOnly.variants.every(
          (v) =>
            v.statisticallySignificantVsControl === false &&
            v.zScore === null &&
            v.pValue === null &&
            v.ciLow === null &&
            v.ciHigh === null,
        ),
        true,
      );

      // 2b. Observation dated Dec 2 claiming Dec 1-15 window -> PARTIAL_OR_INCOMPLETE, coverage=PARTIAL, no winner/significance
      const truncatedDec2 = computeGrowthComparison(
        baseExp,
        [
          {
            variantId: "v-ctrl",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: 40,
            denominator: 100,
            value: 0.4,
            sampleSize: 100,
            observedAt: "2026-12-02T00:00:00.000Z",
            ...fullWindow,
          },
          {
            variantId: "v-chall",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: 75,
            denominator: 100,
            value: 0.75,
            sampleSize: 100,
            observedAt: "2026-12-02T00:00:00.000Z",
            ...fullWindow,
          },
        ],
        undefined,
        comparisonNow,
      );
      assert.equal(truncatedDec2.conclusionStatus, "PARTIAL_OR_INCOMPLETE");
      assert.equal(truncatedDec2.winnerVariantId, null);
      assert.equal(truncatedDec2.variants[0].coverageStatus, "PARTIAL");
      assert.equal(
        truncatedDec2.variants[1].statisticallySignificantVsControl,
        false,
      );

      // 2c. Future experiment windowEnd relative to now -> never COMPLETE, blocks winner
      const futureWindowBlocked = computeGrowthComparison(
        baseExp,
        [
          {
            variantId: "v-ctrl",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: 40,
            denominator: 100,
            value: 0.4,
            sampleSize: 100,
            observedAt: "2026-12-10T00:00:00.000Z",
            windowStart: "2026-12-01T00:00:00.000Z",
            windowEnd: "2026-12-10T00:00:00.000Z",
            isPartial: false,
          },
          {
            variantId: "v-chall",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: 75,
            denominator: 100,
            value: 0.75,
            sampleSize: 100,
            observedAt: "2026-12-10T00:00:00.000Z",
            windowStart: "2026-12-01T00:00:00.000Z",
            windowEnd: "2026-12-10T00:00:00.000Z",
            isPartial: false,
          },
        ],
        undefined,
        new Date("2026-12-10T12:00:00.000Z"),
      );
      assert.equal(
        futureWindowBlocked.conclusionStatus,
        "PARTIAL_OR_INCOMPLETE",
      );
      assert.equal(futureWindowBlocked.winnerVariantId, null);
      assert.equal(futureWindowBlocked.variants[1].coverageStatus, "PARTIAL");

      // 2d. Repeated/overlapping 5/20 vs 15/20 x5 cannot inflate sample to STATISTICALLY_SUPPORTED
      const repeatedOverlapping = computeGrowthComparison(
        baseExp,
        [
          ...Array.from({ length: 5 }, () => ({
            variantId: "v-ctrl",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL" as const,
            verified: true,
            numerator: 5,
            denominator: 20,
            value: 0.25,
            sampleSize: 20,
            ...fullWindow,
          })),
          ...Array.from({ length: 5 }, () => ({
            variantId: "v-chall",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL" as const,
            verified: true,
            numerator: 15,
            denominator: 20,
            value: 0.75,
            sampleSize: 20,
            ...fullWindow,
          })),
        ],
        undefined,
        comparisonNow,
      );
      assert.equal(
        repeatedOverlapping.conclusionStatus,
        "DUPLICATE_OR_OVERLAPPING_EVIDENCE",
      );
      assert.equal(repeatedOverlapping.winnerVariantId, null);
      assert.equal(
        repeatedOverlapping.variants[1].statisticallySignificantVsControl,
        false,
      );

      // 3. Partial reporting window -> PARTIAL_OR_INCOMPLETE, no winner
      const partialRes = computeGrowthComparison(baseExp, [
        {
          variantId: "v-ctrl",
          metricKey: "hookHoldRate",
          provenance: "VERIFIED_INTERNAL",
          verified: true,
          numerator: 40,
          denominator: 200,
          value: 0.2,
          sampleSize: 200,
          windowStart: "2026-12-01T00:00:00.000Z",
          windowEnd: "2026-12-04T00:00:00.000Z",
          isPartial: false,
        },
        {
          variantId: "v-chall",
          metricKey: "hookHoldRate",
          provenance: "VERIFIED_INTERNAL",
          verified: true,
          numerator: 90,
          denominator: 200,
          value: 0.45,
          sampleSize: 200,
          ...fullWindow,
        },
      ]);
      assert.equal(partialRes.conclusionStatus, "PARTIAL_OR_INCOMPLETE");
      assert.equal(partialRes.winnerVariantId, null);

      // 4. Insufficient sample -> INSUFFICIENT_SAMPLE, no winner
      const lowSample = computeGrowthComparison(baseExp, [
        {
          variantId: "v-ctrl",
          metricKey: "hookHoldRate",
          provenance: "VERIFIED_INTERNAL",
          verified: true,
          numerator: 10,
          denominator: 40,
          value: 0.25,
          sampleSize: 40,
          ...fullWindow,
        },
        {
          variantId: "v-chall",
          metricKey: "hookHoldRate",
          provenance: "VERIFIED_INTERNAL",
          verified: true,
          numerator: 30,
          denominator: 40,
          value: 0.75,
          sampleSize: 40,
          ...fullWindow,
        },
      ]);
      assert.equal(lowSample.conclusionStatus, "INSUFFICIENT_SAMPLE");
      assert.equal(lowSample.winnerVariantId, null);

      // 5. Statistically inconclusive verified -> INCONCLUSIVE, no winner
      const inconclusive = computeGrowthComparison(baseExp, [
        {
          variantId: "v-ctrl",
          metricKey: "hookHoldRate",
          provenance: "VERIFIED_INTERNAL",
          verified: true,
          numerator: 80,
          denominator: 200,
          value: 0.4,
          sampleSize: 200,
          ...fullWindow,
        },
        {
          variantId: "v-chall",
          metricKey: "hookHoldRate",
          provenance: "VERIFIED_INTERNAL",
          verified: true,
          numerator: 84,
          denominator: 200,
          value: 0.42,
          sampleSize: 200,
          ...fullWindow,
        },
      ]);
      assert.equal(inconclusive.conclusionStatus, "INCONCLUSIVE");
      assert.equal(inconclusive.winnerVariantId, null);

      // 6. COUNT secondary metric -> METHODOLOGY_REQUIRES_DISTRIBUTION
      const countRes = computeGrowthComparison(
        baseExp,
        [
          {
            variantId: "v-ctrl",
            metricKey: "saveCount",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: null,
            denominator: null,
            value: 50,
            sampleSize: 150,
            ...fullWindow,
          },
          {
            variantId: "v-chall",
            metricKey: "saveCount",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: null,
            denominator: null,
            value: 90,
            sampleSize: 150,
            ...fullWindow,
          },
        ],
        "saveCount",
      );
      assert.equal(
        countRes.conclusionStatus,
        "METHODOLOGY_REQUIRES_DISTRIBUTION",
      );
      assert.equal(countRes.winnerVariantId, null);

      // 7. Complete verified sufficient significant RATIO lift (including contiguous non-overlapping segments) -> STATISTICALLY_SUPPORTED
      const supported = computeGrowthComparison(
        baseExp,
        [
          {
            variantId: "v-ctrl",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: 30,
            denominator: 100,
            value: 0.3,
            sampleSize: 100,
            windowStart: "2026-12-01T00:00:00.000Z",
            windowEnd: "2026-12-08T00:00:00.000Z",
            observedAt: "2026-12-08T00:00:00.000Z",
            isPartial: false,
          },
          {
            variantId: "v-ctrl",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: 30,
            denominator: 100,
            value: 0.3,
            sampleSize: 100,
            windowStart: "2026-12-08T00:00:00.000Z",
            windowEnd: "2026-12-15T00:00:00.000Z",
            observedAt: "2026-12-15T00:00:00.000Z",
            isPartial: false,
          },
          {
            variantId: "v-chall",
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            verified: true,
            numerator: 110,
            denominator: 200,
            value: 0.55,
            sampleSize: 200,
            observedAt: "2026-12-15T00:00:00.000Z",
            ...fullWindow,
          },
        ],
        undefined,
        comparisonNow,
      );
      assert.equal(supported.conclusionStatus, "STATISTICALLY_SUPPORTED");
      assert.equal(supported.winnerVariantId, "v-chall");
      assert.equal(
        supported.variants[1].statisticallySignificantVsControl,
        true,
      );
      assert.ok(
        supported.variants[1].pValue !== null &&
          supported.variants[1].pValue < 0.01,
      );
      assert.ok(
        supported.variants[1].ciLow !== null &&
          supported.variants[1].ciHigh !== null,
      );
    });

    test("GROWTH-01E governed recommendations enforce evidence links, explicit brand approval, manual override, conflict locks, and BrandBrain isolation", async () => {
      const ownerReq = reqFor(ownerA, orgA, "OWNER");
      const creatorReq = reqFor(creatorA, orgA, "CREATOR");
      const analystReq = reqFor(analystA, orgA, "ANALYST");
      const now = new Date("2026-12-15T12:00:00.000Z");

      // Unit parser checks
      assert.throws(
        () =>
          parseGrowthRecommendationInput({
            title: "No evidence",
            summary: "Missing links",
            target: "HOOK_PLAYBOOK",
            proposedRule: "Use question hooks",
            evidenceSummary: "None",
            linkedObservationIds: [],
          }),
        /at least one recorded observation/,
      );

      assert.throws(
        () =>
          parseGrowthRecommendationReview(
            {
              expectedRevision: 1,
              decision: "ACCEPTED",
              decisionNote: "Looks good",
              overrideValue: null,
              confirmBrandChange: false,
            },
            { status: "PROPOSED", requiresBrandApproval: true },
          ),
        /confirmBrandChange/,
      );

      await prisma.brandBrain.create({
        data: {
          organizationId: orgA,
          revision: 1,
          profile: { voice: "Original steady tone" },
          creativeDna: { framing: "Clean tutorial baseline" },
        },
      });
      const brandBefore = await prisma.brandBrain.findUnique({
        where: { organizationId: orgA },
      });

      const exp = await service.createExperiment(
        ownerReq,
        makeExperimentPayload({
          windowStart: validWindowStart,
          windowEnd: validWindowEnd,
        }),
      );
      await service.transitionStatus(ownerReq, exp.id, {
        expectedRevision: 1,
        nextStatus: "ACTIVE",
        note: "Activate for recommendations",
      });
      const obs = await service.recordObservation(analystReq, exp.id, {
        variantId: exp.variants[0].id,
        metricKey: "hookHoldRate",
        provenance: "MANUAL",
        numerator: 50,
        denominator: 100,
        windowStart: validWindowStart,
        windowEnd: validWindowEnd,
        observedAt: now.toISOString(),
        sourceLabel: "Manual rec test observation",
      });

      // Cannot link fake or cross-experiment observation IDs
      await assert.rejects(
        () =>
          service.proposeRecommendation(creatorReq, exp.id, {
            title: "Bad obs ref",
            summary: "Attempt link to unknown observation",
            target: "HOOK_PLAYBOOK",
            proposedRule: "Try question hook",
            evidenceSummary: "Unlinked observation",
            linkedObservationIds: [randomUUID()],
          }),
        { name: "NotFoundException" },
      );

      // BRAND_BRAIN_CHANGE automatically requires explicit brand approval
      const brandProposal = await service.proposeRecommendation(
        analystReq,
        exp.id,
        {
          title: "Shift brand voice toward punchy questions",
          summary: "Manual evidence showed stronger 3s retention on questions.",
          target: "BRAND_BRAIN_CHANGE",
          proposedRule:
            "Prefer provocative opening question within brand guardrails.",
          evidenceSummary: "Linked manual 50/100 hold sample.",
          linkedObservationIds: [obs.id],
          requiresBrandApproval: false,
        },
      );
      assert.equal(brandProposal.status, "PROPOSED");
      assert.equal(brandProposal.requiresBrandApproval, true);
      assert.equal(brandProposal.brandChangeApproved, false);
      assert.equal(brandProposal.appliedToBrandBrain, false);

      // CREATOR/ANALYST cannot approve/review
      await assert.rejects(
        () =>
          service.reviewRecommendation(creatorReq, exp.id, brandProposal.id, {
            expectedRevision: 1,
            decision: "ACCEPTED",
            decisionNote: "Creator cannot approve",
            overrideValue: null,
            confirmBrandChange: true,
          }),
        { name: "ForbiddenException" },
      );

      // Accepting without confirmBrandChange fails closed (400)
      await assert.rejects(
        () =>
          service.reviewRecommendation(ownerReq, exp.id, brandProposal.id, {
            expectedRevision: 1,
            decision: "ACCEPTED",
            decisionNote: "Missing checkbox confirmation",
            overrideValue: null,
            confirmBrandChange: false,
          }),
        { name: "BadRequestException" },
      );

      // Explicit approval succeeds & updates revision cleanly
      const accepted = await service.reviewRecommendation(
        ownerReq,
        exp.id,
        brandProposal.id,
        {
          expectedRevision: 1,
          decision: "ACCEPTED",
          decisionNote:
            "Explicitly approved for separate manual Brand Brain review later.",
          overrideValue: null,
          confirmBrandChange: true,
        },
      );
      assert.equal(accepted.status, "ACCEPTED");
      assert.equal(accepted.revision, 2);
      assert.equal(accepted.brandChangeApproved, true);
      assert.equal(accepted.appliedToBrandBrain, false);

      // Manual override updates rule separately with rationale & expectedRevision
      const overridden = await service.reviewRecommendation(
        ownerReq,
        exp.id,
        brandProposal.id,
        {
          expectedRevision: 2,
          decision: "OVERRIDDEN",
          decisionNote: "Restrict to YouTube Shorts only.",
          overrideValue:
            "Apply question hooks only to YouTube Shorts; keep long-form unchanged.",
          confirmBrandChange: true,
        },
      );
      assert.equal(overridden.status, "OVERRIDDEN");
      assert.equal(overridden.revision, 3);
      assert.match(overridden.overrideValue ?? "", /YouTube Shorts/);

      // Stale revision fails with 409 Conflict even when terminal status changes concurrently
      await assert.rejects(
        () =>
          service.reviewRecommendation(ownerReq, exp.id, brandProposal.id, {
            expectedRevision: 2,
            decision: "REJECTED",
            decisionNote: "Stale attempt",
            overrideValue: null,
            confirmBrandChange: false,
          }),
        { name: "ConflictException" },
      );

      // BrandBrain was NEVER automatically mutated!
      const brandAfter = await prisma.brandBrain.findUnique({
        where: { organizationId: orgA },
      });
      assert.deepEqual(brandAfter, brandBefore);
    });

    test("GROWTH-01F handles concurrent edits deterministically, locks thresholds in ACTIVE, and blocks case-variant secrets", async () => {
      const ownerReq = reqFor(ownerA, orgA, "OWNER");
      const editorReq = reqFor(ownerA, orgA, "OWNER");

      // Case-insensitive secret field rejection
      assert.throws(
        () =>
          parseGrowthExperimentInput(
            makeExperimentPayload({
              variants: [
                {
                  key: "a",
                  label: "Control",
                  isControl: true,
                  summary: "",
                  configuration: { api_key: "secret123" },
                  contentId: null,
                },
                {
                  key: "b",
                  label: "Challenger",
                  isControl: false,
                  summary: "",
                  configuration: {},
                  contentId: null,
                },
              ],
            }),
          ),
        /restricted or sensitive/,
      );

      const exp = await service.createExperiment(
        ownerReq,
        makeExperimentPayload({
          type: "VISUAL_STYLE",
          primaryMetric: "completionRate",
          secondaryMetrics: [],
          variants: [
            {
              key: "style_a",
              label: "Visual Style A",
              isControl: true,
              summary: "Minimal typography",
              configuration: { visualDirection: "minimal" },
              contentId: null,
            },
            {
              key: "style_b",
              label: "Visual Style B",
              isControl: false,
              summary: "High-contrast kinetic captions",
              configuration: { visualDirection: "kinetic" },
              contentId: null,
            },
          ],
        }),
      );

      // Concurrent DRAFT updates with same expectedRevision: 1 -> 1 succeeds, 1 conflicts
      const [res1, res2] = await Promise.allSettled([
        service.updateExperiment(
          ownerReq,
          exp.id,
          makeExperimentPayload({
            expectedRevision: 1,
            type: "VISUAL_STYLE",
            primaryMetric: "completionRate",
            secondaryMetrics: [],
            title: "Concurrent Edit One",
            variants: [
              {
                key: "style_a",
                label: "Visual Style A",
                isControl: true,
                summary: "Minimal typography",
                configuration: { visualDirection: "minimal" },
                contentId: null,
              },
              {
                key: "style_b",
                label: "Visual Style B",
                isControl: false,
                summary: "Kinetic",
                configuration: { visualDirection: "kinetic" },
                contentId: null,
              },
            ],
          }),
        ),
        service.updateExperiment(
          editorReq,
          exp.id,
          makeExperimentPayload({
            expectedRevision: 1,
            type: "VISUAL_STYLE",
            primaryMetric: "completionRate",
            secondaryMetrics: [],
            title: "Concurrent Edit Two",
            variants: [
              {
                key: "style_a",
                label: "Visual Style A",
                isControl: true,
                summary: "Minimal typography",
                configuration: { visualDirection: "minimal" },
                contentId: null,
              },
              {
                key: "style_b",
                label: "Visual Style B",
                isControl: false,
                summary: "Kinetic",
                configuration: { visualDirection: "kinetic" },
                contentId: null,
              },
            ],
          }),
        ),
      ]);
      const fulfilled = [res1, res2].filter((r) => r.status === "fulfilled");
      const rejected = [res1, res2].filter((r) => r.status === "rejected");
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      assert.equal(
        (rejected[0] as PromiseRejectedResult).reason?.name,
        "ConflictException",
      );

      const activated = await service.transitionStatus(ownerReq, exp.id, {
        expectedRevision: 2,
        nextStatus: "ACTIVE",
        note: "Activate for pre-registration lock verification",
      });
      assert.equal(activated.revision, 3);

      // Statistical thresholds cannot be relaxed while ACTIVE
      await assert.rejects(
        () =>
          service.updateExperiment(
            ownerReq,
            exp.id,
            makeExperimentPayload({
              expectedRevision: 3,
              type: "VISUAL_STYLE",
              primaryMetric: "completionRate",
              secondaryMetrics: [],
              minimumSamplePerVariant: 20,
              variants: [
                {
                  key: "style_a",
                  label: "Visual Style A",
                  isControl: true,
                  summary: "",
                  configuration: {},
                  contentId: null,
                },
                {
                  key: "style_b",
                  label: "Visual Style B",
                  isControl: false,
                  summary: "",
                  configuration: {},
                  contentId: null,
                },
              ],
            }),
          ),
        { name: "BadRequestException" },
      );
    });
  });
});
