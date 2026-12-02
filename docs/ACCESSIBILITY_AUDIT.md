# A11Y-01 Accessibility Audit & Verification Scope

Status: **Automated browser/UI fixes implemented and verified in isolated fixture Playwright checks; manual screen-reader, physical-device assistive technology, and full visual/zoom acceptance remain open.**

## Concrete Gaps Fixed (`apps/web/app/*`)

1. **Keyboard Navigation & Focus Management**
   - **`apps/web/app/workspace.tsx`**:
     - Added `tabIndex={-1}` on `<main id="main">` so activating the `"Skip to content"` link transfers keyboard focus to the main landmark.
     - Added mobile navigation drawer focus management (`aria-expanded`, `aria-controls="workspace-sidebar"`, initial focus movement to `"Close navigation"` on open, `Tab`/`Shift+Tab` focus containment while open, `Escape`/backdrop dismissal, and focus restoration to `"Open navigation"`).
     - Kept closed off-screen mobile sidebar controls (`<= 760px`) out of keyboard `Tab` order via `tabIndex={-1}` and hid the collapsed `<nav>` via `aria-hidden` while keeping the `Active workspace` `<select>` accessible for responsive tests and layout bounds (`getBoundingClientRect().right <= 0`).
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
   - **`apps/web/app/auth-ui.tsx`, `workspace-youtube-policy-panel.tsx`, `research-workspace.tsx`, `caption-editor.tsx`**:
     - Added `aria-invalid` and `aria-describedby` associations linking form inputs to their help text and validation/submission `role="alert"` messages.
   - **`apps/web/app/content-workspace.tsx`, `generated-media-panel.tsx`, `social-connections-panel.tsx`, `youtube-policy-review.tsx`**:
     - Added missing `role="alert"` attributes on campaign dialog, worker offline, AI job, and media-generation job error boxes, and `role="status"` on loading states.

4. **Contrast & Theme Parity (`apps/web/app/globals.css`)**
   - Light mode: darkened `--muted` (`#596374`), `--placeholder` (`#626c7d`), form control border `--control-line` (`#838ea0`, preserving WCAG 1.4.11 non-text `>= 3:1`), `--focus-ring` (`#254ad6`), and `.focus-panel` green text (`#3d5038` on `#eaf0e5`).
   - Dark mode: added overrides for `--danger` (`#ff8f9b`, keeping `--danger-solid: #b92f40` for white-on-red `.notification-count`), `--placeholder` (`#93a396`), `--control-line` (`#6d7f74`), `--focus-ring` (`#91aaff`), `.alert.error`, `.inline-notice`, `.calendar-day.today > span`, `.calendar-day > button`, and `.format-icon.video`.
   - Mobile auth (`<= 650px`): gave `.auth-top button` an explicit `--nav` (`#19221f`) background pill so `--lime` text maintains high contrast even across ancestor inheritance or zoom wrapping; fixed `.research-selection` border variable from `--border` to `--line`.

## Automated Verification (`tests/ui/accessibility.spec.ts`)

- Desktop (`1280x800`), mobile (`390x844`), and 200%-zoom-equivalent (`640x800`) Playwright tests verify keyboard skip links, single `<nav>` landmark, `aria-current`, grouped controls, mobile drawer keyboard containment/Escape/return focus, dialog open/dismiss/focus restore, dynamic scene/cue removal focus preservation, calendar button labels, table `scope="col"`, error `aria-invalid`/`aria-describedby`/`role="alert"`, light/dark computed WCAG contrast ratios, and overflow avoidance.
- **Note**: Fixture Playwright tests run against local synthetic test fixtures and do not certify production deployment readiness.

## Open Manual Gates (Require Real Screen Readers / Devices / Human Inspection)

- [ ] **Desktop screen reader walkthroughs**: NVDA (Firefox & Chrome on Windows), VoiceOver (Safari on macOS), and JAWS announcements for dynamic saves (`role="status"`), alerts (`role="alert"`), native `<dialog>` focus/headings, calendar buttons, and storyboard scene reordering.
- [ ] **Mobile screen reader & touch-device walkthroughs**: VoiceOver on iOS Safari and TalkBack on Android Chrome across onboarding, mobile drawer navigation, media library dialogs, and forms.
- [ ] **Manual browser zoom & forced-colors checks**: Full visual/keyboard review at 200% browser zoom, 320 CSS-pixel text reflow across every secondary view, and Windows High Contrast / CSS `forced-colors: active` mode.

