import {
  TIME_SAVED_CSV_HEADERS,
  findForbiddenTimeSavedFields,
  type TimeSavedReport,
  type TimeSavedExportQuery,
} from "../../../packages/core/time-saved";

function invalid(): never {
  throw new Error("Invalid time saved export.");
}

export function validateTimeSavedJson(
  payload: unknown,
  expected: TimeSavedReport,
) {
  const data = payload as Partial<TimeSavedReport> | null;
  if (
    data?.readOnly !== true ||
    data.organizationId !== expected.organizationId ||
    data.window?.startDay !== expected.window.startDay ||
    data.window?.endDay !== expected.window.endDay ||
    !data.summary?.current ||
    !data.summary.historical ||
    !data.coverage ||
    !Array.isArray(data.byAutomation) ||
    !Array.isArray(data.byContent?.items) ||
    !Array.isArray(data.byCampaign?.items) ||
    !Array.isArray(data.benchmarks) ||
    findForbiddenTimeSavedFields(data).length
  )
    invalid();
}

// The serializer uses CRLF between records and preserves LF inside quoted cells.
export function validateTimeSavedCsv(
  text: string,
  expected: TimeSavedReport,
  scope: TimeSavedExportQuery["scope"],
) {
  const lines = text.replace(/^\uFEFF/, "").split("\r\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length < 5 || lines[0] !== TIME_SAVED_CSV_HEADERS.join(","))
    invalid();
  const windowLabel =
    expected.window.startDay + " to " + expected.window.endDay;
  const required = [
    "metadata:report_info",
    "metadata:completeness",
    "summary:current_window",
    "summary:historical_all_time",
  ];
  const field = /"((?:[^"\r]|"")*)"|([^",\r\n]*)/y;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    let offset = 0;
    const cells = TIME_SAVED_CSV_HEADERS.map((_, column) => {
      if (column && line[offset++] !== ",") invalid();
      field.lastIndex = offset;
      const match = field.exec(line);
      if (!match) invalid();
      offset = field.lastIndex;
      const value =
        match[1] === undefined ? match[2] : match[1].replace(/""/g, '"');
      if (
        /^[\s\u200b-\u200d]*[=+@-]/.test(value) &&
        !/^-\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)
      )
        invalid();
      return value;
    });
    if (
      offset !== line.length ||
      cells[4] !== (i === 4 ? "up_to_" + expected.window.endDay : windowLabel)
    )
      invalid();
    if (i <= 4) {
      if (cells[0] + ":" + cells[1] !== required[i - 1]) invalid();
      if (i === 1 && cells[2] !== expected.organizationId) invalid();
      if (i === 2 && cells[3] !== "scope=" + scope) invalid();
    } else if (
      !["by_automation", "by_campaign", "by_content"].includes(cells[0]) ||
      (scope !== "all" && cells[0] !== "by_" + scope)
    )
      invalid();
  }
}
