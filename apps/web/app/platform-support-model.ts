import { z } from "zod";
import {
  DEFAULT_PLATFORM_SUPPORT_AUDIT_TAKE,
  PLATFORM_SUPPORT_JOB_KINDS,
  inferTraceKindFromAuditAction,
  parsePlatformSupportTrace,
  type PlatformSupportGap,
  type PlatformSupportJobKind,
  type PlatformSupportTrace,
} from "../../../packages/core/platform-support";
import type { PlatformJobDomain } from "../../../packages/core/platform-operations";

export interface SupportTraceTarget {
  kind: PlatformSupportJobKind;
  organizationId: string;
  jobId: string;
}

export const SUPPORT_KIND_LABELS: Record<PlatformSupportJobKind, string> = {
  renders: "Video render",
  ai: "Text AI",
  media: "Media generation",
  publications: "Publishing attempt",
  reservations: "Credit reservation",
};

const uuidSchema = z.string().uuid();
const traceTargetSchema = z.strictObject({
  kind: z.enum(PLATFORM_SUPPORT_JOB_KINDS),
  organizationId: uuidSchema,
  jobId: uuidSchema,
});

export function supportTraceTargetKey(target: SupportTraceTarget): string {
  return `${target.kind}:${target.organizationId}:${target.jobId}`;
}

export function validateSupportTraceTarget(input: {
  kind: string;
  organizationId: string;
  jobId: string;
}):
  | { target: SupportTraceTarget; error?: undefined }
  | { target?: undefined; error: string } {
  const kindParsed = z.enum(PLATFORM_SUPPORT_JOB_KINDS).safeParse(input.kind);
  if (!kindParsed.success) {
    return {
      error:
        "Select a supported job kind (Video render, Text AI, or Media generation).",
    };
  }
  const orgId = input.organizationId.trim();
  if (!uuidSchema.safeParse(orgId).success) {
    return { error: "Enter a valid organization UUID." };
  }
  const jobId = input.jobId.trim();
  if (!uuidSchema.safeParse(jobId).success) {
    return { error: "Enter a valid job UUID." };
  }
  return {
    target: {
      kind: kindParsed.data,
      organizationId: orgId,
      jobId,
    },
  };
}

export function supportTracePath(
  target: SupportTraceTarget,
  auditCursor?: string | null,
  auditTake = DEFAULT_PLATFORM_SUPPORT_AUDIT_TAKE,
): string {
  const valid = traceTargetSchema.parse(target);
  const params = new URLSearchParams({
    kind: valid.kind,
    organizationId: valid.organizationId,
    jobId: valid.jobId,
    auditTake: String(auditTake),
  });
  if (auditCursor) {
    params.set("auditCursor", uuidSchema.parse(auditCursor));
  }
  return `/platform/operations/trace?${params.toString()}`;
}

export function parseSupportTraceForTarget(
  expected: SupportTraceTarget,
  raw: unknown,
): PlatformSupportTrace {
  const parsed = parsePlatformSupportTrace(raw);
  if (
    parsed.target.kind !== expected.kind ||
    parsed.target.organizationId !== expected.organizationId ||
    parsed.target.jobId !== expected.jobId
  ) {
    throw new Error("Trace response target did not match requested job.");
  }
  return parsed;
}

export function jobRowTraceTarget(
  domain: PlatformJobDomain,
  row: { id: string; organizationId: string },
): SupportTraceTarget | null {
  if (domain !== "ai" && domain !== "renders" && domain !== "media") {
    return null;
  }
  if (
    !uuidSchema.safeParse(row.id).success ||
    !uuidSchema.safeParse(row.organizationId).success
  ) {
    return null;
  }
  return {
    kind: domain,
    organizationId: row.organizationId,
    jobId: row.id,
  };
}

export function auditRowTraceTarget(row: {
  action: string;
  entityId: string | null;
  organizationId: string;
}): SupportTraceTarget | null {
  if (!uuidSchema.safeParse(row.organizationId).success) return null;
  const kind = inferTraceKindFromAuditAction(row.action, row.entityId);
  if (!kind || !row.entityId) return null;
  return {
    kind,
    organizationId: row.organizationId,
    jobId: row.entityId,
  };
}

export function formatSupportStatus(value: string): string {
  return value
    ? value[0] + value.slice(1).toLowerCase().replaceAll("_", " ")
    : "";
}

export function formatSupportLinkType(
  linkType: PlatformSupportTrace["auditTrail"]["items"][number]["linkType"],
): string {
  switch (linkType) {
    case "job":
      return "Direct job event";
    case "agent_run":
      return "Linked agent run review";
    case "credit_reservation":
      return "Linked credit review";
    case "retry_source":
      return "Retry successor event";
    case "publication_intent":
      return "Linked publication preparation";
    case "publication_schedule":
      return "Linked publication schedule";
  }
}

export function formatSupportGapSeverity(
  severity: PlatformSupportGap["severity"],
): string {
  switch (severity) {
    case "missing":
      return "Missing";
    case "partial":
      return "Partial";
    case "notice":
      return "Notice";
  }
}

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});

export function formatSupportUsd(value: number | null): string {
  return value === null ? "Unknown" : usdFormatter.format(value);
}

export function formatSupportBytes(bytes: number | null): string {
  if (bytes === null) return "Unknown";
  return `${bytes.toLocaleString("en-US")} bytes`;
}
