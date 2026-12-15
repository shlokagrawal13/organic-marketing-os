import { z } from "zod";

const count = z.int().nonnegative();

// Only keep fields displayed by the read-only platform view.
const summary = z.object({
  readOnly: z.literal(true),
  generatedAt: z.iso.datetime(),
  totals: z
    .object({
      organizations: count,
      erasedOrganizations: count,
      organizationsWithActiveLegalHold: count,
      users: count,
      verifiedUsers: count,
      unverifiedUsers: count,
      activeMemberships: count,
      subscriptions: z.object({ total: count, active: count }),
      credits: z.object({ totalAvailable: count, totalReserved: count }),
      jobs: z.object({ ai: count, render: count, media: count }),
    })
    .refine(
      (t) =>
        t.erasedOrganizations <= t.organizations &&
        t.organizationsWithActiveLegalHold <= t.organizations &&
        t.verifiedUsers + t.unverifiedUsers === t.users &&
        t.subscriptions.active <= t.subscriptions.total,
    ),
});

export function parsePlatformSummary(raw: unknown) {
  return summary.parse(raw);
}
