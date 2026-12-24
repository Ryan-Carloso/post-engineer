import consistentLoadingStates from './rules/consistent-loading-states.mjs';
import consistentUiCopy from './rules/consistent-ui-copy.mjs';
import enforceComponentReuse from './rules/enforce-component-reuse.mjs';
import enforceDesignTokens from './rules/enforce-design-tokens.mjs';
import enforceUrlState from './rules/enforce-url-state.mjs';
import noDecorativeUi from './rules/no-decorative-ui.mjs';
import noDuplicateCopy from './rules/no-duplicate-copy.mjs';
import noDuplicatePrimaryActions from './rules/no-duplicate-primary-actions.mjs';
import noGenericActions from './rules/no-generic-actions.mjs';
import noLayoutShiftPatterns from './rules/no-layout-shift-patterns.mjs';
import noNestedModals from './rules/no-nested-modals.mjs';
import requireAccessibleInputs from './rules/require-accessible-inputs.mjs';
import requireFocusStates from './rules/require-focus-states.mjs';

export const designSystemPlugin = {
  rules: {
    'consistent-loading-states': consistentLoadingStates,
    'consistent-ui-copy': consistentUiCopy,
    'enforce-component-reuse': enforceComponentReuse,
    'enforce-design-tokens': enforceDesignTokens,
    'enforce-url-state': enforceUrlState,
    'no-decorative-ui': noDecorativeUi,
    'no-duplicate-copy': noDuplicateCopy,
    'no-duplicate-primary-actions': noDuplicatePrimaryActions,
    'no-generic-actions': noGenericActions,
    'no-layout-shift-patterns': noLayoutShiftPatterns,
    'no-nested-modals': noNestedModals,
    'require-accessible-inputs': requireAccessibleInputs,
    'require-focus-states': requireFocusStates,
  },
};

export default designSystemPlugin;
