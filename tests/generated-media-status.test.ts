import { validSourceImageMetadata } from "../packages/core/generation-source";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMediaStatus } from "../apps/web/app/generated-media-status";

const image = {
  kind: "image",
  model: "fixture-image",
  estimatedCostUsd: 0.04,
  credits: 4,
  options: {
    sizes: ["1024x1024"],
    qualities: ["medium"],
    backgrounds: ["opaque"],
  },
  imageEdit: { estimatedCostUsd: 0.08, credits: 8, maxSourceImages: 4 },
};
const status = {
  workerOnline: true,
  storageConfigured: true,
  billingMode: "credits",
  models: [image],
};

test("media status preserves explicit prices, offline states and disabled generation", () => {
  assert.deepEqual(parseMediaStatus({ ...status, extra: "ignored" }), status);
  const disabled = { ...status, workerOnline: false, models: [] };
  assert.deepEqual(parseMediaStatus(disabled), disabled);
  const selfHosted = {
    ...status,
    billingMode: "self_hosted",
    models: [
      {
        kind: "video",
        model: "clip",
        estimatedCostUsd: 2,
        credits: 0,
        options: null,
        imageEdit: null,
      },
    ],
  };
  assert.deepEqual(parseMediaStatus(selfHosted), selfHosted);
});

test("unverifiable availability or prices cannot enable media generation", () => {
  for (const invalid of [
    null,
    {},
    { ...status, workerOnline: "false" },
    { ...status, storageConfigured: 1 },
    { ...status, billingMode: "self_hosted" },
    { ...status, models: [image, image] },
  ]) {
    assert.equal(parseMediaStatus(invalid), null);
  }
  for (const change of [
    { credits: 0 },
    { credits: 1.5 },
    { estimatedCostUsd: "0.04" },
    { estimatedCostUsd: Infinity },
    { estimatedCostUsd: -1 },
    { model: " " },
    { options: null },
    { imageEdit: { ...image.imageEdit, credits: 0 } },
    { imageEdit: { ...image.imageEdit, maxSourceImages: 5 } },
  ]) {
    assert.equal(
      parseMediaStatus({ ...status, models: [{ ...image, ...change }] }),
      null,
    );
  }
});

test("reference metadata permits the exact size limit and only supported image formats", () => {
  const asset = {
    objectKey: "tenant/assets/reference",
    bytes: 8 * 1024 * 1024,
    mimeType: "image/png",
  };
  for (const mimeType of ["image/png", "image/jpeg", "image/webp"])
    assert.ok(validSourceImageMetadata("tenant", { ...asset, mimeType }));
  for (const bytes of [0, -1, 1.5, asset.bytes + 1])
    assert.equal(
      validSourceImageMetadata("tenant", { ...asset, bytes }),
      false,
    );
  assert.equal(validSourceImageMetadata("ten", asset), false);
  assert.equal(
    validSourceImageMetadata("tenant", { ...asset, mimeType: "image/gif" }),
    false,
  );
});
