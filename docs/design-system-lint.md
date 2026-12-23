# Design System Lint

The web app enforces its UI design system with custom ESLint rules in `tooling/eslint/rules/`. They run as `error` in `apps/web/eslint.config.mjs` across `app/`, `components/`, `hooks/`, `lib/ui.tsx` and the i18n locale files. Tests, stories, Cypress specs, generated contracts and the vendored calendar.cn components are excluded from the design rules; vendored calendar.cn files are already tracked as third-party code in `.github/scripts/file-size/vendored-calendarcn.mjs` and keep the repository's existing vendored-file exemptions (`local/no-comments`, `eqeqeq`, `react-hooks/set-state-in-effect`).

Run the rules with `pnpm --filter Post-Engineer lint` (or root `pnpm lint`). Unit tests for the rules live in `tooling/eslint/__tests__/rules.test.mjs` and run with `pnpm test:design-lint`.

## Rules

### `design/no-decorative-ui`

- **Purpose:** Keep the interface flat and functional.
- **Blocks:** `Sparkles`/`IconSparkles`/`SparklesIcon` and wand icons, gradient utilities and CSS gradient functions, decorative animations (`animate-pulse`, `animate-ping`, `animate-bounce` and similar), large decorative blur/glow orbs, and colored left-border highlights.
- **Allowed:** Functional motion such as `animate-spin` and neutral structural left borders (`border-l border-line`).

### `design/enforce-design-tokens`

- **Purpose:** Stop one-off colors, type sizes, line heights, tracking, spacing and monospace styling.
- **Blocks:** Arbitrary color utilities such as `bg-[#fff]`, `text-[rgba(...)]`, `border-[#...]`; arbitrary text/leading/tracking values such as `text-[11px]`; arbitrary padding/margin/gap values; inline `style` color literals; and `font-mono` outside machine-readable content.
- **Tokens:** Brand, provider, agent, WhatsApp and pipeline colors live in `apps/web/app/globals.css`. Functional values (`var()`, `calc()`, `env()`, `clamp()`, `min()`, `max()`) are allowed in arbitrary spacing positions.
- **Monospace:** Allowed on `code`, `pre`, `kbd`, `samp`, form fields, inside those tags, or alongside `tabular-nums` for data.

### `design/consistent-ui-copy`

- **Purpose:** Keep UI copy consistent and uncluttered.
- **Blocks:** `·` and `|` separators in visible copy, `uppercase` labels (`uppercase` class or `textTransform: uppercase`), zero-padded numbering for non-time labels, and a terminology dictionary (`e-mail` → `email`, `Youtube` → `YouTube`, `Github` → `GitHub`, `Linkedin` → `LinkedIn`, `Wordpress` → `WordPress`, `Whatsapp` → `WhatsApp`, `Tiktok` → `TikTok`).
- **Notes:** Time/date formatting may use `padStart` padding.

### `design/no-generic-actions`

- **Purpose:** Action labels must say what the action does.
- **Blocks:** Standalone labels `Submit`, `Send`, `Save`, `OK`, `Confirm`, `Done`, `Continue` and their Portuguese equivalents (`Enviar`, `Salvar`, `Confirmar`, `Concluir`, `Continuar`) in locale values and interactive controls. Compound labels such as `Save API key` or `Send email` are allowed.

### `design/no-duplicate-copy`

- **Purpose:** One piece of information should appear once in the same render tree.
- **Blocks:** The same visible literal or static `t('key')` repeated inside one component's visible JSX or visible component props.
- **Accounting for runtime alternatives:** Copy in opposite branches of a conditional, early returns, mutually exclusive state checks, `sr-only`/CSS-hidden elements, responsive `hidden` variants and native `title` tooltips on controls is not reported.

### `design/no-nested-modals`

- **Purpose:** Avoid stacked dialogs that trap focus and obscure context.
- **Blocks:** A modal surface (`ModalShell`, `DialogContent`, `SheetContent`, `DrawerContent`, `ConfirmDialog`, `AlertDialogContent`) rendered inside another modal surface.

