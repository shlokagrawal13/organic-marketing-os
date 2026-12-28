import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { digest, hashPassword, token } from "../../packages/core/security";
import {
  grantCredits,
  reserveCredits,
  reviewCredits,
} from "../../packages/core/credits";
import { findForbiddenPlatformCreditFields } from "../../packages/core/platform-credits";

const createdUserIds: string[] = [];
let apiProcess: ChildProcess | null = null;

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate local port.")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(apiRoot: string, proc: ChildProcess) {
  for (let i = 0; i < 60; i += 1) {
    if (proc.exitCode !== null) {
      throw new Error(
        `Isolated platform credits API exited early with ${proc.exitCode}.`,
      );
    }
    try {
      const response = await fetch(`${apiRoot}/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for isolated platform credits API.");
}

async function createSessionActor(options: {
  name: string;
  email: string;
  password: string;
  verifiedAt?: Date | null;
  organizationId?: string;
  role?: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT";
}) {
  const user = await db.user.create({
    data: {
      name: options.name,
      email: options.email,
      passwordHash: await hashPassword(options.password),
      verifiedAt:
        options.verifiedAt === undefined ? new Date() : options.verifiedAt,
    },
  });
  createdUserIds.push(user.id);
  if (options.organizationId) {
    await db.membership.create({
      data: {
        userId: user.id,
        organizationId: options.organizationId,
        role: options.role || "OWNER",
      },
    });
  }
  const rawToken = token();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: digest(rawToken),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  return {
    id: user.id,
    cookie: `mos_session=${rawToken}`,
  };
}

async function httpCall(
  apiRoot: string,
  cookie: string | null,
  path: string,
  method = "GET",
  body?: unknown,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Requested-With": "MarketingOS",
  };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${apiRoot}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    raw: await response.text(),
    get json() {
      return JSON.parse(this.raw);
    },
  };
}

after(async () => {
  if (apiProcess && apiProcess.exitCode === null) {
    const done = new Promise((resolve) => apiProcess!.once("close", resolve));
    apiProcess.kill("SIGTERM");
    const force = setTimeout(() => {
      if (apiProcess && apiProcess.exitCode === null)
        apiProcess.kill("SIGKILL");
    }, 3000);
    await done;
    clearTimeout(force);
  }
  // Immutable credit ledger rows remain in the disposable test DB until discarded.
  if (createdUserIds.length > 0) {
    await db.session.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
  }
  await db.$disconnect();
});

test("PLATFORM-CREDITS-01A HTTP: guards unverified/tenant callers, supports cross-workspace review queue triage & resolve flow, and redacts secrets", async () => {
  await resetFixtureRateBudget();
  const marker = token().slice(0, 8);
  const password = `PlatformCreditPass-${marker}-123456`;
  const secretMarker = `CREDIT_HTTP_SECRET_${marker}`;

  const unverifiedAdmin = await createSessionActor({
    name: `Unverified Credit Admin ${marker}`,
    email: `credit-unverified-${marker}@example.test`,
    password,
    verifiedAt: null,
  });
  const verifiedAdmin = await createSessionActor({
    name: `Verified Credit Admin ${marker}`,
    email: `credit-verified-${marker}@example.test`,
    password,
    verifiedAt: new Date(),
  });

  const org = await db.organization.create({
    data: { name: `Platform Credit Queue Org ${marker}` },
  });
  const owner = await createSessionActor({
    name: `Org Owner ${marker}`,
    email: `credit-owner-${marker}@example.test`,
    password,
    verifiedAt: new Date(),
    organizationId: org.id,
    role: "OWNER",
  });
  const analyst = await createSessionActor({
    name: `Org Analyst ${marker}`,
    email: `credit-analyst-${marker}@example.test`,
    password,
    verifiedAt: new Date(),
    organizationId: org.id,
    role: "ANALYST",
  });
  const outsider = await createSessionActor({
    name: `Outsider ${marker}`,
    email: `credit-outsider-${marker}@example.test`,
    password,
    verifiedAt: new Date(),
  });

  const port = await findFreePort();
  const apiRoot = `http://127.0.0.1:${port}/api`;
  apiProcess = spawn(process.execPath, ["dist/apps/api/src/main.js"], {
    env: {
      ...process.env,
      API_PORT: String(port),
      BILLING_MODE: "credits",
      PLATFORM_ADMIN_USER_IDS: `${unverifiedAdmin.id},${verifiedAdmin.id}`,
    },
    stdio: "ignore",
  });
  await waitForHealth(apiRoot, apiProcess);

  const adminGrantKey = randomUUID();
  const jobId = randomUUID();
  const reviewReservation = await db.$transaction(async (tx) => {
    await grantCredits(
      tx,
      org.id,
      20,
      adminGrantKey,
      "Initial grant for credit review HTTP suite",
      verifiedAdmin.id,
    );
    const res = await reserveCredits(tx, org.id, `ai:${jobId}`, 5, owner.id);
    await tx.aIJob.create({
      data: {
        id: jobId,
        organizationId: org.id,
        actorId: owner.id,
        requestKey: `req-${secretMarker}`,
        task: "strategy",
        input: { prompt: secretMarker },
        output: { text: secretMarker },
        brandContext: { notes: secretMarker },
        runToken: `tok-${secretMarker}`,
        error: `raw-failure-${secretMarker}`,
        status: "FAILED",
        attempts: 1,
        creditReservationId: res.id,
      },
    });
    await reviewCredits(tx, org.id, res.id);
    return res;
  });

  const routes = [
    "/platform/credits/reservations",
    `/platform/credits/reservations/${reviewReservation.id}`,
    "/platform/credits/entries",
  ];

  // Unauthenticated -> 401
  for (const route of routes) {
    const anon = await httpCall(apiRoot, null, route);
    assert.equal(anon.status, 401, `Expected 401 on ${route}`);
  }

  // Non-platform / unverified / outsider callers -> 403
  for (const actor of [owner, analyst, outsider, unverifiedAdmin]) {
    for (const route of routes) {
      const denied = await httpCall(apiRoot, actor.cookie, route);
      assert.equal(denied.status, 403, `Expected 403 on ${route}`);
    }
  }

  // Validation & missing resource rejections -> 400 / 404
  assert.equal(
    (
      await httpCall(
        apiRoot,
        verifiedAdmin.cookie,
        "/platform/credits/reservations?state=SETTLED&onlyResolvable=true",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await httpCall(
        apiRoot,
        verifiedAdmin.cookie,
        "/platform/credits/reservations/not-a-uuid",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await httpCall(
        apiRoot,
        verifiedAdmin.cookie,
        `/platform/credits/reservations/${randomUUID()}`,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await httpCall(
        apiRoot,
        verifiedAdmin.cookie,
        `/platform/credits/entries?organizationId=${randomUUID()}`,
      )
    ).status,
    404,
  );

  // Queue inspection before resolution
  const queueRes = await httpCall(
    apiRoot,
    verifiedAdmin.cookie,
    `/platform/credits/reservations?organizationId=${org.id}&state=REVIEW&onlyResolvable=true`,
  );
  assert.equal(queueRes.status, 200);
  assert.equal(queueRes.json.readOnly, true);
  assert.deepEqual(queueRes.json.appliedFilters, {
    organizationId: org.id,
    state: "REVIEW",
    onlyResolvable: true,
    take: 25,
  });
  assert.equal(queueRes.json.items.length, 1);
  assert.equal(queueRes.json.items[0].id, reviewReservation.id);
  assert.equal(queueRes.json.items[0].resolvable, true);
  assert.equal(queueRes.json.items[0].linkedWork.hasError, true);
  assert.deepEqual(findForbiddenPlatformCreditFields(queueRes.json), []);
  assert.equal(queueRes.raw.includes(secretMarker), false);

  const detailBefore = await httpCall(
    apiRoot,
    verifiedAdmin.cookie,
    `/platform/credits/reservations/${reviewReservation.id}`,
  );
  assert.equal(detailBefore.status, 200);
  assert.equal(detailBefore.json.reservation.state, "REVIEW");
  assert.equal(detailBefore.json.ledgerEntries.length, 1);
  assert.equal(detailBefore.json.resolutionAudits.length, 0);
  assert.deepEqual(findForbiddenPlatformCreditFields(detailBefore.json), []);
  assert.equal(detailBefore.raw.includes(secretMarker), false);

  // Resolve the reservation via existing POST /platform/credits/reservations/:id/resolve
  const resolveRes = await httpCall(
    apiRoot,
    verifiedAdmin.cookie,
    `/platform/credits/reservations/${reviewReservation.id}/resolve`,
    "POST",
    {
      consumed: 2,
      reason: "Platform operator confirms 2 credits consumed on retry trace",
    },
  );
  assert.equal(resolveRes.status, 201);

  // Inspect updated detail + cross-workspace entries ledger
  const detailAfter = await httpCall(
    apiRoot,
    verifiedAdmin.cookie,
    `/platform/credits/reservations/${reviewReservation.id}`,
  );
  assert.equal(detailAfter.status, 200);
  assert.equal(detailAfter.json.reservation.state, "SETTLED");
  assert.equal(detailAfter.json.reservation.consumed, 2);
  assert.equal(detailAfter.json.reservation.resolvable, false);
  assert.equal(
    detailAfter.json.reservation.resolveBlockedReason,
    "ALREADY_RESOLVED",
  );
  assert.equal(detailAfter.json.ledgerEntries.length, 2);
  assert.equal(detailAfter.json.resolutionAudits.length, 1);
  for (const row of [
    ...detailAfter.json.ledgerEntries,
    ...detailAfter.json.resolutionAudits,
  ]) {
    assert.equal(row.organizationId, org.id);
    assert.equal(row.reservationId, reviewReservation.id);
  }
  assert.deepEqual(findForbiddenPlatformCreditFields(detailAfter.json), []);

  const entriesRes = await httpCall(
    apiRoot,
    verifiedAdmin.cookie,
    `/platform/credits/entries?organizationId=${org.id}&kind=CONSUME&source=ai`,
  );
  assert.equal(entriesRes.status, 200);
  assert.deepEqual(entriesRes.json.appliedFilters, {
    organizationId: org.id,
    kind: "CONSUME",
    source: "ai",
    take: 25,
  });
  assert.equal(entriesRes.json.summary.totalEntriesInScope, 1);
  assert.equal(entriesRes.json.items[0].kind, "CONSUME");
  assert.equal(entriesRes.json.items[0].source, "ai");
  assert.equal(entriesRes.json.items[0].reservedDelta, -5);
  assert.equal(entriesRes.json.items[0].availableDelta, 3);
  assert.deepEqual(findForbiddenPlatformCreditFields(entriesRes.json), []);
  assert.equal(entriesRes.raw.includes(adminGrantKey), false);
  assert.equal(entriesRes.raw.includes(secretMarker), false);
});
