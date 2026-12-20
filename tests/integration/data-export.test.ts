import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { db, actor, base } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { randomUUID, createHash } from "node:crypto";

const orgs: string[] = [];
const users: string[] = [];

after(async () => {
  if (orgs.length) {
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.invitation.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.membership.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.creditReservation.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.publicationAttempt.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.publicationSchedule.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.publicationPolicyReview.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.publicationIntent.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.socialConnection.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.renderJob.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.contentItem.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.creditAccount.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length) {
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

/** Fetch the NDJSON export as raw text (can't use actor.call which parses JSON). */
async function fetchExport(
  orgId: string,
  headers: Record<string, string>,
): Promise<{ status: number; rawBody: string }> {
  const res = await fetch(`${base}/workspaces/${orgId}/operations/export`, {
    headers,
  });
  const rawBody = await res.text();
  return { status: res.status, rawBody };
}

/** Fetch the audit NDJSON export as raw text. */
async function fetchAuditExport(
  orgId: string,
  headers: Record<string, string>,
  query = "",
): Promise<{ status: number; rawBody: string }> {
  const res = await fetch(
    `${base}/workspaces/${orgId}/operations/audit-export${query}`,
    { headers },
  );
  const rawBody = await res.text();
  return { status: res.status, rawBody };
}

test("media reads and workspace exports keep provider identifiers private", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Media privacy" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);
  const markers = {
    providerJobId: randomUUID(),
    providerRequestId: randomUUID(),
  };
  const row = await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      request: {
        kind: "image",
        model: "fixture-image",
        prompt: "Synthetic product",
        rightsConfirmed: true,
        rightsNote: "Synthetic fixture",
        maxCostUsd: 1,
      },
      configuration: {},
      state: "SUCCEEDED",
      quotedCostUsd: 0.1,
      quotedCredits: 1,
      ...markers,
    },
  });
  const path = `/workspaces/${org.id}/media-generations`;
  const detail = await owner.call(path + "/" + row.id);
  const list = await owner.call(path);
  const snapshot = await fetchExport(org.id, owner.headers);
  assert.equal(detail.status, 200);
  assert.equal(list.status, 200);
  assert.equal(snapshot.status, 200);
  const exported = snapshot.rawBody
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find((item) => item.type === "mediaGeneration");
  for (const item of [detail.body, list.body.items[0], exported.data]) {
    assert.equal(item.id, row.id);
    assert.equal(item.state, "SUCCEEDED");
    for (const [key, marker] of Object.entries(markers)) {
      assert.equal(Object.hasOwn(item, key), false);
      assert.ok(!JSON.stringify(item).includes(marker));
    }
  }
  assert.deepEqual(
    await db.mediaGeneration.findUniqueOrThrow({
      where: { id: row.id },
      select: { providerJobId: true, providerRequestId: true },
    }),
    markers,
  );
});

test("export: OWNER can download NDJSON with manifest and complete record", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Export Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const { status, rawBody } = await fetchExport(org.id, owner.headers);
  assert.equal(status, 200);

  const lines = rawBody.trim().split("\n");
  const parsed = lines.map((l) => JSON.parse(l));

  // First line is manifest
  assert.equal(parsed[0].type, "manifest");
  assert.equal(parsed[0].data.organizationId, org.id);

  // Last line is complete with sha256
  const last = parsed[parsed.length - 1];
  assert.equal(last.type, "complete");
  assert.ok(
    typeof last.data.sha256 === "string" && last.data.sha256.length === 64,
    "sha256 should be 64 hex chars",
  );
  assert.ok(typeof last.data.counts === "object");

  // workspace record present
  const workspace = parsed.find((r: { type: string }) => r.type === "workspace");
  assert.ok(workspace);
  assert.equal(workspace.data.id, org.id);
});

test("export: EDITOR role is forbidden; ADMIN is allowed", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Roles Export Org" } });
  orgs.push(org.id);
  const editor = await actor(org.id, "EDITOR");
  const admin = await actor(org.id, "ADMIN");
  users.push(editor.id, admin.id);

  // EDITOR is blocked (TenantGuard @Roles returns 403)
  const editorRes = await fetchExport(org.id, editor.headers);
  assert.ok(
    [403, 404].includes(editorRes.status),
    `Expected 403/404, got ${editorRes.status}`,
  );

  // ADMIN is allowed
  const adminRes = await fetchExport(org.id, admin.headers);
  assert.equal(adminRes.status, 200);
});

test("export: tenant isolation — cannot export another workspace", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({ data: { name: "Tenant A Export" } });
  const orgB = await db.organization.create({ data: { name: "Tenant B Export" } });
  orgs.push(orgA.id, orgB.id);
  const ownerA = await actor(orgA.id, "OWNER");
  users.push(ownerA.id);

  // ownerA cannot access orgB's export
  const res = await fetchExport(orgB.id, ownerA.headers);
  assert.ok([403, 404].includes(res.status), `Expected 403/404, got ${res.status}`);
});

test("export: rate-limited to one request per minute per user/workspace", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "RateLimit Export Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  // First request succeeds
  const first = await fetchExport(org.id, owner.headers);
  assert.equal(first.status, 200);

  // Second request immediately after is rate-limited (same user/org key)
  const second = await fetchExport(org.id, owner.headers);
  assert.equal(second.status, 429);
});

