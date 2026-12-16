export const AUDIT_PAGE_TAKE = 25;

export interface LegalHoldRecord {
  id: string;
  reason: string;
  caseReference: string | null;
  enabledAt: string;
  enabledBy: string | null;
}

export interface LegalHoldStatusResponse {
  organizationId: string;
  active: boolean;
  hold: LegalHoldRecord | null;
}

export interface RetentionCandidatesSummary {
  expiredInvitations: number;
  invalidatedIntents: number;
  canceledSchedules: number;
  staleRenders: number;
  total: number;
}

export interface RetentionPrunePreviewResponse {
  dryRun: true;
  pruned: false;
  previewHash: string;
  hasMore: boolean;
  organizationId: string;
  candidates: RetentionCandidatesSummary;
}

export interface RetentionPruneExecutedResponse {
  dryRun: false;
  pruned: true;
  organizationId: string;
  summary: RetentionCandidatesSummary;
}

export interface ReconcileAssetCandidate {
  id: string;
  name: string;
  bytes: number;
  mimeType: string;
  archivedAt: string | null;
}

export interface AssetReconcilePreviewResponse {
  dryRun: true;
  reconciled: false;
  organizationId: string;
  totalCandidates: number;
  previewHash: string;
  hasMore: boolean;
  estimatedBytes: number;
  candidates: ReconcileAssetCandidate[];
}

export interface AssetReconcileExecutedResponse {
  dryRun: false;
  reconciled: true;
  organizationId: string;
  prunedCount: number;
  estimatedBytes: number;
}

export interface AuditLogEntry {
  id: string;
  organizationId: string;
  actorId: string | null;
  action: string;
  entityId: string | null;
  detail: unknown;
  createdAt: string;
}

export interface AuditLogPageResponse {
  organizationId: string;
  totalCount: number;
  items: AuditLogEntry[];
  nextCursor: string | null;
}

export interface AuditFilterState {
  action: string;
  startDate: string;
  endDate: string;
}

