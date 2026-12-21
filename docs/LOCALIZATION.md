# Market Localization & Cultural Fit (LOCALIZATION-01A-C)

`packages/core/localization.ts`, `apps/api/src/localization.ts`, and `apps/web/app/localization-panel.tsx` implement workspace localization readiness audits and interactive adaptation checks aligned with `docs/MASTER_SPEC.md` Section 22 (`22. LOCALIZATION`) without requiring database migrations.

## Capabilities

- **Target market profiles (`8` supported locales)**: `IN_EN_HINGLISH`, `IN_HI`, `US_EN`, `UK_EN`, `UAE_EN`, `SG_EN`, `EU_DE`, and `JP_JA`, automatically defaulting from the workspace's configured `Organization.timezone` (e.g., `Asia/Kolkata` -> `IN_EN_HINGLISH`).
- **Ten-dimension evaluation (`STRUCTURAL_LOCALE_HEURISTIC`)**:
  - **Language & script**: Detects missing Devanagari (`IN_HI`) or Japanese kana/kanji (`JP_JA`) scripts in customer-facing text.
  - **Currency & pricing alignment**: Flags mismatched symbols/ISO codes (e.g., USD `$`, EUR `€`, GBP `£`) relative to target currency (`INR`, `USD`, `GBP`, `AED`, `SGD`, `EUR`, `JPY`).
  - **Time zone alignment**: Compares `Organization.timezone` against the target market's primary timezones and flags external abbreviations (`PST`, `EST`, `BST`, `CET`, `JST`) in copy.
  - **Cultural references, examples & humor guidance**: Surfaces regional humor/idiom dos-and-don'ts and local pricing/unit conventions alongside `BrandBrain` voice/humor/CTA style.
  - **Local terminology**: Flags region-specific mismatches such as `zip code` (suggests `PIN code` / `postcode` / `PLZ`) or `sales tax` (suggests `GST` / `MwSt`) or `lakh/crore` outside South Asia.
  - **CTA adaptation**: Flags missing CTAs and surfaces localized call-to-action guidance.
  - **Seasonal events & market context**: Grounds seasonal cues in both locale festival/milestone calendars and the workspace's active non-expired, non-rejected `ResearchRecord` entries (`SEASONAL`, `AUDIENCE`, `COMMUNITY`).

## Endpoints & Security

- `GET /api/workspaces/:organizationId/localization/audit` — Paginated audit of non-archived workspace `ContentItem` drafts against the selected market profile.
- `POST /api/workspaces/:organizationId/localization/check` — Read-only adaptation analyzer (`HTTP 200`, no draft writes) for testing copy (`title`, `hook`, `body`, `cta`, `platform`).
- `GET /api/workspaces/:organizationId/localization/export` — Exports audit summaries as `json` or RFC-4180 CWE-1236 formula-safe UTF-8 BOM (`0xEF 0xBB 0xBF`) `csv` with `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, and an `AuditLog` entry (`localization.exported`).
- **Role & tenant guards**: Staff roles (`OWNER`, `ADMIN`, `EDITOR`, `CREATOR`, `ANALYST`) are authorized; `CLIENT` receives `403`, cross-tenant callers receive `404`, and credential/internal fields (`passwordHash`, `objectKey`, `runToken`, `providerRequestId`, `tokenHash`) are stripped/redacted.

## Explicit Limits

- Lexical/structural checks (`STRUCTURAL_LOCALE_HEURISTIC`) catch script, currency, timezone, CTA, and common terminology friction; human native-speaker review remains required for idiomatic fluency, humor timing, and nuanced cultural sensitivity.
- Bounded scan coverage (`1,000` active drafts / `100` active seasonal/audience research records by default) checks total tenant counts in SQL and explicitly sets `coverage.complete=false` (`pagination.truncated=true`) with a disclosure notice whenever limits are reached; UI exports abort cleanly on locale switches, refresh, access loss, or unmount.
- External live regional trend ingestion remains separate from workspace manual `ResearchRecord` context.

## Access-loss, export guard, and error-sanitization hardening (`localization-access-review`)

- `localization-panel.tsx` and pure helpers in `localization-panel-helpers.ts` handle `401` (session expired), `403` (restricted to staff roles), and `404` (workspace unavailable) consistently across audit `GET`, adaptation check `POST`, and both CSV and JSON exports.
- Access loss only fires when the failing request still matches the active workspace/scope, preventing stale responses from a prior workspace from denying the newly selected workspace. When triggered, it atomically aborts sibling in-flight requests, clears the report, draft inputs (`title`, `hook`, `body`, `cta`), preview result, pagination/locale state, errors, and export notices, and moves keyboard focus onto the panel heading.
- Switching workspaces (`base`) clears draft inputs, `targetLocale`, and `skip` before loading the new workspace so prior-tenant copy and paging never leak across tenants.
- CSV/JSON exports use a synchronous `exportLockRef` against duplicate clicks, check stale-scope guards before inspecting HTTP status codes, validate `text/csv` content types (failing closed on HTML proxy login pages), and validate JSON payload shapes before triggering downloads.
- Error messages are strictly allowlisted via `sanitizeUserFacingError` (`COMMON_SAFE_UI_ERRORS` + `LOCALIZATION_SAFE_ERRORS`), `role="alert"` excludes the `Retry` button, `Retry` replays only `GET /localization/audit` (never `POST /localization/check`), keyboard focus is restored across pagination/refresh/retry, and `skip > 0` provides a safe `Previous drafts page` recovery control when total drafts shrink past the current offset.
