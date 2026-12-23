import { enclosingFunctionName, stringFromNode } from './helpers.mjs';

const TERMINOLOGY = [
  { pattern: /\be-mail\b/gi, replacement: 'email' },
  { pattern: /\bYoutube\b/g, replacement: 'YouTube' },
  { pattern: /\bGithub\b/g, replacement: 'GitHub' },
  { pattern: /\bLinkedin\b/g, replacement: 'LinkedIn' },
  { pattern: /\bWordpress\b/g, replacement: 'WordPress' },
  { pattern: /\bWhatsapp\b/g, replacement: 'WhatsApp' },
  { pattern: /\bTiktok\b/g, replacement: 'TikTok' },
];

const TIME_CONTEXT = /(time|date|day|month|year|hour|minute|second|clock|calendar|iso|timestamp|duration|key|zone)/i;
const NUMBERED_CONTEXT = /(step|stage|index|item|entry|rank|number|label|band|order|position|card|slide)/i;

function isUpperClassToken(value) {
  for (const token of value.split(/\s+/)) {
    if (token.length === 0) continue;
    const base = token.includes(':') ? token.slice(token.lastIndexOf(':') + 1) : token;
    if (base === 'uppercase' || base === 'sm:uppercase' || base === 'md:uppercase') return true;
  }
  return false;
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Enforce consistent UI copy: no ·/| separators, no uppercase labels, no zero-padded numbering and a terminology dictionary.',
    },
    schema: [],
    messages: {
      separator: 'Do not use "·" or "|" separators in UI copy. Use layout spacing or a semantic list.',
      uppercase: 'Uppercase labels are prohibited. Use normal sentence case styling.',
      zeroPadding: 'Zero-padded numbering is prohibited for non-time labels.',
      terminology: 'Use "{{replacement}}" instead of "{{term}}" for consistent terminology.',
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    const isLocale = /\/locales\//.test(filename);

    function checkCopy(value, node) {
      if (typeof value !== 'string' || value.length === 0) return;
      if (value.includes('·') || /\s\|\s/.test(value)) {
        context.report({ node, messageId: 'separator' });
      }
      for (const entry of TERMINOLOGY) {
        const flags = entry.pattern.flags.includes('g') ? entry.pattern.flags : `${entry.pattern.flags}g`;
        const pattern = new RegExp(entry.pattern.source, flags);
        let match = pattern.exec(value);
        let reported = false;
        while (match !== null) {
          if (!reported) {
            context.report({ node, messageId: 'terminology', data: { term: match[0], replacement: entry.replacement } });
            reported = true;
          }
          if (match[0].length === 0) pattern.lastIndex += 1;
          match = pattern.exec(value);
        }
      }
      if (!isLocale && isUpperClassToken(value)) {
        context.report({ node, messageId: 'uppercase' });
      }
    }

    return {
      Literal(node) {
        if (typeof node.value !== 'string') return;
        if (node.parent?.type === 'ImportDeclaration' || node.parent?.type === 'ExportNamedDeclaration' || node.parent?.type === 'ExportAllDeclaration') return;
        if (isLocale && node.parent?.type === 'JSXAttribute') return;
        if (node.parent?.type === 'JSXAttribute' && node.parent.name.type === 'JSXIdentifier' && /^(id|htmlFor|type|role|name)$/.test(node.parent.name.name)) return;
        checkCopy(node.value, node);
      },
      TemplateElement(node) {
        if (isLocale && node.parent?.type === 'JSXAttribute') return;
        checkCopy(node.value.cooked ?? node.value.raw, node);
      },
      JSXText(node) {
        if (!isLocale) checkCopy(node.value, node);
      },
      Property(node) {
        if (node.key.type === 'Identifier' && node.key.name === 'textTransform') {
          const value = stringFromNode(node.value);
          if (value !== null && value.toLowerCase() === 'uppercase') {
            context.report({ node, messageId: 'uppercase' });
          }
        }
      },
      CallExpression(node) {
        if (isLocale) return;
        if (node.callee.type !== 'MemberExpression' || node.callee.computed) return;
        if (node.callee.property.type !== 'Identifier' || node.callee.property.name !== 'padStart') return;
        const padArg = node.arguments[1];
        if (padArg === undefined || padArg.type !== 'Literal' || padArg.value !== '0') return;
        const contextName = enclosingFunctionName(node, ancestorsOf(node));
        if (contextName === null) return;
        if (TIME_CONTEXT.test(contextName)) return;
        if (!NUMBERED_CONTEXT.test(contextName)) return;
        context.report({ node, messageId: 'zeroPadding' });
      },
    };
  },
};

function ancestorsOf(node) {
  const result = [];
  let current = node.parent;
  while (current !== undefined && current !== null) {
    result.push(current);
    current = current.parent;
  }
  return result.reverse();
}