### `design/no-duplicate-primary-actions`

- **Purpose:** One primary action per visual context.
- **Blocks:** More than one default-variant `Button` in the same JSX sibling container (fragments are flattened). Use `variant="outline"`, `"secondary"` or `"ghost"` for the remaining actions.

### `design/no-layout-shift-patterns`

- **Purpose:** Selected and unselected states must not move layout.
- **Blocks:** Conditional class expressions that change font weight between states (for example `active ? 'font-semibold' : 'font-normal'` or adding `font-semibold` to a medium-weight base). Signal selection with color, background or a ring instead.

### `design/require-accessible-inputs`

- **Purpose:** Accessible names, label associations and keyboard semantics.
- **Blocks:** Form controls with no accessible name; controls with both `aria-label` and a visible label; placeholders that repeat the field label; `FieldLabel` without `htmlFor` or a wrapped control; `FieldLabel htmlFor` with no matching id; interactive elements without visible/sr-only text or `aria-label`/`aria-labelledby`; nested interactive elements; click handlers on non-interactive elements; and interactive `role`s without `tabIndex` and a keyboard handler.
- **Allowed:** `asChild` wrappers (`SheetTrigger`, `Button`), hidden `aria-hidden` file inputs, and spread props supplying accessible content.

### `design/require-focus-states`

- **Purpose:** Never remove the browser's focus outline without a visible replacement.
- **Blocks:** `outline-none`/`outline-0` on interactive elements unless the same element has a `focus:`/`focus-visible:` ring, outline, border, background or shadow. The global rule in `globals.css` provides the default visible focus outline otherwise.

### `design/enforce-url-state`

- **Purpose:** Tabs, filters, periods, views, sort and search survive refresh and are shareable.
- **Blocks:** `useState` for navigation/filter names (`tab`, `filter`, `period`, `window`, `view`, `sort`, `search`, `query`), state inside `*Filter*` hooks (except local UI state such as `open`/`draft`), and state used by `aria-selected` tab controls.
- **Pattern:** Use `hooks/use-url-state.ts`, which reads and writes `useSearchParams`/`useRouter` with a short-lived optimistic overlay for immediate UI feedback.

### `design/consistent-loading-states`

- **Purpose:** Loading, empty and error states must not overlap or nest.
- **Blocks:** `EmptyState` rendered in the truthy branch of a loading condition, and `DeferredLoading`/`LoadingCenter`/`RouteLoading`/`Skeleton` nested inside another loading indicator.

### `design/enforce-component-reuse`

- **Purpose:** Reuse shared UI primitives instead of reimplementing them.
- **Blocks:** Raw `<button>` elements duplicating `Button` styling; card-like `div`/`section`/`article` containers duplicating `Card`; inputs/textareas duplicating `INPUT_CLASS`; and arbitrary `max-w-[...]` constraints.
- **Pattern:** Use `Button`, `Card`, `INPUT_CLASS` and the Tailwind max-width scale (or the shared app shell/page padding).

## Limitations and visual review

Some design requirements are subjective or depend on runtime context and are intentionally not encoded as ESLint rules. Review them in design/visual review:

- Minimal, uncluttered interfaces; no decorative slogans or unnecessary subtitles/explanatory copy.
- Content visible above the fold on a 14-inch laptop and strong visual hierarchy.
- Spacing and proximity, and whether nested borders are truly unnecessary.
- Badges used for ordinary metadata versus genuine status/semantic labels.
- Empty states offering a CTA only when the user can add the missing data, and avoiding sections with no applicable content.
- Skeleton structure matching the content (the app uses spinner-based loading, not skeleton layouts).
- Interactive rows exposing an obvious interaction indicator.
- Three structural alternatives before major redesigns, visual research (Mobbin or similar), and self-critique/simplification before delivery.

The structural rules above deliberately stay conservative where a requirement would be ambiguous or produce false positives. For example, control association is checked for `FieldLabel` and native controls, while arbitrary custom wrapper components are left to component review; modal nesting is checked structurally in JSX, not across runtime state transitions.
