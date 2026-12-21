import {
  COMMON_SAFE_UI_ERRORS,
  sanitizeUserFacingError,
} from "./workspace-switch-guards";
import type { WebhooksOverviewReport } from "../../../packages/core/webhooks";

export type WebhooksAccessLossStatus = 401 | 403 | 404;

export const WEBHOOKS_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Could not load webhook architecture overview.",
  "Could not export webhook event ledger.",
  "Webhook audit CSV export failed.",
  "Webhook audit JSON export failed.",
  "Webhook verification request failed.",
  "Invalid webhook overview response.",
  "Invalid webhook verification response.",
  "Synthetic delivery timestamp must be a non-negative integer Unix timestamp in seconds.",
  "Billing provider is required when verifying PAYMENT domain webhooks.",
]);

export function isWebhooksAccessLossStatus(
  status: unknown,
): status is WebhooksAccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

export function getWebhooksAccessLossMessage(
  status: WebhooksAccessLossStatus,
): string {
  if (status === 401) {
    return "Session expired. Please sign in again.";
  }
  if (status === 404) {
    return "This workspace is no longer available.";
  }
  return "Webhook architecture inspection is restricted to workspace owners and admins.";
}

export function formatWebhooksError(err: unknown, fallback: string): string {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return sanitizeUserFacingError(message, fallback, WEBHOOKS_SAFE_ERRORS);
}

export function isCsvContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  return contentType.toLowerCase().includes("text/csv");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidWebhooksOverviewReport(
  value: unknown,
): value is WebhooksOverviewReport {
  if (!isRecord(value)) return false;
  if (!isRecord(value.summary) || !isRecord(value.pagination)) return false;
  if (!Array.isArray(value.domainMatrix) || !Array.isArray(value.events))
    return false;
  if (typeof value.pagination.totalCount !== "number") return false;
  if (typeof value.pagination.hasMore !== "boolean") return false;
  return true;
}

export function isValidWebhooksVerifyResponse(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.domain !== "string") return false;
  if (typeof value.payloadHash !== "string") return false;
  if (typeof value.timestampAgeSeconds !== "number") return false;
  if (typeof value.withinReplayWindow !== "boolean") return false;
  if (typeof value.signatureStatus !== "string") return false;
  if (typeof value.idempotencyOutcome !== "string") return false;
  return true;
}

export function isValidWebhooksExportJson(
  value: unknown,
): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  return isRecord(value.summary) && Array.isArray(value.events);
}
