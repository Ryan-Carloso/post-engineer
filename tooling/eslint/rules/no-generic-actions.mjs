const GENERIC_ACTIONS = new Map([
  ['Submit', 'Submit'],
  ['Send', 'Send'],
  ['Save', 'Save'],
  ['OK', 'OK'],
  ['Confirm', 'Confirm'],
  ['Done', 'Done'],
  ['Continue', 'Continue'],
  ['Enviar', 'Enviar'],
  ['Salvar', 'Salvar'],
  ['Confirmar', 'Confirmar'],
  ['Concluir', 'Concluir'],
  ['Continuar', 'Continuar'],
]);

const ACTION_PROPS = new Set([
  'label',
  'actionLabel',
  'confirmLabel',
  'cancelLabel',
  'submitLabel',
  'ctaLabel',
  'closeLabel',
  'title',
]);

function isInteractiveTag(name) {
  return name === 'button'
    || name === 'a'
    || name === 'Button'
    || name === 'Link'
    || name === 'TabsTrigger'
    || name === 'SheetTrigger'
    || name === 'DialogTrigger'
    || name === 'DropdownMenuItem';
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow generic action labels such as Submit, Send or Save when a specific action is required.',
    },
    schema: [],
    messages: {
      generic: 'Generic action label "{{label}}" is not descriptive. Name the exact action (for example "Save API key").',
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    const isLocale = /\/locales\//.test(filename);

    function checkValue(value, node) {
      if (typeof value !== 'string') return;
      const trimmed = value.trim();
      if (!GENERIC_ACTIONS.has(trimmed)) return;
      if (!isLocale) {
        const parent = node.parent;
        const attr = parent?.type === 'JSXExpressionContainer' ? parent.parent : parent;
        if (attr?.type === 'JSXAttribute') {
          if (attr.name.type !== 'JSXIdentifier' || !ACTION_PROPS.has(attr.name.name)) return;
        } else {
          const jsxElement = findJsxElementParent(node);
          if (jsxElement === null) return;
          const name = jsxElement.openingElement.name;
          if (name.type !== 'JSXIdentifier' || !isInteractiveTag(name.name)) return;
        }
      }
      context.report({ node, messageId: 'generic', data: { label: trimmed } });
    }

    return {
      Literal(node) {
        if (node.parent?.type === 'ImportDeclaration') return;
        checkValue(node.value, node);
      },
      JSXText(node) {
        checkValue(node.value, node);
      },
    };
  },
};

function findJsxElementParent(node) {
  let current = node.parent;
  while (current !== undefined && current !== null) {
    if (current.type === 'JSXElement') return current;
    if (current.type === 'JSXAttribute' || current.type === 'CallExpression') return null;
    current = current.parent;
  }
  return null;
}
