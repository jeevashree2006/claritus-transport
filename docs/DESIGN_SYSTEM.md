# Claritas Transport design system

How the screens are built, so the next screen looks and behaves like the rest.
Everything here is in `client/src`. Tokens are in `styles/theme.css`, components in `components/ui-kit`.
No new dependencies: plain CSS per component, `lucide-react` icons.

## 1. Tokens (use these, never raw values)

| Group | Tokens | Notes |
|---|---|---|
| Brand blue | `--color-primary` `#408dfb`, `--color-primary-hover`, `--color-primary-soft` | Buttons and fills. White text on `--color-primary` is only 3.3:1, so keep button labels bold and 14px+. |
| Blue for text | `--color-primary-text` `#1d63d6` | Links, active tab, labels on light surfaces. 4.9:1 or better. Never use `--color-primary` for small text. |
| Layout blues | `--color-secondary` `#0c2a5e`, `--color-secondary-deep`, `--color-menu-bg`, `--color-menu-text` | Top bar and sidebar only. |
| Status | `--color-success` / `-soft` / `-strong`, `--color-warning` ..., `--color-danger` ... | Text on a soft background uses the `-strong` colour (6:1 or better). |
| Text | `--color-text` `#21263c` (14.9:1), `--color-text-muted` `#626782` (5.0:1 on the page background) | Muted is for helper text, not for anything the person must read to act. |
| Surfaces | `--color-bg` `#eef3fa`, `--color-surface` `#fff`, `--color-border`, `--color-hover` | |
| Space | `--space-1` 4px up to `--space-6` 24px (4, 8, 12, 16, 20, 24) | One scale. No odd pixel gaps. |
| Type | `--font-size-xs` 12, `sm` 13, `md` 14 (base), `lg` 16, `xl` 20, `2xl` 24, `3xl` 30 | Weights: regular, medium, semibold, bold tokens. |
| Shape | `--radius-sm`, `-lg`, `-full`; `--shadow-sm` | |
| Controls | `--control-height-sm`, `--control-height-md` | Inputs, selects and buttons share heights. |

## 2. Breakpoints

| Width | Layout |
|---|---|
| 768px and up | Sidebar (labels at desktop, icon rail on tablet), tables, two-column detail page. |
| 767px and below | Top bar with menu, single column, **tables become cards** (`mobileCards`), stepper becomes a summary, forms single column. |

Rule: no page may scroll sideways at 375px. Tables that cannot be cards scroll inside their own wrapper.

## 3. Components (`components/ui-kit`)

| Component | Use it for | Notes |
|---|---|---|
| `Button` | Every action | `variant` primary / secondary / ghost / danger, `size` sm, `icon`, `loading`. |
| `Input`, `Select` | Form fields | Props `label`, `hint`, `error`, `icon`, `required`. `required` adds a red `*` and the `required` attribute. Forms use `noValidate`, so the page shows the messages. |
| `FormSection` | Group a long form | `title` + `description`; announced as a named group. |
| `Card`, `PageHeader`, `StatCard` | Page structure | |
| `Table` | Lists | Opt-in: `sort`/`onSortChange` (column `sortable`), `stickyHeader`, `getRowHref` (first cell is a real link), `mobileCards` (column `mobile`: `title` / `badge` / `meta` / `hide`). |
| `SearchInput` | Search a list | Clear button; Escape clears. |
| `Pagination` | Long lists | "Showing a–b of N", rows per page 10/25/50/100. Client-side for now. |
| `Skeleton`, `Loader` | Loading | Skeleton for the first load of a list; respects reduced motion. |
| `EmptyState`, `Alert`, `Badge`, `Modal`, `Avatar`, `Sparkline` | As named | |

## 4. Patterns

**List page** (Requirements is the model): header with the main action, status toggle buttons, search + export, filter bar with removable chips and "Clear all", table, pagination. The empty state says why it is empty and offers "Clear search" or "Clear all filters". Filters that come from another page live in the URL (`?stage=4`).

**Form**: sections, `*` on required fields plus a "Required fields" note, a hint under fields with a rule (capacity, date order), a field is checked when you leave it (not on every key), the first error is focused on submit. Do not show an error line when the next focus is a button: it would move the button before the click lands.

**Detail page**: title and badge, progress (8 steps on wide screens, "Step N of 8" + progress bar on phones), tabs, then the step action first, details after.

## 5. Accessibility rules

- Every control has a visible label or `aria-label`. Icon-only buttons have `aria-label`.
- Focus ring is always visible (`--color-focus-ring`); do not remove outlines.
- Sort headers are buttons with `aria-sort`; the progress bar has `aria-valuenow`/`aria-valuetext`.
- Colour is never the only signal: badges carry words, required fields carry `*`.
- Text colours: 4.5:1 minimum. Check new pairs before adding them (the numbers above were computed with the WCAG formula).
- Reduced motion: skeleton and login animation stop.

## 6. Tests that guard this

`tests/e2e/requirement-list.spec.mjs`, `requirement-form.spec.mjs`, `requirement-detail.spec.mjs` and `keyboard.spec.mjs` cover search, sort, pages, filters, the form checks, phone layouts, focus rings and keyboard use.

## 7. Known gaps

- Primary button: white on `#408dfb` is 3.3:1. Darkening the brand blue is a brand decision, so it was left.
- Not yet reviewed on phones: Delivery and Payment forms, the Transporter check and Sales order tabs, Transporters and Audit logs pages (they share `Table`, which is unchanged unless they opt in).
- No sort control on phones (headers are hidden in card mode).
- The list loads every row and pages in the browser. If a list passes about 2000 rows, add server paging (an API change).
- Screen readers were not tried with a real device; checks so far are roles, names and keyboard tests.