test("export: no credential ciphertexts appear in NDJSON output", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Secrets Export Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  // Populate records containing sensitive credentials, hashes, and idempotency keys
  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Export Test Content",
      platform: "YOUTUBE",
      format: "VIDEO",
      createdBy: owner.id,
    },
  });

  const connection = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "channel-export-123",
      accountLabel: "Export Test Channel",
      scopes: ["upload"],
      accessTokenCiphertext: "secret-access-token-ciphertext-raw-value",
      refreshTokenCiphertext: "secret-refresh-token-ciphertext-raw-value",
    },
  });

  const intent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { title: "Export Test Content" },
      requestKey: "secret-intent-request-key-xyz-789",
      requestHash: "secret-intent-request-hash-sha256-456",
      createdBy: owner.id,
    },
  });

  await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: intent.id,
      connectionId: connection.id,
      contentId: content.id,
      contentRevision: 1,
      requestKey: "secret-attempt-request-key-abc-123",
      requestHash: "secret-attempt-request-hash-sha256-999",
      uploadSessionCiphertext: "secret-upload-session-ciphertext-val-000",
    },
  });

  await db.publicationSchedule.create({
    data: {
      organizationId: org.id,
      intentId: intent.id,
      connectionId: connection.id,
      actorId: owner.id,
      requestKey: "secret-sched-request-key-def-555",
      dueAt: new Date(Date.now() + 3600000),
    },
  });

  const { status, rawBody } = await fetchExport(org.id, owner.headers);
  assert.equal(status, 200);

  const lines = rawBody.trim().split("\n");
  const parsed = lines.map((l) => JSON.parse(l));

  // Verify the records were actually exported
  assert.ok(parsed.some((r) => r.type === "socialConnection"), "socialConnection must be in export");
  assert.ok(parsed.some((r) => r.type === "publicationIntent"), "publicationIntent must be in export");
  assert.ok(parsed.some((r) => r.type === "publicationAttempt"), "publicationAttempt must be in export");
  assert.ok(parsed.some((r) => r.type === "publicationSchedule"), "publicationSchedule must be in export");

  // Credential and secret key fields must never appear in the export body
  assert.ok(!rawBody.includes("secret-access-token-ciphertext-raw-value"), "accessTokenCiphertext raw value must be redacted");
  assert.ok(!rawBody.includes("secret-refresh-token-ciphertext-raw-value"), "refreshTokenCiphertext raw value must be redacted");
  assert.ok(!rawBody.includes("secret-intent-request-key-xyz-789"), "publicationIntent requestKey must be redacted");
  assert.ok(!rawBody.includes("secret-intent-request-hash-sha256-456"), "publicationIntent requestHash must be redacted");
  assert.ok(!rawBody.includes("secret-attempt-request-key-abc-123"), "publicationAttempt requestKey must be redacted");
  assert.ok(!rawBody.includes("secret-attempt-request-hash-sha256-999"), "publicationAttempt requestHash must be redacted");
  assert.ok(!rawBody.includes("secret-upload-session-ciphertext-val-000"), "uploadSessionCiphertext raw value must be redacted");
  assert.ok(!rawBody.includes("secret-sched-request-key-def-555"), "publicationSchedule requestKey must be redacted");

  assert.ok(!rawBody.includes('"accessTokenCiphertext"'), "accessTokenCiphertext property must be stripped");
  assert.ok(!rawBody.includes('"refreshTokenCiphertext"'), "refreshTokenCiphertext property must be stripped");
  assert.ok(!rawBody.includes('"uploadSessionCiphertext"'), "uploadSessionCiphertext property must be stripped");
  assert.ok(!rawBody.includes('"tokenHash"'), "tokenHash must be stripped");
  assert.ok(!rawBody.includes('"runToken"'), "runToken must be stripped");
  assert.ok(!rawBody.includes('"requestHash"'), "requestHash must be stripped");
  assert.ok(!rawBody.includes('"requestKey"'), "requestKey must be stripped");
});

test("member revocation: removes membership and sessions, preserves audit log", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Revoke Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  const member = await actor(org.id, "EDITOR");
  users.push(owner.id, member.id);

  // Verify member exists before revocation
  const before = await db.membership.findUnique({
    where: { userId_organizationId: { userId: member.id, organizationId: org.id } },
  });
  assert.ok(before, "membership should exist before revocation");

  const res = await owner.call(
    `/workspaces/${org.id}/operations/members/${member.id}`,
    "DELETE",
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.revokedUserId, member.id);

  // Membership removed
  const after = await db.membership.findUnique({
    where: { userId_organizationId: { userId: member.id, organizationId: org.id } },
  });
  assert.equal(after, null, "membership should be removed");

  // Sessions deleted
  const sessions = await db.session.count({ where: { userId: member.id } });
  assert.equal(sessions, 0, "sessions should be deleted");

  // Audit log written
  const audit = await db.auditLog.findFirst({
    where: { organizationId: org.id, action: "member.revoked", entityId: member.id },
  });
  assert.ok(audit, "revocation audit log must be written");
});

test("member revocation: EDITOR cannot revoke; OWNER/ADMIN can", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Revoke Role Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  const editor = await actor(org.id, "EDITOR");
  const target = await actor(org.id, "CREATOR");
  users.push(owner.id, editor.id, target.id);

  // EDITOR cannot revoke
  const editorRes = await editor.call(
    `/workspaces/${org.id}/operations/members/${target.id}`,
    "DELETE",
  );
  assert.ok([403, 404].includes(editorRes.status), `Expected 403/404, got ${editorRes.status}`);

  // OWNER can revoke
  const ownerRes = await owner.call(
    `/workspaces/${org.id}/operations/members/${target.id}`,
    "DELETE",
  );
  assert.equal(ownerRes.status, 200);
});

test("member revocation: self-revoke is forbidden", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Self Revoke Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const res = await owner.call(
    `/workspaces/${org.id}/operations/members/${owner.id}`,
    "DELETE",
  );
  assert.equal(res.status, 403);
});

test("member revocation: non-existent member returns 404", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "NotFound Revoke Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const res = await owner.call(
    `/workspaces/${org.id}/operations/members/${randomUUID()}`,
    "DELETE",
  );
  assert.equal(res.status, 404);
});

test("member revocation: cross-tenant call returns 403/404", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({ data: { name: "Tenant A Revoke" } });
  const orgB = await db.organization.create({ data: { name: "Tenant B Revoke" } });
  orgs.push(orgA.id, orgB.id);
  const ownerA = await actor(orgA.id, "OWNER");
  const memberB = await actor(orgB.id, "EDITOR");
  users.push(ownerA.id, memberB.id);

  // ownerA cannot revoke from orgB (not their workspace)
  const res = await ownerA.call(
    `/workspaces/${orgB.id}/operations/members/${memberB.id}`,
    "DELETE",
  );
  assert.ok([403, 404].includes(res.status), `Expected 403/404, got ${res.status}`);
});

