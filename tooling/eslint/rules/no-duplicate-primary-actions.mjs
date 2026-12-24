import { getJsxAttribute, stringFromNode } from './helpers.mjs';

function isPrimaryButton(element) {
  if (element.type !== 'JSXElement') return false;
  const opening = element.openingElement;
  if (opening.name.type !== 'JSXIdentifier' || opening.name.name !== 'Button') return false;
  const variant = getJsxAttribute(opening, 'variant');
  if (variant === null) return true;
  const value = stringFromNode(variant.value);
  return value === 'default';
}

function flattenChildren(children) {
  const result = [];
  for (const child of children) {
    if (child.type === 'JSXFragment') {
      result.push(...flattenChildren(child.children));
      continue;
    }
    if (child.type === 'JSXElement') result.push(child);
  }
  return result;
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow more than one primary action in the same visual context.',
    },
    schema: [],
    messages: {
      duplicate: 'Multiple primary actions in the same context. Keep one primary Button and use a secondary/outline variant for the rest.',
    },
  },
  create(context) {
    return {
      JSXElement(node) {
        const children = flattenChildren(node.children);
        const primaries = children.filter(isPrimaryButton);
        if (primaries.length <= 1) return;
        for (let index = 1; index < primaries.length; index += 1) {
          context.report({ node: primaries[index].openingElement, messageId: 'duplicate' });
        }
      },
    };
  },
};
