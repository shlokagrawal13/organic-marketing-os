import { z } from "zod";
import { ANALYTICS_ROLES } from "../../../packages/core/analytics";
import {
  ANALYTICS_CONTENT_MAX_EXPORT_GROUPS,
  ANALYTICS_CONTENT_MAX_GROUPS,
  ANALYTICS_CONTENT_UNKNOWN_LABEL,
  CONTENT_OUTCOME_DEFINITION,
  CONTENT_OUTCOMES_CSV_HEADERS,
  compareContentOutcomeMetric,
  computeContentApprovalRate,
  findForbiddenContentOutcomeFields,
  resolveContentOutcomeWindow,
} from "../../../packages/core/analytics-content";

export interface ContentOutcomeExportExpectedScope {
  organizationId: string;
  startDate: string | null;
  endDate: string | null;
  campaignId: string | null;
  comparePrevious: boolean;
}

const MAX_EXPORT_CSV_CHARS = 4_000_000;
const MAX_EXPORT_JSON_CHARS = 6_000_000;
const MAX_EXPORT_CSV_TOTAL_ROWS = 3 + ANALYTICS_CONTENT_MAX_EXPORT_GROUPS; // header + metadata + definition + up to 500 groups

const UNSAFE_CSV_CONTROL_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

const ISO_OFFSET_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const METADATA_NOTES_RE =
  /^generatedAt=([^;]+); role=([A-Z]+); unit=CONTENT_ITEM; status_semantics=CURRENT_WORKFLOW_STATUS; approval_denominator=total-ARCHIVED; groups=(\d+)\/(\d+); omitted_groups=(\d+); excluded_foreign_or_missing_campaign=(\d+); external_analytics_available=false$/;

const GROUP_NOTES_RE =
  /^unknownPlatform=(true|false); unknownFormat=(true|false); current_status_of_created_items=true$/;

const ANALYTICS_ROLE_SET = new Set<string>(ANALYTICS_ROLES);

const EXPECTED_DEFINITION_NOTE = [
  CONTENT_OUTCOME_DEFINITION.summary,
  CONTENT_OUTCOME_DEFINITION.unknownHandling,
  CONTENT_OUTCOME_DEFINITION.externalMetricsNotice,
]
  .join(" ")
  .replace(/\r\n/g, "\n")
  .replace(/\r/g, "\n")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "");

function normalizeScope(
  scopeOrOrgId: string | ContentOutcomeExportExpectedScope,
): ContentOutcomeExportExpectedScope | null {
  if (typeof scopeOrOrgId === "string") {
    return null;
  }
  if (
    !scopeOrOrgId ||
    typeof scopeOrOrgId.organizationId !== "string" ||
    !scopeOrOrgId.organizationId
  ) {
    return null;
  }
  return scopeOrOrgId;
}

function isIsoInstant(value: string): boolean {
  return ISO_OFFSET_RE.test(value) && !Number.isNaN(Date.parse(value));
}

function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  return !Number.isNaN(ta) && !Number.isNaN(tb) && ta === tb;
}

function isUnneutralizedFormulaCell(cell: string): boolean {
  if (/^[=+\-@\t\r]/.test(cell)) return true;
  const stripped = cell.replace(/^[\s\u00A0\uFEFF\u200B-\u200D]+/, "");
  return /^[=+\-@]/.test(stripped);
}

function parseStrictNonNegInt(cell: string): number | null {
  if (!/^(?:0|[1-9]\d*)$/.test(cell)) return null;
  const num = Number(cell);
  return Number.isSafeInteger(num) && num >= 0 ? num : null;
}

function parseStrictSignedInt(cell: string): number | null {
  if (!/^(?:0|-?[1-9]\d*)$/.test(cell)) return null;
  const num = Number(cell);
  return Number.isSafeInteger(num) ? num : null;
}

function parseStrictNonNegPercent(cell: string): number | null {
  if (!/^(?:0|[1-9]\d*)(?:\.\d)?$/.test(cell)) return null;
  const num = Number(cell);
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  if (Object.is(num, -0)) return null;
  return num;
}

function parseStrictSignedPercent(cell: string): number | null {
  if (!/^(?:0|-?(?:0\.\d|[1-9]\d*(?:\.\d)?))$/.test(cell)) return null;
  const num = Number(cell);
  if (!Number.isFinite(num) || Object.is(num, -0)) return null;
  return num;
}

