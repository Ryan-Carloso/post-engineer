import { closingQuote, comment, endOfLine } from './spans.mjs';

function delimited(text, { quotes, line }) {
  const found = [];
  for (let i = 0; i < text.length; i++) {
    const two = text.slice(i, i + 2);
    if (quotes.includes(text[i])) { i = closingQuote(text, i + 1, text[i], true) - 1; continue; }
    if (line && two === '//') {
      const end = endOfLine(text, i);
      found.push(comment(text, i, end));
      i = end;
    } else if (two === '/*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) throw new Error('unterminated block comment');
      found.push(comment(text, i, close + 2));
      i = close + 1;
    }
  }
  return found;
}

export const cssComments = (text) => delimited(text, { quotes: ['"', "'"], line: false });
export const jsoncComments = (text) => delimited(text, { quotes: ['"'], line: true });

function matches(text, pattern) {
  return [...text.matchAll(pattern)].map((match) => {
    const start = match.index + match[0].length - match.groups.body.length;
    return comment(text, start, start + match.groups.body.length);
  });
}

export const lineComments = (text) => matches(text, /^[ \t]*(?<body>#[^\n]*)/gm);
export const inlineLineComments = (text) => matches(text, /(?:^|[ \t])(?<body>#[^\n]*)/gm);

const PARSER_DIRECTIVE = /^#[ \t]*(syntax|escape|check)=/;

export function dockerComments(text) {
  let header = 0;
  for (const line of text.split('\n')) {
    if (!PARSER_DIRECTIVE.test(line)) break;
    header += line.length + 1;
  }
  return lineComments(text).filter((c) => c.start >= header);
}

export function markupComments(text) {
  return matches(text, /(?<body><!--[\s\S]*?-->)/g);
}

export function markdownComments(text) {
  const masked = text.replace(/^(`{3,}|~{3,})[\s\S]*?^\1|(`+)(?:(?!\2)[^\n])+\2/gm, (code) => code.replace(/[^\n]/g, ' '));
  return markupComments(masked).map((c) => comment(text, c.start, c.end));
}
