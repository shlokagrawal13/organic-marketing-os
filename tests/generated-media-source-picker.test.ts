import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SOURCE_IMAGE_BYTES,
  appendUniqueById,
  buildAssetPickerQuery,
  buildContentPickerQuery,
  hasSelectableScenes,
  isEligibleReferenceImage,
  moveItem,
  reconcileSourceSelection,
  reconcileTargetSelection,
  validatePickerAssetPage,
  validatePickerContentPage,
} from "../apps/web/app/generated-media-picker-helpers";

describe("generated-media-picker-helpers", () => {
  test("builds bounded asset and content queries with search and skip", () => {
    assert.equal(
      buildAssetPickerQuery({ q: " hero ", skip: 100 }),
      "?kind=IMAGE&archived=false&take=100&skip=100&q=hero",
    );
    assert.equal(
      buildContentPickerQuery({ q: "launch clip", skip: 200 }),
      "?take=100&skip=200&q=launch+clip",
    );
  });

  test("enforces image eligibility and scene availability cleanly", () => {
    assert.equal(
      isEligibleReferenceImage({
        id: "img-1",
        name: "Valid",
        kind: "IMAGE",
        bytes: MAX_SOURCE_IMAGE_BYTES,
        archivedAt: null,
      }),
      true,
    );
    assert.equal(
      isEligibleReferenceImage({
        id: "img-big",
        name: "Too Big",
        kind: "IMAGE",
        bytes: MAX_SOURCE_IMAGE_BYTES + 1,
        archivedAt: null,
      }),
      false,
    );
    assert.equal(
      isEligibleReferenceImage({
        id: "img-arch",
        name: "Archived",
        kind: "IMAGE",
        bytes: 1024,
        archivedAt: "2026-12-01T00:00:00.000Z",
      }),
      false,
    );
    assert.equal(
      hasSelectableScenes({
        id: "c1",
        title: "Draft with scenes",
        revision: 2,
        status: "DRAFT",
        scenes: [{ id: "s1", purpose: "Intro" }],
      }),
      true,
    );
    assert.equal(
      hasSelectableScenes({
        id: "c2",
        title: "No scenes",
        revision: 1,
        status: "DRAFT",
        scenes: [],
      }),
      false,
    );
    assert.equal(
      hasSelectableScenes({
        id: "c3",
        title: "Archived",
        revision: 1,
        status: "ARCHIVED",
        scenes: [{ id: "s1" }],
      }),
      false,
    );
  });

  test("validates pages, preserves zero-match continuation via total, and rejects wrong org or duplicates", () => {
    const assetPage = validatePickerAssetPage(
      {
        items: [
          {
            id: "big-1",
            organizationId: "org-a",
            name: "Oversized",
            kind: "IMAGE",
            bytes: MAX_SOURCE_IMAGE_BYTES + 100,
          },
        ],
        total: 105,
      },
      "org-a",
      0,
      1,
    );
    assert.equal(assetPage.hasMore, true);
    assert.equal(assetPage.nextSkip, 1);

    assert.throws(
      () =>
        validatePickerAssetPage(
          {
            items: [
              {
                id: "a",
                organizationId: "org-b",
                name: "X",
                kind: "IMAGE",
                bytes: 10,
              },
            ],
            total: 1,
          },
          "org-a",
          0,
        ),
      /workspace/,
    );
    assert.throws(
      () =>
        validatePickerContentPage(
          {
            items: [
              { id: "dup", title: "A", revision: 1, scenes: [] },
              { id: "dup", title: "B", revision: 1, scenes: [] },
            ],
            total: 2,
          },
          "org-a",
          0,
        ),
      /Duplicate/,
    );
  });

  test("reconciles stale revisions, deleted scenes, archived images, and oversized assets", () => {
    const srcSel = {
      id: "a1",
      name: "Hero.png",
      bytes: 1024,
      staleReason: null,
    };
    assert.equal(
      reconcileSourceSelection(
        srcSel,
        {
          id: "a1",
          organizationId: "org-a",
          name: "Hero.png",
          kind: "IMAGE",
          bytes: 1024,
          archivedAt: null,
        },
        "org-a",
      ).staleReason,
      null,
    );
    assert.match(
      reconcileSourceSelection(
        srcSel,
        {
          id: "a1",
          organizationId: "org-a",
          name: "Hero.png",
          kind: "IMAGE",
          bytes: 1024,
          archivedAt: "2026-12-10T00:00:00.000Z",
        },
        "org-a",
      ).staleReason ?? "",
      /archived/i,
    );

    const tgtSel = {
      contentId: "c1",
      title: "Story",
      revision: 2,
      sceneId: "s1",
      sceneLabel: "1. Intro",
      staleReason: null,
    };
    assert.match(
      reconcileTargetSelection(
        tgtSel,
        {
          item: {
            id: "c1",
            organizationId: "org-a",
            title: "Story",
            revision: 3,
            status: "DRAFT",
            scenes: [{ id: "s1" }],
          },
        },
        "org-a",
      ).staleReason ?? "",
      /revision 3/i,
    );
    assert.match(
      reconcileTargetSelection(
        tgtSel,
        {
          item: {
            id: "c1",
            organizationId: "org-a",
            title: "Story",
            revision: 2,
            status: "DRAFT",
            scenes: [{ id: "s2" }],
          },
        },
        "org-a",
      ).staleReason ?? "",
      /removed/i,
    );
    assert.deepEqual(moveItem(["a", "b", "c"], 2, -1), ["a", "c", "b"]);
    assert.deepEqual(
      appendUniqueById([{ id: "1" }], [{ id: "1" }, { id: "2" }]).map(
        (x) => x.id,
      ),
      ["1", "2"],
    );
  });
});
