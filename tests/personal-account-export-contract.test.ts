import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import {
  MAX_PERSONAL_EXPORT_BYTES,
  MAX_PERSONAL_MEMBERSHIPS,
  PERSONAL_EXPORT_CACHE_CONTROL,
  PERSONAL_EXPORT_SCHEMA_VERSION,
  PersonalExportContractError,
  assertPersonalExportPreconditions,
  findForbiddenPersonalExportFields,
  parsePersonalExportRequestParams,
  projectPersonalAccountExport,
  serializePersonalAccountNdjson,
} from "../packages/core/personal-export";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const SESSION_ID = "33333333-3333-4333-8333-333333333333";

describe("DATA-01J Personal Account Export Contract (blocked endpoint design & guards)", () => {
  test("enforces authenticated session, verified identity, recent reauth, and abort signal", () => {
    const now = new Date("2026-12-16T12:00:00.000Z");

    assert.throws(
      () =>
        assertPersonalExportPreconditions(
          { userId: null, sessionId: SESSION_ID },
          { now },
        ),
      (err: unknown) =>
        err instanceof PersonalExportContractError &&
        err.code === "UNAUTHENTICATED",
    );

    assert.throws(
      () =>
        assertPersonalExportPreconditions(
          { userId: USER_ID, sessionId: SESSION_ID, verifiedAt: null },
          { now },
        ),
      (err: unknown) =>
        err instanceof PersonalExportContractError && err.code === "UNVERIFIED",
    );

    assert.throws(
      () =>
        assertPersonalExportPreconditions(
          {
            userId: USER_ID,
            sessionId: SESSION_ID,
            verifiedAt: "2026-12-01T00:00:00.000Z",
            reauthenticatedAt: null,
          },
          { now },
        ),
      (err: unknown) =>
        err instanceof PersonalExportContractError &&
        err.code === "REAUTH_REQUIRED",
    );

    assert.throws(
      () =>
        assertPersonalExportPreconditions(
          {
            userId: USER_ID,
            sessionId: SESSION_ID,
            verifiedAt: "2026-12-01T00:00:00.000Z",
            reauthenticatedAt: "2026-12-16T11:50:00.000Z",
          },
          { now },
        ),
      (err: unknown) =>
        err instanceof PersonalExportContractError &&
        err.code === "REAUTH_REQUIRED",
    );

    const controller = new AbortController();
    controller.abort();
    assert.throws(
      () =>
        assertPersonalExportPreconditions(
          {
            userId: USER_ID,
            sessionId: SESSION_ID,
            verifiedAt: "2026-12-01T00:00:00.000Z",
            reauthenticatedAt: "2026-12-16T11:58:00.000Z",
          },
          { now, signal: controller.signal },
        ),
      (err: unknown) =>
        err instanceof PersonalExportContractError && err.code === "ABORTED",
    );

    const ok = assertPersonalExportPreconditions(
      {
        userId: USER_ID,
        sessionId: SESSION_ID,
        verifiedAt: "2026-12-01T00:00:00.000Z",
        reauthenticatedAt: "2026-12-16T11:59:00.000Z",
      },
      { now },
    );
    assert.equal(ok.userId, USER_ID);
    assert.equal(ok.sessionId, SESSION_ID);
  });

  test("rejects forged userId, organizationId, tenantId, and expansion overrides", () => {
    assert.deepEqual(parsePersonalExportRequestParams(undefined), {});
    assert.deepEqual(parsePersonalExportRequestParams({}), {});

    for (const forged of [
      { userId: OTHER_USER_ID },
      { actorId: OTHER_USER_ID },
      { organizationId: "44444444-4444-4444-8444-444444444444" },
      { tenantId: "44444444-4444-4444-8444-444444444444" },
      { includeRevoked: true },
      { includeWorkspaceData: true },
    ]) {
      assert.throws(
        () => parsePersonalExportRequestParams(forged),
        (err: unknown) =>
          err instanceof PersonalExportContractError &&
          err.code === "FORBIDDEN_PARAMETER",
      );
    }
  });

  test("redacts secrets/workspace payloads, excludes revoked memberships, and enforces user isolation", () => {
    const projected = projectPersonalAccountExport({
      sessionUserId: USER_ID,
      user: {
        id: USER_ID,
        email: "owner@example.test",
        name: "Owner User",
        verifiedAt: new Date("2026-12-01T00:00:00.000Z"),
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
        passwordHash: "scrypt:salt:secret",
        sessions: [{ id: SESSION_ID, tokenHash: "hash" }],
        authTokens: [{ tokenHash: "reset-hash" }],
      },
      memberships: [
        {
          userId: USER_ID,
          organizationId: "org-active",
          role: "OWNER",
          createdAt: new Date("2026-12-05T00:00:00.000Z"),
          organization: {
            id: "org-active",
            name: "Active Studio",
            createdAt: new Date("2026-11-02T00:00:00.000Z"),
            campaigns: [{ id: "camp-1" }],
            socialConnections: [{ accessToken: "oauth-secret" }],
            auditLogs: [{ id: "audit-1" }],
          },
        },
        {
          userId: USER_ID,
          organizationId: "org-revoked",
          role: "EDITOR",
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
          revokedAt: new Date("2026-12-10T00:00:00.000Z"),
          organization: {
            id: "org-revoked",
            name: "Revoked Studio",
            createdAt: new Date("2026-11-01T00:00:00.000Z"),
          },
        },
        {
          userId: USER_ID,
          organizationId: "org-inactive",
          role: "CLIENT",
          createdAt: new Date("2026-12-02T00:00:00.000Z"),
          active: false,
          organization: {
            id: "org-inactive",
            name: "Inactive Studio",
            createdAt: new Date("2026-11-01T00:00:00.000Z"),
          },
        },
      ],
    });

    assert.deepEqual(Object.keys(projected.user).sort(), [
      "createdAt",
      "email",
      "id",
      "name",
      "verifiedAt",
    ]);
    assert.equal(projected.memberships.length, 1);
    assert.equal(projected.memberships[0]?.organizationId, "org-active");
    assert.deepEqual(findForbiddenPersonalExportFields(projected), []);

    assert.throws(
      () =>
        projectPersonalAccountExport({
          sessionUserId: USER_ID,
          user: {
            id: OTHER_USER_ID,
            email: "other@example.test",
            name: "Other",
            verifiedAt: new Date("2026-12-01T00:00:00.000Z"),
            createdAt: new Date("2026-11-01T00:00:00.000Z"),
          },
          memberships: [],
        }),
      (err: unknown) =>
        err instanceof PersonalExportContractError &&
        err.code === "ISOLATION_VIOLATION",
    );

    assert.throws(
      () =>
        projectPersonalAccountExport({
          sessionUserId: USER_ID,
          user: {
            id: USER_ID,
            email: "owner@example.test",
            name: "Owner User",
            verifiedAt: new Date("2026-12-01T00:00:00.000Z"),
            createdAt: new Date("2026-11-01T00:00:00.000Z"),
          },
          memberships: [
            {
              userId: OTHER_USER_ID,
              organizationId: "org-foreign",
              role: "ADMIN",
              createdAt: new Date("2026-12-01T00:00:00.000Z"),
              organization: {
                id: "org-foreign",
                name: "Foreign Studio",
                createdAt: new Date("2026-11-01T00:00:00.000Z"),
              },
            },
          ],
        }),
      (err: unknown) =>
        err instanceof PersonalExportContractError &&
        err.code === "ISOLATION_VIOLATION",
    );
  });

  test("serializes deterministic private no-store NDJSON with exact SHA-256, bounds, and guaranteed cleanup on abort", async () => {
    const projected = projectPersonalAccountExport({
      sessionUserId: USER_ID,
      user: {
        id: USER_ID,
        email: "owner@example.test",
        name: "Owner User",
        verifiedAt: new Date("2026-12-01T00:00:00.000Z"),
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
      },
      memberships: [],
    });

    let cleanupCount = 0;
    const out = await serializePersonalAccountNdjson(projected, {
      now: new Date("2026-12-16T12:30:00.000Z"),
      onCleanup: () => {
        cleanupCount += 1;
      },
    });

    assert.equal(cleanupCount, 1);
    assert.equal(out.headers["Cache-Control"], PERSONAL_EXPORT_CACHE_CONTROL);
    assert.ok(out.bytes <= MAX_PERSONAL_EXPORT_BYTES);

    const lines = out.ndjson.trimEnd().split("\n");
    assert.equal(lines.length, 3);
    const manifest = JSON.parse(lines[0]!);
    const complete = JSON.parse(lines[2]!);
    assert.equal(manifest.type, "manifest");
    assert.equal(manifest.data.schemaVersion, PERSONAL_EXPORT_SCHEMA_VERSION);
    assert.equal(manifest.data.scope, "personal-account");
    assert.match(manifest.data.checksumNote, /does not authenticate/i);
    assert.equal(complete.type, "complete");
    assert.equal(complete.data.count, 1);
    assert.deepEqual(complete.data.counts, {
      manifest: 1,
      account: 1,
      membership: 0,
    });

    const preceding = `${lines.slice(0, 2).join("\n")}\n`;
    const expectedSha = createHash("sha256")
      .update(preceding, "utf8")
      .digest("hex");
    assert.equal(complete.data.sha256, expectedSha);
    assert.equal(out.sha256, expectedSha);

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () =>
        serializePersonalAccountNdjson(projected, {
          signal: controller.signal,
          onCleanup: () => {
            cleanupCount += 1;
          },
        }),
      (err: unknown) =>
        err instanceof PersonalExportContractError && err.code === "ABORTED",
    );
    assert.equal(cleanupCount, 2);

    await assert.rejects(
      () =>
        serializePersonalAccountNdjson(projected, {
          maxBytes: 64,
          onCleanup: () => {
            cleanupCount += 1;
          },
        }),
      (err: unknown) =>
        err instanceof PersonalExportContractError &&
        err.code === "LIMIT_EXCEEDED",
    );
    assert.equal(cleanupCount, 3);

    const tooMany = Array.from(
      { length: MAX_PERSONAL_MEMBERSHIPS + 1 },
      (_, i) => ({
        userId: USER_ID,
        organizationId: `org-${i}`,
        role: "CLIENT",
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
        organization: {
          id: `org-${i}`,
          name: `Org ${i}`,
          createdAt: new Date("2026-11-01T00:00:00.000Z"),
        },
      }),
    );
    assert.throws(
      () =>
        projectPersonalAccountExport({
          sessionUserId: USER_ID,
          user: {
            id: USER_ID,
            email: "owner@example.test",
            name: "Owner User",
            verifiedAt: new Date("2026-12-01T00:00:00.000Z"),
            createdAt: new Date("2026-11-01T00:00:00.000Z"),
          },
          memberships: tooMany,
        }),
      (err: unknown) =>
        err instanceof PersonalExportContractError &&
        err.code === "LIMIT_EXCEEDED",
    );
  });
});

test("rejects a membership joined to a different organization", () => {
  const now = new Date();
  assert.throws(
    () =>
      projectPersonalAccountExport({
        sessionUserId: USER_ID,
        user: {
          id: USER_ID,
          email: "user@example.test",
          name: "User",
          verifiedAt: now,
          createdAt: now,
        },
        memberships: [
          {
            userId: USER_ID,
            organizationId: "mine",
            role: "OWNER",
            createdAt: now,
            organization: { id: "foreign", name: "Foreign", createdAt: now },
          },
        ],
      }),
    (e: unknown) =>
      e instanceof PersonalExportContractError &&
      e.code === "ISOLATION_VIOLATION",
  );
});
