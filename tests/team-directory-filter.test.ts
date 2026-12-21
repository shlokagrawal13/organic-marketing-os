import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ALL_TEAM_ROLES,
  DEFAULT_TEAM_PAGE_SIZE,
  buildTeamListPath,
  filterTeamInvitations,
  filterTeamMembers,
  formatServerDirectorySummary,
  formatTeamDirectorySummary,
  isTeamRoleFilter,
  mergeUniqueInvitations,
  mergeUniqueMembers,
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

  test("buildTeamListPath keeps bare /team URL when unfiltered and appends minimal params otherwise", () => {
    assert.equal(
      buildTeamListPath("/workspaces/org-1"),
      "/workspaces/org-1/team",
    );
    assert.equal(
      buildTeamListPath("/workspaces/org-1", {
        q: "   ",
        role: "ALL",
        memberTake: DEFAULT_TEAM_PAGE_SIZE,
        invitationTake: DEFAULT_TEAM_PAGE_SIZE,
        section: "all",
      }),
      "/workspaces/org-1/team",
    );
    assert.equal(
      buildTeamListPath("/workspaces/org-1", {
        q: "  Zo\u0065\u0301 ",
        role: "EDITOR",
        memberTake: 25,
        memberCursor: "cur-1",
        section: "members",
      }),
      "/workspaces/org-1/team?q=Zo%C3%A9&role=EDITOR&section=members&memberTake=25&memberCursor=cur-1",
    );
  });

  test("mergeUniqueMembers and mergeUniqueInvitations deduplicate across pages without mutating input", () => {
    const mergedMembers = mergeUniqueMembers(
      members.slice(0, 2),
      members.slice(1, 3),
    );
    assert.deepEqual(
      mergedMembers.map((m) => m.userId),
      [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000003",
      ],
    );
    const mergedInvites = mergeUniqueInvitations(invitations, [
      invitations[0]!,
      {
        id: "10000000-0000-4000-8000-000000000003",
        email: "new@demo.example.test",
        role: "CLIENT",
      },
    ]);
    assert.deepEqual(
      mergedInvites.map((i) => i.id),
      [
        "10000000-0000-4000-8000-000000000001",
        "10000000-0000-4000-8000-000000000002",
        "10000000-0000-4000-8000-000000000003",
      ],
    );
  });

  test("formatServerDirectorySummary distinguishes server-filtered and unapplied local edits", () => {
    assert.equal(
      formatServerDirectorySummary({
        shownMembers: 50,
        loadedMembers: 50,
        totalMembers: 55,
        shownInvitations: 50,
        loadedInvitations: 50,
        totalInvitations: 53,
        hasUnappliedEdits: false,
        serverFiltered: false,
      }),
      "Showing 50 of 55 members · 50 of 53 invitations.",
    );
    assert.equal(
      formatServerDirectorySummary({
        shownMembers: 2,
        loadedMembers: 2,
        totalMembers: 2,
        shownInvitations: 1,
        loadedInvitations: 1,
        totalInvitations: 1,
        hasUnappliedEdits: false,
        serverFiltered: true,
      }),
      "Showing 2 of 2 members · 1 of 1 invitation (server-filtered).",
    );
    assert.equal(
      formatServerDirectorySummary({
        shownMembers: 1,
        loadedMembers: 50,
        totalMembers: 55,
        shownInvitations: 0,
        loadedInvitations: 50,
        totalInvitations: 53,
        hasUnappliedEdits: true,
        serverFiltered: false,
      }),
      "Showing 1 matching among 50 loaded (55 total members) · 0 matching among 50 loaded (53 total invitations).",
    );
  });
});
