import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { digest, token } from "../../packages/core/security";

async function call(
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: await res.json() };
}

test("TEAM-SCALE HTTP: bounded member and invitation pagination, independent sections, server search/role filtering, deterministic tied cursors, tenant isolation, roles, and redaction", async () => {
  const orgA = await db.organization.create({
    data: { name: "Team Scale Org A", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Team Scale Org B", timezone: "UTC" },
  });
  const ownerA = await actor(orgA.id, "OWNER");
  const adminA = await actor(orgA.id, "ADMIN");
  const editorA = await actor(orgA.id, "EDITOR");
  const creatorA = await actor(orgA.id, "CREATOR");
  const analystA = await actor(orgA.id, "ANALYST");
  const clientA = await actor(orgA.id, "CLIENT");
  const ownerB = await actor(orgB.id, "OWNER");

  const userIds: string[] = [
    ownerA.id,
    adminA.id,
    editorA.id,
    creatorA.id,
    analystA.id,
    clientA.id,
    ownerB.id,
  ];

  try {
    // Seed 60 additional members in orgA (total 66) with tied createdAt across page boundaries
    const memberTieAt = new Date("2026-12-01T12:00:00.000Z");
    const extraRoles = ["EDITOR", "CREATOR", "ANALYST", "CLIENT"] as const;
    const extraUsers = Array.from({ length: 60 }, (_, idx) => {
      const id = randomUUID();
      return {
        id,
        name:
          idx === 58
            ? "NeedleMember Zo\u00e9"
            : `Scale Member ${String(idx).padStart(2, "0")}`,
        email:
          idx === 58
            ? `needle-zoe-${id.slice(0, 6)}@scale-a.example.test`
            : `scale-m-${String(idx).padStart(2, "0")}-${id.slice(0, 6)}@scale-a.example.test`,
        passwordHash: "scrypt-placeholder-never-returned",
      };
    });
    userIds.push(...extraUsers.map((u) => u.id));
    await db.user.createMany({ data: extraUsers });
    await db.membership.createMany({
      data: extraUsers.map((u, idx) => ({
        organizationId: orgA.id,
        userId: u.id,
        role: extraRoles[idx % extraRoles.length]!,
        createdAt:
          idx >= 18 && idx <= 32
            ? memberTieAt
            : new Date(memberTieAt.getTime() + (idx + 1) * 1000),
      })),
    });

    // Seed 57 invitations in orgA with tied createdAt across page boundaries
    const inviteTieAt = new Date("2026-12-02T12:00:00.000Z");
    const expiresAt = new Date(Date.now() + 7 * 86400000);
    const inviteRows = Array.from({ length: 57 }, (_, idx) => {
      const id = randomUUID();
      return {
        id,
        organizationId: orgA.id,
        email:
          idx === 55
            ? `needle-invite-${id.slice(0, 6)}@scale-a.example.test`
            : `invite-${String(idx).padStart(2, "0")}-${id.slice(0, 6)}@scale-a.example.test`,
        role: extraRoles[idx % extraRoles.length]!,
        tokenHash: digest(token()),
        expiresAt,
        createdAt:
          idx >= 20 && idx <= 30
            ? inviteTieAt
            : new Date(inviteTieAt.getTime() - idx * 1000),
      };
    });
    await db.invitation.createMany({ data: inviteRows });

    // Seed one foreign member & invitation with identical search marker in orgB
    const foreignUserId = randomUUID();
    userIds.push(foreignUserId);
    await db.user.create({
      data: {
        id: foreignUserId,
        name: "NeedleMember Foreign",
        email: `needle-foreign-${foreignUserId.slice(0, 6)}@scale-b.example.test`,
        passwordHash: "foreign-hash-must-not-leak",
      },
    });
    await db.membership.create({
      data: {
        organizationId: orgB.id,
        userId: foreignUserId,
        role: "EDITOR",
      },
    });
    const foreignInvite = await db.invitation.create({
      data: {
        organizationId: orgB.id,
        email: `needle-foreign-inv-${randomUUID().slice(0, 6)}@scale-b.example.test`,
        role: "EDITOR",
        tokenHash: digest(token()),
        expiresAt,
      },
    });

    // 1. Backward-compatible bare GET /team defaults to 50/page with accurate totals and redaction
    const initialRes = await call(
      `/workspaces/${orgA.id}/team`,
      "GET",
      undefined,
      ownerA.headers,
    );
    assert.equal(initialRes.status, 200);
    const rawJson = JSON.stringify(initialRes.data);
    assert.equal(rawJson.includes("passwordHash"), false);
    assert.equal(rawJson.includes("tokenHash"), false);
    assert.equal(rawJson.includes("foreign-hash-must-not-leak"), false);
    assert.equal(rawJson.includes("NeedleMember Foreign"), false);
    assert.equal(initialRes.data.members.length, 50);
    assert.equal(initialRes.data.memberPage.totalCount, 66);
    assert.equal(initialRes.data.memberPage.hasMore, true);
    assert.equal(initialRes.data.invitations.length, 50);
    assert.equal(initialRes.data.invitationPage.totalCount, 57);
    assert.equal(initialRes.data.invitationPage.hasMore, true);

    // 2. Full member pagination with memberTake=25 is disjoint, deterministic, and matches totalCount
    const allMemberIds: string[] = [];
    let mCursor: string | null = null;
    do {
      const qs = new URLSearchParams({
        section: "members",
        memberTake: "25",
        ...(mCursor ? { memberCursor: mCursor } : {}),
      });
      const res = await call(
        `/workspaces/${orgA.id}/team?${qs.toString()}`,
        "GET",
        undefined,
        adminA.headers,
      );
      assert.equal(res.status, 200);
      assert.equal(res.data.invitations.length, 0);
      assert.equal(res.data.invitationPage, null);
      assert.equal(res.data.memberPage.totalCount, 66);
      allMemberIds.push(
        ...res.data.members.map((m: { userId: string }) => m.userId),
      );
      mCursor = res.data.memberPage.nextCursor;
    } while (mCursor);
    assert.equal(allMemberIds.length, 66);
    assert.equal(new Set(allMemberIds).size, 66);
    assert.equal(allMemberIds.includes(foreignUserId), false);

    // 3. Independent invitation pagination with invitationTake=20 is disjoint & does not load members
    const allInviteIds: string[] = [];
    let iCursor: string | null = null;
    do {
      const qs = new URLSearchParams({
        section: "invitations",
        invitationTake: "20",
        ...(iCursor ? { invitationCursor: iCursor } : {}),
      });
      const res = await call(
        `/workspaces/${orgA.id}/team?${qs.toString()}`,
        "GET",
        undefined,
        ownerA.headers,
      );
      assert.equal(res.status, 200);
      assert.equal(res.data.members.length, 0);
      assert.equal(res.data.memberPage, null);
      assert.equal(res.data.invitationPage.totalCount, 57);
      allInviteIds.push(
        ...res.data.invitations.map((i: { id: string }) => i.id),
      );
      iCursor = res.data.invitationPage.nextCursor;
    } while (iCursor);
    assert.equal(allInviteIds.length, 57);
    assert.equal(new Set(allInviteIds).size, 57);
    assert.equal(allInviteIds.includes(foreignInvite.id), false);

    // 4. Server-side search finds member and invitation beyond page 1 without leaking orgB
    const searchRes = await call(
      `/workspaces/${orgA.id}/team?q=${encodeURIComponent("  needle")}`,
      "GET",
      undefined,
      ownerA.headers,
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.data.memberPage.totalCount, 1);
    assert.equal(searchRes.data.members[0].organizationId, orgA.id);
    assert.equal(searchRes.data.members[0].user.name, "NeedleMember Zo\u00e9");
    assert.equal(searchRes.data.invitationPage.totalCount, 1);
    assert.match(searchRes.data.invitations[0].email, /^needle-invite-/);

    // 5. Role filtering counts across ALL authorized records in orgA
    const editorRes = await call(
      `/workspaces/${orgA.id}/team?role=EDITOR&memberTake=10`,
      "GET",
      undefined,
      ownerA.headers,
    );
    assert.equal(editorRes.status, 200);
    // 1 seeded editorA + 15 of 60 extraUsers = 16
    assert.equal(editorRes.data.memberPage.totalCount, 16);
    assert.equal(editorRes.data.members.length, 10);
    assert.ok(
      editorRes.data.members.every(
        (m: { role: string }) => m.role === "EDITOR",
      ),
    );

    // 6. Bounds & validation reject memberTake=101, unknown role, malformed UUID cursor
    assert.equal(
      (
        await call(
          `/workspaces/${orgA.id}/team?memberTake=101`,
          "GET",
          undefined,
          ownerA.headers,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await call(
          `/workspaces/${orgA.id}/team?role=SUPERADMIN`,
          "GET",
          undefined,
          ownerA.headers,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await call(
          `/workspaces/${orgA.id}/team?memberCursor=not-a-uuid`,
          "GET",
          undefined,
          ownerA.headers,
        )
      ).status,
      400,
    );

    // 7. Tenant-safe cursor validation: foreign, missing, and filter-mismatched cursors return identical 404
    const foreignMemberCursorRes = await call(
      `/workspaces/${orgA.id}/team?section=members&memberCursor=${foreignUserId}`,
      "GET",
      undefined,
      ownerA.headers,
    );
    const missingMemberCursorRes = await call(
      `/workspaces/${orgA.id}/team?section=members&memberCursor=${randomUUID()}`,
      "GET",
      undefined,
      ownerA.headers,
    );
    const mismatchMemberCursorRes = await call(
      `/workspaces/${orgA.id}/team?section=members&role=OWNER&memberCursor=${editorA.id}`,
      "GET",
      undefined,
      ownerA.headers,
    );
    assert.equal(foreignMemberCursorRes.status, 404);
    assert.equal(missingMemberCursorRes.status, 404);
    assert.equal(mismatchMemberCursorRes.status, 404);
    assert.equal(
      foreignMemberCursorRes.data.error.message,
      missingMemberCursorRes.data.error.message,
    );

    const foreignInviteCursorRes = await call(
      `/workspaces/${orgA.id}/team?section=invitations&invitationCursor=${foreignInvite.id}`,
      "GET",
      undefined,
      ownerA.headers,
    );
    assert.equal(foreignInviteCursorRes.status, 404);
    assert.equal(
      foreignInviteCursorRes.data.error.message,
      "Team cursor not found.",
    );
    assert.equal(
      missingMemberCursorRes.data.error.message,
      "Team cursor not found.",
    );

    // Literal search must match the local preview even for SQL pattern characters.
    await db.user.update({
      where: { id: extraUsers[0].id },
      data: { name: "Progress 90%_done\\today" },
    });
    await db.invitation.update({
      where: { id: inviteRows[0].id },
      data: { email: "progress%_done@example.test" },
    });
    for (const term of ["%", "_", "\\"]) {
      const result = await call(
        `/workspaces/${orgA.id}/team?q=${encodeURIComponent(term)}`,
        "GET",
        undefined,
        ownerA.headers,
      );
      assert.equal(result.status, 200);
      assert.equal(result.data.memberPage.totalCount, 1);
      assert.equal(result.data.members[0].userId, extraUsers[0].id);
      assert.equal(
        result.data.invitationPage.totalCount,
        term === "\\" ? 0 : 1,
      );
    }

    // 8. Authorization: non-admin workspace roles 403, foreign owner 404, unauthenticated 401
    for (const denied of [editorA, creatorA, analystA, clientA]) {
      const r = await call(
        `/workspaces/${orgA.id}/team`,
        "GET",
        undefined,
        denied.headers,
      );
      assert.equal(r.status, 403);
    }
    assert.equal(
      (
        await call(
          `/workspaces/${orgA.id}/team`,
          "GET",
          undefined,
          ownerB.headers,
        )
      ).status,
      404,
    );
    assert.equal(
      (await call(`/workspaces/${orgA.id}/team`, "GET")).status,
      401,
    );
  } finally {
    await db.invitation.deleteMany({
      where: { organizationId: { in: [orgA.id, orgB.id] } },
    });
    await db.auditLog.deleteMany({
      where: { organizationId: { in: [orgA.id, orgB.id] } },
    });
    await db.organization.deleteMany({
      where: { id: { in: [orgA.id, orgB.id] } },
    });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
