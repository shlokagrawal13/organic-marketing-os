# A11Y-01 Accessibility Audit & Verification Scope

Status: **Automated browser/UI fixes implemented and verified in isolated fixture Playwright checks; manual screen-reader, physical-device assistive technology, and full visual/zoom acceptance remain open.**

## Concrete Gaps Fixed (`apps/web/app/*`)

1. **Keyboard Navigation & Focus Management**
   - **`apps/web/app/workspace.tsx`**:
     - Added `tabIndex={-1}` on `<main id="main">` so activating the `"Skip to content"` link transfers keyboard focus to the main landmark.
     - Added mobile navigation drawer focus management (`aria-expanded`, `aria-controls="workspace-sidebar"`, initial focus movement to `"Close navigation"` on open, `Tab`/`Shift+Tab` focus containment while open, `Escape`/backdrop dismissal restoring focus to `"Open navigation"`, and moving focus outside `#workspace-sidebar` to `#main` before closing when a mobile nav item is activated or viewport shrinks below `760px`).
     - Made the entire collapsed mobile sidebar (`<= 760px`) non-interactive and excluded from the accessibility tree (`inert` + `aria-hidden="true"` on `#workspace-sidebar` plus CSS `visibility: hidden` when collapsed and `tabIndex={-1}` on controls) while restoring full semantics when opened.
   - **`apps/web/app/media-workspace.tsx`**:
     - Fixed the `"Edit asset"` `<dialog>` opening timing so `showModal()` runs in `useEffect` after `editing` mounts content, added `aria-labelledby`, and restored focus to the triggering `"Edit ..."` button on close when connected.
   - **`apps/web/app/content-workspace.tsx` & `apps/web/app/caption-editor.tsx`**:
     - Added `aria-labelledby`, `type="button"` on close controls, form reset, and opener focus restoration to the `"Create a campaign"` `<dialog>`.
     - Preserved keyboard focus when deleting caption cues (shifting to the remaining cue or `"Add caption cue"`), removing storyboard scenes (shifting to the adjacent scene or `"Add scene"`), or reordering scenes to first/last boundaries where the clicked direction button becomes `disabled`.
   - **`apps/web/app/globals.css`**:
     - Added `summary:focus-visible` and `[tabindex]:focus-visible` focus rings and strengthened `--focus-ring` to `#254ad6` in light mode (`#91aaff` in dark mode; `--lime` `#c8f34d` inside `.sidebar`, `.auth-story`, and mobile `.auth-top button`).

2. **Landmarks, Semantics & Labels**
   - **`apps/web/app/auth-ui.tsx` & `apps/web/app/globals.css`**:
     - Made the primary task heading inside `.auth-form-wrap` the page `<h1>` and `.auth-story` hero copy `<h2>` so an `<h1>` remains visible at `<= 650px` mobile viewports rather than disappearing when `.auth-story-main` collapses.
   - **`apps/web/app/workspace.tsx`**:
     - Converted unlinked `"Focus platforms"` `<label>` and multi-input `"Brand colors"` `<label>` wrappers into semantic `<fieldset className="field-group"><legend>...</legend></fieldset>` groups.
     - Added `aria-label="Brand foundation progress"` to `<progress>`.
     - Separated `<small id="workspace-role-hint">` outside the `<label>` of `Active workspace` and linked it via `aria-describedby` so the combobox accessible name stays exact.
     - Added `aria-current="page"` and explicit `type="button"` on `"Connections"` and `"Settings"` while preserving the single `<nav aria-label="Main navigation">` landmark.
   - **`apps/web/app/content-workspace.tsx`, `credits-workspace.tsx`, `operations-workspace.tsx`, `workspace-settings.tsx`**:
     - Added full date, platform, and title `aria-label` attributes to `.calendar-day` buttons.
     - Added `scope="col"` on table column headers and descriptive `aria-label`s on workspace data tables.
     - Applied `className="check-label"` to the settings autosave checkbox label so checkbox alignment matches surrounding checkboxes.

3. **Error States & Live Regions**
   - **`apps/web/app/auth-ui.tsx`, `apps/web/app/api-client.ts`, `workspace-youtube-policy-panel.tsx`, `research-workspace.tsx`, `caption-editor.tsx`**:
     - Propagated API `issues` field errors and set `aria-invalid` on auth/workspace setup fields only for matching field validation or duplicate-email conflict errors (leaving generic/transient server errors at the `role="alert"` form level without falsely flagging unrelated inputs), while keeping `aria-describedby` alert associations intact.
   - **`apps/web/app/content-workspace.tsx`, `generated-media-panel.tsx`, `social-connections-panel.tsx`, `youtube-policy-review.tsx`**:
     - Added missing `role="alert"` attributes on campaign dialog, worker offline, AI job, and media-generation job error boxes, and `role="status"` on loading states.

