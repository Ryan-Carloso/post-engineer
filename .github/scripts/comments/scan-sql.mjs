import { closingQuote, comment, endOfLine, shifted } from './spans.mjs';

const DOLLAR = /^\$([A-Za-z_]\w*)?\$/;
const OPENS_CODE = /\b(as|do|language\s+plpgsql)\s*$/i;

function blockEnd(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const two = text.slice(i, i + 2);
    if (two === '/*') { depth++; i++; }
    else if (two === '*/') { depth--; i++; if (depth === 0) return i + 1; }
  }
  throw new Error('unterminated block comment');
}

export function sqlComments(text) {
  const found = [];
  let code = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (two === '--' || two === '/*') {
      const end = two === '--' ? endOfLine(text, i) : blockEnd(text, i);
      found.push(comment(text, i, end));
      i = end;
      continue;
    }
    if (c === "'" || c === '"') {
      const escapes = c === "'" && /(^|\W)e$/i.test(text.slice(Math.max(0, i - 2), i));
      i = closingQuote(text, i + 1, c, escapes);
      code += c;
      continue;
    }
    const dollar = c === '$' && !/\w/.test(text[i - 1] ?? '') ? DOLLAR.exec(text.slice(i)) : null;
    if (dollar !== null) {
      const start = i + dollar[0].length;
      const close = text.indexOf(dollar[0], start);
      if (close === -1) throw new Error(`unterminated ${dollar[0]}`);
      if (OPENS_CODE.test(code)) found.push(...shifted(sqlComments(text.slice(start, close)), (position) => start + position, text));
      i = close + dollar[0].length;
      code += '$';
      continue;
    }
    code = (code + c).slice(-40);
    i++;
  }
  return found.sort((a, b) => a.start - b.start);
}
