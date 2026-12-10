import { randomUUID } from 'node:crypto';
import type { PublishUploadedVideoInput, PublishVideoDirectInput } from './client-types.js';
import { FIRST_COMMENT_FIELD } from './contracts/first-comment.js';
import { PUBLISH_ACCOUNT_FIELDS, isCommentProvider, isTitleProvider } from './contracts/providers.js';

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

export function requireDirectPublishFields(input: DirectPublishFieldInput): DirectPublishFields {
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
      if (input.tags === undefined || input.tags.length === 0) {
        throw new Error('tags is required for youtube.');
      }
      const validPrivacy = ['public', 'private', 'unlisted'];
      if (input.privacyStatus === undefined || !validPrivacy.includes(input.privacyStatus)) {
        throw new Error('privacyStatus is required for youtube.');
      }
      tags = input.tags;
      privacyStatus = input.privacyStatus;
    }
  } else if (input.provider === 'pinterest') {
    if (input.boardId === undefined || input.boardId.trim().length === 0) {
      throw new Error('boardId is required for pinterest.');
    }
    boardId = input.boardId.trim();
    const explicitDescription = input.description?.trim() ?? '';
    description = explicitDescription !== '' ? explicitDescription : (input.caption?.trim() ?? '');
    if (description.length === 0) {
      throw new Error('description or caption is required for pinterest.');
    }
    caption = input.caption?.trim() ?? '';
    title = input.title?.trim() ?? '';
  } else {
    if (input.caption === undefined || input.caption.trim().length === 0) {
      throw new Error(`caption is required for ${input.provider}.`);
    }
    caption = input.caption.trim();
  }
  return { title, description, tags, privacyStatus, caption, boardId, firstComment };
}

export function buildDirectPublishForm(
  input: PublishVideoDirectInput,
  fields: DirectPublishFields,
  videoBlob: Blob,
  filename: string,
): FormData {
  const formData = new FormData();
  formData.append('provider', input.provider);
  formData.append('personaId', input.personaId.trim());
  if (fields.firstComment !== '' && isCommentProvider(input.provider)) {
    formData.append(FIRST_COMMENT_FIELD, fields.firstComment);
  }
  if (input.provider === 'youtube') {
    formData.append('video', videoBlob, filename);
    formData.append('title', fields.title);
    formData.append('description', fields.description);
    formData.append('tags', fields.tags.join(','));
    formData.append('privacyStatus', fields.privacyStatus);
    for (const accountId of input.accountIds) {
      formData.append(PUBLISH_ACCOUNT_FIELDS.youtube, accountId);
    }
  } else if (input.provider === 'instagram') {
    formData.append('file', videoBlob, filename);
    formData.append('caption', fields.caption);
    for (const accountId of input.accountIds) {
      formData.append(PUBLISH_ACCOUNT_FIELDS.instagram, accountId);
    }
  } else {
    formData.append('video', videoBlob, filename);
    if (isTitleProvider(input.provider)) {
      formData.append('title', fields.title);
      formData.append('description', fields.description);
    } else {
      formData.append('caption', fields.caption);
      if (input.provider === 'pinterest') {
        formData.append('title', fields.title);
        formData.append('description', fields.description);
        formData.append('boardId', fields.boardId);
      }
    }
    for (const accountId of input.accountIds) {
      formData.append(PUBLISH_ACCOUNT_FIELDS[input.provider], accountId);
    }
  }
  const key = input.idempotencyKey !== undefined && input.idempotencyKey.trim().length > 0
    ? input.idempotencyKey.trim()
    : randomUUID();
  formData.append('publishScopeKey', `direct:${key}`);
  return formData;
}
