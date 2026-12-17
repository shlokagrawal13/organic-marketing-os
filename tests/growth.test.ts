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
  findForbiddenGrowthFields,
  parseGrowthExperimentInput,
  parseGrowthExperimentUpdate,
  parseGrowthLifecycleTransition,
  parseGrowthListQuery,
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
      const addr = (socketServer as any).server?.address();
      const port = typeof addr === "object" && addr ? addr.port : 55499;
      prisma = new PrismaClient({
        datasources: {
          db: {
            url: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?schema=public`,
          },
        },
      });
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
      await socketServer?.stop();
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
  });
});
