import { z } from "zod";

const day = z.iso.date().refine((value) => value >= "0001-01-01");
const ms = 86400000;
export const utcDay = (time = Date.now()) =>
  new Date(time).toISOString().slice(0, 10);
export const activityRange = z
  .strictObject({ start: day, end: day })
  .refine(
    ({ start, end }) =>
      start <= end &&
      end <= utcDay() &&
      Date.parse(end) - Date.parse(start) < 90 * ms,
    "Select 1 to 90 UTC days through today.",
  );
export type ActivityRange = z.infer<typeof activityRange>;
export function recentDays(count: 7 | 30 | 90): ActivityRange {
  const now = Date.now();
  return { start: utcDay(now - (count - 1) * ms), end: utcDay(now) };
}
const count = z.int().nonnegative();
const response = z.strictObject({
  readOnly: z.literal(true),
  days: z
    .array(
      z.strictObject({
        day,
        users: count,
        organizations: count,
        content: count,
      }),
    )
    .min(1)
    .max(90),
});
export function parseActivity(raw: unknown, { start, end }: ActivityRange) {
  const { days } = response.parse(raw);
  if (
    days.length !== 1 + (Date.parse(end) - Date.parse(start)) / ms ||
    days.some((row, i) => row.day !== utcDay(Date.parse(start) + i * ms))
  )
    throw Error("Activity dates do not match the requested period");
  return days;
}
