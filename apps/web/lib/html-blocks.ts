export type HiddenHtmlBlock = 'script' | 'style' | 'noscript' | 'template';

const COMMENT_OPEN = '<!--';
const COMMENT_CLOSE = '-->';

function closingTagIndex(html: string, name: string, from: number): number {
  const closing = new RegExp(`</${name}\\b`, 'gi');
  closing.lastIndex = from;
  return closing.exec(html)?.index ?? -1;
}

export function dropHtmlBlocks(html: string, blocks: readonly HiddenHtmlBlock[]): string {
  const opening = new RegExp(`<(?:!--|(${blocks.join('|')})\\b)`, 'gi');
  const unterminated = new Set<string>();
  let out = '';
  let position = 0;
  for (let match = opening.exec(html); match !== null; match = opening.exec(html)) {
    const name = match[1]?.toLowerCase();
    const kind = name ?? COMMENT_OPEN;
    if (unterminated.has(kind)) continue;
    const close =
      name === undefined ? html.indexOf(COMMENT_CLOSE, opening.lastIndex) : closingTagIndex(html, name, opening.lastIndex);
    if (close === -1) {
      unterminated.add(kind);
      continue;
    }
    out += `${html.slice(position, match.index)} `;
    position = name === undefined ? close + COMMENT_CLOSE.length : close;
    opening.lastIndex = position;
  }
  return out + html.slice(position);
}

export function replaceHtmlTags(html: string): string {
  let out = '';
  let position = 0;
  for (let open = html.indexOf('<'); open !== -1; open = html.indexOf('<', position)) {
    const close = html.indexOf('>', open);
    if (close === -1) break;
    out += `${html.slice(position, open)} `;
    position = close + 1;
  }
  return out + html.slice(position);
}
