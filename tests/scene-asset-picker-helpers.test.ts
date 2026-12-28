import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SCENE_PICKER_PAGE_SIZE,
  buildSceneAssetLibraryQuery,
  buildSceneAssetReuseQuery,
  sanitizeScenePickerError,
  validateSceneAssetLibraryPage,
  validateSceneAssetReusePage,
  validateSingleSceneAsset,
} from "../apps/web/app/scene-asset-picker-helpers";

describe("scene-asset-picker-helpers", () => {
  it("builds backward-compatible queries using visualOnly=true only when visual mode has no narrow kind", () => {
    assert.equal(
      buildSceneAssetLibraryQuery({
        mode: "visual",
        kindFilter: "",
        q: "  hero  ",
        skip: 0,
      }),
      `take=${SCENE_PICKER_PAGE_SIZE}&skip=0&archived=false&visualOnly=true&q=hero`,
    );
    assert.equal(
      buildSceneAssetLibraryQuery({
        mode: "visual",
        kindFilter: "IMAGE",
        q: "",
        skip: 24,
      }),
      `take=${SCENE_PICKER_PAGE_SIZE}&skip=24&archived=false&kind=IMAGE`,
    );
    assert.equal(
      buildSceneAssetLibraryQuery({
        mode: "audio",
        kindFilter: "IMAGE",
        q: "bgm",
        skip: 0,
      }),
      `take=${SCENE_PICKER_PAGE_SIZE}&skip=0&archived=false&kind=AUDIO&q=bgm`,
    );
    assert.equal(
      buildSceneAssetReuseQuery({
        mode: "visual",
        kindFilter: "",
        aspect: "9:16",
        q: "  sunset ",
        cursor: "cur-1",
      }),
      "take=10&q=sunset&aspect=9%3A16&cursor=cur-1",
    );
  });

  it("validates library pages for scope, kind, duplicates, archives, private fields, and bounds", () => {
    const valid = validateSceneAssetLibraryPage({
      raw: {
        total: 25,
        items: [
          {
            id: "a1",
            organizationId: "org-1",
            name: "Shot 1",
            kind: "IMAGE",
            width: 1080,
            height: 1920,
            rightsNote: "Owned",
            archivedAt: null,
          },
        ],
      },
      expectedOrgId: "org-1",
      mode: "visual",
      kindFilter: "",
      skip: 24,
      take: 24,
    });
    assert.equal(valid.items.length, 1);
    assert.equal(valid.total, 25);
    assert.equal(valid.pastEndAfterChange, false);

    // Past-end page after concurrent archive is disclosed cleanly rather than throwing
    const pastEnd = validateSceneAssetLibraryPage({
      raw: { total: 10, items: [] },
      expectedOrgId: "org-1",
      mode: "visual",
      kindFilter: "",
      skip: 24,
      take: 24,
    });
    assert.equal(pastEnd.pastEndAfterChange, true);

    // Total dropped to 0 after all records were archived between pages (skip=24, total=0, items=[])
    const pastEndZero = validateSceneAssetLibraryPage({
      raw: { total: 0, items: [] },
      expectedOrgId: "org-1",
      mode: "visual",
      kindFilter: "",
      skip: 24,
      take: 24,
    });
    assert.equal(pastEndZero.pastEndAfterChange, true);

    // Exact boundary skip === total with items=[] is legitimate archive-between-pages recovery
    const exactEndEmpty = validateSceneAssetLibraryPage({
      raw: { total: 24, items: [] },
      expectedOrgId: "org-1",
      mode: "visual",
      kindFilter: "",
      skip: 24,
      take: 24,
    });
    assert.equal(exactEndEmpty.pastEndAfterChange, true);

    // Legitimate empty first page is NOT flagged pastEndAfterChange
    const emptyFirst = validateSceneAssetLibraryPage({
      raw: { total: 0, items: [] },
      expectedOrgId: "org-1",
      mode: "visual",
      kindFilter: "",
      skip: 0,
      take: 24,
    });
    assert.equal(emptyFirst.pastEndAfterChange, false);

    // Rejects under-filled/empty responses when skip < total (Codex reproduction!)
    for (const total of [25, 50]) {
      assert.throws(
        () =>
          validateSceneAssetLibraryPage({
            raw: { total, items: [] },
            expectedOrgId: "org-1",
            mode: "visual",
            kindFilter: "",
            skip: 24,
            take: 24,
          }),
        `Expected throw for skip=24, take=24, total=${total}, items=[]`,
      );
    }

    // Rejects malformed partial pages (expected 24 or 1, received fewer/more)
    const makeImg = (id: string) => ({
      id,
      organizationId: "org-1",
      name: `Image ${id}`,
      kind: "IMAGE",
      archivedAt: null,
    });
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: { total: 25, items: [makeImg("a1")] },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 0,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: {
          total: 50,
          items: Array.from({ length: 10 }, (_, i) => makeImg(`p-${i}`)),
        },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 24,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: {
          total: 25,
          items: [makeImg("x1"), makeImg("x2")],
        },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 24,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: { total: 10, items: [makeImg("late-row")] },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 24,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: { total: 25, items: [] },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: -1,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: { total: 0, items: [] },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 0,
        take: 0,
      }),
    );

    // Rejects AUDIO in visual mode, wrong workspace, duplicate IDs, archived rows, and private keys
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: {
          total: 1,
          items: [{ id: "a1", name: "Track", kind: "AUDIO", archivedAt: null }],
        },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 0,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: {
          total: 1,
          items: [
            {
              id: "a1",
              organizationId: "org-other",
              name: "Foreign",
              kind: "IMAGE",
            },
          ],
        },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 0,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: {
          total: 2,
          items: [
            { id: "dup", name: "One", kind: "IMAGE" },
            { id: "dup", name: "Two", kind: "IMAGE" },
          ],
        },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 0,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: {
          total: 1,
          items: [
            {
              id: "a1",
              name: "Archived",
              kind: "IMAGE",
              archivedAt: "2026-12-01T00:00:00.000Z",
            },
          ],
        },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 0,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: {
          total: 1,
          items: [
            {
              id: "a1",
              name: "Leaked",
              kind: "IMAGE",
              objectKey: "secret/path.png",
            },
          ],
        },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 0,
        take: 24,
      }),
    );
    assert.throws(() =>
      validateSceneAssetLibraryPage({
        raw: {
          total: 0,
          items: [{ id: "a1", name: "Overcount", kind: "IMAGE" }],
        },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
        skip: 0,
        take: 24,
      }),
    );
  });

  it("validates single asset refreshes and recommendation pages strictly", () => {
    const ok = validateSingleSceneAsset({
      raw: {
        id: "a1",
        organizationId: "org-1",
        name: "Clip",
        kind: "VIDEO",
        archivedAt: null,
        duration: 4.5,
      },
      expectedOrgId: "org-1",
      expectedAssetId: "a1",
      mode: "visual",
      kindFilter: "VIDEO",
    });
    assert.equal(ok.id, "a1");
    assert.equal(ok.kind, "VIDEO");

    assert.throws(() =>
      validateSingleSceneAsset({
        raw: {
          id: "a1",
          organizationId: "org-1",
          name: "Archived clip",
          kind: "VIDEO",
          archivedAt: "2026-12-02T00:00:00.000Z",
        },
        expectedOrgId: "org-1",
        expectedAssetId: "a1",
        mode: "visual",
        kindFilter: "VIDEO",
      }),
    );
    assert.throws(() =>
      validateSingleSceneAsset({
        raw: {
          id: "a1",
          organizationId: "org-1",
          name: "Wrong kind",
          kind: "IMAGE",
          archivedAt: null,
        },
        expectedOrgId: "org-1",
        expectedAssetId: "a1",
        mode: "visual",
        kindFilter: "VIDEO",
      }),
    );

    assert.throws(() =>
      validateSceneAssetReusePage({
        raw: {
          organizationId: "org-1",
          shouldReuseExisting: true,
          guidance: "Match",
          recommendations: [
            {
              assetId: "aud-1",
              name: "Audio in visual mode",
              kind: "AUDIO",
              category: "AUDIO",
              aspectProfile: "AUDIO",
              compatiblePresets: [],
              tags: [],
              score: 10,
              matchReasons: ["tag"],
              provenance: "UPLOADED",
              rightsNotePresent: false,
              draftUsageCount: 0,
              renderUsageCount: 0,
              createdAt: "2026-12-01T00:00:00.000Z",
            },
          ],
          coverage: {
            complete: true,
            evaluatedAssets: 1,
            totalTenantAssets: 1,
            disclosure: null,
          },
          nextCursor: null,
        },
        expectedOrgId: "org-1",
        mode: "visual",
        kindFilter: "",
      }),
    );
  });

  it("sanitizes unsafe server error text to fixed safe copy", () => {
    assert.equal(
      sanitizeScenePickerError(
        new Error("SQLSELECT password=secret"),
        "Could not load workspace assets. Try again.",
      ),
      "Could not load workspace assets. Try again.",
    );
    assert.equal(
      sanitizeScenePickerError(
        new Error("Asset not found."),
        "Could not load workspace assets. Try again.",
      ),
      "Asset not found.",
    );
  });
});
