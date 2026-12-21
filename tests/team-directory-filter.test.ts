import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ALL_TEAM_ROLES,
  filterTeamInvitations,
  filterTeamMembers,
  formatTeamDirectorySummary,
  isTeamRoleFilter,
  normalizeDirectoryQuery,
  type FilterableTeamInvitation,
  type FilterableTeamMember,
} from "../apps/web/app/team-directory-helpers";

describe("Team directory local filtering helpers", () => {
  const members: FilterableTeamMember[] = [
    {
      userId: "00000000-0000-4000-8000-000000000001",
      role: "OWNER",
      user: { name: "Alex Owner", email: "owner@demo.example.test" },
    },
    {
      userId: "00000000-0000-4000-8000-000000000002",
      role: "EDITOR",
      user: { name: "Priya Sharma", email: "priya.one@demo.example.test" },
    },
    {
      userId: "00000000-0000-4000-8000-000000000003",
      role: "CREATOR",
      user: { name: "Priya Sharma", email: "priya.two@demo.example.test" },
    },
    {
      userId: "00000000-0000-4000-8000-000000000004",
      role: "ANALYST",
      user: {
        name: "Zo\u0065\u0301 Mart\u00edn",
        email: "zoe@demo.example.test",
      },
    },
  ];

  const invitations: FilterableTeamInvitation[] = [
    {
      id: "10000000-0000-4000-8000-000000000001",
      email: "invite.editor@demo.example.test",
      role: "EDITOR",
    },
    {
      id: "10000000-0000-4000-8000-000000000002",
      email: "invite.creator@demo.example.test",
      role: "CREATOR",
    },
  ];

  test("normalizes Unicode NFC, trims whitespace, and ignores case", () => {
    assert.equal(normalizeDirectoryQuery("  Zo\u00e9  "), "zo\u00e9");
    assert.equal(
      normalizeDirectoryQuery("  Zo\u0065\u0301  "),
      normalizeDirectoryQuery("zo\u00e9"),
    );
    const matched = filterTeamMembers(members, "  ZO\u00c9 ", "ALL");
    assert.deepEqual(
      matched.map((m) => m.userId),
      ["00000000-0000-4000-8000-000000000004"],
    );
  });

  test("combines exact role filter with query and preserves duplicate-name IDs", () => {
    const bothPriyas = filterTeamMembers(members, "priya sharma", "ALL");
    assert.deepEqual(
      bothPriyas.map((m) => m.userId),
      [
        "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000003",
      ],
    );

    const creatorOnly = filterTeamMembers(members, "priya", "CREATOR");
    assert.deepEqual(
      creatorOnly.map((m) => m.userId),
      ["00000000-0000-4000-8000-000000000003"],
    );

    const byEmail = filterTeamMembers(members, "priya.one@", "ALL");
    assert.deepEqual(
      byEmail.map((m) => m.userId),
      ["00000000-0000-4000-8000-000000000002"],
    );
  });

  test("filters invitations by email and exact role without leaking non-matching entries", () => {
    assert.deepEqual(
      filterTeamInvitations(invitations, "invite.", "EDITOR").map((i) => i.id),
      ["10000000-0000-4000-8000-000000000001"],
    );
    assert.deepEqual(
      filterTeamInvitations(invitations, "nonexistent", "ALL"),
      [],
    );
    assert.deepEqual(filterTeamInvitations(invitations, "", "OWNER"), []);
  });

  test("validates role filter allowlist and formats singular/plural counts truthfully", () => {
    assert.equal(isTeamRoleFilter("ALL"), true);
    for (const r of ALL_TEAM_ROLES) {
      assert.equal(isTeamRoleFilter(r), true);
    }
    assert.equal(isTeamRoleFilter("SUPERADMIN"), false);

    assert.equal(
      formatTeamDirectorySummary({
        shownMembers: 1,
        loadedMembers: 1,
        shownInvitations: 0,
        loadedInvitations: 1,
      }),
      "Showing 1 of 1 loaded member · 0 of 1 loaded invitation.",
    );
    assert.equal(
      formatTeamDirectorySummary({
        shownMembers: 2,
        loadedMembers: 4,
        shownInvitations: 1,
        loadedInvitations: 2,
      }),
      "Showing 2 of 4 loaded members · 1 of 2 loaded invitations.",
    );
  });
});
