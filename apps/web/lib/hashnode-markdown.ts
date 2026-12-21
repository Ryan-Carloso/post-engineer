import { HashnodeError } from '@/lib/errors';
import { HASHNODE_CONTENT_MAX_CHARS, HASHNODE_TITLE_MAX_CHARS } from '@/lib/hashnode-limits';

function escapeHashnodeMarkdownText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\*/g, '\\*')
    .replace(/_/g, '\\_')
    .replace(/~/g, '\\~')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/!/g, '\\!')
    .replace(/#/g, '\\#')
    .replace(/\+/g, '\\+')
    .replace(/-/g, '\\-')
    .replace(/\|/g, '\\|')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}');
}

export function buildHashnodeMarkdown(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (normalized === '') return '';
  const paragraphs = normalized
    .split(/\n[ \t]*\n+/)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
        .map((line) => escapeHashnodeMarkdownText(line))
        .join('\n'),
    )
    .filter((paragraph) => paragraph !== '');
  return paragraphs.join('\n\n');
}

export function assertHashnodeTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed === '') {
    throw new HashnodeError('content_rejected', 'Hashnode posts require a non-empty title.', 400);
  }
  if (trimmed.length > HASHNODE_TITLE_MAX_CHARS) {
    throw new HashnodeError(
      'content_rejected',
      `Hashnode title exceeds the ${HASHNODE_TITLE_MAX_CHARS}-character limit.`,
      400,
    );
  }
  return trimmed;
}

export function assertHashnodeContent(content: string): string {
  const trimmed = content.trim();
  if (trimmed === '') {
    throw new HashnodeError('content_rejected', 'Hashnode posts require a non-empty body.', 400);
  }
  if (buildHashnodeMarkdown(trimmed).length > HASHNODE_CONTENT_MAX_CHARS) {
    throw new HashnodeError(
      'content_rejected',
      `Hashnode post text exceeds the ${HASHNODE_CONTENT_MAX_CHARS}-character limit.`,
      400,
    );
  }
  return trimmed;
}