test("retention pruning: OWNER can preview candidates in dry-run mode and prune while preserving financial records", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Prune Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  const editor = await actor(org.id, "EDITOR");
  users.push(owner.id, editor.id);

  // 1. Create an expired invitation (1 hour in the past)
  const expiredInv = await db.invitation.create({
    data: {
      organizationId: org.id,
      email: "expired-candidate@example.com",
      role: "CREATOR",
      tokenHash: "expired-candidate-token-hash-123",
      expiresAt: new Date(Date.now() - 3600000),
    },
  });

  // 2. Create an unexpired invitation (1 hour in the future)
  const activeInv = await db.invitation.create({
    data: {
      organizationId: org.id,
      email: "active-candidate@example.com",
      role: "CREATOR",
      tokenHash: "active-candidate-token-hash-456",
      expiresAt: new Date(Date.now() + 3600000),
    },
  });

  // 3. Create a CreditAccount (financial record that must NEVER be pruned)
  const creditAcct = await db.creditAccount.create({
    data: {
      organizationId: org.id,
      available: 500,
      reserved: 0,
    },
  });

  // Render rows with private outputs are retained so pruning cannot orphan
  // objects in the private media store. A scratch failure with no output is
  // eligible after the 24-hour retention window.
  const renderContent = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Retention render content",
      platform: "YOUTUBE",
      format: "VIDEO",
      createdBy: owner.id,
      revision: 1,
      scenes: [],
    },
  });
  const staleRenderAt = new Date(Date.now() - 48 * 60 * 60 * 1000);
  const scratchRender = await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: renderContent.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: `retention-scratch-${randomUUID()}`,
      requestHash: randomUUID(),
      snapshot: { scenes: [] },
      options: {},
      totalScenes: 0,
      status: "FAILED",
      createdAt: staleRenderAt,
    },
  });
  const retainedRender = await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: renderContent.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: `retention-retained-${randomUUID()}`,
      requestHash: randomUUID(),
      snapshot: { scenes: [] },
      options: {},
      totalScenes: 0,
      status: "FAILED",
      createdAt: staleRenderAt,
      outputKey: `${org.id}/renders/retained.mp4`,
    },
  });

  // 4. Test non-privileged role (EDITOR) receives 403 Forbidden
  const editorRes = await editor.call(
    `/workspaces/${org.id}/operations/retention-prune`,
    "POST",
  );
  assert.equal(editorRes.status, 403);

  // 5. Test dry-run: preview candidates without deleting
  const dryRes = await owner.call(
    `/workspaces/${org.id}/operations/retention-prune?dryRun=true`,
    "POST",
  );
  assert.equal(dryRes.status, 201);
  const dryBody = dryRes.body as any;
  assert.equal(dryBody.dryRun, true);
  assert.equal(dryBody.pruned, false);
  assert.equal(dryBody.candidates.expiredInvitations, 1);
  assert.equal(dryBody.candidates.staleRenders, 1);

  // Assert expired invitation still exists in DB after dry-run
  const invStillExists = await db.invitation.findUnique({ where: { id: expiredInv.id } });
  assert.ok(invStillExists);

  // 6. Test real prune execution
  const pruneRes = await owner.call(
    `/workspaces/${org.id}/operations/retention-prune`,
    "POST",
  );
  assert.equal(pruneRes.status, 201);
  const pruneBody = pruneRes.body as any;
  assert.equal(pruneBody.dryRun, false);
  assert.equal(pruneBody.pruned, true);
  assert.equal(pruneBody.summary.expiredInvitations, 1);
  assert.equal(pruneBody.summary.staleRenders, 1);

  // Assert expired invitation is deleted
  const invDeleted = await db.invitation.findUnique({ where: { id: expiredInv.id } });
  assert.equal(invDeleted, null);

  // Assert active invitation is PRESERVED
  const invActiveKept = await db.invitation.findUnique({ where: { id: activeInv.id } });
  assert.ok(invActiveKept);

  // Scratch failure is removed, but the row binding retained private bytes is
  // preserved for a separate object-store reconciliation process.
  const scratchAfterPrune = await db.renderJob.findUnique({ where: { id: scratchRender.id } });
  const retainedAfterPrune = await db.renderJob.findUnique({ where: { id: retainedRender.id } });
  assert.equal(scratchAfterPrune, null);
  assert.equal(retainedAfterPrune?.outputKey, `${org.id}/renders/retained.mp4`);

  // Assert financial records are IMMUTABLE and PRESERVED
  const creditAcctKept = await db.creditAccount.findUnique({
    where: { organizationId: org.id },
  });
  assert.ok(creditAcctKept);
  assert.equal(creditAcctKept.available, 500);

  // Assert audit trail records retention.pruned event
  const pruneAudit = await db.auditLog.findFirst({
    where: { organizationId: org.id, action: "retention.pruned" },
  });
  assert.ok(pruneAudit);
  assert.equal((pruneAudit.detail as any).expiredInvitations, 1);
});

