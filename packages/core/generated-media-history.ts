export const MEDIA_GENERATION_STATES = [
  "QUEUED",
  "SUBMITTING",
  "PENDING",
  "OUTPUT_READY",
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
  "UNKNOWN",
] as const;

export type MediaGenerationStateFilter =
  (typeof MEDIA_GENERATION_STATES)[number];

export const MEDIA_GENERATION_KINDS = ["image", "video", "voice"] as const;
export type MediaGenerationKindFilter = (typeof MEDIA_GENERATION_KINDS)[number];

export const MEDIA_HISTORY_DEFAULT_TAKE = 50;
export const MEDIA_HISTORY_MAX_TAKE = 100;
export const MEDIA_HISTORY_CURSOR_TTL_MS = 30 * 60 * 1000;

export const FORBIDDEN_GENERATION_KEYS = new Set([
  "providerJobId",
  "providerRequestId",
  "outputKey",
  "runToken",
  "heartbeatAt",
  "requestHash",
  "configuration",
]);

export class MediaHistoryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaHistoryValidationError";
  }
}

export interface ParsedMediaHistoryQuery {
  skip: number;
  take: number;
  cursor?: string;
  state?: MediaGenerationStateFilter;
  kind?: MediaGenerationKindFilter;
}

const POSITIVE_INT_RE = /^\d+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUuidString(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isMediaGenerationState(
  value: unknown,
): value is MediaGenerationStateFilter {
  return (
    typeof value === "string" &&
    (MEDIA_GENERATION_STATES as readonly string[]).includes(value)
  );
}

export function isMediaGenerationKind(
  value: unknown,
): value is MediaGenerationKindFilter {
  return (
    typeof value === "string" &&
    (MEDIA_GENERATION_KINDS as readonly string[]).includes(value)
  );
}

function asSingleOptionalString(
  raw: unknown,
  label: string,
): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    throw new MediaHistoryValidationError(`Expected a single ${label} filter.`);
  }
  const trimmed = raw.trim();
  return trimmed.length ? trimmed : undefined;
}

export function parseMediaHistoryQuery(
  raw: Record<string, unknown>,
): ParsedMediaHistoryQuery {
  const rawSkip = asSingleOptionalString(raw.skip, "skip");
  let skip = 0;
  if (rawSkip !== undefined) {
    if (!POSITIVE_INT_RE.test(rawSkip)) {
      throw new MediaHistoryValidationError(
        "skip must be a non-negative integer.",
      );
    }
    skip = Number(rawSkip);
    if (!Number.isSafeInteger(skip) || skip < 0) {
      throw new MediaHistoryValidationError(
        "skip must be a non-negative integer.",
      );
    }
  }

  const rawTake = asSingleOptionalString(raw.take, "take");
  let take = MEDIA_HISTORY_DEFAULT_TAKE;
  if (rawTake !== undefined) {
    if (!POSITIVE_INT_RE.test(rawTake)) {
      throw new MediaHistoryValidationError(
        `take must be an integer between 1 and ${MEDIA_HISTORY_MAX_TAKE}.`,
      );
    }
    take = Number(rawTake);
    if (
      !Number.isSafeInteger(take) ||
      take < 1 ||
      take > MEDIA_HISTORY_MAX_TAKE
    ) {
      throw new MediaHistoryValidationError(
        `take must be an integer between 1 and ${MEDIA_HISTORY_MAX_TAKE}.`,
      );
    }
  }

  const rawState = asSingleOptionalString(raw.state, "state");
  let state: MediaGenerationStateFilter | undefined;
  if (rawState !== undefined) {
    if (!isMediaGenerationState(rawState)) {
      throw new MediaHistoryValidationError("Unsupported generation status.");
    }
    state = rawState;
  }

  const rawKind = asSingleOptionalString(raw.kind, "kind");
  let kind: MediaGenerationKindFilter | undefined;
  if (rawKind !== undefined) {
    if (!isMediaGenerationKind(rawKind)) {
      throw new MediaHistoryValidationError("Unsupported generation type.");
    }
    kind = rawKind;
  }

  const cursor = asSingleOptionalString(raw.cursor, "cursor");
  if (cursor && cursor.length > 512) {
    throw new MediaHistoryValidationError(
      "History cursor is invalid or does not match the current filters.",
    );
  }
  if (cursor && skip !== 0) {
    throw new MediaHistoryValidationError(
      "Cannot combine cursor with non-zero skip.",
    );
  }

  return {
    skip,
    take,
    ...(cursor ? { cursor } : {}),
    ...(state ? { state } : {}),
    ...(kind ? { kind } : {}),
  };
}
