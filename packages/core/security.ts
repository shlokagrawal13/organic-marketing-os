import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
const scrypt = promisify(scryptCallback);
export const token = () => randomBytes(32).toString("hex");
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${hash.toString("hex")}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [algorithm, salt, encoded] = stored.split(":");
  if (algorithm !== "scrypt" || !salt || !encoded) return false;
  const hash = (await scrypt(password, salt, 64)) as Buffer;
  const expected = Buffer.from(encoded, "hex");
  return expected.length === hash.length && timingSafeEqual(expected, hash);
}
export const roles = [
  "OWNER",
  "ADMIN",
  "EDITOR",
  "CREATOR",
  "ANALYST",
  "CLIENT",
] as const;
export function canEdit(role: string) {
  return ["OWNER", "ADMIN", "EDITOR", "CREATOR"].includes(role);
}
export function canApprove(role: string) {
  return ["OWNER", "ADMIN", "EDITOR"].includes(role);
}

export const DEFAULT_SESSION_PAGE_SIZE = 25;
export const MAX_SESSION_PAGE_SIZE = 50;

export const FORBIDDEN_AUTH_FIELDS = new Set<string>([
  "passwordHash",
  "tokenHash",
  "password",
  "currentPassword",
  "newPassword",
  "secret",
]);

const sessionTakeQuerySchema = z
  .preprocess(
    (value) => (value === undefined ? undefined : value),
    z.union([
      z.undefined(),
      z
        .string()
        .trim()
        .regex(/^\d+$/, "take must be a positive integer.")
        .transform((value) => Number(value))
        .pipe(z.number().int().min(1).max(MAX_SESSION_PAGE_SIZE)),
      z.number().int().min(1).max(MAX_SESSION_PAGE_SIZE),
    ]),
  )
  .transform((value) => value ?? DEFAULT_SESSION_PAGE_SIZE);

export const sessionListQuerySchema = z
  .object({
    cursor: z.string().uuid().optional(),
    take: sessionTakeQuerySchema,
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, "Enter your current password.")
      .max(128, "Password cannot exceed 128 characters."),
    newPassword: z
      .string()
      .min(12, "Use at least 12 characters.")
      .max(128, "Password cannot exceed 128 characters."),
  })
  .strict();

export type SessionListQuery = z.output<typeof sessionListQuerySchema>;
export type ChangePasswordInput = z.output<typeof changePasswordSchema>;

export function parseSessionListQuery(raw: unknown): SessionListQuery {
  return sessionListQuerySchema.parse(raw ?? {});
}

export function parseChangePasswordInput(raw: unknown): ChangePasswordInput {
  return changePasswordSchema.parse(raw);
}

export interface ActiveSessionProjectionInput {
  id: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface ActiveSessionDto {
  id: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

export function sanitizeActiveSession(
  session: ActiveSessionProjectionInput,
  currentSessionId: string,
): ActiveSessionDto {
  return {
    id: session.id,
    createdAt: session.createdAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
    current: session.id === currentSessionId,
  };
}

export function findForbiddenAuthFields(value: unknown, path = "$"): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenAuthFields(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const nextPath = `${path}.${key}`;
      if (FORBIDDEN_AUTH_FIELDS.has(key)) hits.push(nextPath);
      hits.push(...findForbiddenAuthFields(nested, nextPath));
    }
  }
  return hits;
}