test("audit querying: OWNER can filter audit logs with pagination and role enforcement", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Audit Query Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  const editor = await actor(org.id, "EDITOR");
  users.push(owner.id, editor.id);

  // Seed multiple audit entries
  await db.auditLog.createMany({
    data: [
      { organizationId: org.id, actorId: owner.id, action: "team.invited", detail: { role: "ADMIN" } },
      { organizationId: org.id, actorId: owner.id, action: "team.removed", detail: { target: "user-x" } },
      { organizationId: org.id, actorId: owner.id, action: "workspace.updated", detail: { revision: 1 } },
      { organizationId: org.id, actorId: editor.id, action: "content.created", detail: { title: "Draft 1" } },
    ],
  });

  // 1. Non-privileged role (EDITOR) is rejected with 403 Forbidden
  const forbiddenRes = await editor.call(
    `/workspaces/${org.id}/operations/audit`,
    "GET",
  );
  assert.equal(forbiddenRes.status, 403);

  // 2. OWNER can query all audit logs
  const allRes = await owner.call(
    `/workspaces/${org.id}/operations/audit`,
    "GET",
  );
  assert.equal(allRes.status, 200);
  const allBody = allRes.body as any;
  assert.equal(allBody.organizationId, org.id);
  assert.ok(allBody.totalCount >= 4);

  // 3. OWNER can filter by action prefix
  const teamRes = await owner.call(
    `/workspaces/${org.id}/operations/audit?action=team.`,
    "GET",
  );
  assert.equal(teamRes.status, 200);
  const teamBody = teamRes.body as any;
  assert.equal(teamBody.items.length, 2);
  for (const item of teamBody.items) {
    assert.ok(item.action.startsWith("team."));
  }

  // SQL pattern characters in a filter are literal for both list and export.
  const auditRoot = "/workspaces/" + org.id + "/operations/audit";
  const escaped = await owner.call(auditRoot + "?action=team%25", "GET");
  assert.equal(escaped.status, 200);
  assert.equal((escaped.body as { totalCount: number }).totalCount, 0);
  const literalExport = await fetchAuditExport(org.id, owner.headers, "?action=team%25");
  assert.equal(literalExport.status, 200);
  assert.equal(JSON.parse(literalExport.rawBody.trim().split("\n").at(-1)!).data.count, 0);
  // A literal prefix must still return real matches, including in the export.
  for (const symbol of ["_", "%", "\\"]) {
    const prefix = "audit" + symbol;
    const action = prefix + "reviewed";
    await db.auditLog.create({
      data: { organizationId: org.id, actorId: owner.id, action },
    });
    const query = "?action=" + encodeURIComponent(prefix);
    const list = await owner.call(auditRoot + query, "GET");
    assert.equal(list.status, 200);
    const { items } = list.body as { items: { action: string }[] };
    assert.deepEqual(items.map((row) => row.action), [action]);
    const exported = await fetchAuditExport(org.id, owner.headers, query);
    assert.equal(exported.status, 200);
    const lines = exported.rawBody.trim().split("\n");
    assert.equal(JSON.parse(lines[0]).filters.action, prefix);
    assert.deepEqual(lines.slice(1, -1).map((line) => JSON.parse(line).data.action), [action]);
  }
  const repeated = "?action=team&action=workspace";
  assert.equal((await owner.call(auditRoot + repeated, "GET")).status, 400);
  assert.equal((await fetchAuditExport(org.id, owner.headers, repeated)).status, 400);
  const unrelated = await owner.call(
    auditRoot + "?action=workspace.&cursor=" + teamBody.items[0].id, "GET",
  );
  assert.equal(unrelated.status, 400);

  // 4. Bounded pagination with cursor
  const pageRes = await owner.call(
    `/workspaces/${org.id}/operations/audit?take=2`,
    "GET",
  );
  assert.equal(pageRes.status, 200);
  const pageBody = pageRes.body as any;
  assert.equal(pageBody.items.length, 2);
  assert.ok(pageBody.nextCursor !== null);

  // Invalid and reversed date ranges fail closed with a client error instead
  // of reaching Prisma with an Invalid Date value.
  const invalidStart = await owner.call(
    `/workspaces/${org.id}/operations/audit?startDate=not-a-date`,
    "GET",
  );
  assert.equal(invalidStart.status, 400);
  const invalidEnd = await owner.call(
    `/workspaces/${org.id}/operations/audit?endDate=not-a-date`,
    "GET",
  );
  assert.equal(invalidEnd.status, 400);
  const reversed = await owner.call(
    `/workspaces/${org.id}/operations/audit?startDate=2026-02-01T00:00:00.000Z&endDate=2026-01-01T00:00:00.000Z`,
    "GET",
  );
  assert.equal(reversed.status, 400);
});

test("audit export: OWNER can download compliance audit NDJSON with tamper-evident checksum", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Audit Export Org" } });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  const editor = await actor(org.id, "EDITOR");
  users.push(owner.id, editor.id);

  // Seed sample audit events
  await db.auditLog.createMany({
    data: [
      { organizationId: org.id, actorId: owner.id, action: "team.invited", detail: { target: "user-1" } },
      { organizationId: org.id, actorId: owner.id, action: "workspace.updated", detail: { settingsRevision: 2 } },
    ],
  });

  // 1. Non-privileged role is rejected with 403
  const forbiddenRes = await fetchAuditExport(org.id, editor.headers);
  assert.equal(forbiddenRes.status, 403);

  const invalidDateRes = await fetchAuditExport(
    org.id,
    owner.headers,
    "?startDate=not-a-date",
  );
  assert.equal(invalidDateRes.status, 400);

  // 2. OWNER downloads audit export
  const { status, rawBody } = await fetchAuditExport(org.id, owner.headers);
  assert.equal(status, 200);

  const lines = rawBody.trim().split("\n");
  assert.ok(lines.length >= 3, "Export should have manifest, audit records, and complete record");

  const manifest = JSON.parse(lines[0]);
  assert.equal(manifest.type, "manifest");
  assert.equal(manifest.format, "audit-ndjson");
  assert.equal(manifest.organizationId, org.id);

  // Verify SHA-256 integrity over all preceding lines
  const hash = createHash("sha256");
  for (let i = 0; i < lines.length - 1; i++) {
    hash.update(lines[i] + "\n");
  }
  const expectedSha256 = hash.digest("hex");

  const complete = JSON.parse(lines[lines.length - 1]);
  assert.equal(complete.type, "complete");
  assert.equal(complete.data.sha256, expectedSha256);
  assert.equal(complete.data.count, lines.length - 2);

  // 3. Verify audit.exported record is logged in database
  const exportAudit = await db.auditLog.findFirst({
    where: { organizationId: org.id, action: "audit.exported" },
  });
  assert.ok(exportAudit);
  assert.equal((exportAudit.detail as any).sha256, expectedSha256);
});

