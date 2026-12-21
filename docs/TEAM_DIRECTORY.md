# Team Directory Local Filtering

Scope: client-side filtering inside `apps/web/app/team.tsx` backed by pure helpers in `apps/web/app/team-directory-helpers.ts` and scoped layout styles in `apps/web/app/team.module.css`. No API, schema, migration, role, or invitation-delivery behavior changed.

## API Boundary

`GET /workspaces/:organizationId/team` (`apps/api/src/organizations.ts`) requires `TenantGuard` and `@Roles("OWNER", "ADMIN")` and returns the workspace's `members` and `invitations` arrays directly without cursor pagination or server-side search parameters.

## UI Behavior

- **Local-only filter**: filters only the rows already loaded in the authorized workspace view. Never fetches extra directory data and never persists names, emails, or search queries to URLs, `localStorage`, `sessionStorage`, logs, or telemetry.
- **Controls**: accessible search input (`Find members or invitations`, matching normalized member name/email and invitation email using NFC + trim + case-insensitive matching), exact role `<select>` (`All roles`, `OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST`, `CLIENT`), and `Clear filters` (resets both filters and restores keyboard focus to the search input).
- **Truthful counts & states**: polite `role="status"` summary shows `Showing X of Y loaded members · A of B loaded invitations.` with explicit scope text, distinguishing empty workspace state from no-match filter state for both members and pending invitations.
- **Safety & identity**: rows keep stable `userId`/`id` keys (`data-member-id`, `data-invitation-id`); duplicate member names stay distinct by email and removals target exact `userId` while preserving owner restrictions, self-protection, pending write tracking, and `Remove` confirmation. Filters reset on workspace switch, role prop change, and `401`/`403` access denial (which also clears loaded members, invitations, and directory controls).
- **Mobile & keyboard**: responsive flex layout down to `320px` via `team.module.css` with `overflow-wrap: anywhere` on long emails and zero global CSS edits.

## Limitations

- Filtering applies only to rows returned by the current authorized `GET /team` response; if server pagination is added later, the UI should be updated to reflect server limits and pagination explicitly.
- No real email or invitation delivery is exercised in automated fixtures; live SMTP, physical devices, and screen-reader testing remain open.

## Integration checks

After a 401 or 403, fetching the team again starts with empty directory filters and invitation address. The invitation role resets to CREATOR.
