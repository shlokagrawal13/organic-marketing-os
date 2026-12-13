export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
export const DEFAULT_UI_SESSIONS_TAKE = 10;

export type ActiveSessionItem = {
  id: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
};

export type SessionListResponse = {
  totalCount: number;
  take: number;
  nextCursor: string | null;
  items: ActiveSessionItem[];
};

export type PasswordFieldErrors = {
  currentPassword?: boolean;
  newPassword?: boolean;
  confirmPassword?: boolean;
};

export type PasswordFormValidation =
  | { valid: true }
  | {
      valid: false;
      message: string;
      fieldErrors: PasswordFieldErrors;
    };

export function validateChangePasswordForm(input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): PasswordFormValidation {
  if (!input.currentPassword) {
    return {
      valid: false,
      message: "Enter your current password.",
      fieldErrors: { currentPassword: true },
    };
  }
  if (input.currentPassword.length > MAX_PASSWORD_LENGTH) {
    return {
      valid: false,
      message: `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters.`,
      fieldErrors: { currentPassword: true },
    };
  }
  if (input.newPassword.length < MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      message: `Use at least ${MIN_PASSWORD_LENGTH} characters for your new password.`,
      fieldErrors: { newPassword: true },
    };
  }
  if (input.newPassword.length > MAX_PASSWORD_LENGTH) {
    return {
      valid: false,
      message: `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters.`,
      fieldErrors: { newPassword: true },
    };
  }
  if (input.newPassword === input.currentPassword) {
    return {
      valid: false,
      message: "Choose a new password that differs from your current password.",
      fieldErrors: { newPassword: true },
    };
  }
  if (input.confirmPassword !== input.newPassword) {
    return {
      valid: false,
      message: "New password confirmation does not match.",
      fieldErrors: { confirmPassword: true },
    };
  }
  return { valid: true };
}

export function mergeUniqueSessions(
  existing: ActiveSessionItem[],
  incoming: ActiveSessionItem[],
): ActiveSessionItem[] {
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export function formatSessionTimestamp(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return new Date(parsed).toLocaleString();
}