function parseBoundedContentOutcomesCsv(
  text: string,
): { ok: true; rows: string[][] } | { ok: false; error: string } {
  if (text.length > MAX_EXPORT_CSV_CHARS) {
    return { ok: false, error: "Export CSV exceeded allowed size limit." };
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let fieldStarted = false;
  let justClosedQuote = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ",") {
        row.push(cell);
        cell = "";
        fieldStarted = false;
        justClosedQuote = false;
      } else if (ch === "\r") {
        if (text[i + 1] !== "\n") {
          return { ok: false, error: "Export CSV had malformed line endings." };
        }
        i += 1;
        row.push(cell);
        rows.push(row);
        if (rows.length > MAX_EXPORT_CSV_TOTAL_ROWS) {
          return { ok: false, error: "Export CSV exceeded 500-group limit." };
        }
        row = [];
        cell = "";
        fieldStarted = false;
        justClosedQuote = false;
      } else {
        return { ok: false, error: "Export CSV had malformed quoting." };
      }
      continue;
    }

    if (ch === '"') {
      if (fieldStarted) {
        return { ok: false, error: "Export CSV had malformed quoting." };
      }
      inQuotes = true;
      fieldStarted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
      fieldStarted = false;
    } else if (ch === "\r") {
      if (text[i + 1] !== "\n") {
        return { ok: false, error: "Export CSV had malformed line endings." };
      }
      i += 1;
      row.push(cell);
      rows.push(row);
      if (rows.length > MAX_EXPORT_CSV_TOTAL_ROWS) {
        return { ok: false, error: "Export CSV exceeded 500-group limit." };
      }
      row = [];
      cell = "";
      fieldStarted = false;
    } else if (ch === "\n") {
      return { ok: false, error: "Export CSV had malformed line endings." };
    } else {
      cell += ch;
      fieldStarted = true;
    }
  }

  if (inQuotes) {
    return { ok: false, error: "Export CSV had unclosed quoted field." };
  }
  if (fieldStarted || justClosedQuote || row.length > 0) {
    row.push(cell);
    rows.push(row);
    if (rows.length > MAX_EXPORT_CSV_TOTAL_ROWS) {
      return { ok: false, error: "Export CSV exceeded 500-group limit." };
    }
  }
  return { ok: true, rows };
}

function parseCurrentPeriodField(field: string): {
  windowSource: "ALL_TIME" | "START_ONLY" | "END_ONLY" | "EXPLICIT_BOUNDED";
  startDate: string | null;
  endDate: string | null;
} | null {
  if (field === "ALL_TIME") {
    return { windowSource: "ALL_TIME", startDate: null, endDate: null };
  }
  const startOnly = /^(.+)\.\.unbounded \(START_ONLY\)$/.exec(field);
  if (startOnly && isIsoInstant(startOnly[1]!)) {
    return {
      windowSource: "START_ONLY",
      startDate: startOnly[1]!,
      endDate: null,
    };
  }
  const endOnly = /^unbounded\.\.(.+) \(END_ONLY\)$/.exec(field);
  if (endOnly && isIsoInstant(endOnly[1]!)) {
    return {
      windowSource: "END_ONLY",
      startDate: null,
      endDate: endOnly[1]!,
    };
  }
  const bounded = /^(.+)\.\.(.+) \(EXPLICIT_BOUNDED\)$/.exec(field);
  if (bounded && isIsoInstant(bounded[1]!) && isIsoInstant(bounded[2]!)) {
    if (Date.parse(bounded[1]!) > Date.parse(bounded[2]!)) return null;
    return {
      windowSource: "EXPLICIT_BOUNDED",
      startDate: bounded[1]!,
      endDate: bounded[2]!,
    };
  }
  return null;
}

function parsePreviousPeriodField(
  field: string,
  comparisonEnabled: boolean,
  parsedCurrent: {
    windowSource: "ALL_TIME" | "START_ONLY" | "END_ONLY" | "EXPLICIT_BOUNDED";
    startDate: string | null;
    endDate: string | null;
  },
): boolean {
  if (!comparisonEnabled) {
    return field === "comparison-unavailable";
  }
  if (
    parsedCurrent.windowSource !== "EXPLICIT_BOUNDED" ||
    !parsedCurrent.startDate ||
    !parsedCurrent.endDate
  ) {
    return false;
  }
  const m = /^(.+)\.\.(.+) \((\d+) UTC days\)$/.exec(field);
  if (!m || !isIsoInstant(m[1]!) || !isIsoInstant(m[2]!)) return false;
  const days = parseStrictNonNegInt(m[3]!);
  if (days === null || days < 1) return false;
  const expected = resolveContentOutcomeWindow({
    startDate: parsedCurrent.startDate,
    endDate: parsedCurrent.endDate,
    comparePrevious: "true",
  });
  if (!expected.previousWindow) return false;
  return (
    Date.parse(m[1]!) === expected.previousWindow.startAt.getTime() &&
    Date.parse(m[2]!) === expected.previousWindow.endAt.getTime() &&
    days === expected.previousWindow.dayCount
  );
}

