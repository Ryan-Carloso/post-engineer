import { getJsxName, identifierNamesIn } from './helpers.mjs';

const LOADING_NAME = /^(?:is)?(?:loading|pending|fetching|busy)$/i;
const LOADING_COMPONENTS = new Set(['DeferredLoading', 'LoadingCenter', 'RouteLoading', 'Skeleton']);

function testReferencesLoading(test) {
  const names = identifierNamesIn(test);
  for (const name of names) {
    if (LOADING_NAME.test(name)) return true;
  }
  return false;
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Prevent empty states during loading and nested or chained loading indicators.',
    },
    schema: [],
    messages: {
      emptyWhileLoading: 'EmptyState is rendered while data is still loading. Render a loading state first and only show the empty state after loading resolves.',
      nestedLoading: 'Nested loading indicator detected. Use a single loading state for the affected content.',
    },
  },
  create(context) {
    const loadingStack = [];

    return {
      JSXElement(node) {
        const name = getJsxName(node.openingElement.name);
        if (name === null) return;
        if (LOADING_COMPONENTS.has(name)) {
          if (loadingStack.length > 0) {
            context.report({ node: node.openingElement, messageId: 'nestedLoading' });
          }
          loadingStack.push(name);
        }
        if (name !== 'EmptyState') return;
        let current = node.parent;
        let child = node;
        while (current !== undefined && current !== null) {
          if (current.type === 'ConditionalExpression' || current.type === 'LogicalExpression') {
            const isConsequent = current.type === 'ConditionalExpression'
              ? current.consequent === child
              : current.right === child;
            if (isConsequent && current.type === 'ConditionalExpression' && testReferencesLoading(current.test)) {
              context.report({ node: node.openingElement, messageId: 'emptyWhileLoading' });
              return;
            }
            if (isConsequent && current.type === 'LogicalExpression' && testReferencesLoading(current.left)) {
              context.report({ node: node.openingElement, messageId: 'emptyWhileLoading' });
              return;
            }
          }
          child = current;
          current = current.parent;
        }
      },
      'JSXElement:exit'(node) {
        const name = getJsxName(node.openingElement.name);
        if (name !== null && LOADING_COMPONENTS.has(name)) loadingStack.pop();
      },
    };
  },
};
