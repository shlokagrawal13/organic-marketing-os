import { workspaceYoutubeReviewCurrent } from "./workspace-youtube-policy";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { PrismaClient, Prisma } from "@prisma/client";
import { draftSchema } from "../../../packages/core/ai";
import { checkContent } from "../../../packages/core/content";
import { digest } from "../../../packages/core/security";
import { decryptSocialToken, encryptSocialToken } from "../../../packages/core/social-tokens";
import { youtubePolicyFingerprint } from "../../../packages/core/youtube-policy";
import { verifiedYoutubeSessionUri } from "../../../packages/core/youtube-resumable";
import {
  publicationClaimReviewSnapshot,
  requireCurrentPublicationClaimReview,
} from "./claim-reviews";
import { evaluateManualGuidance, manualGuidanceLifetimeMs } from "./posting-guidance";
import { createPublishNotification } from "./notification-events";

type Tx = Prisma.TransactionClient;
const unresolved = ["RESERVED", "SUBMITTING", "UNKNOWN", "CONFIRMED"] as const;

export async function currentApproval(
  tx: Tx,
  org: string,
  intentId: string,
  now = new Date(),
) {
  await tx.$queryRaw`SELECT id FROM "PublicationIntent" WHERE id=${intentId} AND "organizationId"=${org} FOR UPDATE`;
  const intent = await tx.publicationIntent.findFirst({
    where: { id: intentId, organizationId: org },
  });
  if (!intent)
    throw new NotFoundException("Publication preparation not found.");
  if (intent.status !== "PREPARED")
    throw new ConflictException("Publication preparation is no longer active.");
  await tx.$queryRaw`SELECT id FROM "ContentItem" WHERE id=${intent.contentId} AND "organizationId"=${org} FOR UPDATE`;
  const content = await tx.contentItem.findFirst({
    where: { id: intent.contentId, organizationId: org },
  });
  if (
    !content ||
    content.status !== "APPROVED" ||
    !content.approvedAt ||
    content.revision !== intent.contentRevision
  )
    throw new ConflictException(
      "Approve the current content revision before submission.",
    );
  // Older approvals can predate new structural checks on visible copy.
  if (!checkContent(draftSchema.strip().parse(content)).passed)
    throw new ConflictException("Content did not pass structural checks.");
  const currentClaims = await requireCurrentPublicationClaimReview(
    tx,
    org,
    content,
    now,
  );
  if (
    content.platform !== "YouTube" ||
    intent.platform !== "YouTube" ||
    content.format !== "Video" ||
    !intent.renderId
  )
    throw new BadRequestException(
      "Only approved YouTube video preparations are supported by this ledger.",
    );
  const render = await tx.renderJob.findFirst({
    where: {
      id: intent.renderId,
      organizationId: org,
      contentId: content.id,
      contentRevision: content.revision,
      status: "SUCCEEDED",
      approvedAt: { not: null },
      outputKey: { not: null },
    },
  });
  if (!render)
    throw new ConflictException(
      "The exact approved video render is unavailable.",
    );
  return {
    ...intent,
    dispatchClaimReview: publicationClaimReviewSnapshot(currentClaims),
  };
}

export function activeConnection(
  connection: {
    organizationId: string;
    provider: string;
    revokedAt: Date | null;
    refreshPendingAt: Date | null;
    tokenExpiresAt: Date | null;
    refreshTokenExpiresAt: Date | null;
    scopes: string[];
  },
  org: string,
  now: Date = new Date(),
) {
  const nowMs = now instanceof Date ? now.getTime() : Number.NaN;
  const accessExpiryMs =
    connection.tokenExpiresAt instanceof Date
      ? connection.tokenExpiresAt.getTime()
      : Number.NaN;
  const refreshExpiry = connection.refreshTokenExpiresAt;
  const refreshExpiredOrMalformed =
    refreshExpiry === undefined ||
    (refreshExpiry !== null &&
      (!(refreshExpiry instanceof Date) ||
        !Number.isFinite(refreshExpiry.getTime()) ||
        refreshExpiry.getTime() <= nowMs));
  if (
    connection.organizationId !== org ||
    connection.provider !== "YOUTUBE" ||
    connection.revokedAt !== null ||
    connection.refreshPendingAt !== null ||
    !Number.isFinite(nowMs) ||
    !Number.isFinite(accessExpiryMs) ||
    accessExpiryMs <= nowMs ||
    refreshExpiredOrMalformed ||
    !Array.isArray(connection.scopes) ||
    !connection.scopes.includes(
      "https://www.googleapis.com/auth/youtube.upload",
    )
  )
    throw new ConflictException(
      "A current authorized YouTube upload connection is required.",
    );
}