function validateCurrentColumns(row: string[]): {
  total: number;
  activeDenominator: number;
  draft: number;
  review: number;
  approved: number;
  archived: number;
} | null {
  const total = parseStrictNonNegInt(row[7]!);
  const activeDenominator = parseStrictNonNegInt(row[8]!);
  const draft = parseStrictNonNegInt(row[9]!);
  const review = parseStrictNonNegInt(row[10]!);
  const approved = parseStrictNonNegInt(row[11]!);
  const archived = parseStrictNonNegInt(row[12]!);
  if (
    total === null ||
    activeDenominator === null ||
    draft === null ||
    review === null ||
    approved === null ||
    archived === null
  ) {
    return null;
  }
  if (draft + review + approved + archived !== total) return null;
  if (activeDenominator !== total - archived) return null;
  const expectedRate = computeContentApprovalRate(approved, activeDenominator);
  const rateCell = row[13]!;
  if (expectedRate === null) {
    if (rateCell !== "") return null;
  } else {
    const parsedRate = parseStrictNonNegPercent(rateCell);
    if (parsedRate === null || parsedRate !== expectedRate) return null;
    if (rateCell !== String(expectedRate)) return null;
  }
  return { total, activeDenominator, draft, review, approved, archived };
}

function validatePreviousAndDeltaColumns(
  row: string[],
  currentTotal: number,
  comparisonEnabled: boolean,
): { prevTotal: number; prevApproved: number } | null {
  if (!comparisonEnabled) {
    if (
      row[14] !== "unavailable" ||
      row[15] !== "unavailable" ||
      row[16] !== "unavailable" ||
      row[17] !== "unavailable" ||
      row[18] !== "UNAVAILABLE" ||
      row[19] !== "unavailable"
    ) {
      return null;
    }
    return { prevTotal: 0, prevApproved: 0 };
  }
  const prevTotal = parseStrictNonNegInt(row[14]!);
  const prevApproved = parseStrictNonNegInt(row[15]!);
  if (prevTotal === null || prevApproved === null || prevApproved > prevTotal) {
    return null;
  }
  // CSV omits previous_active_denominator (total - previous_archived), so prove exact bounds.
  const prevRateCell = row[16]!;
  if (prevTotal === 0) {
    if (prevRateCell !== "") return null;
  } else if (prevRateCell === "") {
    if (prevApproved !== 0) return null;
  } else {
    const parsedPrevRate = parseStrictNonNegPercent(prevRateCell);
    if (parsedPrevRate === null) return null;
    if (prevApproved === 0) {
      if (parsedPrevRate !== 0) return null;
    } else {
      const minPossibleRate = computeContentApprovalRate(
        prevApproved,
        prevTotal,
      );
      if (
        parsedPrevRate <= 0 ||
        minPossibleRate === null ||
        parsedPrevRate < minPossibleRate
      ) {
        return null;
      }
    }
  }

  const expectedCmp = compareContentOutcomeMetric(currentTotal, prevTotal);
  const delta = parseStrictSignedInt(row[17]!);
  if (
    delta === null ||
    delta !== expectedCmp.delta ||
    row[17] !== String(expectedCmp.delta)
  ) {
    return null;
  }
  if (row[18] !== expectedCmp.baselineStatus) return null;
  if (expectedCmp.percentChange === null) {
    if (row[19] !== "") return null;
  } else {
    const pct = parseStrictSignedPercent(row[19]!);
    if (
      pct === null ||
      pct !== expectedCmp.percentChange ||
      row[19] !== String(expectedCmp.percentChange)
    ) {
      return null;
    }
  }
  return { prevTotal, prevApproved };
}