test("legal hold: OWNER can enable, inspect, and release legal hold with role authorization and audit logging", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({ data: { name: "Legal Hold Org A" } });
  const orgB = await db.organization.create({ data: { name: "Legal Hold Org B" } });
  orgs.push(orgA.id, orgB.id);

  const ownerA = await actor(orgA.id, "OWNER");
  const editorA = await actor(orgA.id, "EDITOR");
  const ownerB = await actor(orgB.id, "OWNER");
  users.push(ownerA.id, editorA.id, ownerB.id);

  // 1. Initial state is inactive
  const initialRes = await ownerA.call(`/workspaces/${orgA.id}/operations/legal-hold`, "GET");
  assert.equal(initialRes.status, 200);
  assert.equal((initialRes.body as any).active, false);
  assert.equal((initialRes.body as any).hold, null);

  // 2. Non-privileged role (EDITOR) receives 403 Forbidden
  const editorEnable = await editorA.call(
    `/workspaces/${orgA.id}/operations/legal-hold`,
    "POST",
    { reason: "Unauthorized attempt" },
  );
  assert.equal(editorEnable.status, 403);

  // 3. OWNER enables legal hold
  const enableRes = await ownerA.call(
    `/workspaces/${orgA.id}/operations/legal-hold`,
    "POST",
    { reason: "SEC compliance audit", caseReference: "SEC-2026-789" },
  );
  assert.equal(enableRes.status, 201);
  const enableBody = enableRes.body as any;
  assert.equal(enableBody.active, true);
  assert.equal(enableBody.hold.reason, "SEC compliance audit");
  assert.equal(enableBody.hold.caseReference, "SEC-2026-789");
  assert.equal(enableBody.hold.enabledBy, ownerA.id);

  // 4. Duplicate enable attempt returns 409 Conflict
  const dupEnable = await ownerA.call(
    `/workspaces/${orgA.id}/operations/legal-hold`,
    "POST",
    { reason: "Second duplicate attempt" },
  );
  assert.equal(dupEnable.status, 409);

  // 5. GET returns active hold details
  const getRes = await ownerA.call(`/workspaces/${orgA.id}/operations/legal-hold`, "GET");
  assert.equal(getRes.status, 200);
  const getBody = getRes.body as any;
  assert.equal(getBody.active, true);
  assert.equal(getBody.hold.caseReference, "SEC-2026-789");

  // 6. Tenant isolation: Owner B cannot access Org A's legal hold (404)
  const crossTenantGet = await ownerB.call(`/workspaces/${orgA.id}/operations/legal-hold`, "GET");
  assert.equal(crossTenantGet.status, 404);

  // 7. Non-privileged role cannot release legal hold (403)
  const editorRelease = await editorA.call(
    `/workspaces/${orgA.id}/operations/legal-hold`,
    "DELETE",
    { releaseReason: "Unauthorized release" },
  );
  assert.equal(editorRelease.status, 403);

  // 8. OWNER releases legal hold
  const releaseRes = await ownerA.call(
    `/workspaces/${orgA.id}/operations/legal-hold`,
    "DELETE",
    { releaseReason: "Audit completed with no findings" },
  );
  assert.equal(releaseRes.status, 200);
  assert.equal((releaseRes.body as any).active, false);

  // 9. Releasing when inactive returns 409 Conflict
  const dupRelease = await ownerA.call(
    `/workspaces/${orgA.id}/operations/legal-hold`,
    "DELETE",
    { releaseReason: "Redundant release" },
  );
  assert.equal(dupRelease.status, 409);

  // 10. Audit log entries are recorded for both enable and release
  const enableAudit = await db.auditLog.findFirst({
    where: { organizationId: orgA.id, action: "data.legal_hold.enabled" },
  });
  assert.ok(enableAudit);
  assert.equal((enableAudit.detail as any).reason, "SEC compliance audit");

  const releaseAudit = await db.auditLog.findFirst({
    where: { organizationId: orgA.id, action: "data.legal_hold.released" },
  });
  assert.ok(releaseAudit);
  assert.equal((releaseAudit.detail as any).releaseReason, "Audit completed with no findings");
});

test("legal hold: active legal hold locks retention pruning and member data revocation with HTTP 423 Locked", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Legal Hold Lock Org" } });
  orgs.push(org.id);

  const owner = await actor(org.id, "OWNER");
  const member = await actor(org.id, "EDITOR");
  users.push(owner.id, member.id);

  // Create an expired invitation candidate for pruning
  await db.invitation.create({
    data: {
      organizationId: org.id,
      email: "prune-target@example.com",
      role: "CREATOR",
      tokenHash: "prune-target-hash-123",
      expiresAt: new Date(Date.now() - 3600000),
    },
  });

  // Enable legal hold
  const holdRes = await owner.call(
    `/workspaces/${org.id}/operations/legal-hold`,
    "POST",
    { reason: "Pending court order discovery", caseReference: "DISCOVERY-001" },
  );
  assert.equal(holdRes.status, 201);

  // 1. Attempt retention pruning while legal hold is active -> HTTP 423 Locked
  const pruneAttempt = await owner.call(
    `/workspaces/${org.id}/operations/retention-prune`,
    "POST",
  );
  assert.equal(pruneAttempt.status, 423);
  assert.match(
    (pruneAttempt.body as any)?.error?.message || (pruneAttempt.body as any)?.message,
    /retention pruning is locked/i,
  );

  // 2. Attempt member data revocation while legal hold is active -> HTTP 423 Locked
  const revokeAttempt = await owner.call(
    `/workspaces/${org.id}/operations/members/${member.id}`,
    "DELETE",
  );
  assert.equal(revokeAttempt.status, 423);
  assert.match(
    (revokeAttempt.body as any)?.error?.message || (revokeAttempt.body as any)?.message,
    /member data deletion is locked/i,
  );

  // Verify membership was NOT deleted
  const membership = await db.membership.findUnique({
    where: { userId_organizationId: { userId: member.id, organizationId: org.id } },
  });
  assert.ok(membership);

  // 3. Release legal hold
  const releaseRes = await owner.call(
    `/workspaces/${org.id}/operations/legal-hold`,
    "DELETE",
    { releaseReason: "Court order discovery complete" },
  );
  assert.equal(releaseRes.status, 200);

  // 4. Now retention pruning succeeds
  const pruneAfterRelease = await owner.call(
    `/workspaces/${org.id}/operations/retention-prune`,
    "POST",
  );
  assert.equal(pruneAfterRelease.status, 201);
  assert.equal((pruneAfterRelease.body as any).pruned, true);
});

