import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  digest,
  findForbiddenAuthFields,
  token,
} from "../../packages/core/security";

const createdUserIds: string[] = [];

function createCookieClient() {
  let cookie = "";
  return {
    get cookie() {
      return cookie;
    },
    set cookie(value: string) {
      cookie = value;
    },
    async call(
      path: string,
      method = "GET",
      body?: unknown,
      headersOverride: Record<string, string> = {},
    ) {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Requested-With": "MarketingOS",
        ...(cookie ? { cookie } : {}),
        ...headersOverride,
      };
      const res = await fetch(`${base}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      return {
        status: res.status,
        raw: await res.text(),
        get json() {
          return JSON.parse(this.raw);
        },
      };
    },
  };
}

after(async () => {
  if (createdUserIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await db.$disconnect();
});

test("SECURITY-01A: authenticated session listing, single/bulk revocation, cross-user isolation, CSRF enforcement, and password rotation", async () => {
  await resetFixtureRateBudget();
  const marker = token().slice(0, 8);
  const initialPassword = `Initial-Secret-${marker}-1234`;
  const rotatedPassword = `Rotated-Secret-${marker}-5678`;
  const emailA = `sec-a-${marker}@example.test`;
  const emailB = `sec-b-${marker}@example.test`;

  const anonClient = createCookieClient();
  for (const [method, path, payload] of [
    ["GET", "/auth/sessions", undefined],
    ["DELETE", `/auth/sessions/${randomUUID()}`, undefined],
    ["POST", "/auth/sessions/revoke-others", undefined],
    [
      "POST",
      "/auth/change-password",
      { currentPassword: initialPassword, newPassword: rotatedPassword },
    ],
  ] as const) {
    assert.equal(
      (await anonClient.call(path, method, payload)).status,
      401,
      `Unauthenticated ${method} ${path} must return 401`,
    );
  }

  // Register A (primary device 1) and B (separate user)
  const device1 = createCookieClient();
  const regA = await device1.call("/auth/register", "POST", {
    name: `Security A ${marker}`,
    email: emailA,
    password: initialPassword,
  });
  assert.equal(regA.status, 201);
  createdUserIds.push(regA.json.user.id);

  const userBClient = createCookieClient();
  const regB = await userBClient.call("/auth/register", "POST", {
    name: `Security B ${marker}`,
    email: emailB,
    password: initialPassword,
  });
  assert.equal(regB.status, 201);
  createdUserIds.push(regB.json.user.id);

  // Create device 2 and device 3 sessions for User A
  const device2 = createCookieClient();
  assert.equal(
    (
      await device2.call("/auth/login", "POST", {
        email: emailA,
        password: initialPassword,
      })
    ).status,
    201,
  );
  const device3 = createCookieClient();
  assert.equal(
    (
      await device3.call("/auth/login", "POST", {
        email: emailA,
        password: initialPassword,
      })
    ).status,
    201,
  );

  // Create one expired session row directly to verify expired exclusion
  await db.session.create({
    data: {
      userId: regA.json.user.id,
      tokenHash: digest(token()),
      expiresAt: new Date(Date.now() - 120000),
    },
  });

  // 1. CSRF header / origin checks on mutating security endpoints
  const missingCsrf = await fetch(`${base}/auth/sessions/revoke-others`, {
    method: "POST",
    headers: { cookie: device1.cookie },
  });
  assert.equal(missingCsrf.status, 403);

  const evilOrigin = await fetch(`${base}/auth/sessions/${randomUUID()}`, {
    method: "DELETE",
    headers: {
      cookie: device1.cookie,
      "X-Requested-With": "MarketingOS",
      Origin: "https://evil.example",
    },
  });
  assert.equal(evilOrigin.status, 403);

  // 2. Paginated active session listing with current-session marker and no tokenHash leak
  const page1 = await device1.call("/auth/sessions?take=2");
  assert.equal(page1.status, 200);
  assert.equal(page1.json.totalCount, 3);
  assert.equal(page1.json.take, 2);
  assert.equal(page1.json.items.length, 2);
  assert.ok(page1.json.nextCursor);

  const page2 = await device1.call(
    `/auth/sessions?take=2&cursor=${page1.json.nextCursor}`,
  );
  assert.equal(page2.status, 200);
  assert.equal(page2.json.items.length, 1);
  assert.equal(page2.json.nextCursor, null);

  const allSessionsA = [...page1.json.items, ...page2.json.items];
  assert.equal(allSessionsA.filter((s: any) => s.current).length, 1);
  assert.deepEqual(findForbiddenAuthFields(page1.json), []);
  assert.deepEqual(findForbiddenAuthFields(page2.json), []);

  const userADbSessions = await db.session.findMany({
    where: { userId: regA.json.user.id },
  });
  for (const dbSession of userADbSessions) {
    assert.equal(page1.raw.includes(dbSession.tokenHash), false);
    assert.equal(page2.raw.includes(dbSession.tokenHash), false);
  }

  // Bad query inputs return 400
  for (const badPath of [
    "/auth/sessions?take=0",
    "/auth/sessions?take=51",
    "/auth/sessions?cursor=not-a-uuid",
    "/auth/sessions?extra=1",
  ]) {
    assert.equal((await device1.call(badPath)).status, 400);
  }

  // 3. Single-session revocation checks: self rejected (400), cross-user rejected (404),
  // invalid UUID rejected (400), valid peer session revoked (200)
  const currentSessionId = allSessionsA.find((s: any) => s.current)!.id;
  assert.equal(
    (await device1.call(`/auth/sessions/${currentSessionId}`, "DELETE")).status,
    400,
  );
  assert.equal(
    (await device1.call("/auth/sessions/not-a-uuid", "DELETE")).status,
    400,
  );

  const sessionsB = await userBClient.call("/auth/sessions");
  assert.equal(sessionsB.status, 200);
  const bSessionId = sessionsB.json.items[0].id;
  assert.equal(
    (await device1.call(`/auth/sessions?cursor=${bSessionId}`)).status,
    404,
    "A session cursor must belong to the authenticated user",
  );
  assert.equal(
    (await device1.call(`/auth/sessions/${bSessionId}`, "DELETE")).status,
    404,
  );
  assert.equal(
    (await userBClient.call("/auth/me")).status,
    200,
    "User B session must stay untouched after cross-user delete attempt",
  );

  const d2Session = (await device2.call("/auth/sessions")).json.items.find(
    (s: any) => s.current,
  );
  const revokeD2 = await device1.call(
    `/auth/sessions/${d2Session.id}`,
    "DELETE",
  );
  assert.equal(revokeD2.status, 200);
  assert.equal(revokeD2.json.revokedSessionId, d2Session.id);
  assert.equal((await device2.call("/auth/me")).status, 401);

  // 4. Bulk revoke-others leaves device1 active while invalidating device3
  const revokeOthers = await device1.call(
    "/auth/sessions/revoke-others",
    "POST",
  );
  assert.equal(revokeOthers.status, 201);
  assert.equal(revokeOthers.json.revokedCount, 1);
  assert.equal((await device1.call("/auth/me")).status, 200);
  assert.equal((await device3.call("/auth/me")).status, 401);

  // 5. Authenticated password rotation revokes peer sessions & reset tokens,
  // rotates current session cookie, invalidates old cookie/password, keeps caller signed in
  const device4 = createCookieClient();
  assert.equal(
    (
      await device4.call("/auth/login", "POST", {
        email: emailA,
        password: initialPassword,
      })
    ).status,
    201,
  );
  await db.authToken.create({
    data: {
      userId: regA.json.user.id,
      purpose: "reset",
      tokenHash: digest(token()),
      expiresAt: new Date(Date.now() + 1800000),
    },
  });

  // Negative cases on change-password
  assert.equal(
    (
      await device1.call("/auth/change-password", "POST", {
        currentPassword: "Wrong-Password-123",
        newPassword: rotatedPassword,
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await device1.call("/auth/change-password", "POST", {
        currentPassword: initialPassword,
        newPassword: initialPassword,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await device1.call("/auth/change-password", "POST", {
        currentPassword: initialPassword,
        newPassword: "short",
      })
    ).status,
    400,
  );

  const staleCookieBeforeChange = device1.cookie;
  const changed = await device1.call("/auth/change-password", "POST", {
    currentPassword: initialPassword,
    newPassword: rotatedPassword,
  });
  assert.equal(changed.status, 201);
  assert.equal(changed.json.ok, true);
  assert.equal(changed.json.rotatedCurrentSession, true);
  assert.equal(changed.json.revokedOtherSessions, 1);
  assert.notEqual(device1.cookie, staleCookieBeforeChange);

  // Current rotated cookie works, old cookie rejected, device4 rejected, reset token purged
  assert.equal((await device1.call("/auth/me")).status, 200);
  const staleClient = createCookieClient();
  staleClient.cookie = staleCookieBeforeChange;
  assert.equal((await staleClient.call("/auth/me")).status, 401);
  assert.equal((await device4.call("/auth/me")).status, 401);
  assert.equal(
    await db.authToken.count({
      where: { userId: regA.json.user.id, purpose: "reset" },
    }),
    0,
  );

  // Old password fails; rotated password logs in
  const loginCheck = createCookieClient();
  assert.equal(
    (
      await loginCheck.call("/auth/login", "POST", {
        email: emailA,
        password: initialPassword,
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await loginCheck.call("/auth/login", "POST", {
        email: emailA,
        password: rotatedPassword,
      })
    ).status,
    201,
  );
  assert.equal((await userBClient.call("/auth/me")).status, 200);
});
