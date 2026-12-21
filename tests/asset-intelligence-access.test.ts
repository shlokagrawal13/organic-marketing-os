import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  extractWorkspaceIdFromBase,
  formatAssetIntelError,
  getAssetIntelAccessLossMessage,
  hasForbiddenPrivateAssetField,
  isCsvContentType,
  isValidAssetExportJson,
  isValidAssetLineage,
  isValidAssetOverview,
  isValidAssetRecommendations,
  isWorkspaceAccessLossError,
} from "../apps/web/app/asset-intelligence-panel-helpers";

describe("asset-intelligence-panel-helpers", () => {
  test("distinguishes deleted asset 404 from missing workspace 404", () => {
    assert.equal(
      isWorkspaceAccessLossError(404, "Asset not found.", "lineage"),
      false,
    );
    assert.equal(
      isWorkspaceAccessLossError(404, "Workspace not found.", "lineage"),
      true,
    );
    assert.equal(
      isWorkspaceAccessLossError(404, "Asset not found.", "overview"),
      true,
    );
    assert.equal(isWorkspaceAccessLossError(404, "", "export"), true);
    assert.equal(isWorkspaceAccessLossError(401, "", "lineage"), true);
    assert.equal(isWorkspaceAccessLossError(403, "", "recommendations"), true);
    assert.equal(
      isWorkspaceAccessLossError(503, "Unavailable", "overview"),
      false,
    );

    assert.equal(
      getAssetIntelAccessLossMessage(401),
      "Session expired. Please sign in again.",
    );
    assert.equal(
      getAssetIntelAccessLossMessage(404),
      "This workspace is no longer available.",
    );
    assert.match(
      getAssetIntelAccessLossMessage(403),
      /restricted to workspace staff roles/i,
    );
  });

  test("extracts workspace id, validates CSV type, and sanitizes errors", () => {
    assert.equal(extractWorkspaceIdFromBase("/workspaces/org-123"), "org-123");
    assert.equal(extractWorkspaceIdFromBase("/invalid"), null);
    assert.equal(isCsvContentType("text/csv; charset=utf-8"), true);
    assert.equal(isCsvContentType("text/html"), false);
    assert.equal(isCsvContentType("text/html; note=text/csv"), false);
    assert.equal(extractWorkspaceIdFromBase("/other/workspaces/org-a"), null);
    assert.equal(
      formatAssetIntelError(
        new Error("AI_PRIVATE_MARKER_44aa https://s3.test?X-Amz-Signature=abc"),
        "Could not load asset usage lineage.",
      ),
      "Could not load asset usage lineage.",
    );
    assert.equal(
      formatAssetIntelError(
        new Error("Asset not found."),
        "Could not load asset usage lineage.",
      ),
      "Asset not found.",
    );
  });

  test("rejects foreign org/asset payloads and forbidden private storage/provider fields", () => {
    assert.equal(hasForbiddenPrivateAssetField({ objectKey: "x" }), true);
    let nested: unknown = { providerJobId: "private" };
    for (let i = 0; i < 8; i++) nested = [nested];
    assert.equal(hasForbiddenPrivateAssetField(nested), true);
    for (const organizationId of [undefined, null, 123, "org-b"]) {
      assert.equal(
        isValidAssetExportJson(
          { organizationId, summary: {}, items: [] },
          "org-a",
        ),
        false,
      );
      assert.equal(
        isValidAssetRecommendations(
          {
            organizationId,
            shouldReuseExisting: false,
            guidance: "",
            recommendations: [],
          },
          "org-a",
        ),
        false,
      );
    }
    assert.equal(
      isValidAssetExportJson(
        { organizationId: "org-a", summary: {}, items: [] },
        null,
      ),
      false,
    );
    assert.equal(
      hasForbiddenPrivateAssetField({ nested: [{ providerRequestId: "p1" }] }),
      true,
    );
    assert.equal(hasForbiddenPrivateAssetField({ name: "ok.png" }), false);

    assert.equal(
      isValidAssetOverview(
        {
          organizationId: "org-b",
          summary: {},
          warnings: {},
          pagination: { totalCount: 0, hasMore: false },
          items: [],
          categoryBreakdown: [],
        },
        "org-a",
      ),
      false,
    );
    assert.equal(
      isValidAssetOverview(
        {
          organizationId: "org-a",
          summary: {},
          warnings: {},
          pagination: { totalCount: 0, hasMore: false },
          items: [{ id: "a1", signedUrl: "https://leak" }],
          categoryBreakdown: [],
        },
        "org-a",
      ),
      false,
    );
    assert.equal(
      isValidAssetRecommendations(
        {
          organizationId: "org-a",
          shouldReuseExisting: true,
          guidance: "Reuse",
          recommendations: [],
        },
        "org-a",
      ),
      true,
    );
    assert.equal(
      isValidAssetLineage(
        {
          organizationId: "org-a",
          asset: { id: "asset-wrong" },
          draftSceneUsage: [],
          renderUsage: [],
          generationProvenance: [],
        },
        "org-a",
        "asset-1",
      ),
      false,
    );
    assert.equal(
      isValidAssetLineage(
        {
          organizationId: "org-a",
          asset: { id: "asset-1" },
          draftSceneUsage: [],
          renderUsage: [],
          generationProvenance: [],
        },
        "org-a",
        "asset-1",
      ),
      true,
    );
    assert.equal(
      isValidAssetExportJson(
        { organizationId: "org-a", summary: {}, items: [] },
        "org-a",
      ),
      true,
    );
    assert.equal(
      isValidAssetExportJson(
        { organizationId: "org-a", summary: {}, items: [], runToken: "secret" },
        "org-a",
      ),
      false,
    );
  });
});
