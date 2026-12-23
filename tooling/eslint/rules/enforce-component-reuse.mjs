import { baseUtility, classTokensOf, classNameLeaves, getJsxName, splitClassTokens } from './helpers.mjs';

function tokensLookLikeButton(tokens) {
  const bases = tokens.map((token) => baseUtility(token));
  const rounded = bases.some((base) => base === 'rounded' || base.startsWith('rounded-'));
  if (!rounded) return false;
  const surface = bases.some(
    (base) => base === 'border' || base.startsWith('border-') || base.startsWith('bg-') || base.startsWith('hover:bg-') || base.startsWith('hover:border-'),
  );
  const sized = bases.some((base) => /^(?:px-|py-|p-|h-|min-h-|size-)/.test(base));
  return surface && sized;
}

function tokensLookLikeCard(tokens) {
  const bases = tokens.map((token) => baseUtility(token));
  const rounded = bases.some((base) => base === 'rounded-2xl' || base === 'rounded-xl');
  const border = bases.includes('border');
  const card = bases.includes('bg-card');
  return rounded && border && card;
}

function isSpecialPosition(tokens) {
  const bases = tokens.map((token) => baseUtility(token));
  return bases.includes('absolute') || bases.includes('fixed');
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Prefer shared UI components and the standard max-width scale over custom duplicates.',
    },
    schema: [],
    messages: {
      button: 'Custom button styling duplicates the shared Button component. Use <Button variant="..."> instead.',
      card: 'Card-like container duplicates the shared Card component. Use <Card> instead.',
      input: 'Custom input styling duplicates the shared INPUT_CLASS token. Use INPUT_CLASS instead of repeating border/bg classes.',
      maxWidth: 'Arbitrary max-width "{{token}}" is prohibited. Use a max-width scale token or the shared page container.',
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    const isButtonPrimitive = filename.endsWith('/components/ui/button.tsx');

    function checkMaxWidth(tokens, node) {
      for (const token of tokens) {
        const base = baseUtility(token);
        if (/^max-w-\[[^\]]+\]$/.test(base)) {
          context.report({ node, messageId: 'maxWidth', data: { token } });
          return;
        }
      }
    }

    return {
      JSXOpeningElement(node) {
        const name = getJsxName(node.name);
        if (name === null) return;
        const tokens = classTokensOf(node);
        checkMaxWidth(tokens, node);
        if (name === 'button' && !isButtonPrimitive && tokensLookLikeButton(tokens)) {
          context.report({ node, messageId: 'button' });
        }
        if ((name === 'div' || name === 'section' || name === 'article') && !isSpecialPosition(tokens) && tokensLookLikeCard(tokens)) {
          context.report({ node, messageId: 'card' });
        }
        if ((name === 'input' || name === 'textarea' || name === 'select') && name !== 'input') {
          const attr = node.attributes.find(
            (attribute) => attribute.type === 'JSXAttribute' && attribute.name.type === 'JSXIdentifier' && attribute.name.name === 'className',
          );
          if (attr === undefined || attr === null) return;
          for (const leaf of classNameLeaves(attr)) {
            if (/rounded-lg/.test(leaf.value) && /\bborder-line\b/.test(leaf.value) && /\bbg-card\b/.test(leaf.value)) {
              context.report({ node: attr, messageId: 'input' });
              break;
            }
          }
        }
        if (name === 'input') {
          const attr = node.attributes.find(
            (attribute) => attribute.type === 'JSXAttribute' && attribute.name.type === 'JSXIdentifier' && attribute.name.name === 'className',
          );
          if (attr === undefined || attr === null) return;
          for (const leaf of classNameLeaves(attr)) {
            if (/rounded-lg/.test(leaf.value) && /\bborder-line\b/.test(leaf.value) && /\bbg-card\b/.test(leaf.value)) {
              context.report({ node: attr, messageId: 'input' });
              break;
            }
          }
        }
      },
    };
  },
};