export function validateExportedContentCsvStrict(
  text: string,
  scopeOrOrgId: string | ContentOutcomeExportExpectedScope,
): { ok: true } | { ok: false; error: string } {
  const scope = normalizeScope(scopeOrOrgId);
  const orgId =
    typeof scopeOrOrgId === "string"
      ? scopeOrOrgId
      : (scope?.organizationId ?? "");

  if (!text.startsWith("\uFEFF")) {
    return { ok: false, error: "Export CSV was missing its UTF-8 BOM." };
  }
  const stripped = text.slice(1);
  if (
    !stripped ||
    stripped.trimStart().startsWith("<") ||
    stripped.trimStart().startsWith("{")
  ) {
    return { ok: false, error: "Export response was not a valid CSV report." };
  }
  if (orgId && stripped.includes(orgId)) {
    return {
      ok: false,
      error: "Export CSV unexpectedly exposed workspace ID.",
    };
  }
  if (scope?.campaignId && stripped.includes(scope.campaignId)) {
    return {
      ok: false,
      error: "Export CSV unexpectedly exposed campaign ID.",
    };
  }

  const parsed = parseBoundedContentOutcomesCsv(stripped);
  if (!parsed.ok) return parsed;
  const { rows } = parsed;

  if (rows.length < 3) {
    return {
      ok: false,
      error: "Export CSV was missing required report rows.",
    };
  }
  const header = rows[0]!;
  if (
    header.length !== CONTENT_OUTCOMES_CSV_HEADERS.length ||
    !CONTENT_OUTCOMES_CSV_HEADERS.every((col, idx) => header[idx] === col)
  ) {
    return {
      ok: false,
      error: "Export CSV header did not match expected schema.",
    };
  }

  const numericCols = new Set([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19]);
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i]!;
    if (row.length !== CONTENT_OUTCOMES_CSV_HEADERS.length) {
      return {
        ok: false,
        error: "Export CSV row width did not match schema.",
      };
    }
    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c]!;
      if (UNSAFE_CSV_CONTROL_CHARS.test(cell)) {
        return {
          ok: false,
          error: "Export CSV contained disallowed control characters.",
        };
      }
      if (!numericCols.has(c) && isUnneutralizedFormulaCell(cell)) {
        return {
          ok: false,
          error: "Export CSV contained an unsafe spreadsheet formula.",
        };
      }
    }
  }

  const meta = rows[1]!;
  const def = rows[2]!;
  const groupRows = rows.slice(3);

  if (meta[0] !== "metadata" || def[0] !== "definition") {
    return {
      ok: false,
      error: "Export CSV record order did not match expected schema.",
    };
  }
  if (meta[1] !== "ALL" || meta[2] !== "ALL") {
    return { ok: false, error: "Export CSV metadata row was invalid." };
  }
  if (meta[3] !== "COMPARISON_ENABLED" && meta[3] !== "COMPARISON_DISABLED") {
    return { ok: false, error: "Export CSV comparison flag was invalid." };
  }
  const comparisonEnabled = meta[3] === "COMPARISON_ENABLED";

  if (meta[20] !== "COMPLETE_ALL_GROUPS" || def[20] !== "COMPLETE_ALL_GROUPS") {
    return {
      ok: false,
      error: "Export CSV completeness metadata was invalid.",
    };
  }

  const currentPeriodStr = meta[4]!;
  const prevPeriodStr = meta[5]!;
  const campaignScope = meta[6]!;
  const parsedCurrent = parseCurrentPeriodField(currentPeriodStr);
  if (
    !parsedCurrent ||
    !parsePreviousPeriodField(prevPeriodStr, comparisonEnabled, parsedCurrent)
  ) {
    return { ok: false, error: "Export CSV period metadata was invalid." };
  }
  if (!campaignScope) {
    return { ok: false, error: "Export CSV campaign scope was missing." };
  }

  if (scope) {
    const expWin = resolveContentOutcomeWindow({
      startDate: scope.startDate ?? undefined,
      endDate: scope.endDate ?? undefined,
      comparePrevious: scope.comparePrevious ? "true" : "false",
    });
    if (
      parsedCurrent.windowSource !== expWin.windowSource ||
      !sameInstant(parsedCurrent.startDate, scope.startDate) ||
      !sameInstant(parsedCurrent.endDate, scope.endDate) ||
      comparisonEnabled !== expWin.comparisonAvailable
    ) {
      return {
        ok: false,
        error: "Export CSV window did not match applied filters.",
      };
    }
    if (!scope.campaignId && campaignScope !== "all-campaigns") {
      return {
        ok: false,
        error: "Export CSV campaign scope did not match applied filters.",
      };
    }
  }

  const metaNotesMatch = METADATA_NOTES_RE.exec(meta[21]!);
  if (!metaNotesMatch) {
    return { ok: false, error: "Export CSV metadata notes were invalid." };
  }
  const [, genAt, role, returnedStr, totalStr, omittedStr, excludedStr] =
    metaNotesMatch;
  if (!isIsoInstant(genAt!) || !ANALYTICS_ROLE_SET.has(role!)) {
    return { ok: false, error: "Export CSV metadata notes were invalid." };
  }
  const returnedCount = parseStrictNonNegInt(returnedStr!);
  const totalCount = parseStrictNonNegInt(totalStr!);
  const omittedCount = parseStrictNonNegInt(omittedStr!);
  const excludedCount = parseStrictNonNegInt(excludedStr!);
  if (
    returnedCount === null ||
    totalCount === null ||
    omittedCount === null ||
    excludedCount === null ||
    omittedCount !== 0 ||
    returnedCount !== totalCount ||
    totalCount > ANALYTICS_CONTENT_MAX_EXPORT_GROUPS ||
    returnedCount !== groupRows.length
  ) {
    return {
      ok: false,
      error: "Export CSV group counts did not match included rows.",
    };
  }

  const metaCurrent = validateCurrentColumns(meta);
  if (!metaCurrent) {
    return { ok: false, error: "Export CSV metadata totals were invalid." };
  }
  const metaPrev = validatePreviousAndDeltaColumns(
    meta,
    metaCurrent.total,
    comparisonEnabled,
  );
  if (!metaPrev) {
    return {
      ok: false,
      error: "Export CSV metadata comparison values were invalid.",
    };
  }

  if (
    def[1] !== "UNIT_AND_SEMANTICS" ||
    def[2] !== "" ||
    def[3] !== "" ||
    def[4] !== currentPeriodStr ||
    def[5] !== prevPeriodStr ||
    def[6] !== campaignScope ||
    def.slice(7, 20).some((cell) => cell !== "") ||
    def[21] !== EXPECTED_DEFINITION_NOTE
  ) {
    return { ok: false, error: "Export CSV definition row was invalid." };
  }

  const seenPlainKeys = new Set<string>();
  let sumTotal = 0;
  let sumActiveDenom = 0;
  let sumDraft = 0;
  let sumReview = 0;
  let sumApproved = 0;
  let sumArchived = 0;
  let sumPrevTotal = 0;
  let sumPrevApproved = 0;

  for (const row of groupRows) {
    if (row[0] !== "group") {
      return {
        ok: false,
        error: "Export CSV record order did not match expected schema.",
      };
    }
    const platform = row[1]!;
    const format = row[2]!;
    const presence = row[3]!;
    if (
      !platform ||
      !format ||
      row[4] !== currentPeriodStr ||
      row[5] !== prevPeriodStr ||
      row[6] !== campaignScope ||
      row[20] !== "COMPLETE_ALL_GROUPS"
    ) {
      return { ok: false, error: "Export CSV group row scope was invalid." };
    }

    const gNotes = GROUP_NOTES_RE.exec(row[21]!);
    if (!gNotes) {
      return { ok: false, error: "Export CSV group notes were invalid." };
    }
    const isUnknownPlatform = gNotes[1] === "true";
    const isUnknownFormat = gNotes[2] === "true";
    if (isUnknownPlatform && platform !== ANALYTICS_CONTENT_UNKNOWN_LABEL) {
      return {
        ok: false,
        error: "Export CSV unknown platform label mismatch.",
      };
    }
    if (isUnknownFormat && format !== ANALYTICS_CONTENT_UNKNOWN_LABEL) {
      return { ok: false, error: "Export CSV unknown format label mismatch." };
    }

    // Preserve formula-neutralized label collisions (e.g. "=Foo" and "'=Foo" both serialize as "'=Foo"),
    // while strictly rejecting duplicate plain display-key tuples.
    const identityKey = JSON.stringify([
      isUnknownPlatform,
      platform,
      isUnknownFormat,
      format,
    ]);
    const hasNeutralizedCollisionRisk =
      platform.startsWith("'") || format.startsWith("'");
    if (!hasNeutralizedCollisionRisk) {
      if (seenPlainKeys.has(identityKey)) {
        return {
          ok: false,
          error: "Export CSV contained duplicate group rows.",
        };
      }
      seenPlainKeys.add(identityKey);
    }

    const curr = validateCurrentColumns(row);
    if (!curr) {
      return { ok: false, error: "Export CSV group counts were invalid." };
    }
    const prev = validatePreviousAndDeltaColumns(
      row,
      curr.total,
      comparisonEnabled,
    );
    if (!prev) {
      return { ok: false, error: "Export CSV group comparison was invalid." };
    }

    if (!comparisonEnabled) {
      if (presence !== "COMPARISON_UNAVAILABLE") {
        return {
          ok: false,
          error: "Export CSV group presence flag was invalid.",
        };
      }
    } else {
      const expectedPresence =
        curr.total > 0 && prev.prevTotal > 0
          ? "BOTH"
          : curr.total > 0
            ? "CURRENT_ONLY"
            : prev.prevTotal > 0
              ? "PREVIOUS_ONLY"
              : null;
      if (!expectedPresence || presence !== expectedPresence) {
        return {
          ok: false,
          error: "Export CSV group presence did not match counts.",
        };
      }
    }

    sumTotal += curr.total;
    sumActiveDenom += curr.activeDenominator;
    sumDraft += curr.draft;
    sumReview += curr.review;
    sumApproved += curr.approved;
    sumArchived += curr.archived;
    sumPrevTotal += prev.prevTotal;
    sumPrevApproved += prev.prevApproved;
  }

  if (
    sumTotal !== metaCurrent.total ||
    sumActiveDenom !== metaCurrent.activeDenominator ||
    sumDraft !== metaCurrent.draft ||
    sumReview !== metaCurrent.review ||
    sumApproved !== metaCurrent.approved ||
    sumArchived !== metaCurrent.archived
  ) {
    return {
      ok: false,
      error: "Export CSV group totals did not reconcile with metadata.",
    };
  }
  if (
    comparisonEnabled &&
    (sumPrevTotal !== metaPrev.prevTotal ||
      sumPrevApproved !== metaPrev.prevApproved)
  ) {
    return {
      ok: false,
      error: "Export CSV prior totals did not reconcile with metadata.",
    };
  }

  return { ok: true };
}

