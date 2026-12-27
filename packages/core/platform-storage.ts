import { z } from "zod";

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