test("DATA-01F: asset reconciliation and workspace safe erasure contracts", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({ data: { name: "Asset Reconcile & Erasure Org" } });
  orgs.push(org.id);

  const owner = await actor(org.id, "OWNER");
  const member = await actor(org.id, "EDITOR");
  users.push(owner.id, member.id);

  // Seed an unattached asset
  const orphanAsset = await db.asset.create({
    data: {
      organizationId: org.id,
      name: "orphan-sample.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 12345,
      sha256: "sha256-sample-orphan-asset-12345",
      objectKey: `assets/${org.id}/orphan-sample.png`,
      createdBy: owner.id,
    },
  });
  const bulkAssetBytes = 101 * 100;
  await db.asset.createMany({
    data: Array.from({ length: 101 }, (_, index) => ({
      organizationId: org.id,
      name: `orphan-bulk-${index}.png`,
      kind: "IMAGE" as const,
      mimeType: "image/png",
      bytes: 100,
      sha256: `sha256-bulk-orphan-${index}-${randomUUID()}`,
      objectKey: `assets/${org.id}/orphan-bulk-${index}.png`,
      createdBy: owner.id,
    })),
  });

  // 1. Dry run asset reconciliation
  const dryRunRes = await owner.call(
    `/workspaces/${org.id}/operations/reconcile-assets?dryRun=true`,
    "POST",
  );
  assert.equal(dryRunRes.status, 201);
  assert.equal((dryRunRes.body as any).dryRun, true);
  assert.equal((dryRunRes.body as any).totalCandidates, 102);
  assert.equal((dryRunRes.body as any).estimatedBytes, 12345 + bulkAssetBytes);

  // Asset should still exist after dry-run
  const assetStillExists = await db.asset.findUnique({ where: { id: orphanAsset.id } });
  assert.ok(assetStillExists);

  // 2. Real asset reconciliation
  const realReconcileRes = await owner.call(
    `/workspaces/${org.id}/operations/reconcile-assets`,
    "POST",
  );
  assert.equal(realReconcileRes.status, 201);
  assert.equal((realReconcileRes.body as any).reconciled, true);
  assert.equal((realReconcileRes.body as any).prunedCount, 102);
  assert.equal((realReconcileRes.body as any).freedBytes, 12345 + bulkAssetBytes);

  // 3. Workspace erasure authorization: non-owner role rejected with HTTP 403
  const memberErasure = await member.call(
    `/workspaces/${org.id}/operations/erasure`,
    "POST",
    { confirmText: "ERASE_WORKSPACE_DATA", reason: "Attempted by member" },
  );
  assert.equal(memberErasure.status, 403);

  // 4. Invalid confirmText rejected with HTTP 400
  const invalidConfirm = await owner.call(
    `/workspaces/${org.id}/operations/erasure`,
    "POST",
    { confirmText: "INVALID_CONFIRMATION", reason: "Wrong confirm string" },
  );
  assert.equal(invalidConfirm.status, 400);

  // 5. Legal hold lock prevents erasure
  await owner.call(
    `/workspaces/${org.id}/operations/legal-hold`,
    "POST",
    { reason: "Audit in progress", caseReference: "LEGAL-001" },
  );

  const lockedErasure = await owner.call(
    `/workspaces/${org.id}/operations/erasure`,
    "POST",
    { confirmText: "ERASE_WORKSPACE_DATA", reason: "Attempt under legal hold" },
  );
  assert.equal(lockedErasure.status, 423);
  assert.match(
    (lockedErasure.body as any)?.error?.message || (lockedErasure.body as any)?.message,
    /workspace erasure is prohibited/i,
  );

  // Release legal hold
  await owner.call(
    `/workspaces/${org.id}/operations/legal-hold`,
    "DELETE",
    { releaseReason: "Audit completed" },
  );

  // 6. Successful erasure by OWNER
  const erasureRes = await owner.call(
    `/workspaces/${org.id}/operations/erasure`,
    "POST",
    { confirmText: "ERASE_WORKSPACE_DATA", reason: "GDPR right to be forgotten request" },
  );
  assert.equal(erasureRes.status, 201);
  assert.equal((erasureRes.body as any).status, "erased");

  // Verify Organization is anonymized and memberships revoked
  const erasedOrg = await db.organization.findUnique({ where: { id: org.id } });
  assert.equal(erasedOrg?.name, "[ERASED WORKSPACE]");

  const membershipsCount = await db.membership.count({ where: { organizationId: org.id } });
  assert.equal(membershipsCount, 0);
});

