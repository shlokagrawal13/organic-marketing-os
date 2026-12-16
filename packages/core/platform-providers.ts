import { z } from "zod";
import { activityRange, type ActivityRange } from "./platform-activity";

export const providerLabels = {
  primary: "Primary",
  fallback: "Fallback",
  otherText: "Other text AI",
  openai: "OpenAI",
  otherMedia: "Other media",
} as const;
const count = z.int().nonnegative().max(2147483647);
const providerGroup = z
  .strictObject({
    provider: z.enum(
      Object.keys(providerLabels) as (keyof typeof providerLabels)[],
    ),
    total: count.positive(),
    succeeded: count,
    failed: count,
    unknown: count,
    canceled: count,
    inProgress: count,
    unpriced: count,
    costUsd: z.number().nonnegative().nullable(),
  })
  .refine(
    (r) =>
      r.total ===
        r.succeeded + r.failed + r.unknown + r.canceled + r.inProgress &&
      r.unpriced <= r.total &&
      (r.costUsd === null) === r.unpriced > 0 &&
      (isMedia(r.provider) || (r.inProgress === 0 && r.canceled === 0)),
  );
export function isMedia(provider: keyof typeof providerLabels) {
  return provider === "openai" || provider === "otherMedia";
}
export const providerReport = z.strictObject({
  readOnly: z.literal(true),
  range: activityRange,
  groups: z
    .array(providerGroup)
    .max(Object.keys(providerLabels).length)
    .refine(
      (rows) => new Set(rows.map((r) => r.provider)).size === rows.length,
    ),
});
export function parseProviders(raw: unknown, range: ActivityRange) {
  const report = providerReport.parse(raw);
  if (report.range.start !== range.start || report.range.end !== range.end)
    throw Error("Provider dates differ from requested dates");
  return report.groups;
}
