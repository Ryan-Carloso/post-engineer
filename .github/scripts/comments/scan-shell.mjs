import { closingQuote, comment, endOfLine, shifted } from './spans.mjs';

const STARTS_WORD = /[\s;|&()<>]/;
const HEREDOC = /^<<(-?)[ \t]*(\\?)(['"]?)([A-Za-z_][\w.-]*)\3/;

function heredocBody(text, from, doc) {
  let position = from;
  while (position < text.length) {
    const end = endOfLine(text, position);
    const line = text.slice(position, end);
    if ((doc.dash ? line.replace(/^\t+/, '') : line) === doc.word) return { bodyEnd: position, next: end + 1 };
    position = end + 1;
  }
  throw new Error(`unterminated heredoc ${doc.word}`);
}

export function shellComments(text, python) {
  const found = [];
  const stack = [{ kind: 'code', depth: 0, cases: 0 }];
  let pending = [];
  let i = text.startsWith('#!') ? endOfLine(text, 0) : 0;
  while (i < text.length) {
    const frame = stack[stack.length - 1];
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (c === '\\') { i += 2; continue; }
    if (two === '$(') {
      const arithmetic = text[i + 2] === '(';
      stack.push({ kind: arithmetic ? 'arithmetic' : 'code', depth: 0, cases: 0 });
      i += arithmetic ? 3 : 2;
      continue;
    }
    if (two === '${') { stack.push({ kind: 'brace' }); i += 2; continue; }
    if (frame.kind === 'double' || frame.kind === 'brace') {
      if ((frame.kind === 'double' && c === '"') || (frame.kind === 'brace' && c === '}')) stack.pop();
      else if (frame.kind === 'brace' && c === '"') stack.push({ kind: 'double' });
      else if (frame.kind === 'brace' && c === "'") { i = closingQuote(text, i + 1, "'", false); continue; }
      i++;
      continue;
    }
    if (frame.kind === 'arithmetic') {
      if (c === '(') frame.depth++;
      else if (c === ')' && frame.depth > 0) frame.depth--;
      else if (two === '))') { stack.pop(); i++; }
      i++;
      continue;
    }
    if (two === "$'") { i = closingQuote(text, i + 2, "'", true); continue; }
    if (c === "'") { i = closingQuote(text, i + 1, "'", false); continue; }
    if (c === '"') { stack.push({ kind: 'double' }); i++; continue; }
    if (c === '`') {
      if (frame.backtick) stack.pop();
      else stack.push({ kind: 'code', depth: 0, cases: 0, backtick: true });
      i++;
      continue;
    }
    if (two === '((' && (i === 0 || STARTS_WORD.test(text[i - 1]))) { stack.push({ kind: 'arithmetic', depth: 0 }); i += 2; continue; }
    const word = /^(case|esac)\b/.exec(text.slice(i, i + 5));
    if (word !== null && (i === 0 || STARTS_WORD.test(text[i - 1]))) { frame.cases += word[1] === 'case' ? 1 : -1; i += 4; continue; }
    if (c === '(') { frame.depth++; i++; continue; }
    if (c === ')') {
      if (frame.depth > 0) frame.depth--;
      else if (stack.length > 1 && !frame.backtick && frame.cases === 0) stack.pop();
      i++;
      continue;
    }
    if (text.startsWith('<<<', i)) { i += 3; continue; }
    const doc = two === '<<' ? HEREDOC.exec(text.slice(i)) : null;
    if (doc !== null) {
      const line = text.slice(text.lastIndexOf('\n', i) + 1, endOfLine(text, i));
      pending.push({ dash: doc[1] === '-', quoted: doc[2] !== '' || doc[3] !== '', word: doc[4], python: /\bpython3?\b/.test(line) });
      i += doc[0].length;
      continue;
    }
    if (c === '#' && (i === 0 || STARTS_WORD.test(text[i - 1]))) {
      let end = endOfLine(text, i);
      if (frame.backtick) {
        const tick = text.indexOf('`', i);
        if (tick !== -1 && tick < end) end = tick;
      }
      found.push(comment(text, i, end));
      i = end;
      continue;
    }
    if (c === '\n' && pending.length > 0) {
      let position = i + 1;
      for (const item of pending) {
        const { bodyEnd, next } = heredocBody(text, position, item);
        if (item.python && item.quoted) {
          const start = position;
          found.push(...shifted(python(text.slice(start, bodyEnd)), (offset) => start + offset, text));
        }
        position = next;
      }
      pending = [];
      i = position - 1;
      continue;
    }
    i++;
  }
  return found.sort((a, b) => a.start - b.start);
}