test("DATA-01G archived cleanup binds the actor and exact displayed batch", async () => {
  await resetFixtureRateBudget();
  const { id: organizationId } = await db.organization.create({
    data: { name: "Archived cleanup review" },
  });
  orgs.push(organizationId);
  const owner = await actor(organizationId, "OWNER"),
    admin = await actor(organizationId, "ADMIN"),
    editor = await actor(organizationId, "EDITOR");
  users.push(owner.id, admin.id, editor.id);
  const root = "/workspaces/" + organizationId + "/operations/";
  const url = root + "reconcile-archived-assets";
  const preview = async () => {
    const response = await owner.call(url, "POST", { dryRun: true });
    assert.equal(response.status, 201);
    return response.body as {
      previewHash: string;
      totalCandidates: number;
      hasMore: boolean;
      candidates: Array<{ id: string }>;
    };
  };
  const apply = (previewHash: string, who = owner) =>
    who.call(url, "POST", { dryRun: false, previewHash });
  const asset = (archivedAt: Date | null) => ({
    organizationId,
    createdBy: owner.id,
    archivedAt,
    name: randomUUID() + ".png",
    mimeType: "image/png",
    bytes: 42,
    sha256: randomUUID(),
    objectKey: randomUUID(),
    kind: "IMAGE" as const,
  });
  const exists = async (id: string) =>
    !!(await db.asset.findUnique({ where: { id } }));
  const saved = await db.asset.create({ data: asset(new Date()) });
  const first = await preview();
  assert.equal(first.totalCandidates, 1);
  assert.equal((await editor.call(url, "POST", { dryRun: true })).status, 403);
  assert.equal((await owner.call(url, "POST", { dryRun: false })).status, 400);
  assert.equal((await apply(first.previewHash, admin)).status, 409);
  assert(await exists(saved.id));
  await db.asset.update({
    where: { id: saved.id },
    data: { archivedAt: null },
  });
  await db.asset.create({ data: asset(new Date()) });
  assert.equal((await apply(first.previewHash)).status, 409);
  assert.equal(await db.asset.count({ where: { organizationId } }), 2);
  await db.asset.createMany({
    data: Array.from({ length: 100 }, () => asset(new Date())),
  });
  const page = await preview();
  assert.equal(page.totalCandidates, 100);
  assert.equal(page.candidates.length, 100);
  assert.equal(page.hasMore, true);
  const upload = await db.asset.create({ data: asset(null) });
  assert.equal((await apply(page.previewHash)).status, 201);
  assert.equal(
    await db.asset.count({
      where: { organizationId, id: { in: page.candidates.map((a) => a.id) } },
    }),
    0,
  );
  assert(await exists(upload.id));
  assert(await exists(saved.id));
  assert.equal((await apply(page.previewHash)).status, 409);
  const last = await preview();
  assert.equal(last.totalCandidates, 1);
  assert.equal(last.hasMore, false);
  assert.equal(
    (
      await owner.call(root + "legal-hold", "POST", {
        reason: "Protect the remaining archived batch",
      })
    ).status,
    201,
  );
  assert.equal((await apply(last.previewHash)).status, 423);
  assert(await exists(last.candidates[0].id));
  assert.equal(
    await db.auditLog.count({
      where: { organizationId, action: "data.assets.reconciled" },
    }),
    1,
  );
});

test("DATA-01G reviewed retention refuses a stale batch and a replaced legal hold", async () => {
  await resetFixtureRateBudget();
  const { id: organizationId } = await db.organization.create({
    data: { name: "Retention preview" },
  });
  orgs.push(organizationId);
  const owner = await actor(organizationId, "OWNER"),
    admin = await actor(organizationId, "ADMIN");
  users.push(owner.id, admin.id);
  const basePath = "/workspaces/" + organizationId + "/operations/";
  const route = basePath + "retention-review",
    hold = basePath + "legal-hold";
  const invite = () => ({
    organizationId,
    email: randomUUID() + "@example.test",
    role: "EDITOR" as const,
    tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() - 86400000),
  });
  const preview = async () => {
    const r = await owner.call(route, "POST", { dryRun: true });
    assert.equal(r.status, 201);
    return r.body as {
      previewHash: string;
      hasMore: boolean;
      candidates: { total: number };
    };
  };
  const apply = (previewHash: string, who = owner) =>
    who.call(route, "POST", { dryRun: false, previewHash });
  const one = await db.invitation.create({ data: invite() });
  const first = await preview();
  assert.equal(first.candidates.total, 1);
  assert.equal(
    (await owner.call(route, "POST", { dryRun: false })).status,
    400,
  );
  assert.equal((await apply(first.previewHash, admin)).status, 409);
  await db.invitation.update({
    where: { id: one.id },
    data: { expiresAt: new Date(Date.now() + 86400000) },
  });
  await db.invitation.create({ data: invite() });
  assert.equal((await apply(first.previewHash)).status, 409);
  const beforeHold = await preview();
  const enable = async () => {
    const res = await admin.call(hold, "POST", {
      reason: "Preserve workspace records",
    });
    assert.equal(res.status, 201);
    return (res.body as { hold: { id: string } }).hold.id;
  };
  const release = (expectedHoldId: string) =>
    owner.call(hold, "DELETE", {
      releaseReason: "Clearance received",
      expectedHoldId,
    });
  const previousId = await enable();
  assert.equal((await apply(beforeHold.previewHash)).status, 423);
  assert.equal((await release(previousId)).status, 200);
  const currentId = await enable();
  assert.equal((await release(previousId)).status, 409);
  assert.equal((await apply(beforeHold.previewHash)).status, 423);
  assert.equal((await release(currentId)).status, 200);
  assert.equal((await apply(beforeHold.previewHash)).status, 409);
  assert.equal(
    await db.auditLog.count({
      where: { organizationId, action: "retention.pruned" },
    }),
    0,
  );
  await db.invitation.createMany({ data: Array.from({ length: 100 }, invite) });
  const batch = await preview();
  assert.equal(batch.candidates.total, 100);
  assert.equal(batch.hasMore, true);
  assert.equal((await apply(batch.previewHash)).status, 201);
  assert.equal((await apply(batch.previewHash)).status, 409);
  assert.equal((await preview()).candidates.total, 1);
  assert.equal(await db.invitation.count({ where: { organizationId } }), 2);
  assert.ok(await db.invitation.findUnique({ where: { id: one.id } }));
  assert.equal(
    await db.auditLog.count({
      where: { organizationId, action: "retention.pruned" },
    }),
    1,
  );
});

