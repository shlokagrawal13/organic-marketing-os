import {
  Body,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Req,
  UseGuards,
  Module,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  AuthedRequest,
  Db,
  TenantGuard,
  Roles,
  parse,
  idSchema,
} from "./common";
import { token, digest } from "../../../packages/core/security";
import { AuthModule, Mailer } from "./auth";
import { LocalizationController, LocalizationService } from "./localization";
const timezone = z.string().refine((v) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}, "Select a valid timezone.");
const teamRoleSchema = z.enum([
  "OWNER",
  "ADMIN",
  "EDITOR",
  "CREATOR",
  "ANALYST",
  "CLIENT",
]);
const teamListQuerySchema = z
  .object({
    q: z.string().max(120).optional(),
    role: teamRoleSchema.optional(),
    memberTake: z.coerce.number().int().min(1).max(100).default(50),
    memberCursor: z.string().uuid().optional(),
    invitationTake: z.coerce.number().int().min(1).max(100).default(50),
    invitationCursor: z.string().uuid().optional(),
    section: z.enum(["all", "members", "invitations"]).default("all"),
  })
  .strict();
const workspace = z
  .object({
    name: z.string().trim().min(2).max(100),
    timezone: timezone.default("Asia/Kolkata"),
  })
  .strict();
const workspaceUpdate = workspace.extend({
  expectedRevision: z.number().int().nonnegative().max(2147483646),
});
@Controller("organizations")
export class OrganizationsController {
  constructor(private db: Db) {}
  @Get() list(@Req() req: AuthedRequest) {
    return this.db.membership.findMany({
      where: { userId: req.userId },
      include: { organization: true },
      orderBy: { createdAt: "asc" },
    });
  }
  @Post() async create(@Req() req: AuthedRequest, @Body() body: unknown) {
    const data = parse(workspace, body);
    return this.db.organization.create({
      data: {
        ...data,
        memberships: { create: { userId: req.userId, role: "OWNER" } },
        audits: {
          create: { actorId: req.userId, action: "workspace.created" },
        },
      },
    });
  }
  @Post("accept-invitation") async accept(
    @Req() req: AuthedRequest,
    @Body() body: unknown,
  ) {
    const data = parse(
      z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
      body,
    );
    return this.db.$transaction(async (tx) => {
      const invite = await tx.invitation.findUnique({
        where: { tokenHash: digest(data.token) },
      });
      const user = await tx.user.findUniqueOrThrow({
        where: { id: req.userId },
      });
      if (
        !invite ||
        invite.expiresAt < new Date() ||
        user.email !== invite.email
      )
        throw new BadRequestException(
          "This invitation is invalid or belongs to another email.",
        );
      const removed = await tx.invitation.deleteMany({
        where: { id: invite.id },
      });
      if (!removed.count)
        throw new BadRequestException("Invitation already accepted.");
      await tx.membership.upsert({
        where: {
          userId_organizationId: {
            userId: req.userId,
            organizationId: invite.organizationId,
          },
        },
        create: {
          userId: req.userId,
          organizationId: invite.organizationId,
          role: invite.role,
        },
        update: {},
      });
      await tx.auditLog.create({
        data: {
          organizationId: invite.organizationId,
          actorId: req.userId,
          action: "team.joined",
        },
      });
      return { organizationId: invite.organizationId };
    });
  }
}
@Controller("workspaces/:organizationId")
@UseGuards(TenantGuard)
export class WorkspaceController {
  constructor(
    private db: Db,
    private mail: Mailer,
  ) {}
  @Get() get(@Req() req: AuthedRequest) {
    return this.db.organization.findUniqueOrThrow({
      where: { id: req.organizationId },
    });
  }
  @Patch() @Roles("OWNER", "ADMIN") async update(
    @Req() req: AuthedRequest,
    @Body() body: unknown,
  ) {
    const data = parse(workspaceUpdate, body);
    const { expectedRevision, ...settings } = data;
    return this.db.$transaction(async (tx) => {
      const updated = await tx.organization.updateMany({
        where: { id: req.organizationId, settingsRevision: expectedRevision },
        data: { ...settings, settingsRevision: { increment: 1 } },
      });
      if (!updated.count)
        throw new ConflictException(
          "Workspace settings changed. Export your local edits and reload before saving.",
        );
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: req.organizationId },
      });
      await tx.auditLog.create({
        data: {
          organizationId: req.organizationId,
          actorId: req.userId,
          action: "workspace.updated",
          detail: { settingsRevision: org.settingsRevision },
        },
      });
      return org;
    });
  }
  @Get("team") @Roles("OWNER", "ADMIN") async team(
    @Req() req: AuthedRequest,
    @Query() rawQuery: unknown,
  ) {
    const query = parse(teamListQuerySchema, rawQuery ?? {});
    // Prisma contains uses PostgreSQL LIKE patterns. Match the local literal filter.
    const search = (query.q ?? "")
      .normalize("NFC")
      .trim()
      .replace(/[\\%_]/g, "\\$&");
    const memberBaseWhere: Prisma.MembershipWhereInput = {
      organizationId: req.organizationId,
      ...(query.role ? { role: query.role } : {}),
      ...(search
        ? {
            user: {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            },
          }
        : {}),
    };
    const invitationBaseWhere: Prisma.InvitationWhereInput = {
      organizationId: req.organizationId,
      ...(query.role ? { role: query.role } : {}),
      ...(search ? { email: { contains: search, mode: "insensitive" } } : {}),
    };

    const loadMembers = query.section === "all" || query.section === "members";
    const loadInvitations =
      query.section === "all" || query.section === "invitations";

    const fetchMembers = async () => {
      if (!loadMembers) return { items: [], page: null };
      let cursorRow: { userId: string; createdAt: Date } | null = null;
      if (query.memberCursor) {
        cursorRow = await this.db.membership.findFirst({
          where: { ...memberBaseWhere, userId: query.memberCursor },
          select: { userId: true, createdAt: true },
        });
        if (!cursorRow) {
          throw new NotFoundException("Team cursor not found.");
        }
      }
      const listWhere: Prisma.MembershipWhereInput = cursorRow
        ? {
            AND: [
              memberBaseWhere,
              {
                OR: [
                  { createdAt: { gt: cursorRow.createdAt } },
                  {
                    createdAt: cursorRow.createdAt,
                    userId: { gt: cursorRow.userId },
                  },
                ],
              },
            ],
          }
        : memberBaseWhere;
      const [totalCount, rows] = await Promise.all([
        this.db.membership.count({ where: memberBaseWhere }),
        this.db.membership.findMany({
          where: listWhere,
          orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
          take: query.memberTake + 1,
          select: {
            userId: true,
            organizationId: true,
            role: true,
            createdAt: true,
            user: { select: { id: true, name: true, email: true } },
          },
        }),
      ]);
      const hasMore = rows.length > query.memberTake;
      const items = hasMore ? rows.slice(0, query.memberTake) : rows;
      return {
        items,
        page: {
          take: query.memberTake,
          totalCount,
          nextCursor: hasMore ? items[items.length - 1].userId : null,
          hasMore,
        },
      };
    };

    const fetchInvitations = async () => {
      if (!loadInvitations) return { items: [], page: null };
      let cursorRow: { id: string; createdAt: Date } | null = null;
      if (query.invitationCursor) {
        cursorRow = await this.db.invitation.findFirst({
          where: { ...invitationBaseWhere, id: query.invitationCursor },
          select: { id: true, createdAt: true },
        });
        if (!cursorRow) {
          throw new NotFoundException("Team cursor not found.");
        }
      }
      const listWhere: Prisma.InvitationWhereInput = cursorRow
        ? {
            AND: [
              invitationBaseWhere,
              {
                OR: [
                  { createdAt: { lt: cursorRow.createdAt } },
                  {
                    createdAt: cursorRow.createdAt,
                    id: { lt: cursorRow.id },
                  },
                ],
              },
            ],
          }
        : invitationBaseWhere;
      const [totalCount, rows] = await Promise.all([
        this.db.invitation.count({ where: invitationBaseWhere }),
        this.db.invitation.findMany({
          where: listWhere,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: query.invitationTake + 1,
          select: {
            id: true,
            email: true,
            role: true,
            expiresAt: true,
            createdAt: true,
          },
        }),
      ]);
      const hasMore = rows.length > query.invitationTake;
      const items = hasMore ? rows.slice(0, query.invitationTake) : rows;
      return {
        items,
        page: {
          take: query.invitationTake,
          totalCount,
          nextCursor: hasMore ? items[items.length - 1].id : null,
          hasMore,
        },
      };
    };

    const [memberResult, invitationResult] = await Promise.all([
      fetchMembers(),
      fetchInvitations(),
    ]);

    return {
      members: memberResult.items,
      invitations: invitationResult.items,
      memberPage: memberResult.page,
      invitationPage: invitationResult.page,
    };
  }
  @Post("team/invite") @Roles("OWNER", "ADMIN") async invite(
    @Req() req: AuthedRequest,
    @Body() body: unknown,
  ) {
    const data = parse(
      z
        .object({
          email: z
            .string()
            .email()
            .transform((v) => v.toLowerCase()),
          role: z.enum(["ADMIN", "EDITOR", "CREATOR", "ANALYST", "CLIENT"]),
        })
        .strict(),
      body,
    );
    const raw = token(),
      expiresAt = new Date(Date.now() + 7 * 86400000);
    if (!this.mail.configured)
      throw new BadRequestException(
        "Configure email delivery before inviting teammates.",
      );
    const org = await this.db.organization.findUniqueOrThrow({
      where: { id: req.organizationId },
    });
    const row = await this.db.invitation.upsert({
      where: {
        organizationId_email: {
          organizationId: req.organizationId,
          email: data.email,
        },
      },
      create: {
        organizationId: req.organizationId,
        ...data,
        tokenHash: digest(raw),
        expiresAt,
      },
      update: { role: data.role, tokenHash: digest(raw), expiresAt },
    });
    await this.mail.send(
      data.email,
      `Join ${org.name} on Marketing OS`,
      `You have been invited as ${data.role}. Sign in with this email and open ${process.env.WEB_ORIGIN || "http://localhost:3000"}/?invite=${raw}`,
    );
    await this.db.auditLog.create({
      data: {
        organizationId: req.organizationId,
        actorId: req.userId,
        action: "team.invited",
        entityId: row.id,
      },
    });
    return { id: row.id, email: row.email, role: row.role };
  }
  @Delete("team/:userId") @Roles("OWNER") async remove(
    @Req() req: AuthedRequest,
    @Param("userId") userId: string,
  ) {
    idSchema.parse(userId);
    if (userId === req.userId)
      throw new BadRequestException(
        "You cannot remove your own owner membership.",
      );
    const deleted = await this.db.membership.deleteMany({
      where: {
        organizationId: req.organizationId,
        userId,
        role: { not: "OWNER" },
      },
    });
    if (!deleted.count)
      throw new NotFoundException("Non-owner member not found.");
    await this.db.auditLog.create({
      data: {
        organizationId: req.organizationId,
        actorId: req.userId,
        action: "team.removed",
        entityId: userId,
      },
    });
    return { ok: true };
  }
  @Get("activity") async activity(@Req() req: AuthedRequest) {
    const rows = await this.db.auditLog.findMany({
      where: { organizationId: req.organizationId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      select: {
        id: true,
        organizationId: true,
        action: true,
        createdAt: true,
        detail: true,
      },
    });
    // Activity is a member-facing summary. Keep raw audit details in the audit log.
    return rows.map(({ detail, ...row }) => {
      const revision =
        detail && typeof detail === "object" && !Array.isArray(detail)
          ? detail.revision
          : undefined;
      return typeof revision === "number" &&
        Number.isSafeInteger(revision) &&
        revision >= 0
        ? { ...row, detail: { revision } }
        : row;
    });
  }
}
@Module({
  imports: [AuthModule],
  controllers: [
    OrganizationsController,
    WorkspaceController,
    LocalizationController,
  ],
  providers: [TenantGuard, LocalizationService],
})
export class OrganizationsModule {}
