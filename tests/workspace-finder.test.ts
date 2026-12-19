import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWorkspaceOptions,
  filterWorkspaceOptions,
  formatWorkspaceRole,
  normalizeWorkspaceQuery,
  type WorkspaceMembershipItem,
} from "../packages/core/workspace-finder";

const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

test("normalizeWorkspaceQuery handles Unicode case folding, NFKC, and whitespace safely", () => {
  assert.equal(normalizeWorkspaceQuery("  Alpha   Studio  "), "alpha studio");
  assert.equal(normalizeWorkspaceQuery("CAFÉ\tBrand"), "café brand");
  assert.equal(normalizeWorkspaceQuery("ＡＣＭＥ"), "acme");
  assert.equal(normalizeWorkspaceQuery("नमस्ते   स्टूडियो"), "नमस्ते स्टूडियो");
  assert.equal(normalizeWorkspaceQuery("   "), "");
  assert.equal(formatWorkspaceRole("OWNER"), "owner");
  assert.equal(formatWorkspaceRole("   "), "member");
});

test("buildWorkspaceOptions preserves unique labels, disambiguates duplicates safely, and never leaks UUIDs", () => {
  const memberships: WorkspaceMembershipItem[] = [
    {
      organizationId: "11111111-1111-4111-8111-111111111111",
      role: "OWNER",
      organization: { name: "Aurora Lab", timezone: "Asia/Kolkata" },
    },
    {
      organizationId: "22222222-2222-4222-8222-222222222222",
      role: "OWNER",
      organization: { name: "Shared Brand", timezone: "Asia/Kolkata" },
    },
    {
      organizationId: "33333333-3333-4333-8333-333333333333",
      role: "EDITOR",
      organization: { name: "  shared   brand ", timezone: "UTC" },
    },
    {
      organizationId: "44444444-4444-4444-8444-444444444444",
      role: "ADMIN",
      organization: { name: "Twin Ops", timezone: "UTC" },
    },
    {
      organizationId: "55555555-5555-4555-8555-555555555555",
      role: "ADMIN",
      organization: { name: "Twin Ops", timezone: "America/New_York" },
    },
    {
      organizationId: "66666666-6666-4666-8666-666666666666",
      role: "CLIENT",
      organization: { name: "Clone Co", timezone: "UTC" },
    },
    {
      organizationId: "77777777-7777-4777-8777-777777777777",
      role: "CLIENT",
      organization: { name: "Clone Co", timezone: "UTC" },
    },
  ];

  const options = buildWorkspaceOptions(memberships);
  assert.equal(options[0].label, "Aurora Lab");
  assert.equal(options[0].isDuplicateName, false);
  assert.equal(options[1].label, "Shared Brand (owner)");
  assert.equal(options[2].label, "shared brand (editor)");
  assert.equal(options[3].label, "Twin Ops (admin · UTC)");
  assert.equal(options[4].label, "Twin Ops (admin · America/New_York)");
  assert.equal(options[5].label, "Clone Co (client · UTC · #1)");
  assert.equal(options[6].label, "Clone Co (client · UTC · #2)");

  for (const option of options) {
    assert.equal(
      UUID_PATTERN.test(option.label),
      false,
      `UUID leaked in label: ${option.label}`,
    );
  }

  // Settings override rename creates a fresh collision and updates label immediately
  const renamed = buildWorkspaceOptions(memberships.slice(0, 2), {
    "22222222-2222-4222-8222-222222222222": {
      name: "Aurora Lab",
      timezone: "UTC",
    },
  });
  assert.equal(renamed[0].label, "Aurora Lab (owner · Asia/Kolkata)");
  assert.equal(renamed[1].label, "Aurora Lab (owner · UTC)");
});

test("generated workspace labels avoid literal names and normalized ordinal collisions", () => {
  const memberships = [
    "Team",
    "Team",
    "Team (owner)",
    "ＴＥＡＭ (OWNER) #1",
  ].map((name, i) => ({
    organizationId: String(i),
    role: i === 0 ? "OWNER" : "EDITOR",
    organization: { name },
  }));
  for (const list of [memberships, [...memberships].reverse()]) {
    const options = buildWorkspaceOptions(list);
    const labels = new Map(options.map((o) => [o.organizationId, o.label]));
    assert.equal(labels.get("0"), "Team (owner) #2");
    assert.equal(labels.get("2"), "Team (owner)");
    assert.equal(labels.get("3"), "ＴＥＡＭ (OWNER) #1");
    assert.equal(
      new Set(options.map((o) => normalizeWorkspaceQuery(o.label))).size,
      4,
    );
  }
});

test("filterWorkspaceOptions uses displayed name overrides, Unicode matching, and keeps active selection stable", () => {
  const options = buildWorkspaceOptions(
    [
      {
        organizationId: "org-a",
        role: "OWNER",
        organization: { name: "Old Name", timezone: "UTC" },
      },
      {
        organizationId: "org-b",
        role: "EDITOR",
        organization: { name: "Café नमस्ते", timezone: "Asia/Kolkata" },
      },
      {
        organizationId: "org-c",
        role: "ANALYST",
        organization: { name: "Zephyr Media", timezone: "UTC" },
      },
    ],
    {
      "org-a": { name: "Solaris Studio" },
    },
  );

  // Empty/whitespace query shows all authorized workspaces
  const empty = filterWorkspaceOptions(options, "   ", "org-a");
  assert.equal(empty.queryActive, false);
  assert.equal(empty.matches.length, 3);
  assert.equal(empty.activeFilteredOut, false);

  // Renamed workspace matches override, not stale original name
  const byNewName = filterWorkspaceOptions(options, "  solaris ", "org-a");
  assert.deepEqual(
    byNewName.matches.map((m) => m.organizationId),
    ["org-a"],
  );
  assert.equal(byNewName.activeFilteredOut, false);
  const byOldName = filterWorkspaceOptions(options, "Old Name", "org-a");
  assert.equal(byOldName.matches.length, 0);
  assert.equal(byOldName.activeFilteredOut, true);
  assert.equal(byOldName.activeOption?.organizationId, "org-a");

  // Case-insensitive Unicode and Devanagari preserve combining marks
  const unicodeMatch = filterWorkspaceOptions(options, "café  नमस्ते", "org-a");
  assert.deepEqual(
    unicodeMatch.matches.map((m) => m.organizationId),
    ["org-b"],
  );
  assert.equal(unicodeMatch.activeFilteredOut, true);
  assert.equal(unicodeMatch.activeOption?.organizationId, "org-a");

  // Disambiguation role words are not matched as workspace names
  const roleOnly = filterWorkspaceOptions(options, "owner", "org-a");
  assert.equal(roleOnly.matches.length, 0);
  assert.equal(roleOnly.activeFilteredOut, true);
});
