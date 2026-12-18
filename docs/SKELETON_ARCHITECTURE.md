# Skeleton architecture

Classification of every loading surface in `apps/web`, and the rules that keep
it that way. Enforced by `.github/scripts/skeleton-architecture/check.mjs`
(workflow `skeleton-architecture`).

## Who needs a skeleton

Components that genuinely need one, and own it internally as a named
`*Skeleton` subcomponent rendered from their own loading branch
(`isLoading`, `pending` query state, image-load state):

- `DayPosts` → `DayPostsSkeleton` (`posts/loading-skeleton.tsx`)
- `ReviewDeck` → `ReviewDeckSkeleton`, `GateInbox` → `GateSkeleton`
  (`posts/review/review-skeleton.tsx`)
- `ScriptsList` → `ScriptsListSkeleton` (`posts/scripts/scripts-skeleton.tsx`)
- `PersonaAvatar` → `PersonaAvatarImageSkeleton`, `SocialAccountsSection` →
  `SocialAccountsSkeleton` (`components/ui/skeleton-blocks.tsx`)
- The posts `CalendarLoadingSkeleton` (in `posts/loading-skeleton.tsx`) owns a
  fixed six-week grid. It takes no props: while loading we do not know the
  selected month, so the skeleton must not be sized by it.

Route-level `loading.tsx` files are a separate, legitimate surface: they
render the route skeleton for the page shell (account, accounts, persona,
personas, posts, post detail, new post, review, scripts, recipes) composed
from the generic blocks in `components/ui/skeleton-blocks.tsx`
(`SkeletonTitle`, `SkeletonParagraph`, `SkeletonField`, `SkeletonChips`) and
`PageLoadingSkeleton`. `BoneyardSkeleton` wraps the same route skeletons with
captured bone snapshots.

## Who does not

Purely visual and static components (titles, labels, descriptions, icons,
layout frames such as `DocsFrame`) render immediately and take no loading
prop. No skeleton was added to them, and the checker rejects state-context
props (`weeks`, `month`, `date`, `selected*`, `persona*`, `account*`,
`provider*`) on any exported `*Skeleton` component: a skeleton announces
"structure unknown yet", so its structure cannot depend on application state.
Quantity props on the generic blocks (`lines`, `count`) size a primitive, not
a state layout, and stay allowed.

## Rules

1. Exported `*Skeleton` components take no state-context props.
2. The `skeleton-shimmer` class is written only in files named `*skeleton*`
   (never inline in a component, never directly in a story). Exemptions: the
   class definition in `app/globals.css`, the Tailwind whitelist in
   `eslint.config.mjs`, and the Cypress loading selector in
   `cypress/capture-mode.ts`.
3. Stories render skeleton components as-is; they never pass state-context
   props to them and never write shimmer markup. Storybook loading examples
   live in `Skeletons/Routes` and `Skeletons/Blocks`, plus the `<Component>`
   stories whose component owns its skeleton.

## Limitations

The checker is text-based, not AST-based: it sees exported `*Skeleton`
function/const declarations (including `memo`/`forwardRef` wrappers and
parenthesised defaults) and the `skeleton-shimmer` literal, not data flow.
State-context props are matched exactly and by the `selected*`, `persona*`,
`account*` and `provider*` prefixes, in declarations and in stories. A
skeleton sized through a local variable computed from state inside its own
file, or one whose props arrive only through a named interface type with no
destructured names in the parameter list, would pass rule 1; review catches
those cases. Only git-tracked files are scanned. `animate-pulse` is a stock
Tailwind utility used by a few non-skeleton surfaces and is intentionally not
covered: the rule governs this project's own skeleton class.
