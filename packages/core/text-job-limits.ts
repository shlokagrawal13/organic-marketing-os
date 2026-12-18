import { z } from "zod";

const defaultDaily = 50;
const pending = 5;
export const textJobLimitsSchema = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("default"),
    dailyJobs: z.literal(defaultDaily),
    pendingJobs: z.literal(pending),
  }),
  z.strictObject({
    source: z.literal("configured"),
    dailyJobs: z.number().int().nonnegative(),
    pendingJobs: z.literal(pending),
  }),
  z.strictObject({
    source: z.literal("invalid"),
    dailyJobs: z.literal(0),
    pendingJobs: z.literal(pending),
  }),
]);

export function textJobLimits(
  raw: string | undefined,
): z.infer<typeof textJobLimitsSchema> {
  if (raw === undefined)
    return { source: "default", dailyJobs: defaultDaily, pendingJobs: pending };
  const value = raw.trim();
  const dailyJobs = Number(value);
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(dailyJobs))
    return { source: "invalid", dailyJobs: 0, pendingJobs: pending };
  return { source: "configured", dailyJobs, pendingJobs: pending };
}