const nonNegInt = z.number().int().nonnegative().safe();
const isoString = z
  .string()
  .refine(isIsoInstant, "Expected ISO datetime with offset.");

const bucketSchema = z
  .object({
    total: nonNegInt,
    activeDenominator: nonNegInt,
    byStatus: z
      .object({
        DRAFT: nonNegInt,
        REVIEW: nonNegInt,
        APPROVED: nonNegInt,
        ARCHIVED: nonNegInt,
      })
      .strict(),
    approvalRatePercent: z.number().finite().min(0).max(100).nullable(),
  })
  .strict();

const metricComparisonSchema = z
  .object({
    current: nonNegInt,
    previous: nonNegInt,
    delta: z.number().int().safe(),
    percentChange: z.number().finite().nullable(),
    baselineStatus: z.enum(["ZERO_BASELINE", "NON_ZERO_BASELINE"]),
  })
  .strict();

const comparisonPairSchema = z
  .object({
    total: metricComparisonSchema,
    approved: metricComparisonSchema,
  })
  .strict();

const groupSchema = z
  .object({
    platform: z.string().min(1),
    format: z.string().min(1),
    isUnknownPlatform: z.boolean(),
    isUnknownFormat: z.boolean(),
    presence: z.enum([
      "CURRENT_ONLY",
      "PREVIOUS_ONLY",
      "BOTH",
      "COMPARISON_UNAVAILABLE",
    ]),
    current: bucketSchema,
    previous: bucketSchema.nullable(),
    comparison: comparisonPairSchema.nullable(),
  })
  .strict();