test("DATA-01G archived cleanup protects draft scenes, version audio and generation sources", async () => {
  await resetFixtureRateBudget();
  const { id: organizationId } = await db.organization.create({
    data: { name: "Draft assets" },
  });
  orgs.push(organizationId);
  const owner = await actor(organizationId, "OWNER");
  users.push(owner.id);
  const create = () =>
    db.asset.create({
      data: {
        organizationId,
        createdBy: owner.id,
        archivedAt: new Date(),
        name: randomUUID() + ".png",
        kind: "IMAGE",
        bytes: 3,
        mimeType: "image/png",
        objectKey: randomUUID(),
        sha256: randomUUID(),
      },
    });
  const visual = await create(),
    audio = await create(),
    source = await create(),
    free = await create();
  const path =
    "/workspaces/" + organizationId + "/operations/reconcile-archived-assets";
  const before = await owner.call(path, "POST", { dryRun: true });
  assert.equal(before.status, 201);
  const content = await db.contentItem.create({
    data: {
      organizationId,
      createdBy: owner.id,
      title: "Test draft",
      platform: "youtube",
      format: "video",
      scenes: [{ visualAssetId: visual.id }],
    },
  });
  await db.contentVersion.create({
    data: {
      contentId: content.id,
      revision: 1,
      actorId: owner.id,
      snapshot: { scenes: [{ audioAssetId: audio.id }] },
    },
  });
  await db.mediaGeneration.create({
    data: {
      organizationId,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      configuration: {},
      request: { sourceAssetIds: [source.id] },
      quotedCostUsd: 0,
      quotedCredits: 1,
    },
  });
  const apply = (p: unknown) =>
    owner.call(path, "POST", {
      dryRun: false,
      previewHash: (p as { previewHash: string }).previewHash,
    });
  assert.equal((await apply(before.body)).status, 409);
  const after = await owner.call(path, "POST", { dryRun: true });
  assert.equal(after.status, 201);
  assert.deepEqual(
    (after.body as { candidates: { id: string }[] }).candidates.map(
      (a) => a.id,
    ),
    [free.id],
  );
  assert.equal((await apply(after.body)).status, 201);
  assert.equal(await db.asset.count({ where: { organizationId } }), 3);
});

test("export: retain archived Growth history and reject inconsistent ownership across pages", async () => {
  await resetFixtureRateBudget();
  const { id: organizationId } = await db.organization.create({
    data: { name: "Growth export" },
  });
  orgs.push(organizationId);
  const { id: foreign } = await db.organization.create({
    data: { name: "Other growth" },
  });
  orgs.push(foreign);
  const owner = await actor(organizationId, "OWNER");
  users.push(owner.id);
  const windowStart = new Date("2020-01-01Z"),
    windowEnd = new Date("2020-02-01Z");
  const experiment = (org: string, title: string) =>
    db.growthExperiment.create({
      data: {
        organizationId: org,
        title,
        createdBy: owner.id,
        type: "HOOK_AB",
        hypothesis: "Change hook",
        objective: "Reach",
        primaryMetric: "reach",
        status: "ARCHIVED",
        archivedAt: windowEnd,
        windowStart,
        windowEnd,
        campaignId: "excluded-campaign",
      },
    });
  const first = await experiment(organizationId, "First"),
    second = await experiment(organizationId, "Second"),
    other = await experiment(foreign, "excluded-other");
  const variant = (org: string, experimentId: string, key: string) =>
    db.growthVariant.create({
      data: {
        organizationId: org,
        experimentId,
        label: key,
        key,
        configuration: { secret: "excluded-configuration" },
        contentId: "excluded-content",
      },
    });
  const valid = await variant(organizationId, first.id, "control");
  const sibling = await variant(organizationId, second.id, "another");
  const outside = await variant(foreign, first.id, "excluded-foreign");
  await variant(organizationId, other.id, "excluded-parent");
  const observation = {
    organizationId,
    experimentId: first.id,
    variantId: valid.id,
    metricKey: "reach",
    provenance: "MANUAL" as const,
    value: 1,
    verified: true,
    windowStart,
    windowEnd,
    observedAt: windowEnd,
    sourceLabel: "Manual report",
    sourceRef: "excluded-ref",
    recordedBy: owner.id,
  };
  await db.growthObservation.createMany({
    data: [
      ...Array.from({ length: 101 }, (_, i) => ({
        ...observation,
        id: "obs-" + randomUUID(),
        idempotencyKey: "excluded-" + i,
      })),
      {
        ...observation,
        id: "a-" + randomUUID(),
        variantId: sibling.id,
        sourceLabel: "excluded-mismatch",
      },
      {
        ...observation,
        variantId: outside.id,
        sourceLabel: "excluded-variant",
      },
      {
        ...observation,
        experimentId: other.id,
        sourceLabel: "excluded-experiment",
      },
      {
        ...observation,
        organizationId: foreign,
        sourceLabel: "excluded-tenant",
      },
    ],
  });
  const recommendation = {
    organizationId,
    experimentId: first.id,
    title: "Review",
    summary: "Review results",
    target: "HOOK_PLAYBOOK" as const,
    proposedRule: "Try hook",
    evidenceSummary: "Manual only",
    createdBy: owner.id,
    linkedObservationIds: ["excluded-link"],
  };
  await db.growthRecommendation.createMany({
    data: [
      recommendation,
      { ...recommendation, experimentId: other.id, title: "excluded-parent" },
    ],
  });
  const prune = await owner.call(
    "/workspaces/" + organizationId + "/operations/retention-prune",
    "POST",
  );
  assert.equal(prune.status, 201);
  assert.equal((prune.body as any).pruned, true);
  const { status, rawBody } = await fetchExport(organizationId, owner.headers);
  assert.equal(status, 200);
  assert.doesNotMatch(rawBody, /excluded-/);
  const lines = rawBody.trimEnd().split("\n");
  const trailer = JSON.parse(lines.pop()!);
  assert.equal(trailer.type, "complete");
  assert.equal(
    trailer.data.sha256,
    createHash("sha256")
      .update(lines.join("\n") + "\n")
      .digest("hex"),
  );
  const records = lines.map((line) => JSON.parse(line));
  for (const [type, count] of Object.entries({
    growthExperiment: 2,
    growthVariant: 2,
    growthObservation: 101,
    growthRecommendation: 1,
  })) {
    const rows = records
      .filter((record) => record.type === type)
      .map((record) => record.data);
    assert.equal(rows.length, count);
    assert.equal(new Set(rows.map((row) => row.id)).size, count);
    assert.equal(trailer.data.counts[type], count);
    for (const row of rows) {
      assert.equal(row.organizationId, organizationId);
      if (type === "growthObservation") {
        assert.equal(row.verified, false);
        assert.equal(row.variantId, valid.id);
        assert.equal(row.experimentId, first.id);
        assert.equal(row.value, 1);
      }
    }
  }
});
