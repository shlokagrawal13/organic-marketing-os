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

## Server-side pagination and search (`team-directory-scalability`)

`GET /workspaces/:organizationId/team` now accepts bounded optional query parameters (retaining `TenantGuard` and `@Roles("OWNER", "ADMIN")`, zero schema/migration changes, and bare-request backward compatibility):

- `q` (max 120 chars, NFC-normalized and trimmed): case-insensitive substring search across member `name`/`email` and invitation `email`.
- `role` (`OWNER | ADMIN | EDITOR | CREATOR | ANALYST | CLIENT`): exact role filter across all authorized records in the workspace.
- `memberTake` (`1..100`, default `50`) and `memberCursor` (UUID): deterministic ordering `createdAt ASC, userId ASC` with composite keyset cursor validation scoped to `(organizationId, q, role)`.
- `invitationTake` (`1..100`, default `50`) and `invitationCursor` (UUID): deterministic ordering `createdAt DESC, id DESC` with composite keyset cursor validation scoped to `(organizationId, q, role)`.
- `section` (`all | members | invitations`, default `all`): lets the UI paginate members and invitations independently without refetching the other list.
- Response keeps top-level `members` and `invitations` arrays and adds `memberPage` / `invitationPage` metadata (`{ take, totalCount, nextCursor, hasMore }`). Foreign, missing, or filter-mismatched cursors return an indistinguishable `404` (`"Team cursor not found."`). No `passwordHash` or `tokenHash` is projected.
- The UI keeps bare `/team` when unfiltered and keeps typing instant/local until the user presses Enter or selects **Search directory** (or changes role while more server pages exist), preserving existing local-filter expectations while giving truthful server-total counts and independent **Load more members** / **Load more invitations** buttons.

## Reliability and retry behavior (`team-directory-reliability`)

- Dedicated `AbortController`s and synchronous lock refs protect full reloads, **Load more members**, and **Load more invitations** independently so changing filters, refreshing, switching workspaces, or losing permissions aborts and ignores late pagination responses.
- Transient failures on manual refresh or pagination preserve previously verified rows and offer safe read-only **Retry load more members**, **Retry load more invitations**, or **Retry refresh** buttons (outside `<span role="alert">`) that replay only the failed `GET` without repeating mutations.
- Stale cursor `404` responses stay distinct from `401`/`403` workspace access denial: rows stay visible with a clear prompt to refresh from page 1, while `401`/`403` on any read or write immediately clears rows, pagination metadata, retry cursors, filters, and invite drafts (`email` cleared, `role` reset to `CREATOR`).
- Confirmed removals decrement `memberPage.totalCount` optimistically and refresh under active filters, disabling **Load more** while a post-mutation `refreshError` awaits read-only retry.

## Accessibility and layout hardening (`team-directory-a11y`)

- Keyboard **Load more members** and **Load more invitations** move focus to the first newly appended row (or back to search/refresh when no new row exists) so unmounting the final-page button never drops focus to `BODY`.
- Keyboard **Remove** moves focus to the next available member action (or search/refresh if none remain) as soon as the deletion completes, without waiting for the follow-up reload to finish.
- Both members and pending invitations expose explicit `role="list"` / `role="listitem"` semantics and `aria-busy` indicators, with `role="alert"` strictly scoped to error text spans outside retry buttons and explicit permission-denied copy when `401`/`403` occurs.
- `team.module.css` uses the app theme tokens (`--line`, `--surface-alt`), overrides `.account-row span` specificity so long unbroken invitation emails wrap cleanly alongside member names/emails (`overflow-wrap: anywhere`, `word-break: break-word`), keeps zero horizontal overflow at `320px` and `200%` text zoom, and preserves borders/outlines in `forced-colors` mode without editing global CSS.