const exportJsonSchema = z
  .object({
    schemaVersion: z.literal(1),
    report: z.literal("content_outcomes_by_platform_and_format"),
    readOnly: z.literal(true),
    externalAnalyticsAvailable: z.literal(false),
    generatedAt: isoString,
    role: z.enum(ANALYTICS_ROLES),
    completeness: z.literal("COMPLETE_ALL_GROUPS"),
    definition: z
      .object({
        unit: z.literal(CONTENT_OUTCOME_DEFINITION.unit),
        groupingFields: z.tuple([z.literal("platform"), z.literal("format")]),
        cohortTimestampField: z.literal(
          CONTENT_OUTCOME_DEFINITION.cohortTimestampField,
        ),
        statusSemantics: z.literal(CONTENT_OUTCOME_DEFINITION.statusSemantics),
        approvalDenominator: z.literal(
          CONTENT_OUTCOME_DEFINITION.approvalDenominator,
        ),
        summary: z.literal(CONTENT_OUTCOME_DEFINITION.summary),
        unknownHandling: z.literal(CONTENT_OUTCOME_DEFINITION.unknownHandling),
        externalMetricsNotice: z.literal(
          CONTENT_OUTCOME_DEFINITION.externalMetricsNotice,
        ),
      })
      .strict(),
    window: z
      .object({
        startDate: isoString.nullable(),
        endDate: isoString.nullable(),
        windowSource: z.enum([
          "ALL_TIME",
          "START_ONLY",
          "END_ONLY",
          "EXPLICIT_BOUNDED",
        ]),
        dayCount: nonNegInt.min(1).nullable(),
      })
      .strict(),
    previousWindow: z
      .object({
        startDate: isoString,
        endDate: isoString,
        dayCount: nonNegInt.min(1),
      })
      .strict()
      .nullable(),
    comparisonAvailable: z.boolean(),
    campaignScope: z.string().min(1),
    totals: z
      .object({
        current: bucketSchema,
        previous: bucketSchema.nullable(),
        comparison: comparisonPairSchema.nullable(),
      })
      .strict(),
    groups: z.array(groupSchema).max(ANALYTICS_CONTENT_MAX_EXPORT_GROUPS),
    dataQuality: z
      .object({
        totalGroupCount: nonNegInt,
        returnedGroupCount: nonNegInt,
        omittedGroupCount: nonNegInt,
        groupsTruncated: z.literal(false),
        omittedCurrentItemCount: nonNegInt,
        omittedPreviousItemCount: nonNegInt.nullable(),
        foreignOrMissingCampaignExcluded: nonNegInt,
        previousForeignOrMissingCampaignExcluded: nonNegInt.nullable(),
        maxGroups: z.literal(ANALYTICS_CONTENT_MAX_GROUPS),
        maxExportGroups: z.literal(ANALYTICS_CONTENT_MAX_EXPORT_GROUPS),
      })
      .strict(),
    reconciliation: z
      .object({
        statusSumsMatchTotal: z.literal(true),
        totalsMatchGroupsOrOmitted: z.literal(true),
        approvalRatesConsistent: z.literal(true),
      })
      .strict(),
    provenance: z
      .object({
        source: z.string().min(1),
        cohortTimestampField: z.string().min(1),
        statusSemantics: z.literal("CURRENT_WORKFLOW_STATUS"),
        snapshotReadAt: isoString,
      })
      .strict(),
  })
  .strict();

