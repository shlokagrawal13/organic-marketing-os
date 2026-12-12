import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  DEFAULT_SESSION_PAGE_SIZE,
  MAX_SESSION_PAGE_SIZE,
  canApprove,
  canEdit,
  digest,
  findForbiddenAuthFields,
  hashPassword,
  parseChangePasswordInput,
  parseSessionListQuery,
  sanitizeActiveSession,
  token,
  verifyPassword,
} from "../packages/core/security";
import { AuthController, Mailer } from "../dist/apps/api/src/auth";

test("password hashes are salted; correct password succeeds and incorrect fails", async () => {
  const a = await hashPassword("a long passphrase 123"),
    b = await hashPassword("a long passphrase 123");
  assert.notEqual(a, b);
  assert.equal(await verifyPassword("a long passphrase 123", a), true);
  assert.equal(await verifyPassword("wrong", a), false);
});
test("session tokens have independent entropy and hashes hide the raw token", () => {
  const a = token(),
    b = token();
  assert.equal(a.length, 64);
  assert.notEqual(a, b);
  assert.notEqual(digest(a), a);
});
test("creators cannot approve and analysts cannot mutate content", () => {
  assert.equal(canEdit("CREATOR"), true);
  assert.equal(canApprove("CREATOR"), false);
  assert.equal(canEdit("ANALYST"), false);
  assert.equal(canApprove("OWNER"), true);
});

