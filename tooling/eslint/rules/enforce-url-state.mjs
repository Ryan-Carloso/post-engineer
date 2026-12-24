import { enclosingFunctionName, findAncestor, identifierNamesIn, walk } from './helpers.mjs';

const URL_STATE_TOKENS = new Set([
  'tab',
  'tabs',
  'filter',
  'filters',
  'period',
  'window',
  'view',
  'sort',
  'search',
  'query',
]);

const LOCAL_UI_STATE = new Set([
  'open',
  'draft',
  'isOpen',
  'showAll',
  'highlight',
  'highlighted',
  'pending',
  'loading',
  'error',
  'isPending',
  'isLoading',
]);

function stateTokens(name) {
  const tokens = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return new Set(tokens);
}

function isNavigationName(name) {
  const tokens = stateTokens(name);
  if (tokens.has('client') || tokens.has('cache')) return false;
  for (const token of tokens) {
    if (URL_STATE_TOKENS.has(token)) return true;
  }
  return false;
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Enforce URL persistence for page tabs and shareable filters instead of local-only useState.',
    },
    schema: [],
    messages: {
      url: 'State "{{name}}" holds page navigation/filter data in local component state. Store it in URL search params (useSearchParams/useRouter) so it survives refresh and is shareable.',
    },
  },
  create(context) {
    const program = context.sourceCode.ast;
    const ariaSelectedIdentifiers = new Set();

    walk(program, (node) => {
      if (node.type !== 'JSXAttribute') return;
      if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'aria-selected') return;
      if (node.value?.type === 'JSXExpressionContainer') identifierNamesIn(node.value.expression, ariaSelectedIdentifiers);
    });

    return {
      VariableDeclarator(node) {
        if (node.id.type !== 'ArrayPattern') return;
        if (node.init === null || node.init.type !== 'CallExpression') return;
        if (node.init.callee.type !== 'Identifier' || node.init.callee.name !== 'useState') return;
        const first = node.id.elements[0];
        if (first === undefined || first === null || first.type !== 'Identifier') return;
        const name = first.name;
        if (name.startsWith('_')) return;
        const ancestors = [];
        let current = node.parent;
        while (current !== undefined && current !== null) {
          ancestors.push(current);
          current = current.parent;
        }
        ancestors.reverse();
        const functionName = enclosingFunctionName(node, ancestors);
        const inFilterHook = functionName !== null && /Filter(s)?$/i.test(functionName) && !LOCAL_UI_STATE.has(name);
        const inTabAttribute = ariaSelectedIdentifiers.has(name);
        if (!isNavigationName(name) && !inFilterHook && !inTabAttribute) return;
        context.report({ node, messageId: 'url', data: { name } });
      },
    };
  },
};
