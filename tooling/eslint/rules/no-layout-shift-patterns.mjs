import { baseUtility, collectStringLeaves, splitClassTokens } from './helpers.mjs';

function weightsOf(node) {
  const weights = new Set();
  for (const leaf of collectStringLeaves(node)) {
    if (leaf.node.type === 'JSXText') continue;
    for (const token of splitClassTokens(leaf.value)) {
      const base = baseUtility(token);
      if (/^font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/.test(base)) {
        weights.add(base);
      }
    }
  }
  return weights;
}

function sameSet(first, second) {
  if (first.size !== second.size) return false;
  for (const value of first) if (!second.has(value)) return false;
  return true;
}

function inspectClassNameExpression(context, expression) {
  function visit(node) {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node.type !== 'string') return;
    if (node.type === 'ConditionalExpression') {
      const consequent = weightsOf(node.consequent);
      const alternate = weightsOf(node.alternate);
      if ((consequent.size > 0 || alternate.size > 0) && !sameSet(consequent, alternate)) {
        context.report({
          node,
          messageId: 'shift',
          data: { weights: [...new Set([...consequent, ...alternate])].join(' / ') || 'mixed' },
        });
        return;
      }
    }
    if (node.type === 'LogicalExpression') {
      const right = weightsOf(node.right);
      if (right.size > 0) {
        const staticWeights = weightsOf(node.left);
        if (!sameSet(staticWeights, right)) {
          context.report({ node, messageId: 'shift', data: { weights: [...right].join(' / ') } });
          return;
        }
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'parent' || key === 'loc' || key === 'range') continue;
      const child = node[key];
      if (child !== null && typeof child === 'object') visit(child);
    }
  }
  visit(expression);
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Prevent layout shifts from changing font weight between selected and unselected UI states.',
    },
    schema: [],
    messages: {
      shift: 'Changing font weight ({{weights}}) between selected and unselected states shifts layout. Keep the same font weight and signal selection with color or background.',
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'className') return;
        if (node.value === null || node.value.type !== 'JSXExpressionContainer') return;
        inspectClassNameExpression(context, node.value.expression);
      },
    };
  },
};
