const MODAL_SURFACES = new Set([
  'ModalShell',
  'DialogContent',
  'SheetContent',
  'DrawerContent',
  'ConfirmDialog',
  'AlertDialogContent',
]);

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow nesting one modal surface inside another.',
    },
    schema: [],
    messages: {
      nested: 'Nested modal detected: "{{name}}" is rendered inside an open modal surface. Close or replace the outer modal instead.',
    },
  },
  create(context) {
    const stack = [];
    return {
      JSXElement(node) {
        const nameNode = node.openingElement.name;
        const name = nameNode.type === 'JSXIdentifier' ? nameNode.name : null;
        if (name !== null && MODAL_SURFACES.has(name)) {
          if (stack.length > 0) {
            context.report({ node: node.openingElement, messageId: 'nested', data: { name } });
          }
          stack.push(name);
        }
      },
      'JSXElement:exit'(node) {
        const nameNode = node.openingElement.name;
        const name = nameNode.type === 'JSXIdentifier' ? nameNode.name : null;
        if (name !== null && MODAL_SURFACES.has(name)) stack.pop();
      },
    };
  },
};
