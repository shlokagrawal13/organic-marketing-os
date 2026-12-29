import {
  hasForbiddenChannelKeys,
  isValidStrictIsoTimestamp,
  parseSocialChannelList,
  type SocialChannelItem,
} from "./social-channel-helpers";

export const SOCIAL_DIRECTORY_PAGE_SIZE = 50;
export const SOCIAL_DIRECTORY_MAX_PAGE_SIZE = 100;
export const SOCIAL_DIRECTORY_MAX_CURSOR_LEN = 512;

export type SocialChannelDirectoryPage = {
  organizationId: string;
  items: SocialChannelItem[];
  includedItems: SocialChannelItem[];
  missingIncludedIds: string[];
  totalCount: number;
  nonRevokedCount: number;
  locallyEligibleCount: number;
  take: number;
  nextCursor: string | null;
  hasMore: boolean;
  truncated: boolean;
  evaluatedAt: string;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isInvalidChannelCursorError(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  const message =
    typeof (err as { message?: unknown })?.message === "string"
      ? (err as { message: string }).message
      : "";
  return (
    status === 400 &&
    /cursor is no longer valid|Invalid pagination cursor/i.test(message)
  );
}

export function buildSocialDirectoryPath(
  base: string,
  options: {
    take?: number;
    cursor?: string | null;
    includeIds?: string[];
  } = {},
): string {
  const params = new URLSearchParams({ paged: "1" });
  params.set("take", String(options.take ?? SOCIAL_DIRECTORY_PAGE_SIZE));
  if (options.cursor) {
    params.set("cursor", options.cursor);
  }
  const uniqueIds = [...new Set((options.includeIds ?? []).filter(Boolean))];
  if (uniqueIds.length > 0) {
    params.set("includeIds", uniqueIds.join(","));
  }
  return `${base}/social-connections?${params.toString()}`;
}

export function parseSocialChannelDirectoryPage(
  raw: unknown,
  expectedOrganizationId: string,
  options?: {
    expectedTake?: number;
    requestedIncludeIds?: string[];
  },
): SocialChannelDirectoryPage {
  if (!isPlainObject(raw) || hasForbiddenChannelKeys(raw)) {
    throw new Error("Channel directory response was invalid.");
  }
  if (raw.organizationId !== expectedOrganizationId) {
    throw new Error("Channel directory workspace did not match.");
  }
  if (
    !isNonNegativeSafeInt(raw.totalCount) ||
    !isNonNegativeSafeInt(raw.nonRevokedCount) ||
    !isNonNegativeSafeInt(raw.locallyEligibleCount) ||
    raw.locallyEligibleCount > raw.nonRevokedCount ||
    raw.nonRevokedCount > raw.totalCount
  ) {
    throw new Error("Channel directory totals were inconsistent.");
  }
  if (
    !isNonNegativeSafeInt(raw.take) ||
    raw.take < 1 ||
    raw.take > SOCIAL_DIRECTORY_MAX_PAGE_SIZE ||
    (options?.expectedTake !== undefined && raw.take !== options.expectedTake)
  ) {
    throw new Error("Channel directory page size was invalid.");
  }
  if (typeof raw.hasMore !== "boolean" || raw.truncated !== raw.hasMore) {
    throw new Error("Channel directory truncation metadata was invalid.");
  }
  if (!isValidStrictIsoTimestamp(raw.evaluatedAt)) {
    throw new Error("Channel directory evaluation timestamp was invalid.");
  }

  const items = parseSocialChannelList(raw.items, expectedOrganizationId);
  const includedItems = parseSocialChannelList(
    raw.includedItems,
    expectedOrganizationId,
  );
  if (!Array.isArray(raw.missingIncludedIds)) {
    throw new Error("Channel directory lookup metadata was invalid.");
  }
  const missingSeen = new Set<string>();
  const includedSeen = new Set(includedItems.map((item) => item.id));
  const missingIncludedIds: string[] = [];
  for (const id of raw.missingIncludedIds) {
    if (
      typeof id !== "string" ||
      id.length === 0 ||
      id.length > 128 ||
      !/^\S+$/.test(id) ||
      missingSeen.has(id) ||
      includedSeen.has(id)
    ) {
      throw new Error("Channel directory lookup metadata was invalid.");
    }
    missingSeen.add(id);
    missingIncludedIds.push(id);
  }
  const requested = new Set(options?.requestedIncludeIds);
  if (requested.size !== includedSeen.size + missingSeen.size) {
    throw new Error("Channel directory lookup response was inconsistent.");
  }
  for (const reqId of requested) {
    if (!includedSeen.has(reqId) && !missingSeen.has(reqId)) {
      throw new Error("Channel directory lookup response was incomplete.");
    }
  }

  // The page and explicit lookups come from one snapshot. Both lists have
  // already been projected to the same ordered set of public fields.
  const pageById = new Map(items.map((item) => [item.id, item]));
  for (const item of items) {
    if (missingSeen.has(item.id)) {
      throw new Error("Channel directory lookup contradicted the page.");
    }
  }
  for (const item of includedItems) {
    const visible = pageById.get(item.id);
    if (visible && JSON.stringify(visible) !== JSON.stringify(item)) {
      throw new Error("Channel directory returned conflicting metadata.");
    }
  }
  const uniqueCount = mergeUniqueChannels(
    items,
    includedItems,
    expectedOrganizationId,
  ).merged.length;
  if (items.length > raw.take || uniqueCount > raw.totalCount) {
    throw new Error("Channel directory page exceeded declared bounds.");
  }

  let nextCursor: string | null = null;
  if (raw.hasMore) {
    if (
      items.length !== raw.take ||
      items.length >= raw.totalCount ||
      typeof raw.nextCursor !== "string" ||
      raw.nextCursor.length === 0 ||
      raw.nextCursor.length > SOCIAL_DIRECTORY_MAX_CURSOR_LEN ||
      !/^[A-Za-z0-9_-]+$/.test(raw.nextCursor)
    ) {
      throw new Error("Channel directory continuation cursor was invalid.");
    }
    nextCursor = raw.nextCursor;
  } else if (raw.nextCursor !== null) {
    throw new Error("Channel directory returned an unexpected cursor.");
  }

  return {
    organizationId: expectedOrganizationId,
    items,
    includedItems,
    missingIncludedIds,
    totalCount: raw.totalCount,
    nonRevokedCount: raw.nonRevokedCount,
    locallyEligibleCount: raw.locallyEligibleCount,
    take: raw.take,
    nextCursor,
    hasMore: raw.hasMore,
    truncated: raw.truncated,
    evaluatedAt: raw.evaluatedAt,
  };
}

export function mergeUniqueChannels(
  existing: SocialChannelItem[],
  incoming: SocialChannelItem[],
  expectedOrganizationId: string,
  options?: { requireNewRowWhenNonEmpty?: boolean },
): { merged: SocialChannelItem[]; addedCount: number; repeatedCount: number } {
  const byId = new Map<string, SocialChannelItem>();
  const externalToId = new Map<string, string>();
  for (const row of existing) {
    if (row.organizationId !== expectedOrganizationId) {
      throw new Error("Channel workspace mismatch.");
    }
    byId.set(row.id, row);
    externalToId.set(`${row.provider}:${row.externalAccountId}`, row.id);
  }
  let addedCount = 0;
  let repeatedCount = 0;
  for (const row of incoming) {
    if (row.organizationId !== expectedOrganizationId) {
      throw new Error("Channel workspace mismatch.");
    }
    const extKey = `${row.provider}:${row.externalAccountId}`;
    const existingExtId = externalToId.get(extKey);
    if (existingExtId && existingExtId !== row.id) {
      throw new Error("Channel page contained duplicate account identity.");
    }
    const previous = byId.get(row.id);
    if (previous) {
      if (options?.requireNewRowWhenNonEmpty) {
        throw new Error("Channel page repeated already loaded entries.");
      }
      if (
        previous.provider !== row.provider ||
        previous.externalAccountId !== row.externalAccountId
      ) {
        throw new Error("Channel account identity changed.");
      }
      repeatedCount += 1;
      byId.set(row.id, row);
      continue;
    }
    byId.set(row.id, row);
    externalToId.set(extKey, row.id);
    addedCount += 1;
  }
  return { merged: [...byId.values()], addedCount, repeatedCount };
}
