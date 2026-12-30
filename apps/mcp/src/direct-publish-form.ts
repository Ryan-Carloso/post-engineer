import type { PublishUploadedVideoInput, PublishVideoDirectInput } from './client-types.js';
import { isCommentProvider, isTextOnlyProvider, isTitleProvider } from './contracts/providers.js';

export type DirectPublishFieldInput = PublishVideoDirectInput | PublishUploadedVideoInput;

export interface DirectPublishFields {
  title: string;
  description: string;
  tags: string[];
  privacyStatus: string;
  caption: string;
  boardId: string;
  firstComment: string;
}

function requireTitleAndDescription(input: DirectPublishFieldInput): { title: string; description: string } {
  if (input.title === undefined || input.title.trim().length === 0) {
    throw new Error(`title is required for ${input.provider}.`);
  }
  if (input.description === undefined || input.description.trim().length === 0) {
    throw new Error(`description is required for ${input.provider}.`);
  }
  return { title: input.title.trim(), description: input.description.trim() };
}

function requirePersonaAndFirstComment(input: DirectPublishFieldInput): string {
  if (typeof input.personaId !== 'string' || input.personaId.trim() === '') {
    throw new Error('personaId is required: publish under a persona.');
  }
  const firstComment = input.firstComment?.trim() ?? '';
  if (isCommentProvider(input.provider) && firstComment === '') {
    throw new Error('firstComment is required: the selected network posts a first comment.');
  }
  return firstComment;
}

function youtubeFields(input: DirectPublishFieldInput): { tags: string[]; privacyStatus: string } {
  if (input.tags === undefined || input.tags.length === 0) {
    throw new Error('tags is required for youtube.');
  }
  const validPrivacy = ['public', 'private', 'unlisted'];
  if (input.privacyStatus === undefined || !validPrivacy.includes(input.privacyStatus)) {
    throw new Error('privacyStatus is required for youtube.');
  }
  return { tags: input.tags, privacyStatus: input.privacyStatus };
}

function pinterestFields(input: DirectPublishFieldInput): {
  title: string;
  description: string;
  caption: string;
  boardId?: string;
} {
  const boardId = input.boardId?.trim();
  if (boardId === '') {
    throw new Error('boardId must not be blank for pinterest: omit it to use the default board of the account.');
  }
  const explicitDescription = input.description?.trim() ?? '';
  const description = explicitDescription !== '' ? explicitDescription : (input.caption?.trim() ?? '');
  if (description.length === 0) {
    throw new Error('description or caption is required for pinterest.');
  }
  return {
    ...(boardId === undefined ? {} : { boardId }),
    description,
    caption: input.caption?.trim() ?? '',
    title: input.title?.trim() ?? '',
  };
}

export function requireDirectPublishFields(input: DirectPublishFieldInput): DirectPublishFields {
  if (isTextOnlyProvider(input.provider)) {
    throw new Error(
      `${input.provider} publishes text only: use publish_video (action: publish_existing) with mediaKind text, title and description.`,
    );
  }
  const firstComment = requirePersonaAndFirstComment(input);
  let title = '';
  let description = '';
  let tags: string[] = [];
  let privacyStatus = '';
  let caption = '';
  let boardId = '';
  if (isTitleProvider(input.provider)) {
    ({ title, description } = requireTitleAndDescription(input));
    if (input.provider === 'youtube') {
      ({ tags, privacyStatus } = youtubeFields(input));
    }
  } else if (input.provider === 'pinterest') {
    ({ title, description, caption, boardId = '' } = pinterestFields(input));
  } else {
    if (input.caption === undefined || input.caption.trim().length === 0) {
      throw new Error(`caption is required for ${input.provider}.`);
    }
    caption = input.caption.trim();
  }
  return { title, description, tags, privacyStatus, caption, boardId, firstComment };
}