// Internal ledger transitions are also used by the guarded manual and scheduled
// sender. Authorization, policy and revocation are rechecked before outbound work.
export async function reservePublicationAttempt(
  db: PrismaClient,
  input: {
    organizationId: string;
    intentId: string;
    connectionId: string;
    requestKey: string;
    actorId: string;
    media?: { sha256: string; bytes: number; outputKey: string };
    manualGuidance?: { fingerprint: string; checkedAt: Date; acknowledged: boolean };
  },
) {
  const { organizationId: org } = input;
  if (input.media && (!/^[a-f0-9]{64}$/u.test(input.media.sha256) ||
      !Number.isSafeInteger(input.media.bytes) || input.media.bytes <= 0))
    throw new BadRequestException("A verified video digest and size are required.");
  const requestHash = digest(
    JSON.stringify({
      intentId: input.intentId,
      connectionId: input.connectionId,
      ...(input.media ? { mediaSha256: input.media.sha256, mediaBytes: input.media.bytes } : {}),
    }),
  );
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${org} FOR UPDATE`;
    const replay = await tx.publicationAttempt.findUnique({
      where: {
        organizationId_requestKey: {
          organizationId: org,
          requestKey: input.requestKey,
        },
      },
    });
    if (replay) {
      if (replay.requestHash !== requestHash)
        throw new ConflictException("Attempt key belongs to different input.");
      return replay;
    }
    const intent = await currentApproval(tx, org, input.intentId);
    if (input.media) {
      const render = await tx.renderJob.findFirst({
        where: { id: intent.renderId!, organizationId: org },
        select: { outputKey: true, outputBytes: true },
      });
      if (!render || render.outputKey !== input.media.outputKey ||
          render.outputBytes !== input.media.bytes)
        throw new ConflictException("The approved video output changed before reservation.");
    }
    const existing = await tx.publicationAttempt.findUnique({
      where: { intentId: intent.id },
    });
    if (existing)
      throw new ConflictException(
        "This preparation already has an attempt. Review its outcome first.",
      );
    if (input.manualGuidance && await tx.publicationSchedule.findFirst({ where: {
      organizationId: org, intentId: intent.id,
      status: { in: ["SCHEDULED", "CLAIMED"] },
    } }))
      throw new ConflictException("Cancel or review the existing schedule before a manual send.");
    const connection = await tx.socialConnection.findFirst({
      where: { id: input.connectionId, organizationId: org },
    });
    if (!connection)
      throw new NotFoundException("Social connection not found.");
    activeConnection(connection, org);
    const other = await tx.publicationAttempt.findFirst({
      where: {
        organizationId: org,
        connectionId: connection.id,
        contentId: intent.contentId,
        contentRevision: intent.contentRevision,
        status: { in: [...unresolved] },
      },
    });
    if (other)
      throw new ConflictException(
        "A post for this revision and account may already exist. Reconcile it before another attempt.",
      );
    if (input.media) {
      const duplicate = await tx.publicationAttempt.findFirst({
        where: {
          organizationId: org,
          connectionId: connection.id,
          mediaSha256: input.media.sha256,
          mediaBytes: input.media.bytes,
          status: { in: [...unresolved] },
        },
      });
      if (duplicate)
        throw new ConflictException("This exact video may already exist on this channel. Review its outcome first.");
    }
    if (input.manualGuidance) {
      const checkedAt = input.manualGuidance.checkedAt;
      const age = Date.now() - checkedAt.getTime();
      if (!input.manualGuidance.acknowledged || !Number.isFinite(age) || age < 0 ||
          age > manualGuidanceLifetimeMs)
        throw new ConflictException("Posting guidance expired. Review and acknowledge it again before sending.");
      const current = await evaluateManualGuidance(tx, {
        organizationId: org, connectionId: connection.id, intentId: intent.id,
        contentRevision: intent.contentRevision, renderId: intent.renderId,
        checkedAt,
      });
      if (current.fingerprint !== input.manualGuidance.fingerprint)
        throw new ConflictException("Posting guidance changed. Review and acknowledge the current warnings before sending.");
    }
    const review = await tx.publicationPolicyReview.findUnique({ where: { intentId: intent.id } });
    if (!review || review.organizationId !== org || review.connectionId !== connection.id ||
        review.contentRevision !== intent.contentRevision || !(await workspaceYoutubeReviewCurrent(tx, org, review)) ||
        review.expiresAt <= new Date() || review.snapshotHash !== youtubePolicyFingerprint({
          intentId: intent.id, connectionId: connection.id, contentRevision: intent.contentRevision,
          renderId: intent.renderId, metadata: review.metadata, policyVersion: review.policyVersion,
        }))
      throw new ConflictException("A current reviewed YouTube upload policy and metadata snapshot is required.");
    const attempt = await tx.publicationAttempt.create({
      data: {
        organizationId: org,
        intentId: intent.id,
        connectionId: connection.id,
        contentId: intent.contentId,
        contentRevision: intent.contentRevision,
        requestKey: input.requestKey,
        requestHash,
        mediaSha256: input.media?.sha256 ?? null,
        mediaBytes: input.media?.bytes ?? null,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: org,
        actorId: input.actorId,
        action: "publication.attempt_reserved",
        entityId: attempt.id,
        detail: { intentId: intent.id, connectionId: connection.id,
          ...(input.manualGuidance ? { manualGuidanceAcknowledged: true } : {}) },
      },
    });
    return attempt;
  });
}

// This durable transition must be committed BEFORE any outbound request.
export async function enterPublicationSubmission(
  db: PrismaClient,
  input: {
    organizationId: string;
    attemptId: string;
    expectedVersion: number;
    actorId: string;
    media?: { sha256: string; bytes: number; outputKey: string };
  },
) {
  const { organizationId: org } = input;
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${org} FOR UPDATE`;
    const attempt = await tx.publicationAttempt.findFirst({
      where: { id: input.attemptId, organizationId: org },
    });
    if (!attempt) throw new NotFoundException("Publication attempt not found.");
    if (
      attempt.status !== "RESERVED" ||
      attempt.version !== input.expectedVersion
    )
      throw new ConflictException(
        "Attempt already started or changed. Never submit it twice.",
      );
    const submissionAt = new Date();
    const intent = await currentApproval(
      tx,
      org,
      attempt.intentId,
      submissionAt,
    );
    if (input.media) {
      const media = input.media;
      if (!/^[a-f0-9]{64}$/u.test(media.sha256) ||
          !Number.isSafeInteger(media.bytes) || media.bytes <= 0)
        throw new BadRequestException("A verified video digest and size are required.");
      const render = await tx.renderJob.findFirst({
        where: { id: intent.renderId!, organizationId: org },
        select: { outputKey: true, outputBytes: true },
      });
      if (!render || render.outputKey !== media.outputKey || render.outputBytes !== media.bytes)
        throw new ConflictException("The approved video output changed before submission.");
      if (attempt.mediaSha256 !== null &&
          (attempt.mediaSha256 !== media.sha256 || attempt.mediaBytes !== media.bytes))
        throw new ConflictException("The reserved video bytes changed before submission.");
      const duplicate = await tx.publicationAttempt.findFirst({
        where: {
          organizationId: org,
          connectionId: attempt.connectionId,
          id: { not: attempt.id },
          mediaSha256: media.sha256,
          mediaBytes: media.bytes,
          status: { in: [...unresolved] },
        },
      });
      if (duplicate)
        throw new ConflictException("This exact video may already exist on this channel. Review its outcome first.");
    }
    const connection = await tx.socialConnection.findFirst({
      where: { id: attempt.connectionId, organizationId: org },
    });
    if (!connection)
      throw new ConflictException("Authorized connection is unavailable.");
    activeConnection(connection, org);
    const review = await tx.publicationPolicyReview.findUnique({
      where: { intentId: attempt.intentId },
    });
    if (!review || review.organizationId !== org ||
        review.connectionId !== connection.id ||
        review.contentRevision !== intent.contentRevision ||
        !(await workspaceYoutubeReviewCurrent(tx, org, review)) ||
        review.expiresAt <= submissionAt ||
        review.snapshotHash !== youtubePolicyFingerprint({
          intentId: intent.id,
          connectionId: connection.id,
          contentRevision: intent.contentRevision,
          renderId: intent.renderId,
          metadata: review.metadata, policyVersion: review.policyVersion,
        }))
      throw new ConflictException("A current reviewed YouTube upload policy and metadata snapshot is required.");
    const changed = await tx.publicationAttempt.updateMany({
      where: {
        id: attempt.id,
        organizationId: org,
        status: "RESERVED",
        version: input.expectedVersion,
      },
      data: {
        status: "SUBMITTING",
        policySnapshot: {
          reviewId: review.id,
          reviewedBy: review.reviewedBy,
          reviewedAt: review.reviewedAt.toISOString(),
          policyVersion: review.policyVersion,
          metadata: review.metadata as Prisma.InputJsonObject,
          claimReview: intent.dispatchClaimReview,
        },
        mediaSha256: input.media?.sha256 ?? null,
        mediaBytes: input.media?.bytes ?? null,
        startedAt: submissionAt,
        version: { increment: 1 },
      },
    });
    if (!changed.count) throw new ConflictException("Attempt claim was lost.");
    await tx.auditLog.create({
      data: {
        organizationId: org,
        actorId: input.actorId,
        action: "publication.submission_boundary",
        entityId: attempt.id,
      },
    });
    return tx.publicationAttempt.findUniqueOrThrow({
      where: { id: attempt.id },
    });
  });
}

