import { z } from "zod";
import { reportEndQuery, utcMonthStarts } from "./platform-activity";

export const storageKinds = [
  "assets",
  "archived",
  "renders",
  "cache",
  "thumbnails",
  "captions",
  "staged",
] as const;
export type StorageKind = (typeof storageKinds)[number];
const count = z.int().nonnegative().max(2147483647);
const group = z
  .strictObject({
    references: count,
    unknown: count,
    // A PostgreSQL sum of Int file sizes can exceed Number.MAX_SAFE_INTEGER.
    bytes: z.string().regex(/^(0|[1-9][0-9]{0,18})$/),
  })
  .refine(
    (row) =>
      row.unknown <= row.references &&
      /^\d{1,19}$/.test(row.bytes) &&
      BigInt(row.bytes) <=
        BigInt(row.references - row.unknown) * BigInt(2147483647),
  );
export const storageReport = z
  .strictObject({
    readOnly: z.literal(true),
    groups: z.record(z.enum(storageKinds), group),
  })
  .refine(({ groups }) =>
    [groups.thumbnails, groups.captions, groups.staged].every(
      (g) => g.unknown === g.references,
    ),
  );

export function parseStorageReport(raw: unknown) {
  const { groups } = storageReport.parse(raw);
  const rows = storageKinds.map((kind) => ({
    ...groups[kind],
    kind,
    bytes: BigInt(groups[kind].bytes),
  }));
  const total = rows.reduce(
    (sum, g) => ({
      references: sum.references + g.references,
      unknown: sum.unknown + g.unknown,
      bytes: sum.bytes + g.bytes,
    }),
    { references: 0, unknown: 0, bytes: BigInt(0) },
  );
  return { rows, total };
}

// Every column is a fixed key or an unsigned integer from the strict report.
// A blank byte count denotes references with no measured sizes.
export function storageCsv(raw: unknown) {
  const { rows } = parseStorageReport(raw);
  return [
    "kind,references,measured,missing_sizes,known_bytes",
    ...rows.map(({ kind, references, unknown, bytes }) =>
      [
        kind,
        references,
        references - unknown,
        unknown,
        references > 0 && references === unknown ? "" : bytes.toString(),
      ].join(","),
    ),
    "",
  ].join("\r\n");
}

const assetMonth = group
  .safeExtend({ month: z.iso.date(), archived: count })
  .refine((row) => row.archived <= row.references);
const assetMonths = reportEndQuery.extend({
  readOnly: z.literal(true),
  months: z.array(assetMonth).min(1).max(12),
});

export function parseAssetMonths(raw: unknown, end: string) {
  const report = assetMonths.parse(raw);
  const starts = utcMonthStarts(report.end);
  if (
    report.end !== end ||
    report.months.length !== starts.length ||
    report.months.some((row, i) => row.month !== starts[i])
  )
    throw Error("Unexpected asset months.");
  return report.months;
}

export function assetMonthsCsv(raw: unknown, end: string) {
  return [
    "month_utc,through_utc,retained_assets,archived_now,missing_sizes,known_bytes",
    ...parseAssetMonths(raw, end).map((row) =>
      [
        row.month.slice(0, 7),
        end,
        row.references,
        row.archived,
        row.unknown,
        row.references && row.references === row.unknown ? "" : row.bytes,
      ].join(","),
    ),
    "",
  ].join("\r\n");
}