function isValidBucket(b: z.infer<typeof bucketSchema>): boolean {
  const sum =
    b.byStatus.DRAFT +
    b.byStatus.REVIEW +
    b.byStatus.APPROVED +
    b.byStatus.ARCHIVED;
  if (sum !== b.total) return false;
  if (b.activeDenominator !== b.total - b.byStatus.ARCHIVED) return false;
  const expectedRate = computeContentApprovalRate(
    b.byStatus.APPROVED,
    b.activeDenominator,
  );
  return b.approvalRatePercent === expectedRate;
}

function isValidComparison(
  cmp: z.infer<typeof comparisonPairSchema>,
  curr: z.infer<typeof bucketSchema>,
  prev: z.infer<typeof bucketSchema>,
): boolean {
  const expTotal = compareContentOutcomeMetric(curr.total, prev.total);
  const expApproved = compareContentOutcomeMetric(
    curr.byStatus.APPROVED,
    prev.byStatus.APPROVED,
  );
  return (
    cmp.total.current === expTotal.current &&
    cmp.total.previous === expTotal.previous &&
    cmp.total.delta === expTotal.delta &&
    cmp.total.percentChange === expTotal.percentChange &&
    cmp.total.baselineStatus === expTotal.baselineStatus &&
    cmp.approved.current === expApproved.current &&
    cmp.approved.previous === expApproved.previous &&
    cmp.approved.delta === expApproved.delta &&
    cmp.approved.percentChange === expApproved.percentChange &&
    cmp.approved.baselineStatus === expApproved.baselineStatus
  );
}