4. **Contrast & Theme Parity (`apps/web/app/globals.css`)**
   - Light mode: darkened `--muted` (`#596374`), `--placeholder` (`#626c7d`), form control border `--control-line` (`#838ea0`, preserving WCAG 1.4.11 non-text `>= 3:1`), `--focus-ring` (`#254ad6`), and `.focus-panel` green text (`#3d5038` on `#eaf0e5`).
   - Dark mode: added overrides for `--danger` (`#ff8f9b`, keeping `--danger-solid: #b92f40` for white-on-red `.notification-count`), `--placeholder` (`#93a396`), `--control-line` (`#6d7f74`), `--focus-ring` (`#91aaff`), `.alert.error`, `.inline-notice`, `.calendar-day.today > span`, `.calendar-day > button`, and `.format-icon.video`.
   - Mobile auth (`<= 650px`): gave `.auth-top button` an explicit `--nav` (`#19221f`) background pill so `--lime` text maintains high contrast even across ancestor inheritance or zoom wrapping; fixed `.research-selection` border variable from `--border` to `--line`.
   - **320px Reflow & 200% Zoom (`apps/web/app/globals.css`)**:
     - Fixed `.topbar`, `.breadcrumb`, `.topbar-right`, and `<= 420px` spacing so `.topbar` controls and avatar stay within `320px` without horizontal overflow across all primary and secondary views.
     - Positioned `.notification-popover` relative to `.topbar` on `<= 760px` (`calc(100vw - 1.25rem)`) and turned `.notification-popover` into a flex column with `min-height: 0` scrollable `.notification-list`/`.notification-preferences` so `320px` width never clips left and `400px` height (200% zoom) never clips bottom content.
     - Enabled clean row wrapping (`flex-wrap: wrap`, `white-space: nowrap` non-shrinking labels, and column stacking `<= 480px`) on `.account-row` and `.section-top` (`.pill` max-width wrapping), scaled `.calendar-grid` tracks in `rem` with unwrapped `.calendar-day b` titles, and scaled `.sidebar` width smoothly with `rem` on desktop (`min(26vw, max(252px, 15.75rem))`) at 200% root font scaling.
   - **Windows High Contrast (`@media (forced-colors: active)`)**:
     - Added `forced-color-adjust: none` with explicit system `Highlight` / `HighlightText` borders and fills for `.nav-item.active`, `.filter-tabs button.selected`, `.calendar-day.today > span`, `.notification-count`, and `.step-check.done` (preventing Chromium's opaque `Canvas` text backplate over `Highlight` backgrounds), `:focus-visible` outlines, restored native `progress` borders, `ButtonBorder` on `.calendar-day > button`, `CanvasText` borders on avatars/badges/alerts/pills/status indicators and open mobile drawer (`border-right: 2px solid CanvasText`), and preserved backdrop distinction on `.nav-scrim`.

## A11Y-01B media preview naming

Asset-library video/audio controls now expose asset-specific names; storyboard video controls expose their scene number. Existing media browser coverage checks the audio name. The asset edit dialog now restores focus after closed state commits, so immediate Escape/reopen works. Final A11Y-01B commit b2c22a7/run #327 passed 78 browser cases and all three CI jobs/41 steps. Manual screen-reader and device gates below remain open.

## Automated Verification (`tests/ui/accessibility.spec.ts`)

- Desktop (`1280x800`), mobile (`390x844`), narrow reflow (`320x568`), 200% zoom (`640x400` and 200% root font scaling on `1280x800`), and Chromium `forced-colors: active` emulation tests verify keyboard skip links, single `<nav>` landmark, `aria-current`, grouped controls, mobile drawer keyboard containment/Escape/return focus, dialog open/dismiss/focus restore, dynamic scene/cue removal focus preservation, calendar button labels, table `scope="col"`, error `aria-invalid`/`aria-describedby`/`role="alert"`, light/dark computed WCAG contrast ratios, zero `320px` topbar/popover/account-row overflow, and forced-colors borders/active indicators.
- **Note**: Automated Playwright tests and headless Chromium `forced-colors` emulation run against local synthetic test fixtures and do not certify production deployment readiness or replace physical hardware/real screen-reader audits.

## Open Manual Gates (Require Real Screen Readers / Devices / Human Inspection)

- [ ] **Desktop screen reader walkthroughs**: NVDA (Firefox & Chrome on Windows), VoiceOver (Safari on macOS), and JAWS announcements for dynamic saves (`role="status"`), alerts (`role="alert"`), native `<dialog>` focus/headings, calendar buttons, and storyboard scene reordering.
- [ ] **Mobile screen reader & touch-device walkthroughs**: VoiceOver on iOS Safari and TalkBack on Android Chrome across onboarding, mobile drawer navigation, media library dialogs, and forms.
- [ ] **Real OS High Contrast & Human Zoom Review**: Visual inspection with native Windows High Contrast desktop themes and real hardware/browser 200% zoom interaction.