const ISO_DATE_INPUT_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDateInput(value: string): boolean {
  if (!ISO_DATE_INPUT_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateGovernanceDateRange(
  startDate: string,
  endDate: string,
): string | null {
  const startTrimmed = startDate.trim();
  const endTrimmed = endDate.trim();
  if (startTrimmed && !isValidCalendarDateInput(startTrimmed)) {
    return "Start date must use YYYY-MM-DD format.";
  }
  if (endTrimmed && !isValidCalendarDateInput(endTrimmed)) {
    return "End date must use YYYY-MM-DD format.";
  }
  if (startTrimmed && endTrimmed && startTrimmed > endTrimmed) {
    return "Start date must be on or before end date.";
  }
  return null;
}

export function toAuditIsoBoundary(
  value: string,
  edge: "start" | "end",
): string | undefined {
  const trimmed = value.trim();
  if (!trimmed || !isValidCalendarDateInput(trimmed)) return undefined;
  return edge === "start"
    ? `${trimmed}T00:00:00.000Z`
    : `${trimmed}T23:59:59.999Z`;
}

export function buildGovernanceScopeKey(base: string): string {
  return JSON.stringify([base]);
}

export function buildAuditScopeKey(params: {
  base: string;
  action: string;
  startDate: string;
  endDate: string;
}): string {
  return JSON.stringify([
    params.base,
    params.action.trim(),
    params.startDate.trim(),
    params.endDate.trim(),
  ]);
}

export function buildAuditQuery(params: {
  action?: string;
  startDate?: string;
  endDate?: string;
  cursor?: string | null;
  take?: number;
}): string {
  const query = new URLSearchParams();
  const actionTrimmed = params.action?.trim();
  const startIso = params.startDate
    ? toAuditIsoBoundary(params.startDate, "start")
    : undefined;
  const endIso = params.endDate
    ? toAuditIsoBoundary(params.endDate, "end")
    : undefined;

  if (actionTrimmed) query.set("action", actionTrimmed);
  if (startIso) query.set("startDate", startIso);
  if (endIso) query.set("endDate", endIso);
  if (params.cursor) query.set("cursor", params.cursor);
  query.set("take", String(params.take ?? AUDIT_PAGE_TAKE));
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

export function buildAuditExportExpectation(params: {
  base: string;
  action: string;
  startDate: string;
  endDate: string;
}): {
  organizationId: string;
  filters: {
    action?: string;
    startDate?: string;
    endDate?: string;
  };
} {
  const organizationId = params.base.startsWith("/workspaces/")
    ? params.base.slice("/workspaces/".length)
    : params.base;
  const action = params.action.trim();
  const startDate = toAuditIsoBoundary(params.startDate, "start");
  const endDate = toAuditIsoBoundary(params.endDate, "end");
  return {
    organizationId,
    filters: {
      ...(action ? { action } : {}),
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
    },
  };
}

export function buildAuditExportQuery(params: {
  action?: string;
  startDate?: string;
  endDate?: string;
}): string {
  const query = new URLSearchParams();
  const actionTrimmed = params.action?.trim();
  const startIso = params.startDate
    ? toAuditIsoBoundary(params.startDate, "start")
    : undefined;
  const endIso = params.endDate
    ? toAuditIsoBoundary(params.endDate, "end")
    : undefined;

  if (actionTrimmed) query.set("action", actionTrimmed);
  if (startIso) query.set("startDate", startIso);
  if (endIso) query.set("endDate", endIso);
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

export function mergeAuditPages(
  existing: AuditLogPageResponse,
  nextPage: AuditLogPageResponse,
): AuditLogPageResponse {
  const seen = new Set(existing.items.map((item) => item.id));
  const merged = [...existing.items];
  for (const item of nextPage.items) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return {
    organizationId: nextPage.organizationId,
    totalCount: nextPage.totalCount,
    items: merged,
    nextCursor: nextPage.nextCursor,
  };
}

export function validateLegalHoldEnableInput(params: {
  reason: string;
  caseReference: string;
}): string | null {
  const reason = params.reason.trim();
  const caseRef = params.caseReference.trim();
  if (reason.length < 3 || reason.length > 500) {
    return "Hold reason must be between 3 and 500 characters.";
  }
  if (caseRef.length > 100) {
    return "Case reference must be 100 characters or fewer.";
  }
  return null;
}

export function validateLegalHoldReleaseInput(
  releaseReason: string,
): string | null {
  const trimmed = releaseReason.trim();
  if (trimmed.length < 3 || trimmed.length > 500) {
    return "Release reason must be between 3 and 500 characters.";
  }
  return null;
}

export function canExportAuditLogs(params: {
  loadingAudit: boolean;
  loadingMoreAudit: boolean;
  exportingAudit: boolean;
  auditError: string;
  dateError: string;
  hasActiveData: boolean;
}): boolean {
  return (
    !params.loadingAudit &&
    !params.loadingMoreAudit &&
    !params.exportingAudit &&
    !params.auditError &&
    !params.dateError &&
    params.hasActiveData
  );
}

export function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function formatAuditDetailSummary(detail: unknown): string {
  if (detail === null || detail === undefined) return "—";
  if (typeof detail !== "object") {
    const raw = String(detail).trim();
    return raw.length > 140 ? `${raw.slice(0, 137)}…` : raw || "—";
  }
  const entries = Object.entries(detail as Record<string, unknown>);
  if (entries.length === 0) return "—";
  const summary = entries
    .slice(0, 5)
    .map(([key, value]) => {
      if (value === null || value === undefined) return `${key}: —`;
      if (typeof value === "object") return `${key}: {…}`;
      return `${key}: ${String(value)}`;
    })
    .join(" · ");
  return summary.length > 160 ? `${summary.slice(0, 157)}…` : summary;
}

export function parseNdjsonDownloadFilename(
  contentDisposition: string | null,
  fallback = "workspace-audit.ndjson",
): string {
  if (!contentDisposition) return fallback;
  const match = contentDisposition.match(/filename="([^"]+)"/i);
  if (match && match[1] && /^[A-Za-z0-9._-]+$/.test(match[1])) {
    return match[1];
  }
  return fallback;
}
