import { classTokensOf, getJsxName } from './helpers.mjs';

const INTERACTIVE_ROLES = new Set(['button', 'link', 'tab', 'radio', 'checkbox', 'switch', 'menuitem', 'option']);

function hasFocusIndicator(tokens) {
  for (const token of tokens) {
    const parts = token.split(':');
    const utility = parts[parts.length - 1];
    const variants = parts.slice(0, -1);
    const isFocusVariant = variants.some((variant) => variant === 'focus' || variant === 'focus-visible');
    if (!isFocusVariant) continue;
    if (/^ring(?:-|$)/.test(utility)) return true;
    if (/^outline-(?!none$|0$)/.test(utility)) return true;
    if (/^border(?:-|$)/.test(utility)) return true;
    if (/^bg(?:-|$)/.test(utility)) return true;
    if (/^shadow(?:-|$)/.test(utility)) return true;
  }
  return false;
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Enforce visible focus states when focus outlines are removed.',
    },
    schema: [],
    messages: {
      focus: 'This element removes the focus outline without a visible focus-visible ring or outline replacement.',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const name = getJsxName(node.name);
        if (name === null) return;
        const role = node.attributes.find(
          (attr) => attr.type === 'JSXAttribute' && attr.name.type === 'JSXIdentifier' && attr.name.name === 'role',
        );
        const roleValue = role?.value?.type === 'Literal' ? role.value.value : null;
        const interactive = name === 'button' || name === 'a' || name === 'Link' || (roleValue !== null && INTERACTIVE_ROLES.has(roleValue));
        if (!interactive) return;
        const tokens = classTokensOf(node);
        if (tokens.length === 0) return;
        const removesOutline = tokens.some((token) => {
          const utility = token.split(':').pop();
          return utility === 'outline-none' || utility === 'outline-0';
        });
        if (!removesOutline) return;
        if (hasFocusIndicator(tokens)) return;
        context.report({ node, messageId: 'focus' });
      },
    };
  },
};
