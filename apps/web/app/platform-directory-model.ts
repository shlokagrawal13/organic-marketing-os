import { checkPlatformPage } from "./platform-operations-model";
import { z } from "zod";
import {
  MAX_MEMBER_OVERVIEW_ITEMS,
  MAX_PLATFORM_OVERVIEW_TAKE,
} from "../../../packages/core/platform-admin";

export type Directory = "organizations" | "users";
export const searchLimit = 120;

export function directoryPath(kind: Directory, search: string, filter: string) {
  const params = new URLSearchParams({ take: "20" });
  const term = search.trim();
  if (term) params.set("search", term);
  if (filter === "true" || filter === "false")
    params.set(kind === "organizations" ? "erased" : "verified", filter);
  return "/platform/overview/" + kind + "?" + params;
}

// Project only visible fields. In particular, previews of users' memberships
// returned with the list never enter state. Details require a fresh guarded read.
const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const identity = z.object({ id: z.uuid(), name: z.string() });
const organization = identity.extend({
  timezone: z.string(),
  erased: z.boolean(),
  activeLegalHold: z.boolean(),
  counts: z.object({ members: count }),
});
const user = identity.extend({
  email: z.string(),
  verified: z.boolean(),
  membershipCount: count,
});
const paging = z.object({
  take: count.min(1).max(MAX_PLATFORM_OVERVIEW_TAKE),
  totalCount: count,
  nextCursor: z.uuid().nullable(),
});
const organizations = paging.extend({
  items: z.array(organization).max(MAX_PLATFORM_OVERVIEW_TAKE),
});
const users = paging.extend({
  items: z.array(user).max(MAX_PLATFORM_OVERVIEW_TAKE),
});
export function parseDirectoryPage(
  kind: Directory,
  raw: unknown,
  filter = "",
  cursors: readonly string[] = [],
  expectedTake?: number,
) {
  const page =
    kind === "organizations" ? organizations.parse(raw) : users.parse(raw);
  checkPlatformPage(page.items, page.nextCursor, cursors, page.take);
  if (
    (expectedTake !== undefined && page.take !== expectedTake) ||
    (filter &&
      page.items.some(
        (row) =>
          String("verified" in row ? row.verified : row.erased) !== filter,
      ))
  )
    throw new Error("Invalid directory page.");
  return page;
}
export type DirectoryPage = ReturnType<typeof parseDirectoryPage>;

const membership = z.object({
  role: z.enum(["OWNER", "ADMIN", "EDITOR", "CREATOR", "ANALYST", "CLIENT"]),
  joinedAt: timestamp,
});
const organizationResponse = z.object({
  organization: organization.extend({
    createdAt: timestamp,
    legalHold: z.object({ updatedAt: timestamp.nullable() }),
    pendingInvitationCount: count,
    credits: z.object({ available: z.number().int(), reserved: count }),
    subscription: z
      .object({ planName: z.string(), status: z.string() })
      .nullable(),
    counts: organization.shape.counts
      .extend({
        contentItems: count,
        campaigns: count,
        assets: count,
        activeSocialConnections: count,
        locallyEligibleYoutubeConnections: count,
        renderJobs: count,
        aiJobs: count,
        mediaGenerations: count,
      })
      .refine(
        (counts) =>
          counts.locallyEligibleYoutubeConnections <=
          counts.activeSocialConnections,
      ),
    memberListTruncated: z.boolean(),
    members: z
      .array(
        membership.extend({
          userId: z.uuid(),
          name: z.string(),
          email: z.string(),
          verified: z.boolean(),
        }),
      )
      .max(MAX_MEMBER_OVERVIEW_ITEMS),
  }),
});
const userResponse = z.object({
  user: user.extend({
    createdAt: timestamp,
    verifiedAt: timestamp.nullable(),
    platformAdminConfigured: z.boolean(),
    platformAdminEligible: z.boolean(),
    activeSessionCount: count,
    membershipsTruncated: z.boolean(),
    memberships: z
      .array(
        membership.extend({
          organizationId: z.uuid(),
          organizationName: z.string(),
          organizationErased: z.boolean(),
        }),
      )
      .max(MAX_MEMBER_OVERVIEW_ITEMS),
  }),
});

export function parseDirectoryDetail(
  kind: Directory,
  id: string,
  raw: unknown,
) {
  const detail =
    kind === "organizations"
      ? ({ kind, data: organizationResponse.parse(raw).organization } as const)
      : ({ kind, data: userResponse.parse(raw).user } as const);
  if (detail.data.id !== id) throw new Error("Unexpected directory record.");
  return detail;
}
export type DirectoryDetail = ReturnType<typeof parseDirectoryDetail>;