function sessionContext(attemptId: string, connection: {
  organizationId: string; externalAccountId: string;
}) {
  return { organizationId: connection.organizationId, provider: "YOUTUBE" as const,
    externalAccountId: `${connection.externalAccountId}:attempt:${attemptId}` };
}

// Commit the encrypted URI before the first media byte. A failed commit leaves
// the durable SUBMITTING attempt uncertain; never start another session blindly.
export async function persistYoutubeUploadSession(db: PrismaClient, input: {
  organizationId: string; attemptId: string; expectedVersion: number;
  actorId: string; sessionUri: string;
}) {
  const uri = verifiedYoutubeSessionUri(input.sessionUri);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${input.organizationId} FOR UPDATE`;
    const attempt = await tx.publicationAttempt.findFirst({
      where: { id: input.attemptId, organizationId: input.organizationId },
    });
    if (!attempt) throw new NotFoundException("Publication attempt not found.");
    if (attempt.status !== "SUBMITTING" || attempt.version !== input.expectedVersion ||
        attempt.uploadSessionCiphertext || !attempt.mediaSha256 || !attempt.mediaBytes)
      throw new ConflictException("Upload session cannot be attached to this attempt.");
    const connection = await tx.socialConnection.findFirst({
      where: { id: attempt.connectionId, organizationId: input.organizationId },
    });
    if (!connection) throw new ConflictException("Authorized connection is unavailable.");
    activeConnection(connection, input.organizationId);
    const cipher = encryptSocialToken(uri, sessionContext(attempt.id, connection));
    const changed = await tx.publicationAttempt.updateMany({
      where: { id: attempt.id, organizationId: input.organizationId,
        status: "SUBMITTING", version: input.expectedVersion,
        uploadSessionCiphertext: null },
      data: { uploadSessionCiphertext: cipher, version: { increment: 1 } },
    });
    if (!changed.count) throw new ConflictException("Upload session changed concurrently.");
    await tx.auditLog.create({ data: { organizationId: input.organizationId,
      actorId: input.actorId, action: "publication.upload_session_saved",
      entityId: attempt.id } });
    return { attemptId: attempt.id, version: attempt.version + 1 };
  });
}

export async function ownedYoutubeUploadSession(db: PrismaClient, input: {
  organizationId: string; attemptId: string;
}) {
  const attempt = await db.publicationAttempt.findFirst({
    where: { id: input.attemptId, organizationId: input.organizationId },
  });
  if (!attempt) throw new NotFoundException("Publication attempt not found.");
  if (!attempt.uploadSessionCiphertext || !attempt.mediaBytes || !attempt.mediaSha256 ||
      !["SUBMITTING", "UNKNOWN"].includes(attempt.status))
    throw new ConflictException("No resumable upload session is available.");
  const connection = await db.socialConnection.findFirst({
    where: { id: attempt.connectionId, organizationId: input.organizationId },
  });
  if (!connection) throw new ConflictException("Authorized connection is unavailable.");
  activeConnection(connection, input.organizationId);
  return { attempt, connection,
    sessionUri: verifiedYoutubeSessionUri(decryptSocialToken(
      attempt.uploadSessionCiphertext, sessionContext(attempt.id, connection))),
  };
}

type Outcome =
  | { kind: "unknown"; code: string; providerRequestId?: string }
  | { kind: "rejected"; code: string; providerRequestId?: string }
  | {
      kind: "confirmed";
      providerPostId: string;
      providerRequestId?: string;
      evidence: "receipt" | "read_only_lookup";
    };

export async function recordPublicationOutcome(
  db: PrismaClient,
  input: {
    organizationId: string;
    attemptId: string;
    expectedVersion: number;
    actorId: string;
    outcome: Outcome;
  },
) {
  const { organizationId: org, outcome } = input;
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${org} FOR UPDATE`;
    const attempt = await tx.publicationAttempt.findFirst({
      where: { id: input.attemptId, organizationId: org },
    });
    if (!attempt) throw new NotFoundException("Publication attempt not found.");
    if (
      attempt.version !== input.expectedVersion ||
      !(
        attempt.status === "SUBMITTING" ||
        (attempt.status === "UNKNOWN" && outcome.kind === "confirmed")
      )
    )
      throw new ConflictException(
        "Attempt outcome is stale or cannot be changed this way.",
      );
    if (
      outcome.kind === "confirmed" &&
      (!outcome.providerPostId.trim() ||
        (attempt.status === "UNKNOWN" &&
          outcome.evidence !== "read_only_lookup"))
    )
      throw new BadRequestException(
        "An uncertain post needs a verified provider lookup and post ID.",
      );
    if (outcome.kind !== "confirmed" && !outcome.code.trim())
      throw new BadRequestException("Record a bounded outcome code.");
    const next =
      outcome.kind === "confirmed"
        ? "CONFIRMED"
        : outcome.kind === "rejected"
          ? "REJECTED"
          : "UNKNOWN";
    const changed = await tx.publicationAttempt.updateMany({
      where: {
        id: attempt.id,
        organizationId: org,
        status: attempt.status,
        version: input.expectedVersion,
      },
      data: {
        status: next,
        version: { increment: 1 },
        completedAt: new Date(),
        providerRequestId:
          outcome.providerRequestId ?? attempt.providerRequestId,
        providerPostId:
          outcome.kind === "confirmed" ? outcome.providerPostId : null,
        outcomeCode:
          outcome.kind === "confirmed"
            ? outcome.evidence
            : outcome.code.slice(0, 120),
      },
    });
    if (!changed.count)
      throw new ConflictException("Attempt outcome changed concurrently.");
    await tx.auditLog.create({
      data: {
        organizationId: org,
        actorId: input.actorId,
        action: `publication.${next.toLowerCase()}`,
        entityId: attempt.id,
        detail: {
          providerPostId:
            outcome.kind === "confirmed" ? outcome.providerPostId : null,
        },
      },
    });
    if (next === "CONFIRMED" || next === "REJECTED") {
      await createPublishNotification(tx, {
        organizationId: org,
        attemptId: attempt.id,
        actorId: input.actorId,
        status: next,
        providerPostId:
          outcome.kind === "confirmed" ? outcome.providerPostId : null,
        error: outcome.kind === "rejected" ? outcome.code : null,
      });
    }
    return tx.publicationAttempt.findUniqueOrThrow({
      where: { id: attempt.id },
    });
  });
}

// A dead worker may have sent the request. Recovery only marks UNKNOWN; it never calls a provider.
export async function recoverStalePublicationAttempts(
  db: PrismaClient,
  cutoff: Date,
) {
  const stale = await db.publicationAttempt.findMany({
    where: { status: "SUBMITTING", startedAt: { lt: cutoff } },
    take: 100,
  });
  let recovered = 0;
  for (const candidate of stale) {
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${candidate.organizationId} FOR UPDATE`;
      const changed = await tx.publicationAttempt.updateMany({
        where: {
          id: candidate.id,
          status: "SUBMITTING",
          version: candidate.version,
          startedAt: { lt: cutoff },
        },
        data: {
          status: "UNKNOWN",
          outcomeCode: "WORKER_INTERRUPTED",
          completedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (!changed.count) return;
      recovered++;
      await tx.auditLog.create({
        data: {
          organizationId: candidate.organizationId,
          actorId: "system",
          action: "publication.interrupted",
          entityId: candidate.id,
        },
      });
    });
  }
  return recovered;
}
