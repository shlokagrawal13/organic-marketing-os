export class GrowthClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GrowthClientError";
  }
}

export type GrowthErrorSurface =
  | "list"
  | "listMore"
  | "detail"
  | "save"
  | "transition"
  | "observations"
  | "observationsMore"
  | "observationSubmit"
  | "comparison"
  | "sources"
  | "sourcesMore"
  | "history"
  | "historyMore"
  | "recommendations"
  | "recommendationsMore"
  | "recommendationPropose"
  | "recommendationReview"
  | "evidence";

export interface SafeGrowthErrorResult {
  message: string;
  uncertainWrite: boolean;
  conflict: boolean;
  expiredCursor: boolean;
  accessLost: boolean;
  retryable: boolean;
}

const WRITE_SURFACES = new Set<GrowthErrorSurface>([
  "save",
  "transition",
  "observationSubmit",
  "recommendationPropose",
  "recommendationReview",
]);

const PAGED_SURFACES = new Set<GrowthErrorSurface>([
  "listMore",
  "observationsMore",
  "sourcesMore",
  "historyMore",
  "recommendationsMore",
]);

const READ_FALLBACK_MESSAGES: Record<GrowthErrorSurface, string> = {
  list: "Could not load experiments. Please try again.",
  listMore:
    "Could not load more experiments. Your loaded list is still intact.",
  detail: "Could not load experiment detail. Please try again.",
  save: "Could not save experiment changes. Your draft is still intact.",
  transition:
    "Could not update experiment status. Refresh the latest revision before trying again.",
  observations: "Could not load observations. Please try again.",
  observationsMore:
    "Could not load more observations. Your loaded evidence is still intact.",
  observationSubmit:
    "Could not record this observation. Your entries are still intact.",
  comparison: "Could not load comparison metrics. Please try again.",
  sources: "Could not load eligible internal sources. Please try again.",
  sourcesMore:
    "Could not load more internal sources. Your loaded options and draft are still intact.",
  history: "Could not load audit history. Please try again.",
  historyMore:
    "Could not load more audit history. Your loaded entries are still intact.",
  recommendations: "Could not load recommendations. Please try again.",
  recommendationsMore:
    "Could not load more recommendations. Your loaded items are still intact.",
  recommendationPropose:
    "Could not propose this recommendation. Your draft is still intact.",
  recommendationReview:
    "Could not submit this review decision. Your review notes are still intact.",
  evidence: "Could not load supporting evidence. Please try again.",
};

const CONFLICT_MESSAGES: Partial<Record<GrowthErrorSurface, string>> = {
  save: "This experiment changed elsewhere. Reload the latest revision before saving again.",
  transition:
    "This experiment changed elsewhere. Reload the latest revision before updating status.",
  observationSubmit:
    "This observation conflicts with an existing record, overlapping window, or reused source. Refresh observations before retrying.",
  recommendationPropose:
    "This recommendation could not be created because the experiment changed elsewhere. Refresh before trying again.",
  recommendationReview:
    "Recommendation changed elsewhere. Latest revision has been reloaded.",
};

function readHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" && Number.isInteger(status)
    ? status
    : undefined;
}

function isTimeoutOrNetworkFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (
    error &&
    typeof error === "object" &&
    "name" in error &&
    (error as { name?: unknown }).name === "TimeoutError"
  ) {
    return true;
  }
  return false;
}

function indicatesCursorErrorInternally(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /\bcursor\b/i.test(message);
}

export function isWriteSurface(surface: GrowthErrorSurface): boolean {
  return WRITE_SURFACES.has(surface);
}

export function toSafeGrowthError(
  error: unknown,
  surface: GrowthErrorSurface,
): SafeGrowthErrorResult {
  if (error instanceof GrowthClientError) {
    return {
      message: error.message,
      uncertainWrite: false,
      conflict: false,
      expiredCursor: false,
      accessLost: false,
      retryable: true,
    };
  }

  const status = readHttpStatus(error);
  const write = isWriteSurface(surface);

  if (status === 401 || status === 403 || status === 404) {
    return {
      message:
        "Growth data is no longer available. Check your access and reopen Growth & experiments.",
      uncertainWrite: false,
      conflict: false,
      expiredCursor: false,
      accessLost: true,
      retryable: false,
    };
  }

  if (status === 409) {
    return {
      message:
        CONFLICT_MESSAGES[surface] ??
        "This record changed elsewhere. Refresh the latest data before trying again.",
      uncertainWrite: false,
      conflict: true,
      expiredCursor: false,
      accessLost: false,
      retryable: false,
    };
  }

  if (status === 429) {
    return {
      message:
        "Too many requests right now. Please wait a moment and try again.",
      uncertainWrite: false,
      conflict: false,
      expiredCursor: false,
      accessLost: false,
      retryable: !write,
    };
  }

  if (status === 400) {
    if (PAGED_SURFACES.has(surface) && indicatesCursorErrorInternally(error)) {
      return {
        message:
          "Pagination cursor expired or no longer matches these filters. Reload from the first page.",
        uncertainWrite: false,
        conflict: false,
        expiredCursor: true,
        accessLost: false,
        retryable: true,
      };
    }
    if (write) {
      return {
        message:
          "Could not save because one or more fields were rejected. Review your entries and try again.",
        uncertainWrite: false,
        conflict: false,
        expiredCursor: false,
        accessLost: false,
        retryable: false,
      };
    }
    return {
      message:
        "Could not load with the current filters. Reset filters or try again.",
      uncertainWrite: false,
      conflict: false,
      expiredCursor: false,
      accessLost: false,
      retryable: true,
    };
  }

  if (
    write &&
    (status === undefined ||
      status === 408 ||
      status >= 500 ||
      isTimeoutOrNetworkFailure(error))
  ) {
    return {
      message:
        "Could not confirm whether this change was saved. Do not resubmit blindly — refresh the latest data first to check its current status.",
      uncertainWrite: true,
      conflict: false,
      expiredCursor: false,
      accessLost: false,
      retryable: false,
    };
  }

  if (status === 422 && write) {
    return {
      message:
        "Could not save because one or more fields were rejected. Review your entries and try again.",
      uncertainWrite: false,
      conflict: false,
      expiredCursor: false,
      accessLost: false,
      retryable: false,
    };
  }

  return {
    message: READ_FALLBACK_MESSAGES[surface],
    uncertainWrite: false,
    conflict: false,
    expiredCursor: false,
    accessLost: false,
    retryable: true,
  };
}
