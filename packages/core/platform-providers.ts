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

const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});
export function providerFailureSummary({
  succeeded,
  failed,
  total,
}: Pick<z.infer<typeof providerGroup>, "succeeded" | "failed" | "total">) {
  const resolved = succeeded + failed;
  const coverage =
    resolved.toLocaleString("en-US") + " of " + total.toLocaleString("en-US");
  if (!resolved)
    return (
      "Failure rate unavailable. No successes or failures recorded (" +
      coverage +
      ")."
    );
  const share = failed / resolved;
  const rate =
    share > 0 && share < 0.001
      ? "<0.1%"
      : share < 1 && share > 0.999
        ? ">99.9%"
        : percent.format(share);
  return (
    "Failure rate: " +
    rate +
    ". Success or failure recorded for " +
    coverage +
    "."
  );
}

type Groups = ReturnType<typeof parseProviders>;
export function compareProviderCosts(current: Groups, previous: Groups) {
  return (
    Object.keys(providerLabels) as (keyof typeof providerLabels)[]
  ).flatMap((provider) => {
    const before = previous.find((row) => row.provider === provider);
    const after = current.find((row) => row.provider === provider);
    if (!before && !after) return [];
    const prior = before?.costUsd;
    const applied = after?.costUsd;
    return [
      {
        label:
          (isMedia(provider) ? "Reported media / " : "Estimated text / ") +
          providerLabels[provider],
        prior,
        applied,
        change: prior == null || applied == null ? null : applied - prior,
      },
    ];
  });
}