export function validateExportedContentJsonStrict(
  text: string,
  scopeOrOrgId: string | ContentOutcomeExportExpectedScope,
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  const scope = normalizeScope(scopeOrOrgId);
  const orgId =
    typeof scopeOrOrgId === "string"
      ? scopeOrOrgId
      : (scope?.organizationId ?? "");

  if (text.length > MAX_EXPORT_JSON_CHARS) {
    return { ok: false, error: "Export JSON exceeded allowed size limit." };
  }
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(text);
  } catch {
    return { ok: false, error: "Export response was not valid JSON." };
  }
  if (!parsedRaw || typeof parsedRaw !== "object" || Array.isArray(parsedRaw)) {
    return { ok: false, error: "Invalid JSON export structure." };
  }
  if (findForbiddenContentOutcomeFields(parsedRaw).length > 0) {
    return { ok: false, error: "Export JSON contained disallowed fields." };
  }
  if (orgId && text.includes(orgId)) {
    return {
      ok: false,
      error: "Export JSON unexpectedly exposed workspace ID.",
    };
  }
  if (scope?.campaignId && text.includes(scope.campaignId)) {
    return {
      ok: false,
      error: "Export JSON unexpectedly exposed campaign ID.",
    };
  }

  const parsed = exportJsonSchema.safeParse(parsedRaw);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Export JSON did not match expected contract.",
    };
  }
  const doc = parsed.data;

  // Window consistency against itself (and requested scope if provided)
  const docWin = resolveContentOutcomeWindow({
    startDate: doc.window.startDate ?? undefined,
    endDate: doc.window.endDate ?? undefined,
    comparePrevious: doc.comparisonAvailable ? "true" : "false",
  });
  if (
    doc.window.windowSource !== docWin.windowSource ||
    doc.window.dayCount !== docWin.dayCount ||
    doc.comparisonAvailable !== docWin.comparisonAvailable
  ) {
    return { ok: false, error: "Export JSON window metadata was invalid." };
  }
  if (doc.comparisonAvailable) {
    if (
      !doc.previousWindow ||
      !docWin.previousWindow ||
      Date.parse(doc.previousWindow.startDate) !==
        docWin.previousWindow.startAt.getTime() ||
      Date.parse(doc.previousWindow.endDate) !==
        docWin.previousWindow.endAt.getTime() ||
      doc.previousWindow.dayCount !== docWin.previousWindow.dayCount
    ) {
      return {
        ok: false,
        error: "Export JSON prior window metadata was invalid.",
      };
    }
  } else if (doc.previousWindow !== null) {
    return {
      ok: false,
      error: "Export JSON included an unexpected prior window.",
    };
  }

  if (scope) {
    const expWin = resolveContentOutcomeWindow({
      startDate: scope.startDate ?? undefined,
      endDate: scope.endDate ?? undefined,
      comparePrevious: scope.comparePrevious ? "true" : "false",
    });
    if (
      doc.window.windowSource !== expWin.windowSource ||
      !sameInstant(doc.window.startDate, scope.startDate) ||
      !sameInstant(doc.window.endDate, scope.endDate) ||
      doc.comparisonAvailable !== expWin.comparisonAvailable
    ) {
      return {
        ok: false,
        error: "Export JSON window did not match applied filters.",
      };
    }
    if (!scope.campaignId && doc.campaignScope !== "all-campaigns") {
      return {
        ok: false,
        error: "Export JSON campaign scope did not match applied filters.",
      };
    }
  }

  // Data quality invariants (complete export up to 500 groups)
  const dq = doc.dataQuality;
  if (
    dq.totalGroupCount !== doc.groups.length ||
    dq.returnedGroupCount !== doc.groups.length ||
    dq.omittedGroupCount !== 0 ||
    dq.omittedCurrentItemCount !== 0 ||
    (doc.comparisonAvailable
      ? dq.omittedPreviousItemCount !== 0 ||
        dq.previousForeignOrMissingCampaignExcluded === null
      : dq.omittedPreviousItemCount !== null ||
        dq.previousForeignOrMissingCampaignExcluded !== null)
  ) {
    return {
      ok: false,
      error: "Export JSON completeness metadata did not reconcile.",
    };
  }

  // Totals invariants
  if (!isValidBucket(doc.totals.current)) {
    return { ok: false, error: "Export JSON current totals were invalid." };
  }
  if (doc.comparisonAvailable) {
    if (
      !doc.totals.previous ||
      !isValidBucket(doc.totals.previous) ||
      !doc.totals.comparison ||
      !isValidComparison(
        doc.totals.comparison,
        doc.totals.current,
        doc.totals.previous,
      )
    ) {
      return {
        ok: false,
        error: "Export JSON prior totals or comparison were invalid.",
      };
    }
  } else if (doc.totals.previous !== null || doc.totals.comparison !== null) {
    return {
      ok: false,
      error: "Export JSON included unexpected comparison totals.",
    };
  }

  const seenKeys = new Set<string>();
  const currSum = { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 };
  const prevSum = { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 };

  for (const g of doc.groups) {
    if (
      (g.isUnknownPlatform && g.platform !== ANALYTICS_CONTENT_UNKNOWN_LABEL) ||
      (g.isUnknownFormat && g.format !== ANALYTICS_CONTENT_UNKNOWN_LABEL)
    ) {
      return {
        ok: false,
        error: "Export JSON unknown group label was invalid.",
      };
    }
    const key = JSON.stringify([
      g.isUnknownPlatform,
      g.platform,
      g.isUnknownFormat,
      g.format,
    ]);
    if (seenKeys.has(key)) {
      return {
        ok: false,
        error: "Export JSON contained duplicate group rows.",
      };
    }
    seenKeys.add(key);

    if (!isValidBucket(g.current)) {
      return { ok: false, error: "Export JSON group counts were invalid." };
    }
    if (doc.comparisonAvailable) {
      if (
        !g.previous ||
        !isValidBucket(g.previous) ||
        !g.comparison ||
        !isValidComparison(g.comparison, g.current, g.previous)
      ) {
        return {
          ok: false,
          error: "Export JSON group comparison was invalid.",
        };
      }
      const expectedPresence =
        g.current.total > 0 && g.previous.total > 0
          ? "BOTH"
          : g.current.total > 0
            ? "CURRENT_ONLY"
            : g.previous.total > 0
              ? "PREVIOUS_ONLY"
              : null;
      if (!expectedPresence || g.presence !== expectedPresence) {
        return {
          ok: false,
          error: "Export JSON group presence did not match counts.",
        };
      }
      prevSum.DRAFT += g.previous.byStatus.DRAFT;
      prevSum.REVIEW += g.previous.byStatus.REVIEW;
      prevSum.APPROVED += g.previous.byStatus.APPROVED;
      prevSum.ARCHIVED += g.previous.byStatus.ARCHIVED;
    } else {
      if (
        g.previous !== null ||
        g.comparison !== null ||
        g.presence !== "COMPARISON_UNAVAILABLE"
      ) {
        return {
          ok: false,
          error: "Export JSON group included unexpected comparison fields.",
        };
      }
    }
    currSum.DRAFT += g.current.byStatus.DRAFT;
    currSum.REVIEW += g.current.byStatus.REVIEW;
    currSum.APPROVED += g.current.byStatus.APPROVED;
    currSum.ARCHIVED += g.current.byStatus.ARCHIVED;
  }

  if (
    currSum.DRAFT !== doc.totals.current.byStatus.DRAFT ||
    currSum.REVIEW !== doc.totals.current.byStatus.REVIEW ||
    currSum.APPROVED !== doc.totals.current.byStatus.APPROVED ||
    currSum.ARCHIVED !== doc.totals.current.byStatus.ARCHIVED
  ) {
    return {
      ok: false,
      error: "Export JSON group totals did not reconcile.",
    };
  }
  if (
    doc.comparisonAvailable &&
    doc.totals.previous &&
    (prevSum.DRAFT !== doc.totals.previous.byStatus.DRAFT ||
      prevSum.REVIEW !== doc.totals.previous.byStatus.REVIEW ||
      prevSum.APPROVED !== doc.totals.previous.byStatus.APPROVED ||
      prevSum.ARCHIVED !== doc.totals.previous.byStatus.ARCHIVED)
  ) {
    return {
      ok: false,
      error: "Export JSON prior group totals did not reconcile.",
    };
  }

  return { ok: true, data: parsedRaw as Record<string, unknown> };
}
