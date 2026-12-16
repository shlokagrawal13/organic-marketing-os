import {
  Body,
  Controller,
  ForbiddenException,
  HttpException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { AuthedRequest, Cache, Db, parse } from "./common";
import { verifyPassword } from "../../../packages/core/security";
import {
  ERASED_WORKSPACE_NAME,
  WORKSPACE_ERASED_ACTION,
} from "../../../packages/core/platform-admin";
import {
  assertPersonalExportPreconditions,
  projectPersonalAccountExport,
  serializePersonalAccountNdjson,
  PersonalExportContractError,
  MAX_PERSONAL_MEMBERSHIPS,
  PERSONAL_EXPORT_THROTTLE_WINDOW_SECONDS,
} from "../../../packages/core/personal-export";

@Controller("auth")
export class PersonalExportController {
  constructor(
    private db: Db,
    private cache: Cache,
  ) {}

  @Post("personal-export")
  async download(
    @Req() req: AuthedRequest,
    @Body() body: unknown,
    @Query() query: unknown,
    @Res() res: Response,
  ) {
    res.set("Cache-Control", "private, no-store");
    parse(z.strictObject({}), query);
    const { currentPassword } = parse(
      z.strictObject({ currentPassword: z.string().min(1).max(128) }),
      body,
    );
    const { userId, sessionId } = req;
    const account = await this.db.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true, verifiedAt: true },
    });
    if (!account?.verifiedAt)
      throw new ForbiddenException(
        "Verify your email before exporting account data.",
      );
    const granted = await this.cache.client.set(
      "personal-export:" + userId,
      "1",
      "EX",
      PERSONAL_EXPORT_THROTTLE_WINDOW_SECONDS,
      "NX",
    );
    if (!granted)
      throw new HttpException(
        "Wait one minute between account export requests.",
        429,
      );
    if (!(await verifyPassword(currentPassword, account.passwordHash)))
      throw new ForbiddenException(
        "Current password is incorrect. Retry in one minute.",
      );
    const reauthenticatedAt = new Date();
    if (res.destroyed) return;
    const cancellation = new AbortController();
    const abort = () => cancellation.abort();
    res.once("close", abort);
    try {
      const file = await this.db.$transaction(
        async (tx) => {
          // Check session ownership and credential rotation again after password verification.
          const session = await tx.session.findFirst({
            where: {
              id: sessionId,
              userId,
              expiresAt: { gt: new Date() },
              user: {
                passwordHash: account.passwordHash,
                verifiedAt: { not: null },
              },
            },
            select: {
              user: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  verifiedAt: true,
                  createdAt: true,
                },
              },
            },
          });
          if (!session) throw new UnauthorizedException("Sign in again.");
          const { signal } = cancellation;
          assertPersonalExportPreconditions(
            {
              userId,
              sessionId,
              verifiedAt: session.user.verifiedAt,
              reauthenticatedAt,
            },
            { signal },
          );
          const memberships = await tx.membership.findMany({
            where: {
              userId,
              organization: {
                name: { not: ERASED_WORKSPACE_NAME },
                audits: { none: { action: WORKSPACE_ERASED_ACTION } },
              },
            },
            select: {
              userId: true,
              organizationId: true,
              role: true,
              createdAt: true,
              organization: {
                select: { id: true, name: true, createdAt: true },
              },
            },
            take: MAX_PERSONAL_MEMBERSHIPS + 1,
          });
          const projection = projectPersonalAccountExport({
            sessionUserId: userId,
            user: session.user,
            memberships,
          });
          const result = await serializePersonalAccountNdjson(projection, {
            signal,
          });
          await tx.accountExportEvent.create({ data: { userId } });
          return result;
        },
        { isolationLevel: "RepeatableRead" },
      );
      if (!res.destroyed)
        res
          .status(200)
          .set(file.headers)
          .attachment("personal-account.ndjson")
          .type("application/x-ndjson")
          .send(file.ndjson);
    } catch (err) {
      if (res.destroyed) return;
      if (
        err instanceof PersonalExportContractError &&
        err.code === "LIMIT_EXCEEDED"
      )
        throw new HttpException(
          "Personal export exceeds the supported size.",
          413,
        );
      throw err;
    } finally {
      res.off("close", abort);
    }
  }
}
