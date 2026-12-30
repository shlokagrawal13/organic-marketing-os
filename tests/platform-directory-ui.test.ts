import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  parsePlatformOrgOverviewQuery,
  parsePlatformUserOverviewQuery,
  MAX_MEMBER_OVERVIEW_ITEMS,
  findForbiddenPlatformFields,
} from "../packages/core/platform-admin";
import {
  directoryPath,
  parseDirectoryPage,
  parseDirectoryDetail,
  searchLimit,
} from "../apps/web/app/platform-directory-model";

const secret = "secret-" + randomUUID();
const id = randomUUID();
const orgId = randomUUID();
const date = "2026-12-15T10:21:37.000Z";
const user = {
  id,
  name: "User",
  email: "member@example.test",
  verified: true,
  membershipCount: 1,
};
const organization = {
  id: orgId,
  name: "Atlas",
  timezone: "UTC",
  erased: false,
  activeLegalHold: false,
  counts: { members: 1 },
};
const page = { take: 20, totalCount: 1, nextCursor: null };

test("Directory search keeps literal names and email addresses within the selected filter", () => {
  const term = "qa_\\100%+test@example.test&verified=true#section";
  const query = new URL(
    directoryPath("users", "  " + term + " ", "false"),
    "http://localhost",
  );
  assert.equal(query.pathname, "/platform/overview/users");
  assert.equal(query.hash, "");
  assert.deepEqual(
    parsePlatformUserOverviewQuery(Object.fromEntries(query.searchParams)),
    { take: 20, verified: false, search: term },
  );
  const org = new URL(
    directoryPath("organizations", "   ", "true"),
    "http://localhost",
  );
  assert.equal(org.pathname, "/platform/overview/organizations");
  assert.deepEqual(
    parsePlatformOrgOverviewQuery(Object.fromEntries(org.searchParams)),
    { take: 20, erased: true },
  );
  assert.equal(
    directoryPath("users", "", ""),
    "/platform/overview/users?take=20",
  );
  assert.doesNotThrow(() =>
    parsePlatformOrgOverviewQuery({ search: "a".repeat(searchLimit) }),
  );
  assert.throws(() =>
    parsePlatformOrgOverviewQuery({ search: "a".repeat(searchLimit + 1) }),
  );
});

test("Directory pages retain only list fields and reject malformed IDs, rows and cursors", () => {
  const data = parseDirectoryPage("users", {
    ...page,
    items: [
      {
        ...user,
        passwordHash: secret,
        memberships: [{ organizationName: secret }],
      },
    ],
  });
  assert.deepEqual(data.items, [user]);
  assert.deepEqual(
    parseDirectoryPage("organizations", {
      ...page,
      items: [
        {
          ...organization,
          credits: {},
          subscription: { externalCustomerId: secret },
        },
      ],
    }).items,
    [organization],
  );
  assert.throws(() =>
    parseDirectoryPage("users", { ...page, items: [user] }, "false"),
  );
  assert.throws(() =>
    parseDirectoryPage("users", { ...page, items: [user] }, "true", [user.id]),
  );
  assert.throws(() =>
    parseDirectoryPage(
      "organizations",
      { ...page, items: [organization] },
      String(!organization.erased),
    ),
  );
  assert.throws(() =>
    parseDirectoryPage(
      "users",
      { ...page, items: [user], take: 21 },
      "",
      [],
      20,
    ),
  );
  assert.equal(
    parseDirectoryPage("users", {
      ...page,
      take: 1,
      items: [user],
      nextCursor: user.id,
    }).take,
    1,
  );
  for (const invalid of [
    { items: [organization] },
    { items: [user], nextCursor: user.id },

    { items: [user, user] },
    { items: [{ ...user, id: "../organizations" }] },
    { items: [user], nextCursor: randomUUID() },
    { items: [user, { ...user, id: randomUUID() }], take: 1 },
    { items: [], nextCursor: id },
  ])
    assert.throws(() => parseDirectoryPage("users", { ...page, ...invalid }));
});

test("Directory user details bind to the selected user and bound membership results", () => {
  const membership = {
    organizationId: orgId,
    organizationName: "Atlas",
    organizationErased: false,
    role: "EDITOR",
    joinedAt: date,
    tokenHash: secret,
  };
  const detail = {
    ...user,
    createdAt: date,
    verifiedAt: date,
    platformAdminConfigured: false,
    platformAdminEligible: false,
    activeSessionCount: 2,
    membershipsTruncated: false,
    memberships: [membership],
    sessions: [{ tokenHash: secret }],
  };
  const result = parseDirectoryDetail("users", id, { user: detail });
  assert.equal(result.kind, "users");
  assert.equal(result.data.activeSessionCount, 2);
  assert.deepEqual(findForbiddenPlatformFields(result), []);
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.throws(() =>
    parseDirectoryDetail("users", randomUUID(), { user: detail }),
  );
  assert.throws(() =>
    parseDirectoryDetail("users", id, {
      user: {
        ...detail,
        memberships: Array(MAX_MEMBER_OVERVIEW_ITEMS + 1).fill(membership),
      },
    }),
  );
  assert.throws(() =>
    parseDirectoryDetail("users", id, {
      user: { ...detail, memberships: [{ ...membership, role: "SUPERUSER" }] },
    }),
  );
});

test("Directory organization details exclude private subscription, member and invitation data", () => {
  const detail = {
    ...organization,
    createdAt: date,
    legalHold: { updatedAt: null, detail: secret },
    pendingInvitationCount: 1,
    credits: { available: 0, reserved: 0 },
    subscription: {
      planName: "Studio",
      status: "ACTIVE",
      externalSubscriptionId: secret,
    },
    counts: {
      ...organization.counts,
      contentItems: 0,
      campaigns: 0,
      assets: 0,
      activeSocialConnections: 0,
      locallyEligibleYoutubeConnections: 0,
      renderJobs: 0,
      aiJobs: 0,
      mediaGenerations: 0,
    },
    members: [
      {
        userId: id,
        name: user.name,
        email: user.email,
        verified: true,
        joinedAt: date,
        role: "ADMIN",
        passwordHash: secret,
      },
    ],
    memberListTruncated: false,
    invitations: [{ email: secret }],
  };
  const result = parseDirectoryDetail("organizations", orgId, {
    organization: detail,
  });
  assert.equal(result.kind, "organizations");
  assert.equal(result.data.pendingInvitationCount, 1);
  for (const invalid of [undefined, -1, 0.5, 1]) {
    assert.throws(() =>
      parseDirectoryDetail("organizations", orgId, {
        organization: {
          ...detail,
          counts: {
            ...detail.counts,
            locallyEligibleYoutubeConnections: invalid,
          },
        },
      }),
    );
  }
  assert.deepEqual(result.data.subscription, {
    planName: "Studio",
    status: "ACTIVE",
  });
  assert.deepEqual(findForbiddenPlatformFields(result), []);
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.throws(() =>
    parseDirectoryDetail("organizations", id, { organization: detail }),
  );
  assert.throws(() =>
    parseDirectoryDetail("organizations", orgId, {
      organization: {
        ...detail,
        members: Array(MAX_MEMBER_OVERVIEW_ITEMS + 1).fill(detail.members[0]),
      },
    }),
  );
});