describe("SECURITY-01A Session & Password Rotation Contracts", () => {
  test("query and password-change parsers validate bounds, UUID cursors, and strict fields", () => {
    const def = parseSessionListQuery({});
    assert.equal(def.take, DEFAULT_SESSION_PAGE_SIZE);
    assert.equal(def.cursor, undefined);

    const bounded = parseSessionListQuery({
      take: String(MAX_SESSION_PAGE_SIZE),
      cursor: "00000000-0000-4000-8000-000000000001",
    });
    assert.equal(bounded.take, MAX_SESSION_PAGE_SIZE);

    assert.throws(() => parseSessionListQuery({ take: "0" }));
    assert.throws(() =>
      parseSessionListQuery({ take: String(MAX_SESSION_PAGE_SIZE + 1) }),
    );
    assert.throws(() => parseSessionListQuery({ take: "abc" }));
    assert.throws(() => parseSessionListQuery({ cursor: "not-uuid" }));
    assert.throws(() => parseSessionListQuery({ tokenHash: "leak" }));

    const validPass = parseChangePasswordInput({
      currentPassword: "old-passphrase-1234",
      newPassword: "new-passphrase-5678",
    });
    assert.equal(validPass.newPassword, "new-passphrase-5678");

    assert.throws(() =>
      parseChangePasswordInput({
        currentPassword: "",
        newPassword: "new-passphrase-5678",
      }),
    );
    assert.throws(() =>
      parseChangePasswordInput({
        currentPassword: "old-passphrase-1234",
        newPassword: "short",
      }),
    );
    assert.throws(() =>
      parseChangePasswordInput({
        currentPassword: "old-passphrase-1234",
        newPassword: "new-passphrase-5678",
        passwordHash: "forged",
      }),
    );
  });

  test("sanitizeActiveSession projects strictly safe fields and flags current session", () => {
    const row = {
      id: "sess-1",
      createdAt: new Date("2026-12-01T10:00:00.000Z"),
      expiresAt: new Date("2026-12-08T10:00:00.000Z"),
      tokenHash: "never-expose-hash",
      userId: "user-1",
    } as any;
    const projectedCurrent = sanitizeActiveSession(row, "sess-1");
    const projectedOther = sanitizeActiveSession(row, "sess-2");
    assert.equal(projectedCurrent.current, true);
    assert.equal(projectedOther.current, false);
    assert.equal("tokenHash" in projectedCurrent, false);
    assert.deepEqual(findForbiddenAuthFields(projectedCurrent), []);
    assert.deepEqual(findForbiddenAuthFields({ tokenHash: "abc" }), [
      "$.tokenHash",
    ]);
  });

  describe("PostgreSQL AuthController Session & Password Rotation (PGlite)", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let authController: AuthController;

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
      prisma = new PrismaClient({
        datasources: { db: { url: connUrl } },
      });
      await prisma.$connect();
      authController = new AuthController(prisma as any, new Mailer());
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pg?.close();
    });

    test("lists active sessions safely, prevents cross-user revocation, revokes others, and atomically rotates current session on password change", async () => {
      const oldPass = "First-Strong-Password-123";
      const newPass = "Rotated-Strong-Password-456";
      const userA = await prisma.user.create({
        data: {
          name: "Security User A",
          email: "sec-a@example.test",
          passwordHash: await hashPassword(oldPass),
          verifiedAt: new Date(),
        },
      });
      const userB = await prisma.user.create({
        data: {
          name: "Security User B",
          email: "sec-b@example.test",
          passwordHash: await hashPassword(oldPass),
          verifiedAt: new Date(),
        },
      });

      const sessA1 = await prisma.session.create({
        data: {
          userId: userA.id,
          tokenHash: digest(token()),
          createdAt: new Date("2026-12-01T10:00:00.000Z"),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      const sessA2 = await prisma.session.create({
        data: {
          userId: userA.id,
          tokenHash: digest(token()),
          createdAt: new Date("2026-12-02T10:00:00.000Z"),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      const sessA3 = await prisma.session.create({
        data: {
          userId: userA.id,
          tokenHash: digest(token()),
          createdAt: new Date("2026-12-03T10:00:00.000Z"),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      await prisma.session.create({
        data: {
          userId: userA.id,
          tokenHash: digest(token()),
          expiresAt: new Date(Date.now() - 60000),
        },
      });
      const sessB = await prisma.session.create({
        data: {
          userId: userB.id,
          tokenHash: digest(token()),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      await prisma.authToken.create({
        data: {
          userId: userA.id,
          purpose: "reset",
          tokenHash: digest(token()),
          expiresAt: new Date(Date.now() + 1800000),
        },
      });

      const reqA1 = { userId: userA.id, sessionId: sessA1.id } as any;
      const p1 = await authController.sessions(reqA1, { take: "2" });
      assert.equal(p1.totalCount, 3);
      assert.equal(p1.items.length, 2);
      assert.equal(p1.items[0].id, sessA3.id);
      assert.equal(p1.items[0].current, false);
      assert.ok(p1.nextCursor);

      const p2 = await authController.sessions(reqA1, {
        take: "2",
        cursor: p1.nextCursor,
      });
      assert.equal(p2.items.length, 1);
      assert.equal(p2.items[0].id, sessA1.id);
      assert.equal(p2.items[0].current, true);
      assert.equal(p2.nextCursor, null);
      assert.deepEqual(findForbiddenAuthFields([p1, p2]), []);

      await assert.rejects(
        () => authController.revokeSession(reqA1, sessA1.id),
        /Use POST \/api\/auth\/logout/,
      );
      await assert.rejects(
        () => authController.revokeSession(reqA1, sessB.id),
        /Active session not found/,
      );
      assert.ok(
        await prisma.session.findUnique({ where: { id: sessB.id } }),
        "User B session must remain intact",
      );

      const revokedOne = await authController.revokeSession(reqA1, sessA2.id);
      assert.deepEqual(revokedOne, { ok: true, revokedSessionId: sessA2.id });
      assert.equal(
        await prisma.session.findUnique({ where: { id: sessA2.id } }),
        null,
      );

      const mockResponse = () => {
        const cookies: Array<{ name: string; value: string; options: any }> =
          [];
        return {
          cookies,
          cookie(name: string, value: string, options: any) {
            cookies.push({ name, value, options });
          },
        };
      };

      const resBad = mockResponse();
      await assert.rejects(
        () =>
          authController.changePassword(
            reqA1,
            { currentPassword: "wrong-password", newPassword: newPass },
            resBad as any,
          ),
        /Current password is incorrect/,
      );
      assert.equal(resBad.cookies.length, 0);

      await assert.rejects(
        () =>
          authController.changePassword(
            reqA1,
            { currentPassword: oldPass, newPassword: oldPass },
            resBad as any,
          ),
        /differs from your current password/,
      );

      const resGood = mockResponse();
      const changed = await authController.changePassword(
        reqA1,
        { currentPassword: oldPass, newPassword: newPass },
        resGood as any,
      );
      assert.deepEqual(changed, {
        ok: true,
        rotatedCurrentSession: true,
        revokedOtherSessions: 1,
      });
      assert.equal(resGood.cookies.length, 1);
      assert.equal(resGood.cookies[0].name, "mos_session");
      assert.equal(resGood.cookies[0].options.httpOnly, true);

      const remainingA = await prisma.session.findMany({
        where: { userId: userA.id },
      });
      assert.equal(remainingA.length, 1);
      assert.notEqual(remainingA[0].id, sessA1.id);
      assert.equal(remainingA[0].tokenHash, digest(resGood.cookies[0].value));
      assert.equal(
        await prisma.authToken.count({
          where: { userId: userA.id, purpose: "reset" },
        }),
        0,
      );
      const updatedUserA = await prisma.user.findUniqueOrThrow({
        where: { id: userA.id },
      });
      assert.equal(
        await verifyPassword(newPass, updatedUserA.passwordHash),
        true,
      );
      assert.equal(
        await verifyPassword(oldPass, updatedUserA.passwordHash),
        false,
      );
      assert.ok(
        await prisma.session.findUnique({ where: { id: sessB.id } }),
        "User B session must stay active",
      );

      await prisma.session.create({
        data: {
          userId: userA.id,
          tokenHash: digest(token()),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      const revokedRest = await authController.revokeOtherSessions({
        userId: userA.id,
        sessionId: remainingA[0].id,
      } as any);
      assert.deepEqual(revokedRest, { ok: true, revokedCount: 1 });
      assert.equal(
        await prisma.session.count({ where: { userId: userA.id } }),
        1,
      );
    });
  });
});
