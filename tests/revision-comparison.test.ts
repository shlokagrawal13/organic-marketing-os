import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildRevisionComparison,
  buildRevisionScopeKey,
  matchesRevisionHistory,
  sanitizeDisplayText,
} from "../apps/web/app/revision-comparison-helpers";

describe("Batch C — Safe scene-level revision comparison helpers", () => {
  it("revision-history-panel.tsx wires RevisionComparisonView and preserves restore confirmation safeguards", () => {
    const source = readFileSync(
      resolve("apps/web/app/revision-history-panel.tsx"),
      "utf8",
    );
    assert.match(source, /RevisionComparisonView/);
    assert.match(source, /Confirm restore revision/);
    assert.match(source, /Cancel restore/);
    assert.match(source, /Restore content revision/);
  });

  it("compares content fields and scenes with stable identities, avoids double-counting moved+changed scenes, diffs timed captions & audio, and hides raw private IDs", () => {
    const older = {
      title: "Original title",
      platform: "YouTube",
      format: "Video",
      hook: "Hook A",
      body: "Body text",
      cta: "",
      campaignId: "11111111-1111-4111-8111-111111111111",
      plannedAt: "2026-12-01T10:00:00.000Z",
      storageKey: "private/secret/older-key",
      signedUrl: "https://signed.example.test/secret",
      scenes: [
        {
          id: "scene-uuid-alpha",
          purpose: "Opening",
          duration: 3,
          voiceover: "Old voice",
          visual: "",
          onScreenText: "",
          caption: "Fallback",
          captionCues: [
            { start: 0, end: 1.5, text: "नमस्ते" },
            { start: 1.5, end: 2.5, text: "Second" },
          ],
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: "22222222-2222-4222-8222-222222222222",
          audioAssetId: null,
          audioVolume: 0.5,
          audioMuted: false,
          audioStartOffset: 0,
        },
        {
          id: "scene-uuid-beta",
          purpose: "Unchanged middle",
          duration: 2,
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "",
          captionCues: [],
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
        {
          id: "scene-uuid-removed",
          purpose: "Removed closing",
          duration: 4,
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "",
          captionCues: [],
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
      ],
    };

    const newer = {
      title: "Original title",
      platform: "YouTube",
      format: "Video",
      hook: "Hook B 日本語",
      body: "Body text",
      cta: "Subscribe now",
      campaignId: "33333333-3333-4333-8333-333333333333",
      plannedAt: "2026-12-01T10:00:00.000Z",
      scenes: [
        {
          id: "scene-uuid-beta",
          purpose: "Unchanged middle",
          duration: 2,
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "",
          captionCues: [],
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
        {
          id: "scene-uuid-alpha",
          purpose: "Opening",
          duration: 4.5,
          voiceover: "Old voice",
          visual: "",
          onScreenText: "",
          caption: "Fallback",
          captionCues: [
            { start: 0, end: 1.5, text: "नमस्ते अपडेटेड" },
            { start: 1.5, end: 3.0, text: "Second" },
          ],
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: "44444444-4444-4444-8444-444444444444",
          audioAssetId: "55555555-5555-4555-8555-555555555555",
          audioVolume: 0.8,
          audioMuted: true,
          audioStartOffset: 0.5,
        },
        {
          id: "scene-uuid-added",
          purpose: "Brand new scene",
          duration: 5,
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "",
          captionCues: [],
          transition: "Fade",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
      ],
    };

    const result = buildRevisionComparison(older, newer);
    assert.equal(result.available, true);
    assert.equal(result.scenesStatus, "available");

    // 3 field diffs: Hook, Call to action, Campaign
    assert.deepEqual(
      result.fieldDiffs.map((f) => f.label),
      ["Hook", "Call to action", "Campaign"],
    );
    const serialized = JSON.stringify(result);
    // Raw private UUIDs, storage keys, and signed URLs must NEVER leak into presentation output
    for (const secret of [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
      "44444444-4444-4444-8444-444444444444",
      "55555555-5555-4555-8555-555555555555",
      "scene-uuid-alpha",
      "private/secret/older-key",
      "signed.example.test",
    ]) {
      assert.equal(
        serialized.includes(secret),
        false,
        `Output leaked sensitive/internal identifier: ${secret}`,
      );
    }

    // Scene counts without double-counting moved+changed alpha:
    // alpha: changed (and moved 1 -> 2), beta: reordered (2 -> 1), added: added, removed: removed
    assert.equal(result.counts.changed, 1);
    assert.equal(result.counts.reordered, 1);
    assert.equal(result.counts.added, 1);
    assert.equal(result.counts.removed, 1);
    assert.equal(result.counts.unchanged, 0);
    assert.equal(result.counts.moved, 2);
    assert.equal(result.counts.totalSceneChanges, 4);
    assert.equal(result.totalChanges, 7);

    const alpha = result.sceneEntries.find((e) => e.status === "changed")!;
    assert.equal(alpha.moved, true);
    assert.deepEqual(alpha.orderChange, { from: 1, to: 2 });
    assert.equal(alpha.audioChanged, true);
    assert.equal(alpha.captionCueChanges.length, 2);
  });

  it("handles missing/malformed legacy snapshots, mismatched IDs, duplicate scene IDs, and missing scene IDs honestly without inventing empty values", () => {
    // Missing older scenes must NOT treat current scenes as added
    const missingScenes = buildRevisionComparison(
      { title: "Legacy" },
      {
        title: "Legacy",
        scenes: [{ id: "s1", duration: 2, purpose: "Now" }],
      },
    );
    assert.equal(missingScenes.available, true);
    assert.equal(missingScenes.scenesStatus, "unavailable");
    assert.equal(missingScenes.counts.added, 0);
    assert.match(
      missingScenes.scenesUnavailableReason ?? "",
      /missing|malformed/i,
    );

    // Mismatched contentId / organizationId rejected
    const mismatched = buildRevisionComparison(
      { contentId: "item-A", title: "Old", scenes: [] },
      { id: "item-B", title: "New", scenes: [] },
    );
    assert.equal(mismatched.available, false);
    assert.match(mismatched.unavailableReason ?? "", /different/i);

    // Duplicate & missing scene IDs marked unavailable rather than silently overwritten
    const dup = buildRevisionComparison(
      {
        scenes: [
          { id: "dup", duration: 2, purpose: "First dup" },
          { id: "dup", duration: 3, purpose: "Second dup" },
          { duration: 1, purpose: "No id" },
        ],
      },
      {
        scenes: [{ id: "dup", duration: 2, purpose: "Current dup" }],
      },
    );
    assert.equal(dup.scenesStatus, "partial");
    assert.ok(dup.counts.unavailable >= 2);
    assert.equal(dup.counts.changed, 0);
    assert.equal(dup.counts.removed, 0);

    // Missing field on legacy snapshot does NOT invent "(empty)"
    const missingField = buildRevisionComparison(
      { title: "Same", scenes: [] },
      { title: "Same", hook: "New hook", scenes: [] },
    );
    assert.equal(missingField.fieldDiffs.length, 1);
    assert.equal(missingField.fieldDiffs[0]!.beforeUnavailable, true);
    assert.match(missingField.fieldDiffs[0]!.before, /Not recorded/i);
  });

  it("reports identical snapshots cleanly and builds deterministic scope keys for clearing state on replacement", () => {
    const snap = {
      title: "Same",
      platform: "YouTube",
      format: "Video",
      hook: "H",
      body: "B",
      cta: "",
      campaignId: null,
      plannedAt: null,
      scenes: [{ id: "s1", duration: 3, purpose: "Only", captionCues: [] }],
    };
    const identical = buildRevisionComparison(snap, snap);
    assert.equal(identical.totalChanges, 0);
    assert.equal(identical.counts.unchanged, 1);

    const k1 = buildRevisionScopeKey({
      organizationId: "org-1",
      itemId: "item-1",
      currentRevision: 2,
      versionKeys: ["v2:2", "v1:1"],
    });
    assert.notEqual(
      k1,
      buildRevisionScopeKey({
        organizationId: "org-2",
        itemId: "item-1",
        currentRevision: 2,
        versionKeys: ["v2:2", "v1:1"],
      }),
    );
    assert.notEqual(
      k1,
      buildRevisionScopeKey({
        organizationId: "org-1",
        itemId: "item-2",
        currentRevision: 2,
        versionKeys: ["v2:2", "v1:1"],
      }),
    );
    assert.notEqual(
      k1,
      buildRevisionScopeKey({
        organizationId: "org-1",
        itemId: "item-1",
        currentRevision: 3,
        versionKeys: ["v3:3", "v2:2", "v1:1"],
      }),
    );

    assert.equal(sanitizeDisplayText("x".repeat(500), 120).length, 121);
  });
});

it("binds legacy snapshots to their version rows and rejects inconsistent identities or order", () => {
  const item = { id: "item", organizationId: "workspace", revision: 2 };
  const row = {
    id: "v1",
    contentId: item.id,
    revision: 1,
    snapshot: { title: "Legacy" },
  };
  const latest = { ...row, id: "v2", revision: 2, snapshot: item };
  const valid = (rows: unknown[]) => matchesRevisionHistory(rows, item, 2);
  assert.equal(valid([latest, row]), true);
  for (const bad of [
    { contentId: "other" },
    { id: "v2" },
    { revision: 2 },
    { revision: 0 },
    { snapshot: { id: "other", contentId: item.id } },
    { snapshot: { organizationId: "other" } },
    { snapshot: { revision: 2 } },
  ])
    assert.equal(valid([latest, { ...row, ...bad }]), false);
  assert.equal(valid([row, latest]), false);
});
