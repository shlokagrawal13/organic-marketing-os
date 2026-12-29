import test from "node:test";
import assert from "node:assert/strict";
import {
  storageKinds,
  parseAssetMonths,
  assetMonthsCsv,
  storageCsv,
  parseStorageReport,
  storageReport,
} from "../packages/core/platform-storage";
function fixture() {
  const groups = Object.fromEntries(
    storageKinds.map((k) => [k, { references: 0, unknown: 0, bytes: "0" }]),
  );
  return { readOnly: true, groups };
}
test("storage retains integer precision and separates missing sizes from known zero", () => {
  const report = fixture();
  report.groups.assets = {
    references: 5000000,
    unknown: 0,
    bytes: "9007199254740993",
  };
  report.groups.renders = { references: 2, unknown: 1, bytes: "0" };
  report.groups.captions = { references: 1, unknown: 1, bytes: "0" };
  report.groups.cache = { references: 1, unknown: 0, bytes: "2" };
  assert.deepEqual(parseStorageReport(report).total, {
    references: 5000004,
    unknown: 2,
    bytes: BigInt("9007199254740995"),
  });
});
test("storage rejects missing groups, extra fields and impossible amounts", () => {
  const data = fixture();
  const { assets, ...rest } = data.groups;
  for (const wrong of [
    { ...data, groups: rest },
    { ...data, objectKey: "hidden" },
    { ...data, readOnly: false },
    {
      ...data,
      groups: { ...data.groups, thumbnails: { ...assets, references: 1 } },
    },
    ...[
      { unknown: 1 },
      { bytes: "1" },
      { bytes: "01" },
      { bytes: "-1" },
      { bytes: "1.2" },
      { bytes: "NaN" },
      { bytes: 2 },
      { requestKey: "hidden" },
    ].map((x) => ({
      ...data,
      groups: { ...rest, assets: { ...assets, ...x } },
    })),
  ])
    assert.equal(storageReport.safeParse(wrong).success, false);
});

test("storage CSV preserves exact integers and distinguishes unmeasured, empty and zero-byte groups", () => {
  const report = fixture();
  report.groups.assets = {
    references: 5000000,
    unknown: 0,
    bytes: "9007199254740993",
  };
  report.groups.cache = { references: 2, unknown: 1, bytes: "0" };
  report.groups.staged = { references: 3, unknown: 3, bytes: "0" };
  assert.deepEqual(storageCsv(report).split("\r\n"), [
    "kind,references,measured,missing_sizes,known_bytes",
    "assets,5000000,5000000,0,9007199254740993",
    "archived,0,0,0,0",
    "renders,0,0,0,0",
    "cache,2,1,1,0",
    "thumbnails,0,0,0,0",
    "captions,0,0,0,0",
    "staged,3,0,3,",
    "",
  ]);
  assert.throws(() => storageCsv({ ...report, objectKey: "private" }));
  assert.throws(() =>
    storageCsv({
      ...report,
      groups: {
        ...report.groups,
        assets: { ...report.groups.assets, bytes: "=1" },
      },
    }),
  );
});

test("asset month dates, archived counts and exact measured bytes are checked before export", () => {
  const end = "0001-02-03";
  const first = {
    month: "0001-01-01",
    references: 5000000,
    unknown: 0,
    archived: 1,
    bytes: "9007199254740993",
  };
  const last = {
    month: "0001-02-01",
    references: 1,
    unknown: 1,
    archived: 1,
    bytes: "0",
  };
  const raw = { readOnly: true, end, months: [first, last] };
  assert.deepEqual(parseAssetMonths(raw, end), raw.months);
  assert.equal(
    assetMonthsCsv(raw, end),
    "month_utc,through_utc,retained_assets,archived_now,missing_sizes,known_bytes\r\n0001-01,0001-02-03,5000000,1,0,9007199254740993\r\n0001-02,0001-02-03,1,1,1,\r\n",
  );
  for (const months of [
    [last, first],
    [first, first],
    [first],
    [first, { ...last, archived: 2 }],
    [first, { ...last, bytes: "1" }],
    [first, { ...last, objectKey: "private" }],
  ]) {
    assert.throws(() => assetMonthsCsv({ ...raw, months }, end));
  }
  assert.throws(() => parseAssetMonths(raw, "0001-02-04"));
});
