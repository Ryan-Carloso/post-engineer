export const comment = (text, start, end) => ({ start, end, text: text.slice(start, end), jsxWrapper: null });

export function shifted(found, offsetAt, source) {
  return found.map((c) => {
    const start = offsetAt(c.start);
    return comment(source, start, start + (c.end - c.start));
  });
}

export function endOfLine(text, from) {
  const newline = text.indexOf('\n', from);
  return newline === -1 ? text.length : newline;
}

export function closingQuote(text, from, quote, escapes) {
  for (let i = from; i < text.length; i++) {
    if (escapes && text[i] === '\\') i++;
    else if (text[i] === quote) return i + 1;
  }
  return text.length;
}
